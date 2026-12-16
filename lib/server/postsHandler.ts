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
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
  verifyFirebaseIdToken,
} from './firebaseServer.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import {
  deleteCloudinaryImage,
  extractCloudinaryPublicId,
  isOwnedCloudinaryPublicId,
} from './cloudinary.js';
import { getProfileOperatorPermission } from './profileAuthHelper.js';

const ALLOWED_PRIVACIES = new Set(['public', 'followers', 'private']);

function parseBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    return JSON.parse(raw || '{}');
  }
  if (typeof raw === 'object') {
    return raw as Record<string, any>;
  }
  return {};
}

function sanitizeMediaArray(media: unknown): Array<Record<string, unknown>> {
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
      id: typeof m.id === 'string' && m.id ? m.id.slice(0, 80) : `media-${Date.now()}-${idx}`,
      url: String(m.url),
      type: m.type === 'video' ? 'video' : m.type === 'file' ? 'file' : 'image',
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

async function cleanupRemovedPostMedia(
  mediaItems: any[],
  ownerUids: string[],
  dbToken: string | null
): Promise<void> {
  const uniqueOwners = Array.from(new Set(ownerUids.filter(Boolean)));
  for (const m of mediaItems) {
    const publicId = extractCloudinaryPublicId({
      publicId: m?.publicId,
      storagePath: m?.storagePath,
      url: m?.url,
    });

    const matchedCloudinaryOwner = publicId
      ? uniqueOwners.find((uid) => isOwnedCloudinaryPublicId(publicId, uid))
      : undefined;

    if (publicId && matchedCloudinaryOwner) {
      await deleteCloudinaryImage({ publicId, ownerUid: matchedCloudinaryOwner }).catch((err) => {
        logServerError('post_media_cloudinary_cleanup_failed', err, {
          publicId,
          ownerUid: matchedCloudinaryOwner,
        });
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
        // Non-fatal if metadata record already removed
      }
    }
  }
}

/**
 * HTTP API for Tami Chat Posts:
 * - GET    /api/posts?limit=20  -> Lists public posts (plus caller own posts if authenticated)
 * - POST   /api/posts           -> Creates post as authenticated author or authorized business admin
 * - PATCH  /api/posts           -> Edits post (content, privacy, media, pin/feature) & cleans removed assets
 * - DELETE /api/posts           -> Deletes post & cleans up owned Cloudinary/Storage attachments
 */
export async function handlePostsRequest(
  req: ServerFunctionRequest & { query?: Record<string, string | string[] | undefined> }
): Promise<ServerFunctionResponse> {
  const requestId = createRequestId();
  const method = req.httpMethod.toUpperCase();

  try {
    if (method === 'GET') {
      const bearer = extractBearerToken(req.headers);
      let viewerUid: string | null = null;
      if (bearer) {
        try {
          const v = await verifyFirebaseIdToken(bearer);
          viewerUid = v.uid;
        } catch {
          viewerUid = null;
        }
      }
      const dbToken = await resolveFirestoreBearerToken(bearer || undefined);
      const rows = await firestoreRunQuery(
        {
          from: [{ collectionId: 'posts' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'privacy' },
              op: 'EQUAL',
              value: { stringValue: 'public' },
            },
          },
          limit: 30,
        },
        dbToken
      );

      let ownRows: Array<{ id: string; data: Record<string, any> }> = [];
      if (viewerUid && dbToken) {
        ownRows = await firestoreRunQuery(
          {
            from: [{ collectionId: 'posts' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'authorId' },
                op: 'EQUAL',
                value: { stringValue: viewerUid },
              },
            },
            limit: 30,
          },
          dbToken
        ).catch(() => []);
      }

      const merged = new Map<string, Record<string, any>>();
      for (const r of [...rows, ...ownRows]) {
        merged.set(r.id, { id: r.id, ...r.data });
      }
      const candidatePosts = Array.from(merged.values());
      const authorIds = Array.from(
        new Set(candidatePosts.map((p) => String(p.authorId || '')).filter(Boolean))
      );
      const activeAuthorSet = new Set<string>();
      await Promise.all(
        authorIds.map(async (aid) => {
          const prof = await firestoreGetDoc(
            `public_profiles/${encodeURIComponent(aid)}`,
            dbToken
          ).catch(() => ({ exists: false, data: null }));
          const status = String(prof.data?.account_status || 'active');
          if (!prof.exists || status === 'active') {
            activeAuthorSet.add(aid);
          }
        })
      );
      const posts = candidatePosts
        .filter((p) => activeAuthorSet.has(String(p.authorId || '')))
        .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));

      return createJsonResponse(200, { requestId, posts });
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
      const content = typeof body.content === 'string' ? body.content.trim().slice(0, 10000) : '';
      const privacy = ALLOWED_PRIVACIES.has(body.privacy) ? body.privacy : 'public';
      const media = sanitizeMediaArray(body.media);
      const requestedAuthorId =
        typeof body.targetAuthorId === 'string' && body.targetAuthorId.trim()
          ? body.targetAuthorId.trim()
          : user.uid;

      if (!content && media.length === 0) {
        return createJsonResponse(400, {
          requestId,
          error: 'EMPTY_POST',
          message: 'Bài viết phải có nội dung văn bản hoặc tệp đính kèm.',
        });
      }

      const operator = await getProfileOperatorPermission({
        actorUid: user.uid,
        targetProfileId: requestedAuthorId,
        dbToken,
      });
      if (!operator.authorized) {
        return createJsonResponse(403, {
          requestId,
          error: 'FORBIDDEN_NOT_AUTHORIZED',
          message: 'Bạn không có quyền đăng bài thay cho hồ sơ này.',
        });
      }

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
      const actorName = String(
        actorDoc?.name || actorDoc?.displayName || user.name || 'Quản trị viên'
      ).slice(0, 100);
      const nowMs = Date.now();
      const firstImage = media.find((m) => m.type === 'image')?.url || null;

      const created = await firestoreCreateDoc(
        'posts',
        {
          authorId: requestedAuthorId,
          authorName,
          authorUsername,
          authorAvatar: targetDoc?.avatarUrl || null,
          ...(requestedAuthorId !== user.uid
            ? { postedByUid: user.uid, postedByName: actorName }
            : {}),
          communityId: typeof body.communityId === 'string' ? body.communityId : null,
          communityName: typeof body.communityName === 'string' ? body.communityName : null,
          privacy,
          content,
          imageUrl: firstImage,
          media,
          likesCount: 0,
          commentsCount: 0,
          sharesCount: 0,
          viewsCount: 0,
          isFeatured: false,
          isPinned: false,
          pinnedAtMs: null,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        },
        dbToken
      );

      logServerEvent('post_created', {
        requestId,
        postId: created.id,
        uid: user.uid,
        authorId: requestedAuthorId,
      });
      return createJsonResponse(201, {
        requestId,
        id: created.id,
        post: { id: created.id, ...created.data },
      });
    }

    if (method === 'PATCH') {
      const postId = typeof body.postId === 'string' ? body.postId.trim() : '';
      if (!postId || postId.includes('/')) {
        return createJsonResponse(400, { requestId, error: 'INVALID_POST_ID' });
      }
      const existing = await firestoreGetDoc(`posts/${encodeURIComponent(postId)}`, dbToken);
      if (!existing.exists || !existing.data) {
        return createJsonResponse(404, { requestId, error: 'POST_NOT_FOUND' });
      }

      const authorId = String(existing.data.authorId || '');
      const operator = await getProfileOperatorPermission({
        actorUid: user.uid,
        targetProfileId: authorId,
        dbToken,
      });
      if (!operator.authorized) {
        return createJsonResponse(403, {
          requestId,
          error: 'FORBIDDEN_NOT_AUTHOR',
          message: 'Bạn không có quyền chỉnh sửa bài viết của người khác.',
        });
      }

      const content =
        typeof body.content === 'string'
          ? body.content.trim().slice(0, 10000)
          : String(existing.data.content || '');
      const privacy = ALLOWED_PRIVACIES.has(body.privacy)
        ? body.privacy
        : existing.data.privacy || 'public';
      const prevMedia = Array.isArray(existing.data.media) ? existing.data.media : [];
      const nextMedia = body.media !== undefined ? sanitizeMediaArray(body.media) : prevMedia;

      if (!content && nextMedia.length === 0) {
        return createJsonResponse(400, {
          requestId,
          error: 'EMPTY_POST',
          message: 'Bài viết không thể để trống hoàn toàn.',
        });
      }

      const firstImage = nextMedia.find((m: any) => m.type === 'image')?.url || null;
      const nowMs = Date.now();
      const patchData: Record<string, unknown> = {
        content,
        privacy,
        media: nextMedia,
        imageUrl: firstImage,
        updatedAtMs: nowMs,
      };
      const maskPaths = ['content', 'privacy', 'media', 'imageUrl', 'updatedAtMs'];

      if (typeof body.isPinned === 'boolean') {
        patchData.isPinned = body.isPinned;
        patchData.pinnedAtMs = body.isPinned ? nowMs : null;
        maskPaths.push('isPinned', 'pinnedAtMs');
      }
      if (typeof body.isFeatured === 'boolean') {
        patchData.isFeatured = body.isFeatured;
        maskPaths.push('isFeatured');
      }

      await firestoreSetDoc(
        `posts/${encodeURIComponent(postId)}`,
        patchData,
        dbToken,
        maskPaths
      );

      if (body.media !== undefined && prevMedia.length > 0) {
        const nextIds = new Set(nextMedia.map((m: any) => String(m.id)));
        const removedItems = prevMedia.filter((m: any) => !nextIds.has(String(m?.id)));
        if (removedItems.length > 0) {
          await cleanupRemovedPostMedia(removedItems, [user.uid, authorId], dbToken);
        }
      }

      logServerEvent('post_updated', { requestId, postId, uid: user.uid, authorId });
      return createJsonResponse(200, { requestId, ok: true, postId, updatedAtMs: nowMs });
    }

    if (method === 'DELETE') {
      const postId =
        typeof body.postId === 'string'
          ? body.postId.trim()
          : typeof req.query?.postId === 'string'
            ? req.query.postId.trim()
            : '';
      if (!postId || postId.includes('/')) {
        return createJsonResponse(400, { requestId, error: 'INVALID_POST_ID' });
      }

      const existing = await firestoreGetDoc(`posts/${encodeURIComponent(postId)}`, dbToken);
      if (!existing.exists || !existing.data) {
        return createJsonResponse(404, { requestId, error: 'POST_NOT_FOUND' });
      }
      const authorId = String(existing.data.authorId || '');
      const operator = await getProfileOperatorPermission({
        actorUid: user.uid,
        targetProfileId: authorId,
        dbToken,
      });
      if (!operator.authorized) {
        return createJsonResponse(403, {
          requestId,
          error: 'FORBIDDEN_NOT_AUTHOR',
          message: 'Bạn không có quyền xóa bài viết của người khác.',
        });
      }

      await firestoreDeleteDoc(`posts/${encodeURIComponent(postId)}`, dbToken);
      const mediaItems = Array.isArray(existing.data.media) ? existing.data.media : [];
      await cleanupRemovedPostMedia(mediaItems, [user.uid, authorId], dbToken);

      logServerEvent('post_deleted', { requestId, postId, uid: user.uid, authorId });
      return createJsonResponse(200, { requestId, ok: true, postId });
    }

    return createJsonResponse(405, { requestId, error: 'METHOD_NOT_ALLOWED' });
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, {
        requestId,
        error: err.message,
        message: 'Vui lòng đăng nhập để thực hiện thao tác bài viết.',
      });
    }
    logServerError('posts_handler_error', err, { requestId, method });
    return createJsonResponse(500, {
      requestId,
      error: 'POSTS_SERVER_ERROR',
      message: err?.message || 'Lỗi máy chủ khi xử lý bài viết.',
    });
  }
}
