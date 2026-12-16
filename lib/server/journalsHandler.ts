import crypto from 'crypto';
import {
  assertActiveAccountServer,
  createJsonResponse,
  createRequestId,
  deleteStorageObjectOptional,
  extractBearerToken,
  firestoreCreateDoc,
  firestoreDeleteDoc,
  firestoreGetDoc,
  firestoreRunQuery,
  firestoreSetDoc,
  getOptionalServiceAccountToken,
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
  verifyFirebaseIdToken,
} from './firebaseServer.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import {
  deleteCloudinaryResource,
  extractCloudinaryPublicId,
  inferCloudinaryResourceFromMessageMeta,
  isOwnedCloudinaryPublicId,
} from './cloudinary.js';
import { checkViewerRelationship, getProfileOperatorPermission } from './profileAuthHelper.js';

const ALLOWED_VISIBILITIES = new Set(['public', 'followers', 'friends', 'private', 'custom']);
const ALLOWED_STATUSES = new Set(['active', 'archived', 'deleted']);

function parseBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') return JSON.parse(raw || '{}');
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

function sanitizeJournalMedia(media: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(media)) return [];
  return media
    .filter(
      (m): m is Record<string, any> =>
        Boolean(m) &&
        typeof m === 'object' &&
        typeof m.url === 'string' &&
        /^https?:\/\//i.test(m.url)
    )
    .slice(0, 10)
    .map((m, idx) => ({
      id: typeof m.id === 'string' && m.id ? m.id.slice(0, 80) : `jmedia-${Date.now()}-${idx}`,
      url: String(m.url),
      type: m.type === 'video' ? 'video' : 'image',
      ...(typeof m.name === 'string' ? { name: m.name.slice(0, 160) } : {}),
      ...(typeof m.mimeType === 'string' ? { mimeType: m.mimeType.slice(0, 120) } : {}),
      ...(typeof m.size === 'number' && Number.isFinite(m.size) ? { size: m.size } : {}),
      ...(typeof m.storagePath === 'string' && !m.storagePath.includes('..')
        ? { storagePath: m.storagePath.slice(0, 320) }
        : {}),
      ...(typeof m.assetId === 'string' && !m.assetId.includes('/')
        ? { assetId: m.assetId.slice(0, 120) }
        : {}),
      ...(typeof m.publicId === 'string' && !m.publicId.includes('..')
        ? { publicId: m.publicId.slice(0, 320) }
        : {}),
      ...(m.provider === 'cloudinary' || m.provider === 'firebase'
        ? { provider: m.provider }
        : {}),
      ...(typeof m.width === 'number' && Number.isFinite(m.width) ? { width: m.width } : {}),
      ...(typeof m.height === 'number' && Number.isFinite(m.height) ? { height: m.height } : {}),
      ...(typeof m.format === 'string' ? { format: m.format.slice(0, 20) } : {}),
    }));
}

function sanitizeAllowedViewerIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const clean = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string') {
      const uid = item.trim();
      if (uid && uid.length <= 128 && !uid.includes('/')) {
        clean.add(uid);
      }
    }
    if (clean.size >= 200) break;
  }
  return Array.from(clean);
}

function canViewerAccessJournal(
  data: Record<string, any>,
  viewerUid: string | null,
  isOperator: boolean,
  rel: { isFollower: boolean; isMutualFriend: boolean },
  includeArchived = false
): boolean {
  const status = String(data.status || 'active');
  if (status === 'deleted') return false;
  if (isOperator) {
    return includeArchived ? true : status === 'active';
  }
  if (status !== 'active') return false;
  const expiresAtMs = typeof data.expiresAtMs === 'number' ? data.expiresAtMs : null;
  if (expiresAtMs !== null && Date.now() > expiresAtMs) return false;

  const vis = String(data.visibility || 'public');
  if (vis === 'public') return true;
  if (vis === 'followers') return rel.isFollower;
  if (vis === 'friends') return rel.isMutualFriend;
  if (vis === 'custom') {
    if (!viewerUid) return false;
    const allowed = Array.isArray(data.allowed_viewer_ids) ? data.allowed_viewer_ids : [];
    return allowed.includes(viewerUid);
  }
  return false;
}

