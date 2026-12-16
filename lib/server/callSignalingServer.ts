import type { Server as HttpServer } from 'http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import {
  assertActiveAccountServer,
  extractBearerToken,
  firestoreGetDoc,
  firestoreSetDoc,
  getOptionalServiceAccountToken,
  logServerError,
  logServerEvent,
  verifyFirebaseIdToken,
  type VerifiedFirebaseUser,
} from './firebaseServer.js';

export interface ServerCallRecord {
  id: string;
  roomName: string;
  conversationId?: string | null;
  callerId: string;
  callerName: string;
  callerAvatar?: string | null;
  calleeId: string;
  calleeName: string;
  calleeAvatar?: string | null;
  participantIds: string[];
  isGroup: boolean;
  isVideo: boolean;
  status: string;
  signalingMode: 'webrtc' | 'livekit';
  createdAtMs: number;
  deliveredAtMs?: number;
  ringingAtMs?: number;
  acceptedAtMs?: number;
  connectedAtMs?: number;
  endedAtMs?: number;
  durationSeconds?: number;
  failureReason?: string;
}

interface AuthedSocket extends Socket {
  data: {
    user: VerifiedFirebaseUser;
    idToken: string;
    deviceId?: string;
    activeCallIds: Set<string>;
  };
}

const TERMINAL_STATUSES = new Set(['ended', 'rejected', 'missed', 'busy', 'failed']);
const CALL_TTL_CLEANUP_MS = 10 * 60 * 1000;
const DISCONNECT_GRACE_MS = 12_000;

let ioInstance: SocketIOServer | null = null;
const userSockets = new Map<string, Set<string>>();
const deviceSockets = new Map<string, Set<string>>();
const serverCalls = new Map<string, ServerCallRecord>();
const disconnectGraceTimers = new Map<string, ReturnType<typeof setTimeout>>();

type DeviceLocationStreamHook = (params: {
  uid: string;
  deviceId: string;
  lat: number;
  lng: number;
  accuracy?: number;
  address?: string;
  source?: string;
  updatedAtMs: number;
}) => void;
let deviceLocationStreamHook: DeviceLocationStreamHook | null = null;

export function registerDeviceLocationStreamHook(hook: DeviceLocationStreamHook): void {
  deviceLocationStreamHook = hook;
}

export function isDeviceSocketOnline(deviceId: string): boolean {
  if (!deviceId) return false;
  const set = deviceSockets.get(deviceId);
  return Boolean(set && set.size > 0);
}

export function emitDeviceEventToUser(uid: string, event: string, payload: unknown): boolean {
  if (!ioInstance || !uid) return false;
  const online = isUserSocketOnline(uid);
  ioInstance.to(`user:${uid}`).emit(event, payload);
  return online;
}

export function emitEventToDevice(deviceId: string, event: string, payload: unknown): boolean {
  if (!ioInstance || !deviceId) return false;
  const online = isDeviceSocketOnline(deviceId);
  ioInstance.to(`device:${deviceId}`).emit(event, payload);
  return online;
}

export function emitSessionRevokedToUser(uid: string, revokedAtMs: number): void {
  if (!ioInstance || !uid) return;
  ioInstance.to(`user:${uid}`).emit('auth:session_revoked', {
    uid,
    revokedAtMs,
  });
}

export function emitAccountStatusChanged(payload: {
  targetUid: string;
  peerUids?: string[];
  accountStatus: string;
  deactivationReason?: string | null;
}): void {
  if (!ioInstance || !payload?.targetUid) return;
  ioInstance.to(`user:${payload.targetUid}`).emit('account:status_changed', payload);
  if (Array.isArray(payload.peerUids)) {
    for (const peerUid of payload.peerUids) {
      if (peerUid && peerUid !== payload.targetUid) {
        ioInstance.to(`user:${peerUid}`).emit('peer:account_status_changed', payload);
      }
    }
  }
}

