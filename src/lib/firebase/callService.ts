import {
  collection,
  doc,
  addDoc,
  getDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, OperationType, handleFirestoreError } from './config';
import { getTwoFactorAuthHeaders } from './twoFactorService';
import type { CallHistoryItem, CallSession, CallStatus } from '@/src/types/tami';

const CALLS_COLLECTION = 'active_calls';
const CALL_HISTORY_COLLECTION = 'call_history';
const PRESENCE_STALE_MS = 65_000;
export const CALL_RING_TIMEOUT_MS = 120_000;
const INCOMING_CALL_MAX_AGE_MS = 125_000;

export type { CallSession, CallStatus, CallHistoryItem };

export interface ServerCallAvailabilityResult {
  availability: 'online' | 'busy' | 'unavailable';
  isOnline: boolean;
  inCall: boolean;
  reason?: string;
  source: 'server_presence' | 'firestore_fallback';
}

/**
 * Queries the backend (`/api/call-availability` or `/api/calls?action=availability`)
 * with a strict 1200ms timeout, falling back instantly to direct Firestore presence
 * so the caller is NEVER stuck in CONNECTING.
 * Never infers `unavailable` merely because a callee has not answered yet.
 */
export async function checkServerCallAvailability(
  calleeId: string
): Promise<ServerCallAvailabilityResult | null> {
  if (!calleeId) return null;
  const user = auth.currentUser;
  if (!user) return null;

  // Run API check with strict 1200ms timeout
  const apiPromise = (async (): Promise<ServerCallAvailabilityResult | null> => {
    try {
      const idToken = await user.getIdToken();
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 1200);

      const res = await fetch('/api/calls?action=availability', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...getTwoFactorAuthHeaders(user.uid),
        },
        body: JSON.stringify({ calleeId }),
        signal: controller.signal,
      });
      window.clearTimeout(timer);

      if (res.ok) {
        const data = (await res.json().catch(() => null)) as any;
        if (
          data &&
          (data.availability === 'online' ||
            data.availability === 'busy' ||
            data.availability === 'unavailable')
        ) {
          return {
            availability: data.availability,
            isOnline: Boolean(data.isOnline),
            inCall: Boolean(data.inCall),
            reason: typeof data.reason === 'string' ? data.reason : undefined,
            source: 'server_presence',
          };
        }
      }
    } catch {
      // Fall through to instant direct Firestore presence snapshot
    }
    return null;
  })();

  const snap = await getUserPresenceSnapshot(calleeId);
  const directFallback: ServerCallAvailabilityResult | null = snap
    ? {
        availability: !snap.isOnline ? 'unavailable' : snap.inCall ? 'busy' : 'online',
        isOnline: snap.isOnline,
        inCall: snap.inCall,
        source: 'firestore_fallback',
      }
    : null;

  // If direct snapshot says unavailable or busy, or if API finishes quickly, use the most authoritative result
  const apiResult = await Promise.race([
    apiPromise,
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1000)),
  ]);

  return apiResult || directFallback;
}

/**
 * Fetches latest peer presence state once to surface offline/online/busy state in call UI.
 */
export async function getUserPresenceSnapshot(
  uid: string
): Promise<{ isOnline: boolean; inCall: boolean; lastSeen: number | null; showLastSeen: boolean } | null> {
  if (!uid) return null;
  try {
    const snap = await getDoc(doc(db, 'presence', uid));
    if (!snap.exists()) {
      return { isOnline: false, inCall: false, lastSeen: null, showLastSeen: true };
    }
    const data = snap.data() as any;
    const lastSeen = typeof data.lastSeen === 'number' ? data.lastSeen : null;
    const isFresh = lastSeen ? Date.now() - lastSeen < PRESENCE_STALE_MS : false;
    const isOnline = Boolean(data.isOnline) && isFresh;
    return {
      isOnline,
      inCall: isOnline ? Boolean(data.inCall) : false,
      lastSeen,
      showLastSeen: data.showLastSeen ?? true,
    };
  } catch {
    return null;
  }
}

/**
 * Requests a LiveKit Access Token from the backend (/api/livekit-token or /api/calls?action=token),
 * authenticating with the current user's verified Firebase ID Token.
 */
