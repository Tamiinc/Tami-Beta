import { io, type Socket } from 'socket.io-client';
import { onIdTokenChanged } from 'firebase/auth';
import { auth } from '@/src/lib/firebase/config';
import { getPersistentDeviceId } from '@/src/lib/device/deviceId';
import type { CallSession, CallStatus, DeviceLocationPoint, DeviceStatus, TrackedDevice } from '@/src/types/tami';

export type SignalingConnectionState = 'disconnected' | 'connecting' | 'connected';

export type SignalingEventMap = {
  'signaling:ready': { uid: string; socketId: string; serverTimeMs: number };
  'signaling:status': { status: SignalingConnectionState };
  'call:incoming': CallSession;
  'call:ringing': { callId: string; calleeId: string; ringingAtMs: number };
  'call:accepted': { callId: string; acceptedBy: string; acceptedAtMs: number };
  'call:answered-elsewhere': { callId: string };
  'call:rejected': { callId: string; rejectedBy: string; endedAtMs: number };
  'call:cancelled': { callId: string; cancelledBy: string; endedAtMs: number };
  'call:ended': {
    callId: string;
    endedBy: string;
    status: CallStatus;
    endedAtMs: number;
    durationSeconds?: number;
    reason?: string;
  };
  'call:state': {
    callId: string;
    fromUid: string;
    status: CallStatus;
    connectedAtMs?: number;
    failureReason?: string;
  };
  'webrtc:offer': {
    callId: string;
    fromUid: string;
    sdp: RTCSessionDescriptionInit;
    renegotiate?: boolean;
  };
  'webrtc:answer': {
    callId: string;
    fromUid: string;
    sdp: RTCSessionDescriptionInit;
  };
  'webrtc:ice-candidate': {
    callId: string;
    fromUid: string;
    candidate: RTCIceCandidateInit;
  };
  'call:media-state': {
    callId: string;
    fromUid: string;
    micMuted: boolean;
    camOff: boolean;
    screenSharing: boolean;
  };
  'device:updated': TrackedDevice;
  'device:deleted': { uid: string; deviceId: string };
  'device:presence': { uid: string; deviceId: string; isOnline: boolean; updatedAtMs: number };
  'device:location_update': {
    uid: string;
    deviceId: string;
    isOnline: boolean;
    location: DeviceLocationPoint;
    updatedAtMs: number;
  };
  'device:ping_location': {
    uid: string;
    targetDeviceId: string;
    requestedByDeviceId: string | null;
    requestedAtMs: number;
  };
  'device:status_changed': {
    uid: string;
    deviceId: string;
    status: DeviceStatus;
    lostMessage: string;
    lockedByUid: string | null;
    lockedByDeviceId: string | null;
    lockedByDeviceName: string | null;
    lockedAtMs: number | null;
    updatedAtMs: number;
  };
  'device:play_sound': {
    uid: string;
    targetDeviceId: string;
    alarmId: string;
    soundType: 'call_waiting';
    audioUrl: string;
    volume: number;
    durationMs: number;
    startedAtMs: number;
    endsAtMs: number;
    triggeredByDeviceId?: string | null;
    triggeredByDeviceName?: string | null;
  };
  'device:stop_sound': {
    uid: string;
    targetDeviceId: string;
    stoppedAtMs: number;
  };
  'auth:session_revoked': {
    uid: string;
    revokedAtMs: number;
  };
};

type EventKey = keyof SignalingEventMap;
type Listener<K extends EventKey> = (payload: SignalingEventMap[K]) => void;

class CallSignalingClient {
  private socket: Socket | null = null;
  private currentUid: string | null = null;
  private status: SignalingConnectionState = 'disconnected';
  private listeners = new Map<EventKey, Set<Listener<any>>>();
  private idTokenUnsub: (() => void) | null = null;

  getStatus(): SignalingConnectionState {
    return this.status;
  }

  isConnected(): boolean {
    return Boolean(this.socket?.connected);
  }

  on<K extends EventKey>(event: K, cb: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(cb);
    return () => {
      set?.delete(cb);
    };
  }