function formatJournalOutput(id: string, data: Record<string, any>) {
  const createdAtMs = typeof data.createdAtMs === 'number' ? data.createdAtMs : Date.now();
  const updatedAtMs = typeof data.updatedAtMs === 'number' ? data.updatedAtMs : createdAtMs;
  const expiresAtMs = typeof data.expiresAtMs === 'number' ? data.expiresAtMs : null;
  return {
    journal_id: String(data.journal_id || id),
    author_id: String(data.author_id || ''),
    authorName: String(data.authorName || 'Thành viên Tami Chat'),
    authorUsername: String(data.authorUsername || 'member'),
    authorAvatar: typeof data.authorAvatar === 'string' ? data.authorAvatar : undefined,
    postedByUid: typeof data.postedByUid === 'string' ? data.postedByUid : undefined,
    postedByName: typeof data.postedByName === 'string' ? data.postedByName : undefined,
    content: typeof data.content === 'string' ? data.content : '',
    media_assets: Array.isArray(data.media_assets) ? data.media_assets : [],
    visibility: ALLOWED_VISIBILITIES.has(data.visibility) ? data.visibility : 'public',
    allowed_viewer_ids: Array.isArray(data.allowed_viewer_ids) ? data.allowed_viewer_ids : [],
    created_at:
      typeof data.created_at === 'string' ? data.created_at : new Date(createdAtMs).toISOString(),
    updated_at:
      typeof data.updated_at === 'string' ? data.updated_at : new Date(updatedAtMs).toISOString(),
    expires_at: typeof data.expires_at === 'string' ? data.expires_at : null,
    createdAtMs,
    updatedAtMs,
    expiresAtMs,
    status: ALLOWED_STATUSES.has(data.status) ? data.status : 'active',
    is_featured: Boolean(data.is_featured),
    notify_audience: Boolean(data.notify_audience),
  };
}

async function cleanupRemovedJournalMedia(
  mediaItems: any[],
  ownerUids: string[],
  dbToken: string | null
): Promise<void> {
  const uniqueOwners = Array.from(new Set(ownerUids.filter(Boolean)));
  for (const m of mediaItems) {
    const meta = inferCloudinaryResourceFromMessageMeta({
      storagePath: m?.storagePath,
      url: m?.url,
      mediaType: m?.type,
      mimeType: m?.mimeType,
    });
    const publicId =
      meta.publicId ||
      extractCloudinaryPublicId({
        publicId: m?.publicId,
        storagePath: m?.storagePath,
        url: m?.url,
      });

    const matchedOwner = publicId
      ? uniqueOwners.find((uid) => isOwnedCloudinaryPublicId(publicId, uid))
      : undefined;

    if (publicId && matchedOwner) {
      await deleteCloudinaryResource({
        publicId,
        ownerUid: matchedOwner,
        resourceType: meta.resourceType,
        deliveryType: meta.deliveryType,
      }).catch((err) => {
        logServerError('journal_media_cloudinary_cleanup_failed', err, { publicId });
      });
    } else if (
      typeof m?.storagePath === 'string' &&
      uniqueOwners.some((uid) => m.storagePath.startsWith(`post_media/${uid}/`))
    ) {
      await deleteStorageObjectOptional(m.storagePath);
    }

    if (typeof m?.assetId === 'string' && m.assetId && !m.assetId.includes('/')) {
      try {
        const assetSnap = await firestoreGetDoc(
          `media_assets/${encodeURIComponent(m.assetId)}`,
          dbToken
        );
        if (assetSnap.exists && uniqueOwners.includes(String(assetSnap.data?.ownerId || ''))) {
          await firestoreDeleteDoc(`media_assets/${encodeURIComponent(m.assetId)}`, dbToken);
        }
      } catch {
        // Non-fatal
      }
    }
  }
}

