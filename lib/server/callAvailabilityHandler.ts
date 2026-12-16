import {
  assertActiveAccountServer,
  createJsonResponse,
  createRequestId,
  firestoreGetDoc,
  logServerError,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
} from './firebaseServer.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';

import { isUserSocketOnline } from './callSignalingServer.js';

const SAFE_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const PRESENCE_STALE_MS = 65_000;

export type ServerCallAvailability = 'online' | 'busy' | 'unavailable';

function parseBody(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    return JSON.parse(raw || '{}') as Record<string, unknown>;
  }
  if (typeof raw === 'object') {
    return raw as Record<string, unknown>;
  }
  return {};
}

/**
 * Authoritative server-side availability lookup for 1-1 calls.
 * Checks caller authentication, mutual blocks, Socket.IO active socket, and fresh Firestore heartbeat (`presence/{calleeId}`).
 * Never infers `unavailable` merely because a recipient has not answered yet.
 */
export async function handleCallAvailabilityRequest(
  event: ServerFunctionRequest & { bodyObj?: unknown }
): Promise<ServerFunctionResponse> {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
      body: '',
    };
  }

  if (event.httpMethod !== 'POST') {
    return createJsonResponse(405, { error: 'METHOD_NOT_ALLOWED' });
  }

  const requestId = createRequestId();

  try {
    const { user: caller, idToken } = await requireAuthenticatedCaller(event.headers);
    const dbToken = await resolveFirestoreBearerToken(idToken);
    await assertActiveAccountServer(caller.uid, dbToken, caller);

    let parsedBody: Record<string, unknown>;
    try {
      parsedBody =
        event.bodyObj && typeof event.bodyObj === 'object'
          ? (event.bodyObj as Record<string, unknown>)
          : parseBody(event.body);
    } catch {
      return createJsonResponse(400, { error: 'INVALID_REQUEST_BODY', requestId });
    }

    const calleeId = typeof parsedBody.calleeId === 'string' ? parsedBody.calleeId.trim() : '';
    if (!calleeId || !SAFE_UID_RE.test(calleeId)) {
      return createJsonResponse(400, { error: 'INVALID_CALLEE_ID', requestId });
    }
    if (calleeId === caller.uid) {
      return createJsonResponse(400, { error: 'SELF_CALL_NOT_ALLOWED', requestId });
    }

    // Check mutual block and target account lifecycle status first
    const [blockedByCallee, callerBlockedCallee, calleeProfileSnap, calleeUserSnap] = await Promise.all([
      firestoreGetDoc(`blocks/${encodeURIComponent(`${calleeId}_${caller.uid}`)}`, dbToken).catch(
        () => ({ exists: false, data: null })
      ),
      firestoreGetDoc(`blocks/${encodeURIComponent(`${caller.uid}_${calleeId}`)}`, dbToken).catch(
        () => ({ exists: false, data: null })
      ),
      firestoreGetDoc(`public_profiles/${encodeURIComponent(calleeId)}`, dbToken).catch(
        () => ({ exists: false, data: null })
      ),
      firestoreGetDoc(`users/${encodeURIComponent(calleeId)}`, dbToken).catch(
        () => ({ exists: false, data: null })
      ),
    ]);

    const calleeAccountStatus = String(
      calleeUserSnap.data?.account_status || calleeProfileSnap.data?.account_status || 'active'
    );
    if (calleeAccountStatus !== 'active') {
      return createJsonResponse(200, {
        ok: true,
        availability: 'unavailable' as ServerCallAvailability,
        reason: 'account_unavailable',
        isOnline: false,
        inCall: false,
        checkedAtMs: Date.now(),
        source: 'server_presence',
      });
    }

    if (blockedByCallee.exists || callerBlockedCallee.exists) {
      return createJsonResponse(200, {
        ok: true,
        availability: 'unavailable' as ServerCallAvailability,
        reason: 'blocked',
        isOnline: false,
        inCall: false,
        checkedAtMs: Date.now(),
        source: 'server_presence',
      });
    }

    const socketOnline = isUserSocketOnline(calleeId);
    const presenceSnap = await firestoreGetDoc(
      `presence/${encodeURIComponent(calleeId)}`,
      dbToken
    ).catch(() => ({ exists: false, data: null }));

    const data = (presenceSnap.exists && presenceSnap.data ? presenceSnap.data : {}) as Record<
      string,
      unknown
    >;
    const lastSeen = typeof data.lastSeen === 'number' ? data.lastSeen : null;
    const isFresh = lastSeen !== null && Date.now() - lastSeen < PRESENCE_STALE_MS;
    const isOnline = socketOnline || (Boolean(data.isOnline) && isFresh);
    const inCall = isOnline ? Boolean(data.inCall) : false;

    const availability: ServerCallAvailability = !isOnline
      ? 'unavailable'
      : inCall
        ? 'busy'
        : 'online';

    return createJsonResponse(200, {
      ok: true,
      availability,
      reason: !isOnline
        ? !presenceSnap.exists
          ? 'presence_missing'
          : 'offline_or_stale'
        : inCall
          ? 'in_call'
          : socketOnline
            ? 'socket_online'
            : 'reachable',
      isOnline,
      inCall,
      socketOnline,
      checkedAtMs: Date.now(),
      source: 'server_presence',
    });
  } catch (err: unknown) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, { error: err.message, requestId });
    }
    logServerError('call_availability_failed', err, { requestId });
    return createJsonResponse(500, { error: 'SERVER_ERROR', requestId });
  }
}
