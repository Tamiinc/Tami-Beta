import { AccessToken } from 'livekit-server-sdk';
import {
  assertActiveAccountServer,
  resolveFirestoreBearerToken,
  TokenAuthError as FirebaseTokenAuthError,
  verifyFirebaseIdToken as verifySharedFirebaseIdToken,
} from './firebaseServer.js';

const FIREBASE_PROJECT_ID = 'tami-chat';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_ROOM_RE = /^[a-zA-Z0-9._-]{1,128}$/;
const ACTIVE_CALL_STATUSES = new Set([
  'initiating',
  'ringing',
  'accepted',
  'unavailable',
  'connecting',
  'connected',
  'reconnecting',
]);
const RINGING_MAX_AGE_MS = 125_000;

async function verifyCallParticipation(
  callId: string,
  roomName: string,
  uid: string,
  idToken: string
): Promise<{ ok: true; verifiedRoomName: string } | { ok: false; reason: 'FORBIDDEN' | 'CALL_ENDED' }> {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/active_calls/${encodeURIComponent(
    callId
  )}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (!res.ok) {
    return { ok: false, reason: 'FORBIDDEN' };
  }

  const doc = (await res.json()) as any;
  const fields = doc?.fields;
  if (!fields) return { ok: false, reason: 'FORBIDDEN' };

  const docStatus = fields.status?.stringValue;
  if (!docStatus || !ACTIVE_CALL_STATUSES.has(docStatus)) {
    return { ok: false, reason: 'CALL_ENDED' };
  }

  // Reject stale un-answered ringing sessions older than 2 minutes
  const createdRaw = fields.createdAtMs?.integerValue ?? fields.createdAtMs?.doubleValue;
  const createdAtMs =
    typeof createdRaw === 'string' || typeof createdRaw === 'number' ? Number(createdRaw) : NaN;
  if (
    (docStatus === 'initiating' || docStatus === 'ringing' || docStatus === 'unavailable') &&
    Number.isFinite(createdAtMs) &&
    Date.now() - createdAtMs > RINGING_MAX_AGE_MS
  ) {
    return { ok: false, reason: 'CALL_ENDED' };
  }

  // Fail closed: Firestore call doc MUST have an exact matching roomName
  const docRoom = fields.roomName?.stringValue;
  if (!docRoom || docRoom !== roomName) {
    return { ok: false, reason: 'FORBIDDEN' };
  }

  const callerId = fields.callerId?.stringValue;
  const calleeId = fields.calleeId?.stringValue;
  const participantValues: string[] =
    fields.participantIds?.arrayValue?.values?.map((v: any) => v.stringValue).filter(Boolean) || [];

  const isMember = callerId === uid || calleeId === uid || participantValues.includes(uid);
  return isMember ? { ok: true, verifiedRoomName: docRoom } : { ok: false, reason: 'FORBIDDEN' };
}

const NO_STORE_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
};

export interface ServerFunctionRequest {
  httpMethod: string;
  headers: Record<string, string | string[] | undefined>;
  body?: string | null;
  bodyObj?: unknown;
  query?: Record<string, string | string[] | undefined>;
  clientIp?: string | null;
}

export interface ServerFunctionResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(direct)) return direct[0];
  return direct;
}

export async function handleLiveKitTokenRequest(
  event: ServerFunctionRequest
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
    return {
      statusCode: 405,
      headers: NO_STORE_HEADERS,
      body: JSON.stringify({ error: 'METHOD_NOT_ALLOWED' }),
    };
  }

  try {
    const authHeader = getHeader(event.headers, 'authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return {
        statusCode: 401,
        headers: NO_STORE_HEADERS,
        body: JSON.stringify({ error: 'MISSING_AUTH_TOKEN' }),
      };
    }

    const idToken = authHeader.slice('Bearer '.length).trim();
    const verifiedUser = await verifySharedFirebaseIdToken(idToken);
    const dbToken = await resolveFirestoreBearerToken(idToken);
    await assertActiveAccountServer(verifiedUser.uid, dbToken, verifiedUser);

    let parsedBody: Record<string, unknown>;
    try {
      parsedBody = event.body ? (JSON.parse(event.body) as Record<string, unknown>) : {};
    } catch {
      return {
        statusCode: 400,
        headers: NO_STORE_HEADERS,
        body: JSON.stringify({ error: 'INVALID_REQUEST_BODY' }),
      };
    }

    const { callId, roomName, participantName } = parsedBody;

    if (
      typeof callId !== 'string' ||
      !SAFE_ID_RE.test(callId) ||
      typeof roomName !== 'string' ||
      !SAFE_ROOM_RE.test(roomName)
    ) {
      return {
        statusCode: 400,
        headers: NO_STORE_HEADERS,
        body: JSON.stringify({ error: 'INVALID_CALL_OR_ROOM' }),
      };
    }

    const check = await verifyCallParticipation(callId, roomName, verifiedUser.uid, idToken);
    if (!check.ok) {
      return {
        statusCode: check.reason === 'CALL_ENDED' ? 410 : 403,
        headers: NO_STORE_HEADERS,
        body: JSON.stringify({
          error: check.reason === 'CALL_ENDED' ? 'CALL_ALREADY_ENDED' : 'FORBIDDEN_ROOM_ACCESS',
        }),
      };
    }

    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const wsUrl = process.env.LIVEKIT_URL;

    if (!apiKey || !apiSecret || !wsUrl) {
      return {
        statusCode: 503,
        headers: NO_STORE_HEADERS,
        body: JSON.stringify({
          error: 'LIVEKIT_NOT_CONFIGURED',
          message: 'Máy chủ chưa cấu hình kết nối cuộc gọi LiveKit.',
        }),
      };
    }

    const displayName =
      typeof participantName === 'string' && participantName.trim()
        ? participantName.trim().slice(0, 80)
        : verifiedUser.name || verifiedUser.uid;

    const at = new AccessToken(apiKey, apiSecret, {
      identity: verifiedUser.uid,
      name: displayName,
      ttl: '30m',
    });

    at.addGrant({
      roomJoin: true,
      room: check.verifiedRoomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    const token = await at.toJwt();
    return {
      statusCode: 200,
      headers: NO_STORE_HEADERS,
      body: JSON.stringify({ token, wsUrl, identity: verifiedUser.uid }),
    };
  } catch (err: unknown) {
    if (err instanceof FirebaseTokenAuthError) {
      return {
        statusCode: err.status,
        headers: NO_STORE_HEADERS,
        body: JSON.stringify({ error: err.message || 'UNAUTHORIZED' }),
      };
    }

    return {
      statusCode: 500,
      headers: NO_STORE_HEADERS,
      body: JSON.stringify({ error: 'SERVER_ERROR' }),
    };
  }
}