async function dispatchJournalNotifications(params: {
  authorId: string;
  actorUid: string;
  actorName: string;
  actorAvatar: string | null;
  journalId: string;
  content: string;
  visibility: string;
  allowedViewerIds: string[];
  dbToken: string | null;
}): Promise<void> {
  const {
    authorId,
    actorUid,
    actorName,
    actorAvatar,
    journalId,
    content,
    visibility,
    allowedViewerIds,
    dbToken,
  } = params;

  if (visibility === 'private') return;

  try {
    let recipientIds: string[] = [];

    if (visibility === 'custom') {
      recipientIds = allowedViewerIds.filter((uid) => uid !== actorUid).slice(0, 30);
    } else {
      const followRows = await firestoreRunQuery(
        {
          from: [{ collectionId: 'follows' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'followingId' },
              op: 'EQUAL',
              value: { stringValue: authorId },
            },
          },
          limit: 40,
        },
        dbToken
      ).catch(() => []);

      const followerUids = followRows
        .map((r) => String(r.data?.followerId || ''))
        .filter((uid) => uid && uid !== actorUid && uid !== authorId);

      if (visibility === 'friends') {
        const mutualChecks = await Promise.all(
          followerUids.slice(0, 30).map(async (uid) => {
            const backSnap = await firestoreGetDoc(
              `follows/${encodeURIComponent(`${authorId}_${uid}`)}`,
              dbToken
            ).catch(() => ({ exists: false }));
            return backSnap.exists ? uid : null;
          })
        );
        recipientIds = mutualChecks.filter((u): u is string => Boolean(u));
      } else {
        recipientIds = followerUids.slice(0, 30);
      }
    }

    if (recipientIds.length === 0) return;

    const nowMs = Date.now();
    const snippet = content.trim().slice(0, 140) || 'Đã đăng một nhật ký mới với hình ảnh/video.';

    await Promise.all(
      recipientIds.map((recipientId) =>
        firestoreCreateDoc(
          'notifications',
          {
            recipientId,
            actorId: actorUid,
            actorName,
            actorAvatar,
            type: 'journal',
            journalId,
            titleVi: `${actorName} vừa đăng một nhật ký mới`,
            titleEn: `${actorName} posted a new journal`,
            bodyVi: snippet,
            bodyEn: snippet,
            isRead: false,
            targetRoute: 'profile',
            createdAtMs: nowMs,
          },
          dbToken
        ).catch(() => null)
      )
    );
  } catch (err) {
    logServerError('journal_notifications_dispatch_failed', err, { journalId, authorId });
  }
}

/**
 * HTTP API for Tami Chat Journals (Nhật ký):
 * - GET    /api/journals?authorId=...  -> Lists strictly visibility-checked & non-expired journals
 * - POST   /api/journals               -> Creates authenticated journal (permanent by default)
 * - PATCH  /api/journals               -> Edits journal content, media, privacy, featured, status
 * - DELETE /api/journals               -> Deletes journal & cleans up owned Cloudinary/Storage assets
 */