// Sliding-window rate limit per caller UID: max 8 outgoing calls / 60 seconds
const callRateBuckets = new Map<string, number[]>();

export function checkCallRateLimit(callerId: string, nowMs = Date.now()): {
  allowed: boolean;
  retryAfterSec: number;
} {
  const windowMs = 60_000;
  const maxPerWindow = 8;
  const recent = (callRateBuckets.get(callerId) || []).filter((ts) => nowMs - ts < windowMs);
  if (recent.length >= maxPerWindow) {
    const oldest = recent[0] || nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    callRateBuckets.set(callerId, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(nowMs);
  callRateBuckets.set(callerId, recent);
  return { allowed: true, retryAfterSec: 0 };
}

export function isUserSocketOnline(uid: string): boolean {
  const set = userSockets.get(uid);
  return Boolean(set && set.size > 0);
}

export function registerServerCallSession(call: ServerCallRecord): void {
  serverCalls.set(call.id, { ...call });
  // Prune old completed calls from memory
  const cutoff = Date.now() - CALL_TTL_CLEANUP_MS;
  for (const [id, rec] of serverCalls.entries()) {
    if (TERMINAL_STATUSES.has(rec.status) && (rec.endedAtMs || rec.createdAtMs) < cutoff) {
      serverCalls.delete(id);
    }
  }
}

export function getServerCallSession(callId: string): ServerCallRecord | null {
  return serverCalls.get(callId) || null;
}

export function emitCallEventToUser(uid: string, event: string, payload: unknown): boolean {
  if (!ioInstance || !uid) return false;
  const online = isUserSocketOnline(uid);
  ioInstance.to(`user:${uid}`).emit(event, payload);
  return online;
}

async function resolveCallAndMembership(
  callId: string,
  uid: string,
  idToken?: string
): Promise<ServerCallRecord | null> {
  const cached = serverCalls.get(callId);
  if (cached) {
    const isMember =
      cached.callerId === uid ||
      cached.calleeId === uid ||
      cached.participantIds.includes(uid);
    return isMember ? cached : null;
  }

  const dbToken = (await getOptionalServiceAccountToken().catch(() => null)) || idToken || null;
  if (!dbToken) return null;

  try {
    const snap = await firestoreGetDoc(`active_calls/${encodeURIComponent(callId)}`, dbToken);
    if (!snap.exists || !snap.data) return null;
    const d = snap.data;
    const participantIds = Array.isArray(d.participantIds) ? d.participantIds : [];
    const callerId = String(d.callerId || '');
    const calleeId = String(d.calleeId || '');
    if (callerId !== uid && calleeId !== uid && !participantIds.includes(uid)) {
      return null;
    }
    const hydrated: ServerCallRecord = {
      id: callId,
      roomName: String(d.roomName || ''),
      conversationId: typeof d.conversationId === 'string' ? d.conversationId : null,
      callerId,
      callerName: String(d.callerName || ''),
      callerAvatar: typeof d.callerAvatar === 'string' ? d.callerAvatar : null,
      calleeId,
      calleeName: String(d.calleeName || ''),
      calleeAvatar: typeof d.calleeAvatar === 'string' ? d.calleeAvatar : null,
      participantIds,
      isGroup: Boolean(d.isGroup),
      isVideo: Boolean(d.isVideo),
      status: String(d.status || 'initiating'),
      signalingMode: d.signalingMode === 'livekit' ? 'livekit' : 'webrtc',
      createdAtMs: typeof d.createdAtMs === 'number' ? d.createdAtMs : Date.now(),
      deliveredAtMs: typeof d.deliveredAtMs === 'number' ? d.deliveredAtMs : undefined,
      ringingAtMs: typeof d.ringingAtMs === 'number' ? d.ringingAtMs : undefined,
      acceptedAtMs: typeof d.acceptedAtMs === 'number' ? d.acceptedAtMs : undefined,
      connectedAtMs: typeof d.connectedAtMs === 'number' ? d.connectedAtMs : undefined,
      endedAtMs: typeof d.endedAtMs === 'number' ? d.endedAtMs : undefined,
      durationSeconds: typeof d.durationSeconds === 'number' ? d.durationSeconds : undefined,
    };
    serverCalls.set(callId, hydrated);
    return hydrated;
  } catch {
    return null;
  }
}

async function persistCallMutation(
  callId: string,
  patch: Record<string, unknown>,
  callerIdToken?: string
): Promise<void> {
  const existing = serverCalls.get(callId);
  if (existing) {
    Object.assign(existing, patch);
  }
  const dbToken =
    (await getOptionalServiceAccountToken().catch(() => null)) || callerIdToken || null;
  if (!dbToken) return;
  try {
    const fields = Object.keys(patch);
    await firestoreSetDoc(
      `active_calls/${encodeURIComponent(callId)}`,
      patch,
      dbToken,
      fields
    );
  } catch {
    // Non-fatal if client or prior server update already committed terminal state
  }
}

function clearDisconnectGrace(callId: string, uid: string) {
  const key = `${callId}:${uid}`;
  const timer = disconnectGraceTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    disconnectGraceTimers.delete(key);
  }
}

const STATIC_ALLOWED_SOCKET_ORIGINS = new Set([
  'https://tami-chat.vercel.app',
  'https://tami-chat.firebaseapp.com',
  'https://tami-chat.web.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
]);

export function isAllowedSocketOrigin(origin?: string | null): boolean {
  if (!origin || typeof origin !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(origin.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  const normalizedOrigin = parsed.origin.toLowerCase();
  if (STATIC_ALLOWED_SOCKET_ORIGINS.has(normalizedOrigin)) {
    return true;
  }

  const envOriginsRaw = [
    process.env.APP_URL,
    process.env.VITE_APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    ...(process.env.ALLOWED_ORIGINS || '').split(','),
  ];
  for (const candidate of envOriginsRaw) {
    const trimmed = candidate?.trim();
    if (!trimmed) continue;
    try {
      const candidateOrigin = new URL(
        trimmed.startsWith('http://') || trimmed.startsWith('https://')
          ? trimmed
          : `https://${trimmed}`
      ).origin.toLowerCase();
      if (candidateOrigin === normalizedOrigin) return true;
    } catch {
      // Ignore malformed env entry
    }
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'https:') {
    if (host.endsWith('.run.app') && host.includes('ais-')) return true;
    if (/^tami-chat(?:-[a-z0-9-]+)?\.vercel\.app$/.test(host)) return true;
    if (/^tami-chat--[a-z0-9-]+\.web\.app$/.test(host)) return true;
  }
  return false;
}

export function initCallSignalingServer(httpServer: HttpServer): SocketIOServer {
  if (ioInstance) return ioInstance;

  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: {
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (isAllowedSocketOrigin(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('CORS_ORIGIN_NOT_ALLOWED'), false);
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 15_000,
    pingTimeout: 20_000,
  });

  io.use(async (socket, next) => {
    try {
      const authToken =
        typeof socket.handshake.auth?.token === 'string'
          ? socket.handshake.auth.token.trim()
          : extractBearerToken(
              socket.handshake.headers as Record<string, string | string[] | undefined>
            ) || '';

      if (!authToken) {
        return next(new Error('MISSING_AUTH_TOKEN'));
      }

      const verifiedUser = await verifyFirebaseIdToken(authToken);
      const serviceToken = await getOptionalServiceAccountToken().catch(() => null);
      await assertActiveAccountServer(
        verifiedUser.uid,
        serviceToken || authToken,
        verifiedUser
      );

      const rawDeviceId =
        typeof socket.handshake.auth?.deviceId === 'string'
          ? socket.handshake.auth.deviceId.trim()
          : '';
      const validDeviceId = /^[a-zA-Z0-9_:-]{4,120}$/.test(rawDeviceId) ? rawDeviceId : undefined;

      (socket as AuthedSocket).data = {
        user: verifiedUser,
        idToken: authToken,
        deviceId: validDeviceId,
        activeCallIds: new Set<string>(),
      };
      return next();
    } catch (err: any) {
      return next(new Error(err?.message || 'UNAUTHORIZED_SOCKET'));
    }
  });

  io.on('connection', (rawSocket) => {
    const socket = rawSocket as AuthedSocket;
    const uid = socket.data.user.uid;
    const deviceId = socket.data.deviceId;

    let set = userSockets.get(uid);
    if (!set) {
      set = new Set();
      userSockets.set(uid, set);
    }
    set.add(socket.id);
    void socket.join(`user:${uid}`);

    if (deviceId) {
      let devSet = deviceSockets.get(deviceId);
      if (!devSet) {
        devSet = new Set();
        deviceSockets.set(deviceId, devSet);
      }
      devSet.add(socket.id);
      void socket.join(`device:${deviceId}`);
      io.to(`user:${uid}`).emit('device:presence', {
        uid,
        deviceId,
        isOnline: true,
        updatedAtMs: Date.now(),
      });
    }

    // Cancel any active disconnect grace timers for this user
    for (const [key, timer] of disconnectGraceTimers.entries()) {
      if (key.endsWith(`:${uid}`)) {
        clearTimeout(timer);
        disconnectGraceTimers.delete(key);
      }
    }

    socket.emit('signaling:ready', {
      uid,
      socketId: socket.id,
      serverTimeMs: Date.now(),
    });

    socket.on(
      'device:location_stream',
      (payload: {
        deviceId?: string;
        lat?: number;
        lng?: number;
        accuracy?: number;
        address?: string;
        source?: string;
        updatedAtMs?: number;
      }) => {
        const devId =
          socket.data.deviceId ||
          (typeof payload?.deviceId === 'string' && /^[a-zA-Z0-9_:-]{4,120}$/.test(payload.deviceId)
            ? payload.deviceId
            : '');
        if (!devId) return;
        const lat = Number(payload?.lat);
        const lng = Number(payload?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
          return;
        }
        const accuracy =
          typeof payload?.accuracy === 'number' && Number.isFinite(payload.accuracy) && payload.accuracy >= 0
            ? Math.min(100000, Math.round(payload.accuracy))
            : undefined;
        const address =
          typeof payload?.address === 'string' ? payload.address.slice(0, 240) : undefined;
        const source =
          payload?.source === 'ip' || payload?.source === 'manual' || payload?.source === 'sw'
            ? payload.source
            : 'gps';
        const updatedAtMs = Date.now();

        const eventPayload = {
          uid,
          deviceId: devId,
          isOnline: true,
          location: {
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            accuracy,
            address,
            source,
            updatedAtMs,
          },
          updatedAtMs,
        };

        io.to(`user:${uid}`).emit('device:location_update', eventPayload);
        deviceLocationStreamHook?.({
          uid,
          deviceId: devId,
          lat: eventPayload.location.lat,
          lng: eventPayload.location.lng,
          accuracy,
          address,
          source,
          updatedAtMs,
        });
      }
    );

    socket.on('call:join', async (payload: { callId?: string }, ack?: (res: any) => void) => {
      const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
      if (!callId) return ack?.({ ok: false, error: 'INVALID_CALL_ID' });

      const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
      if (!call) return ack?.({ ok: false, error: 'FORBIDDEN_CALL_ACCESS' });
      if (TERMINAL_STATUSES.has(call.status)) {
        return ack?.({ ok: false, error: 'CALL_ALREADY_ENDED', call });
      }

      clearDisconnectGrace(callId, uid);
      socket.data.activeCallIds.add(callId);
      await socket.join(`call:${callId}`);
      ack?.({ ok: true, call });
    });

    socket.on('call:ringing', async (payload: { callId?: string }) => {
      const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
      if (!callId) return;
      const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
      if (!call || TERMINAL_STATUSES.has(call.status)) return;
      if (call.callerId === uid) return;

      if (call.status === 'initiating' || call.status === 'unavailable' || !call.ringingAtMs) {
        const now = Date.now();
        await persistCallMutation(
          callId,
          { status: 'ringing', deliveredAtMs: now, ringingAtMs: now },
          socket.data.idToken
        );
        io.to(`call:${callId}`).to(`user:${call.callerId}`).emit('call:ringing', {
          callId,
          calleeId: uid,
          ringingAtMs: now,
        });
      }
    });

    socket.on('call:accept', async (payload: { callId?: string }, ack?: (res: any) => void) => {
      const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
      if (!callId) return ack?.({ ok: false, error: 'INVALID_CALL_ID' });

      const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
      if (!call) return ack?.({ ok: false, error: 'FORBIDDEN_CALL_ACCESS' });
      if (TERMINAL_STATUSES.has(call.status)) {
        return ack?.({ ok: false, error: 'CALL_ALREADY_ENDED' });
      }
      if (call.callerId === uid) {
        return ack?.({ ok: false, error: 'CALLER_CANNOT_ACCEPT' });
      }

      clearDisconnectGrace(callId, uid);
      socket.data.activeCallIds.add(callId);
      await socket.join(`call:${callId}`);

      const now = Date.now();
      await persistCallMutation(
        callId,
        { status: 'connecting', acceptedAtMs: now },
        socket.data.idToken
      );

      // Notify caller immediately
      io.to(`call:${callId}`).to(`user:${call.callerId}`).emit('call:accepted', {
        callId,
        acceptedBy: uid,
        acceptedAtMs: now,
      });

      // Notify callee's OTHER devices so they stop ringing immediately
      socket.to(`user:${uid}`).emit('call:answered-elsewhere', { callId });

      ack?.({ ok: true, status: 'connecting', acceptedAtMs: now });
    });

    socket.on('call:reject', async (payload: { callId?: string; reason?: string }) => {
      const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
      if (!callId) return;
      const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
      if (!call || TERMINAL_STATUSES.has(call.status)) return;

      const now = Date.now();
      await persistCallMutation(
        callId,
        {
          status: 'rejected',
          endedAtMs: now,
          failureReason: typeof payload?.reason === 'string' ? payload.reason : 'rejected_by_callee',
        },
        socket.data.idToken
      );

      io.to(`call:${callId}`)
        .to(`user:${call.callerId}`)
        .to(`user:${call.calleeId}`)
        .emit('call:rejected', {
          callId,
          rejectedBy: uid,
          endedAtMs: now,
        });
    });

    socket.on('call:cancel', async (payload: { callId?: string }) => {
      const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
      if (!callId) return;
      const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
      if (!call || TERMINAL_STATUSES.has(call.status)) return;
      if (call.callerId !== uid) return;

      const now = Date.now();
      await persistCallMutation(
        callId,
        { status: 'missed', endedAtMs: now, failureReason: 'cancelled_by_caller' },
        socket.data.idToken
      );

      io.to(`call:${callId}`)
        .to(`user:${call.callerId}`)
        .to(`user:${call.calleeId}`)
        .emit('call:cancelled', {
          callId,
          cancelledBy: uid,
          endedAtMs: now,
        });
    });

    socket.on(
      'call:end',
      async (payload: { callId?: string; durationSeconds?: number; status?: string }) => {
        const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
        if (!callId) return;
        const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
        if (!call || TERMINAL_STATUSES.has(call.status)) return;

        const now = Date.now();
        const isPreConnect =
          call.status === 'initiating' || call.status === 'ringing' || call.status === 'unavailable';
        const nextStatus =
          payload?.status && TERMINAL_STATUSES.has(payload.status)
            ? payload.status
            : isPreConnect
              ? 'missed'
              : 'ended';
        const durationSeconds =
          typeof payload?.durationSeconds === 'number' && payload.durationSeconds >= 0
            ? Math.round(payload.durationSeconds)
            : call.connectedAtMs
              ? Math.max(0, Math.round((now - call.connectedAtMs) / 1000))
              : 0;

        await persistCallMutation(
          callId,
          { status: nextStatus, endedAtMs: now, durationSeconds },
          socket.data.idToken
        );

        io.to(`call:${callId}`)
          .to(`user:${call.callerId}`)
          .to(`user:${call.calleeId}`)
          .emit('call:ended', {
            callId,
            endedBy: uid,
            status: nextStatus,
            endedAtMs: now,
            durationSeconds,
          });
      }
    );

    socket.on(
      'call:state',
      async (payload: { callId?: string; status?: string; connectedAtMs?: number; failureReason?: string }) => {
        const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
        if (!callId || !payload?.status) return;
        const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
        if (!call) return;
        if (TERMINAL_STATUSES.has(call.status) && !TERMINAL_STATUSES.has(payload.status)) return;

        const patch: Record<string, unknown> = { status: payload.status };
        if (typeof payload.connectedAtMs === 'number') {
          patch.connectedAtMs = payload.connectedAtMs;
        }
        if (typeof payload.failureReason === 'string') {
          patch.failureReason = payload.failureReason;
        }
        await persistCallMutation(callId, patch, socket.data.idToken);
        socket.to(`call:${callId}`).emit('call:state', {
          callId,
          fromUid: uid,
          status: payload.status,
          connectedAtMs: patch.connectedAtMs,
          failureReason: patch.failureReason,
        });
      }
    );

    socket.on(
      'webrtc:offer',
      async (payload: { callId?: string; toUid?: string; sdp?: unknown; renegotiate?: boolean }) => {
        const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
        const toUid = typeof payload?.toUid === 'string' ? payload.toUid.trim() : '';
        if (!callId || !toUid || !payload?.sdp) return;

        const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
        if (!call || TERMINAL_STATUSES.has(call.status)) return;
        const isTargetMember =
          call.callerId === toUid ||
          call.calleeId === toUid ||
          call.participantIds.includes(toUid);
        if (!isTargetMember || toUid === uid) return;

        io.to(`user:${toUid}`).emit('webrtc:offer', {
          callId,
          fromUid: uid,
          sdp: payload.sdp,
          renegotiate: Boolean(payload.renegotiate),
        });
      }
    );

    socket.on(
      'webrtc:answer',
      async (payload: { callId?: string; toUid?: string; sdp?: unknown }) => {
        const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
        const toUid = typeof payload?.toUid === 'string' ? payload.toUid.trim() : '';
        if (!callId || !toUid || !payload?.sdp) return;

        const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
        if (!call || TERMINAL_STATUSES.has(call.status)) return;
        const isTargetMember =
          call.callerId === toUid ||
          call.calleeId === toUid ||
          call.participantIds.includes(toUid);
        if (!isTargetMember || toUid === uid) return;

        io.to(`user:${toUid}`).emit('webrtc:answer', {
          callId,
          fromUid: uid,
          sdp: payload.sdp,
        });
      }
    );

    socket.on(
      'webrtc:ice-candidate',
      async (payload: { callId?: string; toUid?: string; candidate?: unknown }) => {
        const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
        const toUid = typeof payload?.toUid === 'string' ? payload.toUid.trim() : '';
        if (!callId || !toUid || !payload?.candidate) return;

        const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
        if (!call || TERMINAL_STATUSES.has(call.status)) return;
        const isTargetMember =
          call.callerId === toUid ||
          call.calleeId === toUid ||
          call.participantIds.includes(toUid);
        if (!isTargetMember || toUid === uid) return;

        io.to(`user:${toUid}`).emit('webrtc:ice-candidate', {
          callId,
          fromUid: uid,
          candidate: payload.candidate,
        });
      }
    );

    socket.on(
      'call:media-state',
      async (payload: { callId?: string; micMuted?: boolean; camOff?: boolean; screenSharing?: boolean }) => {
        const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
        if (!callId) return;
        const call = await resolveCallAndMembership(callId, uid, socket.data.idToken);
        if (!call || TERMINAL_STATUSES.has(call.status)) return;

        socket.to(`call:${callId}`).emit('call:media-state', {
          callId,
          fromUid: uid,
          micMuted: Boolean(payload.micMuted),
          camOff: Boolean(payload.camOff),
          screenSharing: Boolean(payload.screenSharing),
        });
      }
    );

    socket.on('call:sync', (_payload: unknown, ack?: (res: any) => void) => {
      const now = Date.now();
      const activeForUser: ServerCallRecord[] = [];
      for (const rec of serverCalls.values()) {
        if (TERMINAL_STATUSES.has(rec.status)) continue;
        if (now - rec.createdAtMs > 2 * 60 * 60 * 1000) continue;
        if (
          rec.callerId === uid ||
          rec.calleeId === uid ||
          rec.participantIds.includes(uid)
        ) {
          activeForUser.push(rec);
        }
      }
      ack?.({ ok: true, calls: activeForUser });
    });

    socket.on('disconnect', () => {
      const s = userSockets.get(uid);
      if (s) {
        s.delete(socket.id);
        if (s.size === 0) {
          userSockets.delete(uid);
        }
      }

      if (deviceId) {
        const dSet = deviceSockets.get(deviceId);
        if (dSet) {
          dSet.delete(socket.id);
          if (dSet.size === 0) {
            deviceSockets.delete(deviceId);
            io.to(`user:${uid}`).emit('device:presence', {
              uid,
              deviceId,
              isOnline: false,
              updatedAtMs: Date.now(),
            });
          }
        }
      }

      // If user has another active socket, do not drop ongoing calls
      if (isUserSocketOnline(uid)) return;

      for (const callId of socket.data.activeCallIds) {
        const call = serverCalls.get(callId);
        if (!call || TERMINAL_STATUSES.has(call.status)) continue;

        const key = `${callId}:${uid}`;
        clearDisconnectGrace(callId, uid);
        const timer = setTimeout(async () => {
          disconnectGraceTimers.delete(key);
          if (isUserSocketOnline(uid)) return;
          const latest = serverCalls.get(callId);
          if (!latest || TERMINAL_STATUSES.has(latest.status)) return;

          const now = Date.now();
          const isPre =
            latest.status === 'initiating' ||
            latest.status === 'ringing' ||
            latest.status === 'unavailable';
          const endStatus = isPre ? 'missed' : 'ended';
          const dur = latest.connectedAtMs
            ? Math.max(0, Math.round((now - latest.connectedAtMs) / 1000))
            : 0;
          await persistCallMutation(
            callId,
            {
              status: endStatus,
              endedAtMs: now,
              durationSeconds: dur,
              failureReason: 'peer_disconnected',
            },
            socket.data.idToken
          );
          io.to(`call:${callId}`)
            .to(`user:${latest.callerId}`)
            .to(`user:${latest.calleeId}`)
            .emit('call:ended', {
              callId,
              endedBy: uid,
              status: endStatus,
              endedAtMs: now,
              durationSeconds: dur,
              reason: 'peer_disconnected',
            });
        }, DISCONNECT_GRACE_MS);

        timer.unref?.();
        disconnectGraceTimers.set(key, timer);
      }
    });
  });

  ioInstance = io;
  logServerEvent('call_signaling_socketio_initialized', { path: '/socket.io' });
  return io;
}