  private dispatch<K extends EventKey>(event: K, payload: SignalingEventMap[K]) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const cb of set) {
      try {
        cb(payload);
      } catch (err) {
        console.warn('[SignalingClient Listener Error]:', event, err);
      }
    }
  }

  private setStatus(next: SignalingConnectionState) {
    if (this.status === next) return;
    this.status = next;
    this.dispatch('signaling:status', { status: next });
  }

  async connect(uid: string): Promise<void> {
    if (typeof window === 'undefined' || !uid || uid.startsWith('user-')) return;
    if (this.socket && this.currentUid === uid) {
      if (!this.socket.connected && !this.socket.active) {
        this.socket.connect();
      }
      return;
    }

    this.disconnect();
    this.currentUid = uid;
    this.setStatus('connecting');

    const getToken = async (): Promise<string> => {
      const user = auth.currentUser;
      if (!user) return '';
      try {
        return await user.getIdToken();
      } catch {
        return '';
      }
    };

    const initialToken = await getToken();
    if (!initialToken || this.currentUid !== uid) {
      this.setStatus('disconnected');
      return;
    }

    const deviceId = getPersistentDeviceId();
    const socket = io({
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      auth: async (cb) => {
        const fresh = await getToken();
        cb({ token: fresh || initialToken, deviceId });
      },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
      timeout: 12_000,
    });

    this.socket = socket;

    socket.on('connect', () => {
      this.setStatus('connected');
    });

    socket.on('disconnect', () => {
      this.setStatus('disconnected');
    });

    socket.on('connect_error', () => {
      if (!socket.connected) {
        this.setStatus('disconnected');
      }
    });

    const forwardedEvents: EventKey[] = [
      'signaling:ready',
      'call:incoming',
      'call:ringing',
      'call:accepted',
      'call:answered-elsewhere',
      'call:rejected',
      'call:cancelled',
      'call:ended',
      'call:state',
      'webrtc:offer',
      'webrtc:answer',
      'webrtc:ice-candidate',
      'call:media-state',
      'device:updated',
      'device:deleted',
      'device:presence',
      'device:location_update',
      'device:ping_location',
      'device:status_changed',
      'device:play_sound',
      'device:stop_sound',
      'auth:session_revoked',
    ];

    for (const evt of forwardedEvents) {
      socket.on(evt, (payload: any) => {
        this.dispatch(evt, payload);
      });
    }

    this.idTokenUnsub = onIdTokenChanged(auth, async (user) => {
      if (!user || user.uid !== this.currentUid || !this.socket) return;
      try {
        const nextToken = await user.getIdToken();
        if (this.socket) {
          this.socket.auth = { token: nextToken, deviceId };
        }
      } catch {
        // Non-fatal
      }
    });
  }

  disconnect() {
    if (this.idTokenUnsub) {
      this.idTokenUnsub();
      this.idTokenUnsub = null;
    }
    if (this.socket) {
      try {
        this.socket.removeAllListeners();
        this.socket.disconnect();
      } catch {
        // Ignore cleanup errors
      }
      this.socket = null;
    }
    this.currentUid = null;
    this.setStatus('disconnected');
  }

  joinCall(callId: string): Promise<{ ok: boolean; error?: string; call?: CallSession }> {
    return new Promise((resolve) => {
      if (!this.socket?.connected || !callId) {
        resolve({ ok: false, error: 'SOCKET_DISCONNECTED' });
        return;
      }
      this.socket.timeout(5000).emit('call:join', { callId }, (err: any, res: any) => {
        if (err) {
          resolve({ ok: false, error: 'ACK_TIMEOUT' });
          return;
        }
        resolve(res || { ok: true });
      });
    });
  }

  sendRinging(callId: string) {
    if (this.socket?.connected && callId) {
      this.socket.emit('call:ringing', { callId });
    }
  }

  acceptCall(callId: string): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      if (!this.socket?.connected || !callId) {
        resolve({ ok: false, error: 'SOCKET_DISCONNECTED' });
        return;
      }
      this.socket.timeout(5000).emit('call:accept', { callId }, (err: any, res: any) => {
        if (err) {
          resolve({ ok: false, error: 'ACK_TIMEOUT' });
          return;
        }
        resolve(res || { ok: true });
      });
    });
  }

  rejectCall(callId: string, reason = 'rejected_by_callee') {
    if (this.socket?.connected && callId) {
      this.socket.emit('call:reject', { callId, reason });
    }
  }

  cancelCall(callId: string) {
    if (this.socket?.connected && callId) {
      this.socket.emit('call:cancel', { callId });
    }
  }

  endCall(callId: string, durationSeconds?: number, status?: CallStatus) {
    if (this.socket?.connected && callId) {
      this.socket.emit('call:end', { callId, durationSeconds, status });
    }
  }

  sendCallState(
    callId: string,
    status: CallStatus,
    extra?: { connectedAtMs?: number; failureReason?: string }
  ) {
    if (this.socket?.connected && callId) {
      this.socket.emit('call:state', { callId, status, ...extra });
    }
  }

  sendOffer(
    callId: string,
    toUid: string,
    sdp: RTCSessionDescriptionInit,
    renegotiate = false
  ) {
    if (this.socket?.connected && callId && toUid) {
      this.socket.emit('webrtc:offer', { callId, toUid, sdp, renegotiate });
    }
  }

  sendAnswer(callId: string, toUid: string, sdp: RTCSessionDescriptionInit) {
    if (this.socket?.connected && callId && toUid) {
      this.socket.emit('webrtc:answer', { callId, toUid, sdp });
    }
  }

  sendIceCandidate(callId: string, toUid: string, candidate: RTCIceCandidateInit) {
    if (this.socket?.connected && callId && toUid) {
      this.socket.emit('webrtc:ice-candidate', { callId, toUid, candidate });
    }
  }

  sendMediaState(
    callId: string,
    state: { micMuted: boolean; camOff: boolean; screenSharing?: boolean }
  ) {
    if (this.socket?.connected && callId) {
      this.socket.emit('call:media-state', { callId, ...state });
    }
  }

  syncActiveCalls(): Promise<CallSession[]> {
    return new Promise((resolve) => {
      if (!this.socket?.connected) {
        resolve([]);
        return;
      }
      this.socket.timeout(4000).emit('call:sync', {}, (err: any, res: any) => {
        if (err || !res?.ok || !Array.isArray(res.calls)) {
          resolve([]);
          return;
        }
        resolve(res.calls as CallSession[]);
      });
    });
  }

  emitDeviceLocationStream(payload: {
    deviceId?: string;
    lat: number;
    lng: number;
    accuracy?: number;
    address?: string;
    source?: 'gps' | 'ip' | 'manual' | 'sw';
    updatedAtMs?: number;
  }) {
    if (this.socket?.connected) {
      this.socket.emit('device:location_stream', {
        ...payload,
        deviceId: payload.deviceId || getPersistentDeviceId(),
      });
    }
  }
}

export const callSignalingClient = new CallSignalingClient();