export async function fetchLiveKitToken(
  callId: string,
  roomName: string,
  participantName: string
): Promise<{ token: string; wsUrl: string; identity: string }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('UNAUTHENTICATED_USER');
  }

  const idToken = await user.getIdToken();
  const res = await fetch('/api/calls?action=token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      ...getTwoFactorAuthHeaders(user.uid),
    },
    body: JSON.stringify({ callId, roomName, participantName }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `TOKEN_FETCH_FAILED_${res.status}`);
  }

  if (!data.token || !data.wsUrl) {
    throw new Error('INVALID_LIVEKIT_RESPONSE');
  }

  return data as { token: string; wsUrl: string; identity: string };
}

export interface CallCreationErrorDetails {
  code:
    | 'unauthenticated'
    | 'permission-denied'
    | 'unavailable'
    | 'deadline-exceeded'
    | 'self-call'
    | 'mock-user-call'
    | 'invalid-recipient'
    | 'account-unavailable'
    | 'resource-exhausted'
    | 'rate-limited'
    | 'call-blocked'
    | 'unknown';
  message: string;
  originalError?: unknown;
}

/**
 * Classifies raw Firestore / server signaling errors into authoritative diagnostic codes
 * with user-facing Vietnamese descriptions.
 */
export function parseCallError(error: unknown): CallCreationErrorDetails {
  if (!error) {
    return { code: 'unknown', message: 'Không thể khởi tạo cuộc gọi. Vui lòng thử lại.' };
  }
  const rawMsg = error instanceof Error ? error.message : String(error);
  const code = (error as any)?.code || '';

  if (rawMsg.includes('CALL_RATE_LIMITED') || rawMsg.includes('thao tác gọi quá nhanh')) {
    return {
      code: 'rate-limited',
      message: rawMsg.includes('giây')
        ? rawMsg
        : 'Bạn đang thao tác gọi quá nhanh. Vui lòng chờ vài giây rồi thử lại.',
      originalError: error,
    };
  }
  if (rawMsg.includes('CALL_BLOCKED')) {
    return {
      code: 'call-blocked',
      message: 'Không thể thực hiện cuộc gọi do cài đặt chặn giữa hai tài khoản.',
      originalError: error,
    };
  }
  if (rawMsg.includes('unauthenticated') || code === 'unauthenticated' || rawMsg.includes('UNAUTHENTICATED')) {
    return {
      code: 'unauthenticated',
      message: 'Phiên đăng nhập đã hết hạn hoặc chưa xác thực. Vui lòng đăng nhập lại để gọi.',
      originalError: error,
    };
  }
  if (rawMsg.includes('self-call') || rawMsg.includes('SELF_CALL_NOT_ALLOWED')) {
    return {
      code: 'self-call',
      message: 'Không thể tự thực hiện cuộc gọi cho tài khoản của chính mình.',
      originalError: error,
    };
  }
  if (rawMsg.includes('mock-user-call')) {
    return {
      code: 'mock-user-call',
      message: 'Tài khoản mẫu chưa liên kết Firebase. Hãy chọn một tài khoản thành viên thực để gọi.',
      originalError: error,
    };
  }
  if (rawMsg.includes('account_unavailable') || rawMsg.includes('account-unavailable') || rawMsg.includes('ACCOUNT_UNAVAILABLE')) {
    return {
      code: 'account-unavailable',
      message: 'Tài khoản người nhận đang bị vô hiệu hóa hoặc không còn hoạt động, không thể thực hiện cuộc gọi.',
      originalError: error,
    };
  }
  if (rawMsg.includes('invalid-recipient') || rawMsg.includes('INVALID_RECIPIENT')) {
    return {
      code: 'invalid-recipient',
      message: 'Tài khoản người nhận không hợp lệ hoặc không tồn tại.',
      originalError: error,
    };
  }
  if (
    code === 'permission-denied' ||
    rawMsg.includes('permission-denied') ||
    rawMsg.includes('PERMISSION_DENIED') ||
    rawMsg.includes('Missing or insufficient permissions')
  ) {
    return {
      code: 'permission-denied',
      message: 'Quyền truy cập bị từ chối bởi Firestore Rules. Không có quyền tạo phiên gọi.',
      originalError: error,
    };
  }
  if (
    code === 'unavailable' ||
    rawMsg.includes('unavailable') ||
    rawMsg.includes('FIRESTORE_UNAVAILABLE') ||
    rawMsg.includes('the client is offline') ||
    rawMsg.includes('Failed to get document because the client is offline')
  ) {
    return {
      code: 'unavailable',
      message: 'Không thể kết nối đến máy chủ cuộc gọi hoặc Firestore. Vui lòng kiểm tra kết nối mạng.',
      originalError: error,
    };
  }
  if (code === 'deadline-exceeded' || rawMsg.includes('deadline-exceeded') || rawMsg.includes('DEADLINE_EXCEEDED')) {
    return {
      code: 'deadline-exceeded',
      message: 'Quá thời gian chờ phản hồi từ máy chủ (Timeout). Vui lòng thử lại.',
      originalError: error,
    };
  }
  if (code === 'resource-exhausted' || rawMsg.includes('resource-exhausted') || rawMsg.includes('Quota exceeded')) {
    return {
      code: 'resource-exhausted',
      message: 'Hạn ngạch Firestore của dự án đã vượt giới hạn (Quota exceeded).',
      originalError: error,
    };
  }

  return {
    code: 'unknown',
    message: 'Không thể khởi tạo cuộc gọi do lỗi hệ thống. Kiểm tra kết nối và thử lại.',
    originalError: error,
  };
}

