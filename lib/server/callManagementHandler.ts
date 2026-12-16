import {
  assertActiveAccountServer,
  createJsonResponse,
  createRequestId,
  firestoreCreateDoc,
  firestoreGetDoc,
  firestoreSetDoc,
  FirestoreRestError,
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
} from './firebaseServer.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import {
  checkCallRateLimit,
  emitCallEventToUser,
  getServerCallSession,
  isUserSocketOnline,
  registerServerCallSession,
  type ServerCallRecord,
} from './callSignalingServer.js';
import {
  getWebPushPublicKey,
  removeUserPushSubscription,
  resolveIceConfigForUser,
  saveUserPushSubscription,
  sendIncomingCallPushNotifications,
} from './turnAndPushService.js';

const SAFE_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const PRESENCE_STALE_MS = 65_000;
const CALL_INVITE_MAX_AGE_MS = 125_000;
const TERMINAL_CALL_STATUSES = new Set(['ended', 'rejected', 'missed', 'busy', 'failed']);

function parseBody(raw: unknown, bodyObj?: unknown): Record<string, unknown> {
  if (bodyObj && typeof bodyObj === 'object' && !Buffer.isBuffer(bodyObj)) {
    return bodyObj as Record<string, unknown>;
  }
  if (!raw) return {};
  if (typeof raw === 'string') {
    return JSON.parse(raw || '{}') as Record<string, unknown>;
  }
  if (typeof raw === 'object') {
    return raw as Record<string, unknown>;
  }
  return {};
}

