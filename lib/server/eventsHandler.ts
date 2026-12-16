import crypto from 'crypto';
import {
  assertActiveAccountServer,
  createJsonResponse,
  createRequestId,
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
  checkViewerRelationship,
  getProfileOperatorPermission,
  sanitizeSafeHttpUrl,
} from './profileAuthHelper.js';

const ALLOWED_EVENT_VISIBILITY = new Set(['public', 'followers']);
const ALLOWED_EVENT_STATUS = new Set(['active', 'cancelled']);

function parseBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') return JSON.parse(raw || '{}');
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

function canViewEvent(
  data: Record<string, any>,
  isOperator: boolean,
  isFollower: boolean
): boolean {
  if (isOperator) return true;
  if (String(data.status || 'active') !== 'active') return false;
  const vis = String(data.visibility || 'public');
  if (vis === 'public') return true;
  if (vis === 'followers') return isFollower;
  return false;
}

function formatEventOutput(id: string, data: Record<string, any>) {
  return {
    id,
    authorId: String(data.authorId || ''),
    authorName: String(data.authorName || 'Thành viên Tami Chat'),
    authorUsername: String(data.authorUsername || 'member'),
    authorAvatar: typeof data.authorAvatar === 'string' ? data.authorAvatar : undefined,
    title: String(data.title || ''),
    description: String(data.description || ''),
    startAtMs: Number(data.startAtMs || Date.now()),
    endAtMs: typeof data.endAtMs === 'number' ? data.endAtMs : undefined,
    location: typeof data.location === 'string' && data.location ? data.location : undefined,
    onlineUrl: typeof data.onlineUrl === 'string' && data.onlineUrl ? data.onlineUrl : undefined,
    coverUrl: typeof data.coverUrl === 'string' && data.coverUrl ? data.coverUrl : undefined,
    visibility: data.visibility === 'followers' ? 'followers' : 'public',
    attendeeIds: Array.isArray(data.attendeeIds) ? data.attendeeIds.map(String) : [],
    interestedIds: Array.isArray(data.interestedIds) ? data.interestedIds.map(String) : [],
    isFeatured: Boolean(data.isFeatured),
    status: data.status === 'cancelled' ? 'cancelled' : 'active',
    createdAtMs: Number(data.createdAtMs || Date.now()),
    updatedAtMs: Number(data.updatedAtMs || data.createdAtMs || Date.now()),
  };
}