/**
 * Initiates an outgoing 1-1 or group call.
 * Primary path: authoritative server POST /api/calls?action=create (triggers Socket.IO + Web Push + Firestore).
 * Resilient fallback: direct Firestore `active_calls` write if HTTP signaling endpoint is unreachable.
 */
export async function initiateCall(params: {
  callerId: string;
  callerName: string;
  callerAvatar?: string;
  calleeId: string;
  calleeName: string;
  calleeAvatar?: string;
  conversationId?: string;
  isVideo: boolean;
  isGroup?: boolean;
  participantIds?: string[];
}): Promise<CallSession> {
  const user = auth.currentUser;
  if (!user) {
    const unauthErr = new Error('unauthenticated');
    (unauthErr as any).code = 'unauthenticated';
    throw unauthErr;
  }

  const {
    callerName,
    callerAvatar,
    calleeId: rawCalleeId,
    calleeName,
    calleeAvatar,
    conversationId,
    isVideo,
    isGroup = false,
    participantIds,
  } = params;

  const callerId = user.uid;
  const calleeId = (rawCalleeId || '').trim();

  if (!calleeId) {
    throw new Error('invalid-recipient');
  }
  if (calleeId.startsWith('user-') || calleeId.startsWith('conv-')) {
    throw new Error('mock-user-call');
  }
  if (!isGroup && callerId === calleeId) {
    throw new Error('self-call');
  }

  const members =
    participantIds && participantIds.length >= 2 && participantIds.includes(callerId)
      ? participantIds
      : [callerId, calleeId];
  if (!members.includes(callerId)) members.unshift(callerId);
  if (!members.includes(calleeId)) members.push(calleeId);

  const cleanConvId =
    conversationId && !conversationId.startsWith('conv-') ? conversationId : null;

  // 1. Primary authoritative backend creation (handles rate limits, Socket.IO real-time alert & Web Push)
  try {
    const idToken = await user.getIdToken();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch('/api/calls?action=create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...getTwoFactorAuthHeaders(user.uid),
      },
      body: JSON.stringify({
        calleeId,
        calleeName,
        calleeAvatar: calleeAvatar || null,
        callerName: (callerName || user.displayName || 'Thành viên Tami').slice(0, 100),
        callerAvatar: callerAvatar || user.photoURL || null,
        conversationId: cleanConvId,
        isVideo: Boolean(isVideo),
        isGroup: Boolean(isGroup),
        participantIds: members,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const data = (await res.json().catch(() => null)) as any;
    if (res.ok && data?.call?.id) {
      return data.call as CallSession;
    }

    if (res.status >= 400 && res.status < 500 && data?.error) {
      const code = String(data.error);
      if (code === 'PERMISSION_DENIED') {
        const permErr = new Error('permission-denied');
        (permErr as any).code = 'permission-denied';
        throw permErr;
      }
      if (code === 'CALL_RATE_LIMITED') {
        throw new Error(data.message || 'CALL_RATE_LIMITED');
      }
      if (code === 'UNAUTHENTICATED' || res.status === 401) {
        throw new Error('unauthenticated');
      }
      throw new Error(code);
    }
  } catch (apiErr: any) {
    // Re-throw authoritative rejections (auth, permission-denied, blocked, rate limit, self-call, account unavailable)
    const msg = String(apiErr?.message || '');
    if (
      msg.includes('permission-denied') ||
      msg.includes('PERMISSION_DENIED') ||
      msg.includes('unauthenticated') ||
      msg.includes('CALL_RATE_LIMITED') ||
      msg.includes('thao tác gọi quá nhanh') ||
      msg.includes('CALL_BLOCKED') ||
      msg.includes('ACCOUNT_UNAVAILABLE') ||
      msg.includes('SELF_CALL_NOT_ALLOWED') ||
      msg.includes('INVALID_RECIPIENT')
    ) {
      throw apiErr;
    }
    // Otherwise fall through to direct Firestore creation fallback
  }

  // 2. Resilient direct Firestore fallback
  const roomName = `tami-${cleanConvId ? cleanConvId.slice(0, 10) : 'call'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const serverCheck = !isGroup ? await checkServerCallAvailability(calleeId) : null;
  if (!isGroup) {
    if (serverCheck?.reason === 'account_unavailable') {
      throw new Error('account_unavailable');
    }
    const pubSnap = await getDoc(doc(db, 'public_profiles', calleeId)).catch(() => null);
    if (pubSnap && (!pubSnap.exists() || (pubSnap.data()?.account_status && pubSnap.data()?.account_status !== 'active'))) {
      throw new Error('account_unavailable');
    }
  }
  const initialStatus: CallStatus = isGroup
    ? 'ringing'
    : serverCheck?.availability === 'busy'
      ? 'busy'
      : 'ringing';

  const nowMs = Date.now();
  const signalingMode = isGroup ? 'livekit' : 'webrtc';

  const docPayload: Record<string, any> = {
    roomName,
    conversationId: cleanConvId,
    callerId,
    callerName: (callerName || user.displayName || 'Thành viên Tami').slice(0, 100),
    callerAvatar: callerAvatar || user.photoURL || null,
    calleeId,
    calleeName: (calleeName || 'Thành viên Tami').slice(0, 100),
    calleeAvatar: calleeAvatar || null,
    participantIds: members,
    isGroup: Boolean(isGroup),
    isVideo: Boolean(isVideo),
    status: initialStatus,
    signalingMode,
    createdAt: serverTimestamp(),
    createdAtMs: nowMs,
  };

  if (initialStatus === 'ringing') {
    docPayload.ringingAtMs = nowMs;
  }

  try {
    const ref = await addDoc(collection(db, CALLS_COLLECTION), docPayload);
    if (initialStatus === 'busy') {
      await recordCallHistory({
        callId: ref.id,
        conversationId: cleanConvId || undefined,
        callerId,
        callerName: docPayload.callerName,
        callerAvatar: docPayload.callerAvatar,
        calleeId,
        calleeName: docPayload.calleeName,
        calleeAvatar: docPayload.calleeAvatar,
        participantIds: members,
        isVideo: Boolean(isVideo),
        isGroup: Boolean(isGroup),
        status: 'busy',
        startedAtMs: nowMs,
        endedAtMs: nowMs,
        durationSeconds: 0,
      });
    }

    return {
      id: ref.id,
      roomName,
      conversationId: cleanConvId || undefined,
      callerId,
      callerName: docPayload.callerName,
      callerAvatar: docPayload.callerAvatar,
      calleeId,
      calleeName: docPayload.calleeName,
      calleeAvatar: docPayload.calleeAvatar,
      participantIds: members,
      isGroup: Boolean(isGroup),
      isVideo: Boolean(isVideo),
      status: initialStatus,
      signalingMode,
      createdAt: nowMs,
      createdAtMs: nowMs,
      ringingAtMs: initialStatus === 'ringing' ? nowMs : undefined,
    };
  } catch (error) {
    const parsed = parseCallError(error);
    console.error('[Create Call Failed in Firestore]:', {
      code: parsed.code,
      message: parsed.message,
      payload: docPayload,
      error,
    });
    handleFirestoreError(error, OperationType.CREATE, CALLS_COLLECTION);
    throw error;
  }
}

export async function ackCallDelivered(callId: string): Promise<void> {
  const now = Date.now();
  await updateCallStatus(callId, 'ringing', {
    deliveredAtMs: now,
    ringingAtMs: now,
  });
}

export function subscribeIncomingCalls(
  userId: string,
  onCalls: (calls: CallSession[]) => void
): Unsubscribe {
  const map = new Map<string, CallSession>();

  const processAndEmit = () => {
    const now = Date.now();
    const incomingList = Array.from(map.values())
      .filter((c) => {
        if (c.callerId === userId) return false;
        if (
          c.status !== 'initiating' &&
          c.status !== 'ringing' &&
          c.status !== 'unavailable' &&
          c.status !== 'accepted'
        ) {
          return false;
        }
        const createdMs =
          typeof c.createdAtMs === 'number'
            ? c.createdAtMs
            : typeof c.createdAt === 'number'
              ? c.createdAt
              : 0;
        if (createdMs > 0 && now - createdMs > INCOMING_CALL_MAX_AGE_MS) return false;
        return c.calleeId === userId || (c.participantIds && c.participantIds.includes(userId));
      })
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

    const unique = Array.from(new Map(incomingList.map(c => [c.id, c])).values());
    onCalls(unique);
  };

  const qCallee = query(
    collection(db, CALLS_COLLECTION),
    where('calleeId', '==', userId)
  );

  const qParticipants = query(
    collection(db, CALLS_COLLECTION),
    where('participantIds', 'array-contains', userId)
  );

  const unsub1 = onSnapshot(
    qCallee,
    (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        const id = change.doc.id;
        if (change.type === 'removed') {
          map.delete(id);
        } else {
          map.set(id, { id, ...(change.doc.data() as any) } as CallSession);
        }
      });
      processAndEmit();
    },
    (error) => {
      console.warn('[Subscribe Callee Calls Warning]:', error.message);
    }
  );

  const unsub2 = onSnapshot(
    qParticipants,
    (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        const id = change.doc.id;
        if (change.type === 'removed') {
          map.delete(id);
        } else {
          map.set(id, { id, ...(change.doc.data() as any) } as CallSession);
        }
      });
      processAndEmit();
    },
    (error) => {
      console.warn('[Subscribe Participant Calls Warning]:', error.message);
    }
  );

  return () => {
    unsub1();
    unsub2();
  };
}

export function subscribeCallSession(
  callId: string,
  onUpdate: (call: CallSession | null) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, CALLS_COLLECTION, callId),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate({ id: snap.id, ...(snap.data() as any) } as CallSession);
    },
    (error) => {
      console.warn('[Subscribe Call Session Warning]:', error.message);
    }
  );
}

export async function updateCallStatus(
  callId: string,
  status: CallStatus,
  extra?: Partial<
    Pick<
      CallSession,
      | 'deliveredAtMs'
      | 'ringingAtMs'
      | 'acceptedAtMs'
      | 'connectedAtMs'
      | 'endedAtMs'
      | 'durationSeconds'
      | 'failureReason'
      | 'signalingMode'
    >
  >
): Promise<void> {
  try {
    const docRef = doc(db, CALLS_COLLECTION, callId);
    await updateDoc(docRef, {
      status,
      ...(extra || {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('[Update Call Status Warning]:', error);
  }
}

/**
 * Records completed/missed/rejected/busy call metadata into `call_history`.
 */
export async function recordCallHistory(entry: Omit<CallHistoryItem, 'id'>): Promise<void> {
  try {
    await addDoc(collection(db, CALL_HISTORY_COLLECTION), {
      ...entry,
      callerAvatar: entry.callerAvatar || null,
      calleeAvatar: entry.calleeAvatar || null,
      conversationId: entry.conversationId || null,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('[Record Call History Warning]:', error);
  }
}

/**
 * Subscribes to the user's real-time call history ordered newest first.
 */
export function subscribeCallHistory(
  userId: string,
  onHistory: (items: CallHistoryItem[]) => void
): Unsubscribe {
  const q = query(
    collection(db, CALL_HISTORY_COLLECTION),
    where('participantIds', 'array-contains', userId)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) } as CallHistoryItem))
        .sort((a, b) => (b.startedAtMs || 0) - (a.startedAtMs || 0))
        .slice(0, 60);
      onHistory(items);
    },
    (error) => {
      console.warn('[Subscribe Call History Warning]:', error.message);
    }
  );
}