export async function handleJournalsRequest(
  req: ServerFunctionRequest & { query?: Record<string, string | string[] | undefined> }
): Promise<ServerFunctionResponse> {
  const requestId = createRequestId();
  const method = req.httpMethod.toUpperCase();

  try {
    if (method === 'OPTIONS') {
      return createJsonResponse(200, { ok: true, requestId });
    }

    if (method === 'GET') {
      const bearer = extractBearerToken(req.headers);
      let viewerUid: string | null = null;
      if (bearer) {
        try {
          const verified = await verifyFirebaseIdToken(bearer);
          viewerUid = verified.uid;
        } catch {
          viewerUid = null;
        }
      }

      const serviceToken = await getOptionalServiceAccountToken().catch(() => null);
      const dbToken = serviceToken || bearer || null;

      const singleId = typeof req.query?.journalId === 'string' ? req.query.journalId.trim() : '';
      if (singleId && !singleId.includes('/')) {
        const snap = await firestoreGetDoc(`journals/${encodeURIComponent(singleId)}`, dbToken).catch(
          () => ({ exists: false, id: singleId, data: null, updateTime: null })
        );
        if (!snap.exists || !snap.data) {
          return createJsonResponse(404, { requestId, error: 'JOURNAL_NOT_FOUND' });
        }
        const authorId = String(snap.data.author_id || '');
        const authorProf = await firestoreGetDoc(
          `public_profiles/${encodeURIComponent(authorId)}`,
          dbToken
        ).catch(() => ({ exists: false, data: null }));
        if (authorProf.exists && String(authorProf.data?.account_status || 'active') !== 'active') {
          return createJsonResponse(404, {
            requestId,
            error: 'ACCOUNT_UNAVAILABLE',
            message: 'Tài khoản này hiện không khả dụng.',
          });
        }
        const operator = viewerUid
          ? await getProfileOperatorPermission({ actorUid: viewerUid, targetProfileId: authorId, dbToken })
          : { authorized: false, role: null, profileData: null };
        const rel = await checkViewerRelationship({ viewerUid, authorId, dbToken });
        if (!canViewerAccessJournal(snap.data, viewerUid, operator.authorized, rel, true)) {
          return createJsonResponse(403, {
            requestId,
            error: 'FORBIDDEN_JOURNAL_ACCESS',
            message: 'Bạn không có quyền xem nhật ký này.',
          });
        }
        return createJsonResponse(200, {
          requestId,
          journal: formatJournalOutput(snap.id, snap.data),
        });
      }

      const authorId = typeof req.query?.authorId === 'string' ? req.query.authorId.trim() : '';
      if (!authorId || authorId.includes('/')) {
        return createJsonResponse(400, {
          requestId,
          error: 'MISSING_AUTHOR_ID',
          message: 'Thiếu mã tài khoản để tải danh sách nhật ký.',
        });
      }

      const authorProf = await firestoreGetDoc(
        `public_profiles/${encodeURIComponent(authorId)}`,
        dbToken
      ).catch(() => ({ exists: false, data: null }));
      if (authorProf.exists && String(authorProf.data?.account_status || 'active') !== 'active') {
        return createJsonResponse(200, { requestId, journals: [] });
      }

      const includeArchived = String(req.query?.includeArchived || '') === '1';
      const operator = viewerUid
        ? await getProfileOperatorPermission({ actorUid: viewerUid, targetProfileId: authorId, dbToken })
        : { authorized: false, role: null, profileData: null };
      const rel = await checkViewerRelationship({ viewerUid, authorId, dbToken });

      let rawRows: Array<{ id: string; data: Record<string, any> }> = [];

      if (serviceToken || operator.authorized) {
        rawRows = await firestoreRunQuery(
          {
            from: [{ collectionId: 'journals' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'author_id' },
                op: 'EQUAL',
                value: { stringValue: authorId },
              },
            },
            limit: 60,
          },
          dbToken
        ).catch(() => []);
      } else {
        const queries: Promise<Array<{ id: string; data: Record<string, any> }>>[] = [];
        const makeAuthorVisQuery = (vis: string) =>
          firestoreRunQuery(
            {
              from: [{ collectionId: 'journals' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    {
                      fieldFilter: {
                        field: { fieldPath: 'author_id' },
                        op: 'EQUAL',
                        value: { stringValue: authorId },
                      },
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: 'visibility' },
                        op: 'EQUAL',
                        value: { stringValue: vis },
                      },
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: 'status' },
                        op: 'EQUAL',
                        value: { stringValue: 'active' },
                      },
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: 'expiresAtMs' },
                        op: 'EQUAL',
                        value: { nullValue: null },
                      },
                    },
                  ],
                },
              },
              limit: 40,
            },
            dbToken
          ).catch(() => []);

        queries.push(makeAuthorVisQuery('public'));
        if (rel.isFollower) queries.push(makeAuthorVisQuery('followers'));
        if (rel.isMutualFriend) queries.push(makeAuthorVisQuery('friends'));
        if (viewerUid) {
          queries.push(
            firestoreRunQuery(
              {
                from: [{ collectionId: 'journals' }],
                where: {
                  fieldFilter: {
                    field: { fieldPath: 'allowed_viewer_ids' },
                    op: 'ARRAY_CONTAINS',
                    value: { stringValue: viewerUid },
                  },
                },
                limit: 40,
              },
              dbToken
            ).catch(() => [])
          );
        }

        const results = await Promise.all(queries);
        rawRows = results.flat();
      }

      const dedup = new Map<string, ReturnType<typeof formatJournalOutput>>();
      for (const row of rawRows) {
        if (String(row.data?.author_id || '') !== authorId) continue;
        if (!canViewerAccessJournal(row.data, viewerUid, operator.authorized, rel, includeArchived)) {
          continue;
        }
        dedup.set(row.id, formatJournalOutput(row.id, row.data));
      }

      const journals = Array.from(dedup.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
      return createJsonResponse(200, { requestId, journals });
    }

    const { user, idToken } = await requireAuthenticatedCaller(req.headers);
    const dbToken = await resolveFirestoreBearerToken(idToken);
    await assertActiveAccountServer(user.uid, dbToken, user);
    let body: Record<string, any> = {};
    try {
      body = parseBody(req.body);
    } catch {
      return createJsonResponse(400, { requestId, error: 'INVALID_JSON' });
    }

    if (method === 'POST') {
      const requestedAuthorId =
        typeof body.authorId === 'string' && body.authorId.trim() ? body.authorId.trim() : user.uid;
      const operator = await getProfileOperatorPermission({
        actorUid: user.uid,
        targetProfileId: requestedAuthorId,
        dbToken,
      });
      if (!operator.authorized) {
        return createJsonResponse(403, {
          requestId,
          error: 'FORBIDDEN_NOT_AUTHORIZED',
          message: 'Bạn không có quyền đăng nhật ký cho tài khoản này.',
        });
      }

      const content = typeof body.content === 'string' ? body.content.trim().slice(0, 10000) : '';
      const mediaAssets = sanitizeJournalMedia(body.media_assets ?? body.media);
      if (!content && mediaAssets.length === 0) {
        return createJsonResponse(400, {
          requestId,
          error: 'EMPTY_JOURNAL',
          message: 'Nhật ký phải có nội dung văn bản hoặc hình ảnh/video.',
        });
      }

      const visibility = ALLOWED_VISIBILITIES.has(body.visibility) ? body.visibility : 'public';
      const allowedViewerIds =
        visibility === 'custom'
          ? sanitizeAllowedViewerIds(body.allowed_viewer_ids ?? body.allowedViewerIds)
          : [];

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // Default is permanent (expires_at = null) unless user explicitly opts in
      const expiresConsent = Boolean(body.expiresConsent);
      const rawHours = Number(body.expiresInHours || 0);
      const hasExplicitExpiry =
        expiresConsent && Number.isFinite(rawHours) && rawHours > 0 && rawHours <= 720;
      const expiresAtMs = hasExplicitExpiry ? nowMs + Math.round(rawHours * 3600 * 1000) : null;
      const expiresAtIso = expiresAtMs ? new Date(expiresAtMs).toISOString() : null;

      const targetDoc =
        operator.profileData ||
        (await firestoreGetDoc(`users/${encodeURIComponent(requestedAuthorId)}`, dbToken).catch(
          () => ({ data: null })
        )).data;
      const actorDoc =
        requestedAuthorId === user.uid
          ? targetDoc
          : (await firestoreGetDoc(`public_profiles/${encodeURIComponent(user.uid)}`, dbToken).catch(
              () => ({ data: null })
            )).data;

      const authorName = String(
        targetDoc?.name || targetDoc?.displayName || user.name || 'Thành viên Tami Chat'
      ).slice(0, 100);
      const authorUsername = String(
        targetDoc?.username || requestedAuthorId.slice(0, 10)
      ).slice(0, 60);
      const authorAvatar = typeof targetDoc?.avatarUrl === 'string' ? targetDoc.avatarUrl : null;
      const actorName = String(
        actorDoc?.name || actorDoc?.displayName || user.name || 'Quản trị viên'
      ).slice(0, 100);

      const journalId = `jrn_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const isFeatured = Boolean(body.is_featured ?? body.isFeatured);
      const notifyAudience = Boolean(body.notify_audience ?? body.notifyAudience) && visibility !== 'private';

      const record: Record<string, unknown> = {
        journal_id: journalId,
        author_id: requestedAuthorId,
        authorName,
        authorUsername,
        authorAvatar,
        ...(requestedAuthorId !== user.uid
          ? { postedByUid: user.uid, postedByName: actorName }
          : {}),
        content,
        media_assets: mediaAssets,
        visibility,
        allowed_viewer_ids: allowedViewerIds,
        created_at: nowIso,
        updated_at: nowIso,
        expires_at: expiresAtIso,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        expiresAtMs,
        status: 'active',
        is_featured: isFeatured,
        notify_audience: notifyAudience,
      };

      await firestoreCreateDoc('journals', record, dbToken, journalId);

      if (notifyAudience) {
        void dispatchJournalNotifications({
          authorId: requestedAuthorId,
          actorUid: user.uid,
          actorName,
          actorAvatar: typeof actorDoc?.avatarUrl === 'string' ? actorDoc.avatarUrl : authorAvatar,
          journalId,
          content,
          visibility,
          allowedViewerIds,
          dbToken,
        });
      }

      logServerEvent('journal_created', {
        requestId,
        journalId,
        authorId: requestedAuthorId,
        visibility,
        hasExplicitExpiry,
      });

      return createJsonResponse(201, {
        requestId,
        journal: formatJournalOutput(journalId, record),
      });
    }

    if (method === 'PATCH') {
      const journalId = typeof body.journal_id === 'string'
        ? body.journal_id.trim()
        : typeof body.journalId === 'string'
          ? body.journalId.trim()
          : '';
      if (!journalId || journalId.includes('/')) {
        return createJsonResponse(400, { requestId, error: 'INVALID_JOURNAL_ID' });
      }

      const existing = await firestoreGetDoc(`journals/${encodeURIComponent(journalId)}`, dbToken);
      if (!existing.exists || !existing.data) {
        return createJsonResponse(404, { requestId, error: 'JOURNAL_NOT_FOUND' });
      }

      const authorId = String(existing.data.author_id || '');
      const operator = await getProfileOperatorPermission({
        actorUid: user.uid,
        targetProfileId: authorId,
        dbToken,
      });
      if (!operator.authorized) {
        return createJsonResponse(403, {
          requestId,
          error: 'FORBIDDEN_NOT_AUTHOR',
          message: 'Bạn không có quyền chỉnh sửa nhật ký của tài khoản khác.',
        });
      }

      const prevMedia = Array.isArray(existing.data.media_assets) ? existing.data.media_assets : [];
      const nextMedia =
        body.media_assets !== undefined || body.media !== undefined
          ? sanitizeJournalMedia(body.media_assets ?? body.media)
          : prevMedia;
      const content =
        typeof body.content === 'string'
          ? body.content.trim().slice(0, 10000)
          : String(existing.data.content || '');

      if (!content && nextMedia.length === 0) {
        return createJsonResponse(400, {
          requestId,
          error: 'EMPTY_JOURNAL',
          message: 'Nhật ký không thể để trống hoàn toàn.',
        });
      }

      const visibility = ALLOWED_VISIBILITIES.has(body.visibility)
        ? body.visibility
        : existing.data.visibility || 'public';
      const allowedViewerIds =
        visibility === 'custom'
          ? body.allowed_viewer_ids !== undefined || body.allowedViewerIds !== undefined
            ? sanitizeAllowedViewerIds(body.allowed_viewer_ids ?? body.allowedViewerIds)
            : sanitizeAllowedViewerIds(existing.data.allowed_viewer_ids)
          : [];

      const status = ALLOWED_STATUSES.has(body.status)
        ? body.status
        : existing.data.status || 'active';
      const isFeatured =
        typeof (body.is_featured ?? body.isFeatured) === 'boolean'
          ? Boolean(body.is_featured ?? body.isFeatured)
          : Boolean(existing.data.is_featured);

      let expiresAtMs: number | null =
        typeof existing.data.expiresAtMs === 'number' ? existing.data.expiresAtMs : null;
      let expiresAtIso: string | null =
        typeof existing.data.expires_at === 'string' ? existing.data.expires_at : null;

      if (body.clearExpiry === true) {
        expiresAtMs = null;
        expiresAtIso = null;
      } else if (body.expiresConsent === true && Number(body.expiresInHours) > 0) {
        const hrs = Math.min(720, Math.round(Number(body.expiresInHours)));
        expiresAtMs = Date.now() + hrs * 3600 * 1000;
        expiresAtIso = new Date(expiresAtMs).toISOString();
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      await firestoreSetDoc(
        `journals/${encodeURIComponent(journalId)}`,
        {
          content,
          media_assets: nextMedia,
          visibility,
          allowed_viewer_ids: allowedViewerIds,
          updated_at: nowIso,
          updatedAtMs: nowMs,
          expires_at: expiresAtIso,
          expiresAtMs,
          status,
          is_featured: isFeatured,
        },
        dbToken,
        [
          'content',
          'media_assets',
          'visibility',
          'allowed_viewer_ids',
          'updated_at',
          'updatedAtMs',
          'expires_at',
          'expiresAtMs',
          'status',
          'is_featured',
        ]
      );

      if ((body.media_assets !== undefined || body.media !== undefined) && prevMedia.length > 0) {
        const nextIds = new Set(nextMedia.map((m: any) => String(m.id)));
        const removed = prevMedia.filter((m: any) => !nextIds.has(String(m?.id)));
        if (removed.length > 0) {
          await cleanupRemovedJournalMedia(removed, [user.uid, authorId], dbToken);
        }
      }

      const updated = formatJournalOutput(journalId, {
        ...existing.data,
        content,
        media_assets: nextMedia,
        visibility,
        allowed_viewer_ids: allowedViewerIds,
        updated_at: nowIso,
        updatedAtMs: nowMs,
        expires_at: expiresAtIso,
        expiresAtMs,
        status,
        is_featured: isFeatured,
      });

      logServerEvent('journal_updated', { requestId, journalId, authorId, visibility, status });
      return createJsonResponse(200, { requestId, ok: true, journal: updated });
    }

    if (method === 'DELETE') {
      const journalId =
        typeof body.journal_id === 'string'
          ? body.journal_id.trim()
          : typeof body.journalId === 'string'
            ? body.journalId.trim()
            : typeof req.query?.journalId === 'string'
              ? req.query.journalId.trim()
              : '';
      if (!journalId || journalId.includes('/')) {
        return createJsonResponse(400, { requestId, error: 'INVALID_JOURNAL_ID' });
      }

      const existing = await firestoreGetDoc(`journals/${encodeURIComponent(journalId)}`, dbToken);
      if (!existing.exists || !existing.data) {
        return createJsonResponse(404, { requestId, error: 'JOURNAL_NOT_FOUND' });
      }

      const authorId = String(existing.data.author_id || '');
      const operator = await getProfileOperatorPermission({
        actorUid: user.uid,
        targetProfileId: authorId,
        dbToken,
      });
      if (!operator.authorized) {
        return createJsonResponse(403, {
          requestId,
          error: 'FORBIDDEN_NOT_AUTHOR',
          message: 'Bạn không có quyền xóa nhật ký của tài khoản khác.',
        });
      }

      await firestoreDeleteDoc(`journals/${encodeURIComponent(journalId)}`, dbToken);
      const mediaItems = Array.isArray(existing.data.media_assets) ? existing.data.media_assets : [];
      await cleanupRemovedJournalMedia(mediaItems, [user.uid, authorId], dbToken);

      logServerEvent('journal_deleted', { requestId, journalId, authorId, uid: user.uid });
      return createJsonResponse(200, { requestId, ok: true, journalId });
    }

    return createJsonResponse(405, { requestId, error: 'METHOD_NOT_ALLOWED' });
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, {
        requestId,
        error: err.message,
        message: 'Vui lòng đăng nhập để thực hiện thao tác nhật ký.',
      });
    }
    logServerError('journals_handler_error', err, { requestId, method });
    return createJsonResponse(500, {
      requestId,
      error: 'JOURNALS_SERVER_ERROR',
      message: err?.message || 'Lỗi máy chủ khi xử lý nhật ký.',
    });
  }
}