export async function handleEventsRequest(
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
      const authorId = typeof req.query?.authorId === 'string' ? req.query.authorId.trim() : '';

      if (!authorId || authorId.includes('/')) {
        return createJsonResponse(400, {
          requestId,
          error: 'MISSING_AUTHOR_ID',
          message: 'Thiếu mã tài khoản để tải sự kiện.',
        });
      }

      const authorProf = await firestoreGetDoc(
        `public_profiles/${encodeURIComponent(authorId)}`,
        dbToken
      ).catch(() => ({ exists: false, data: null }));
      if (authorProf.exists && String(authorProf.data?.account_status || 'active') !== 'active') {
        return createJsonResponse(200, { requestId, events: [] });
      }

      const operator = viewerUid
        ? await getProfileOperatorPermission({ actorUid: viewerUid, targetProfileId: authorId, dbToken })
        : { authorized: false, role: null, profileData: null };
      const rel = await checkViewerRelationship({ viewerUid, authorId, dbToken });

      let rows: Array<{ id: string; data: Record<string, any> }> = [];
      if (serviceToken || operator.authorized) {
        rows = await firestoreRunQuery(
          {
            from: [{ collectionId: 'events' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'authorId' },
                op: 'EQUAL',
                value: { stringValue: authorId },
              },
            },
            limit: 40,
          },
          dbToken
        ).catch(() => []);
      } else {
        const makeVisQuery = (vis: string) =>
          firestoreRunQuery(
            {
              from: [{ collectionId: 'events' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    {
                      fieldFilter: {
                        field: { fieldPath: 'authorId' },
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
                  ],
                },
              },
              limit: 30,
            },
            dbToken
          ).catch(() => []);

        const parts = await Promise.all([
          makeVisQuery('public'),
          rel.isFollower ? makeVisQuery('followers') : Promise.resolve([]),
        ]);
        rows = parts.flat();
      }

      const map = new Map<string, ReturnType<typeof formatEventOutput>>();
      for (const row of rows) {
        if (!canViewEvent(row.data, operator.authorized, rel.isFollower)) continue;
        map.set(row.id, formatEventOutput(row.id, row.data));
      }

      const events = Array.from(map.values()).sort((a, b) => a.startAtMs - b.startAtMs);
      return createJsonResponse(200, { requestId, events });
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
          message: 'Bạn không có quyền tạo sự kiện cho hồ sơ này.',
        });
      }

      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';
      if (!title) {
        return createJsonResponse(400, {
          requestId,
          error: 'MISSING_EVENT_TITLE',
          message: 'Vui lòng nhập tiêu đề sự kiện.',
        });
      }

      const description =
        typeof body.description === 'string' ? body.description.trim().slice(0, 4000) : '';
      const startAtMs = Number(body.startAtMs);
      if (!Number.isFinite(startAtMs) || startAtMs <= 0) {
        return createJsonResponse(400, {
          requestId,
          error: 'INVALID_EVENT_TIME',
          message: 'Thời gian bắt đầu sự kiện không hợp lệ.',
        });
      }
      const endAtMs =
        typeof body.endAtMs === 'number' && Number.isFinite(body.endAtMs) && body.endAtMs > startAtMs
          ? body.endAtMs
          : null;
      const location =
        typeof body.location === 'string' && body.location.trim()
          ? body.location.trim().slice(0, 240)
          : null;
      const onlineUrl = sanitizeSafeHttpUrl(body.onlineUrl) || null;
      const coverUrl = sanitizeSafeHttpUrl(body.coverUrl) || null;
      const visibility = ALLOWED_EVENT_VISIBILITY.has(body.visibility) ? body.visibility : 'public';

      const targetDoc =
        operator.profileData ||
        (await firestoreGetDoc(`users/${encodeURIComponent(requestedAuthorId)}`, dbToken).catch(
          () => ({ data: null })
        )).data;
      const nowMs = Date.now();
      const eventId = `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;

      const record: Record<string, unknown> = {
        authorId: requestedAuthorId,
        authorName: String(
          targetDoc?.name || targetDoc?.displayName || user.name || 'Thành viên Tami Chat'
        ).slice(0, 100),
        authorUsername: String(targetDoc?.username || requestedAuthorId.slice(0, 10)).slice(0, 60),
        authorAvatar: typeof targetDoc?.avatarUrl === 'string' ? targetDoc.avatarUrl : null,
        title,
        description,
        startAtMs,
        endAtMs,
        location,
        onlineUrl,
        coverUrl,
        visibility,
        attendeeIds: [user.uid],
        interestedIds: [],
        isFeatured: Boolean(body.isFeatured),
        status: 'active',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };

      await firestoreCreateDoc('events', record, dbToken, eventId);
      logServerEvent('event_created', { requestId, eventId, authorId: requestedAuthorId });
      return createJsonResponse(201, { requestId, event: formatEventOutput(eventId, record) });
    }

    if (method === 'PATCH') {
      const eventId = typeof body.eventId === 'string' ? body.eventId.trim() : '';
      if (!eventId || eventId.includes('/')) {
        return createJsonResponse(400, { requestId, error: 'INVALID_EVENT_ID' });
      }
      const existing = await firestoreGetDoc(`events/${encodeURIComponent(eventId)}`, dbToken);
      if (!existing.exists || !existing.data) {
        return createJsonResponse(404, { requestId, error: 'EVENT_NOT_FOUND' });
      }

      const authorId = String(existing.data.authorId || '');

      if (body.action === 'rsvp') {
        const rel = await checkViewerRelationship({ viewerUid: user.uid, authorId, dbToken });
        const operator = await getProfileOperatorPermission({
          actorUid: user.uid,
          targetProfileId: authorId,
          dbToken,
        });
        if (!canViewEvent(existing.data, operator.authorized, rel.isFollower)) {
          return createJsonResponse(403, { requestId, error: 'FORBIDDEN_EVENT_ACCESS' });
        }
        const rsvpStatus = String(body.rsvpStatus || 'going');
        const nextAttendees = new Set<string>(
          Array.isArray(existing.data.attendeeIds) ? existing.data.attendeeIds.map(String) : []
        );
        const nextInterested = new Set<string>(
          Array.isArray(existing.data.interestedIds) ? existing.data.interestedIds.map(String) : []
        );
        nextAttendees.delete(user.uid);
        nextInterested.delete(user.uid);
        if (rsvpStatus === 'going') nextAttendees.add(user.uid);
        else if (rsvpStatus === 'interested') nextInterested.add(user.uid);

        const nowMs = Date.now();
        await firestoreSetDoc(
          `events/${encodeURIComponent(eventId)}`,
          {
            attendeeIds: Array.from(nextAttendees),
            interestedIds: Array.from(nextInterested),
            updatedAtMs: nowMs,
          },
          dbToken,
          ['attendeeIds', 'interestedIds', 'updatedAtMs']
        );

        return createJsonResponse(200, {
          requestId,
          event: formatEventOutput(eventId, {
            ...existing.data,
            attendeeIds: Array.from(nextAttendees),
            interestedIds: Array.from(nextInterested),
            updatedAtMs: nowMs,
          }),
        });
      }

      const operator = await getProfileOperatorPermission({
        actorUid: user.uid,
        targetProfileId: authorId,
        dbToken,
      });
      if (!operator.authorized) {
        return createJsonResponse(403, {
          requestId,
          error: 'FORBIDDEN_NOT_AUTHOR',
          message: 'Bạn không có quyền chỉnh sửa sự kiện này.',
        });
      }

      const title =
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim().slice(0, 160)
          : String(existing.data.title || '');
      const description =
        typeof body.description === 'string'
          ? body.description.trim().slice(0, 4000)
          : String(existing.data.description || '');
      const startAtMs =
        typeof body.startAtMs === 'number' && Number.isFinite(body.startAtMs)
          ? body.startAtMs
          : Number(existing.data.startAtMs || Date.now());
      const endAtMs =
        body.endAtMs === null
          ? null
          : typeof body.endAtMs === 'number' && Number.isFinite(body.endAtMs)
            ? body.endAtMs
            : existing.data.endAtMs ?? null;
      const location =
        body.location === null
          ? null
          : typeof body.location === 'string'
            ? body.location.trim().slice(0, 240) || null
            : existing.data.location ?? null;
      const onlineUrl =
        body.onlineUrl === null
          ? null
          : body.onlineUrl !== undefined
            ? sanitizeSafeHttpUrl(body.onlineUrl) || null
            : existing.data.onlineUrl ?? null;
      const coverUrl =
        body.coverUrl === null
          ? null
          : body.coverUrl !== undefined
            ? sanitizeSafeHttpUrl(body.coverUrl) || null
            : existing.data.coverUrl ?? null;
      const visibility = ALLOWED_EVENT_VISIBILITY.has(body.visibility)
        ? body.visibility
        : existing.data.visibility || 'public';
      const status = ALLOWED_EVENT_STATUS.has(body.status)
        ? body.status
        : existing.data.status || 'active';
      const isFeatured =
        typeof body.isFeatured === 'boolean' ? body.isFeatured : Boolean(existing.data.isFeatured);
      const nowMs = Date.now();

      await firestoreSetDoc(
        `events/${encodeURIComponent(eventId)}`,
        {
          title,
          description,
          startAtMs,
          endAtMs,
          location,
          onlineUrl,
          coverUrl,
          visibility,
          isFeatured,
          status,
          updatedAtMs: nowMs,
        },
        dbToken,
        [
          'title',
          'description',
          'startAtMs',
          'endAtMs',
          'location',
          'onlineUrl',
          'coverUrl',
          'visibility',
          'isFeatured',
          'status',
          'updatedAtMs',
        ]
      );

      return createJsonResponse(200, {
        requestId,
        event: formatEventOutput(eventId, {
          ...existing.data,
          title,
          description,
          startAtMs,
          endAtMs,
          location,
          onlineUrl,
          coverUrl,
          visibility,
          isFeatured,
          status,
          updatedAtMs: nowMs,
        }),
      });
    }

    if (method === 'DELETE') {
      const eventId =
        typeof body.eventId === 'string'
          ? body.eventId.trim()
          : typeof req.query?.eventId === 'string'
            ? req.query.eventId.trim()
            : '';
      if (!eventId || eventId.includes('/')) {
        return createJsonResponse(400, { requestId, error: 'INVALID_EVENT_ID' });
      }
      const existing = await firestoreGetDoc(`events/${encodeURIComponent(eventId)}`, dbToken);
      if (!existing.exists || !existing.data) {
        return createJsonResponse(404, { requestId, error: 'EVENT_NOT_FOUND' });
      }
      const authorId = String(existing.data.authorId || '');
      const operator = await getProfileOperatorPermission({
        actorUid: user.uid,
        targetProfileId: authorId,
        dbToken,
      });
      if (!operator.authorized) {
        return createJsonResponse(403, { requestId, error: 'FORBIDDEN_NOT_AUTHOR' });
      }
      await firestoreDeleteDoc(`events/${encodeURIComponent(eventId)}`, dbToken);
      return createJsonResponse(200, { requestId, ok: true, eventId });
    }

    return createJsonResponse(405, { requestId, error: 'METHOD_NOT_ALLOWED' });
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, {
        requestId,
        error: err.message,
        message: 'Vui lòng đăng nhập để thực hiện thao tác sự kiện.',
      });
    }
    logServerError('events_handler_error', err, { requestId, method });
    return createJsonResponse(500, {
      requestId,
      error: 'EVENTS_SERVER_ERROR',
      message: err?.message || 'Lỗi máy chủ khi xử lý sự kiện.',
    });
  }
}