export async function handleCallManagementRequest(
  event: ServerFunctionRequest & {
    bodyObj?: unknown;
    query?: Record<string, string | string[] | undefined>;
    action: 'create' | 'status' | 'state' | 'ice-config' | 'push-config' | 'push-subscribe' | 'push-unsubscribe';
  }
): Promise<ServerFunctionResponse> {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
      body: '',
    };
  }

  const requestId = createRequestId();

  // Public read of VAPID public key (never exposes private key)
  if (event.action === 'push-config') {
    const pubKey = getWebPushPublicKey();
    return createJsonResponse(200, {
      ok: true,
      pushConfigured: Boolean(pubKey),
      vapidPublicKey: pubKey,
    });
  }

  try {
    const { user: caller, idToken } = await requireAuthenticatedCaller(event.headers);
    const dbToken = await resolveFirestoreBearerToken(idToken);
    await assertActiveAccountServer(caller.uid, dbToken, caller);

    let parsedBody: Record<string, unknown> = {};
    if (event.httpMethod === 'POST') {
      try {
        parsedBody = parseBody(event.body, event.bodyObj);
      } catch {
        return createJsonResponse(400, { error: 'INVALID_REQUEST_BODY', requestId });
      }
    }

    if (event.action === 'ice-config') {
      const callId =
        typeof parsedBody.callId === 'string'
          ? parsedBody.callId.trim()
          : typeof event.query?.callId === 'string'
            ? event.query.callId.trim()
            : '';

      if (callId) {
        const memCall = getServerCallSession(callId);
        if (memCall) {
          const isMember =
            memCall.callerId === caller.uid ||
            memCall.calleeId === caller.uid ||
            memCall.participantIds.includes(caller.uid);
          if (!isMember) {
            return createJsonResponse(403, { error: 'FORBIDDEN_CALL_ACCESS', requestId });
          }
          if (TERMINAL_CALL_STATUSES.has(memCall.status)) {
            return createJsonResponse(410, { error: 'CALL_ALREADY_ENDED', requestId });
          }
        } else {
          const snap = await firestoreGetDoc(`active_calls/${encodeURIComponent(callId)}`, dbToken);
          if (!snap.exists || !snap.data) {
            return createJsonResponse(404, { error: 'CALL_NOT_FOUND', requestId });
          }
          const d = snap.data;
          const pIds = Array.isArray(d.participantIds) ? d.participantIds : [];
          if (d.callerId !== caller.uid && d.calleeId !== caller.uid && !pIds.includes(caller.uid)) {
            return createJsonResponse(403, { error: 'FORBIDDEN_CALL_ACCESS', requestId });
          }
          if (TERMINAL_CALL_STATUSES.has(String(d.status || ''))) {
            return createJsonResponse(410, { error: 'CALL_ALREADY_ENDED', requestId });
          }
        }
      }

      const iceConfig = await resolveIceConfigForUser(caller.uid);
      return createJsonResponse(200, {
        ok: true,
        ...iceConfig,
      });
    }

    if (event.action === 'push-subscribe') {
      const sub = parsedBody.subscription as Record<string, any> | undefined;
      const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
      const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
      const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
      if (!endpoint || !p256dh || !auth || !endpoint.startsWith('https://')) {
        return createJsonResponse(400, { error: 'INVALID_PUSH_SUBSCRIPTION', requestId });
      }
      const saved = await saveUserPushSubscription({
        uid: caller.uid,
        subscription: {
          endpoint,
          expirationTime: typeof sub?.expirationTime === 'number' ? sub.expirationTime : null,
          keys: { p256dh, auth },
          platform: typeof parsedBody.platform === 'string' ? parsedBody.platform : 'web',
        },
        dbToken,
      });
      return createJsonResponse(200, { ok: true, docId: saved.docId });
    }

    if (event.action === 'push-unsubscribe') {
      const endpoint = typeof parsedBody.endpoint === 'string' ? parsedBody.endpoint.trim() : '';
      if (!endpoint) {
        return createJsonResponse(400, { error: 'INVALID_ENDPOINT', requestId });
      }
      await removeUserPushSubscription({ uid: caller.uid, endpoint, dbToken });
      return createJsonResponse(200, { ok: true });
    }

    if (event.action === 'status') {
      const callId =
        typeof parsedBody.callId === 'string'
          ? parsedBody.callId.trim()
          : typeof event.query?.callId === 'string'
            ? event.query.callId.trim()
            : '';
      if (!callId || !SAFE_UID_RE.test(callId)) {
        return createJsonResponse(400, { error: 'INVALID_CALL_ID', requestId });
      }

      const snap = await firestoreGetDoc(`active_calls/${encodeURIComponent(callId)}`, dbToken);
      const mem = getServerCallSession(callId);
      const d = snap.exists && snap.data ? snap.data : mem;
      if (!d) {
        return createJsonResponse(404, { error: 'CALL_NOT_FOUND', active: false, requestId });
      }
      const pIds = Array.isArray(d.participantIds) ? d.participantIds : [];
      if (d.callerId !== caller.uid && d.calleeId !== caller.uid && !pIds.includes(caller.uid)) {
        return createJsonResponse(403, { error: 'FORBIDDEN_CALL_ACCESS', active: false, requestId });
      }

      const status = String(d.status || 'ended');
      const createdAtMs = typeof d.createdAtMs === 'number' ? d.createdAtMs : 0;
      const expired =
        (status === 'initiating' || status === 'ringing' || status === 'unavailable') &&
        createdAtMs > 0 &&
        Date.now() - createdAtMs > CALL_INVITE_MAX_AGE_MS;

      const active = !TERMINAL_CALL_STATUSES.has(status) && !expired;
      return createJsonResponse(200, {
        ok: true,
        active,
        expired,
        call: {
          id: callId,
          ...d,
          status: expired ? 'missed' : status,
        },
      });
    }

    if (event.action === 'state') {
      const callId = typeof parsedBody.callId === 'string' ? parsedBody.callId.trim() : '';
      const nextStatus = typeof parsedBody.status === 'string' ? parsedBody.status.trim() : '';
      if (!callId || !SAFE_UID_RE.test(callId) || !nextStatus) {
        return createJsonResponse(400, { error: 'INVALID_STATE_PAYLOAD', requestId });
      }
      const snap = await firestoreGetDoc(`active_calls/${encodeURIComponent(callId)}`, dbToken);
      if (!snap.exists || !snap.data) {
        return createJsonResponse(404, { error: 'CALL_NOT_FOUND', requestId });
      }
      const d = snap.data;
      const pIds = Array.isArray(d.participantIds) ? d.participantIds : [];
      if (d.callerId !== caller.uid && d.calleeId !== caller.uid && !pIds.includes(caller.uid)) {
        return createJsonResponse(403, { error: 'FORBIDDEN_CALL_ACCESS', requestId });
      }

      const patch: Record<string, unknown> = { status: nextStatus };
      for (const field of [
        'deliveredAtMs',
        'ringingAtMs',
        'acceptedAtMs',
        'connectedAtMs',
        'endedAtMs',
        'durationSeconds',
        'failureReason',
      ]) {
        if (parsedBody[field] !== undefined) {
          patch[field] = parsedBody[field];
        }
      }
      await firestoreSetDoc(
        `active_calls/${encodeURIComponent(callId)}`,
        patch,
        dbToken,
        Object.keys(patch)
      );

      // Mirror REST state transitions over Socket.IO for connected devices
      const mem = getServerCallSession(callId);
      if (mem) {
        Object.assign(mem, patch);
      }
      const targetEvent =
        nextStatus === 'rejected'
          ? 'call:rejected'
          : nextStatus === 'missed'
            ? 'call:cancelled'
            : nextStatus === 'ended'
              ? 'call:ended'
              : nextStatus === 'connecting' || nextStatus === 'accepted'
                ? 'call:accepted'
                : 'call:state';

      const payload = { callId, ...patch, fromUid: caller.uid };
      emitCallEventToUser(String(d.callerId), targetEvent, payload);
      emitCallEventToUser(String(d.calleeId), targetEvent, payload);

      return createJsonResponse(200, { ok: true, callId, status: nextStatus });
    }

    // action === 'create'
    if (event.httpMethod !== 'POST') {
      return createJsonResponse(405, { error: 'METHOD_NOT_ALLOWED', requestId });
    }

    const rate = checkCallRateLimit(caller.uid);
    if (!rate.allowed) {
      return createJsonResponse(429, {
        error: 'CALL_RATE_LIMITED',
        message: `Bạn đang thao tác gọi quá nhanh. Vui lòng thử lại sau ${rate.retryAfterSec} giây.`,
        retryAfterSec: rate.retryAfterSec,
        requestId,
      });
    }

    const calleeId = typeof parsedBody.calleeId === 'string' ? parsedBody.calleeId.trim() : '';
    const isVideo = Boolean(parsedBody.isVideo);
    const isGroup = Boolean(parsedBody.isGroup);
    const rawConvId =
      typeof parsedBody.conversationId === 'string' ? parsedBody.conversationId.trim() : '';
    const cleanConvId = rawConvId && !rawConvId.startsWith('conv-') ? rawConvId : null;

    if (!calleeId || !SAFE_UID_RE.test(calleeId)) {
      return createJsonResponse(400, {
        error: 'INVALID_RECIPIENT',
        message: 'Tài khoản người nhận không hợp lệ hoặc không tồn tại.',
        requestId,
      });
    }
    if (!isGroup && calleeId === caller.uid) {
      return createJsonResponse(400, {
        error: 'SELF_CALL_NOT_ALLOWED',
        message: 'Không thể tự thực hiện cuộc gọi cho tài khoản của chính mình.',
        requestId,
      });
    }

    const [blockedByCallee, callerBlockedCallee, calleeUserSnap, calleePubSnap, presenceSnap] =
      await Promise.all([
        firestoreGetDoc(`blocks/${encodeURIComponent(`${calleeId}_${caller.uid}`)}`, dbToken).catch(
          () => ({ exists: false, data: null })
        ),
        firestoreGetDoc(`blocks/${encodeURIComponent(`${caller.uid}_${calleeId}`)}`, dbToken).catch(
          () => ({ exists: false, data: null })
        ),
        firestoreGetDoc(`users/${encodeURIComponent(calleeId)}`, dbToken).catch(() => ({
          exists: false,
          data: null,
        })),
        firestoreGetDoc(`public_profiles/${encodeURIComponent(calleeId)}`, dbToken).catch(() => ({
          exists: false,
          data: null,
        })),
        firestoreGetDoc(`presence/${encodeURIComponent(calleeId)}`, dbToken).catch(() => ({
          exists: false,
          data: null,
        })),
      ]);

    const calleeAccountStatus = String(
      calleeUserSnap.data?.account_status || calleePubSnap.data?.account_status || 'active'
    );
    if (!isGroup && calleeAccountStatus !== 'active') {
      return createJsonResponse(409, {
        error: 'ACCOUNT_UNAVAILABLE',
        message:
          'Tài khoản người nhận đang bị vô hiệu hóa hoặc không còn hoạt động, không thể thực hiện cuộc gọi.',
        requestId,
      });
    }

    if (!isGroup && (blockedByCallee.exists || callerBlockedCallee.exists)) {
      return createJsonResponse(403, {
        error: 'CALL_BLOCKED',
        message: 'Không thể thực hiện cuộc gọi do cài đặt chặn giữa hai tài khoản.',
        requestId,
      });
    }

    const rawParticipants = Array.isArray(parsedBody.participantIds)
      ? parsedBody.participantIds.filter((id): id is string => typeof id === 'string' && SAFE_UID_RE.test(id))
      : [];
    const participantIds = Array.from(new Set([caller.uid, calleeId, ...rawParticipants]));

    const socketOnline = !isGroup && isUserSocketOnline(calleeId);
    const pData = presenceSnap.exists && presenceSnap.data ? presenceSnap.data : null;
    const lastSeen = typeof pData?.lastSeen === 'number' ? pData.lastSeen : null;
    const isFresh = lastSeen !== null && Date.now() - lastSeen < PRESENCE_STALE_MS;
    const firestoreOnline = Boolean(pData?.isOnline) && isFresh;
    const inCall = (firestoreOnline || socketOnline) && Boolean(pData?.inCall);

    const initialStatus: ServerCallRecord['status'] = isGroup
      ? 'ringing'
      : inCall
        ? 'busy'
        : 'ringing';

    const livekitConfigured = Boolean(
      process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET
    );
    const iceProbe = await resolveIceConfigForUser(caller.uid);
    const signalingMode: 'webrtc' | 'livekit' =
      (isGroup && livekitConfigured) || (!iceProbe.turnConfigured && livekitConfigured)
        ? 'livekit'
        : 'webrtc';

    const nowMs = Date.now();
    const roomName = `tami-${cleanConvId ? cleanConvId.slice(0, 10) : 'call'}-${nowMs}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;

    const callerName = String(
      parsedBody.callerName || caller.name || 'Thành viên Tami'
    ).slice(0, 100);
    const callerAvatar =
      typeof parsedBody.callerAvatar === 'string' && parsedBody.callerAvatar.trim()
        ? parsedBody.callerAvatar.trim()
        : null;
    const calleeName = String(parsedBody.calleeName || calleePubSnap.data?.name || 'Thành viên Tami').slice(
      0,
      100
    );
    const calleeAvatar =
      typeof parsedBody.calleeAvatar === 'string' && parsedBody.calleeAvatar.trim()
        ? parsedBody.calleeAvatar.trim()
        : typeof calleePubSnap.data?.avatarUrl === 'string'
          ? calleePubSnap.data.avatarUrl
          : null;

    const docPayload: Record<string, unknown> = {
      roomName,
      conversationId: cleanConvId,
      callerId: caller.uid,
      callerName,
      callerAvatar,
      calleeId,
      calleeName,
      calleeAvatar,
      participantIds,
      isGroup,
      isVideo,
      status: initialStatus,
      signalingMode,
      createdAtMs: nowMs,
      ...(initialStatus === 'ringing' ? { ringingAtMs: nowMs } : {}),
    };

    const createdDoc = await firestoreCreateDoc('active_calls', docPayload, dbToken);
    const callSession: ServerCallRecord = {
      id: createdDoc.id,
      roomName,
      conversationId: cleanConvId,
      callerId: caller.uid,
      callerName,
      callerAvatar,
      calleeId,
      calleeName,
      calleeAvatar,
      participantIds,
      isGroup,
      isVideo,
      status: initialStatus,
      signalingMode,
      createdAtMs: nowMs,
      ...(initialStatus === 'ringing' ? { ringingAtMs: nowMs } : {}),
    };

    registerServerCallSession(callSession);

    // Emit instant incoming call via Socket.IO to all target users except caller
    let emittedViaSocket = false;
    if (initialStatus !== 'busy') {
      for (const targetUid of participantIds) {
        if (targetUid === caller.uid) continue;
        if (emitCallEventToUser(targetUid, 'call:incoming', callSession)) {
          emittedViaSocket = true;
        }
      }

      // Send Web Push when recipient has no open WebSocket (background/offline/locked screen)
      if (!emittedViaSocket || !isGroup) {
        void sendIncomingCallPushNotifications({
          calleeId,
          callId: callSession.id,
          callerId: caller.uid,
          callerName,
          callerAvatar: callerAvatar || undefined,
          isVideo,
          dbToken,
        }).catch(() => {});
      }
    }

    const iceConfig = iceProbe;

    logServerEvent('call_created_authoritative', {
      callId: callSession.id,
      callerId: caller.uid,
      calleeId,
      isVideo,
      isGroup,
      initialStatus,
      signalingMode,
      emittedViaSocket,
      turnConfigured: iceConfig.turnConfigured,
    });

    return createJsonResponse(200, {
      ok: true,
      call: callSession,
      emittedViaSocket,
      iceConfig,
    });
  } catch (err: unknown) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, { error: err.message, requestId });
    }
    if (err instanceof FirestoreRestError) {
      const code =
        err.httpStatus === 403
          ? 'PERMISSION_DENIED'
          : err.httpStatus === 408 || err.httpStatus === 504
            ? 'DEADLINE_EXCEEDED'
            : 'FIRESTORE_UNAVAILABLE';
      logServerError('call_management_firestore_error', err, {
        requestId,
        httpStatus: err.httpStatus,
        dbStatus: err.dbStatus,
      });
      return createJsonResponse(err.httpStatus >= 400 ? err.httpStatus : 500, {
        error: code,
        message: err.dbMessage || err.message,
        requestId,
      });
    }
    logServerError('call_management_error', err, { requestId });
    return createJsonResponse(500, { error: 'SERVER_ERROR', requestId });
  }
}
