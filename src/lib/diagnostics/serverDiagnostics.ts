import { auth, db, firebaseConfig, testConnection } from '@/src/lib/firebase/config';
import { getTwoFactorAuthHeaders } from '@/src/lib/firebase/twoFactorService';

export type DiagnosticServiceId =
  | 'tamios'
  | 'geoip'
  | 'firebase_auth'
  | 'firestore'
  | 'signaling'
  | 'webrtc';

export type DiagnosticStatus = 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'FAILED' | 'TIMEOUT';

export interface ServiceDiagnosticResult {
  id: DiagnosticServiceId;
  name: string;
  endpoint: string;
  status: DiagnosticStatus;
  latencyMs?: number;
  details?: string;
  error?: string;
}

export const INITIAL_DIAGNOSTIC_SERVICES: ServiceDiagnosticResult[] = [
  {
    id: 'tamios',
    name: 'TamiOS Core',
    endpoint: '/api/version',
    status: 'IDLE',
    details: 'Phiên bản hệ điều hành & bản dựng',
  },
  {
    id: 'geoip',
    name: 'GeoIP Location',
    endpoint: '/api/ip-location',
    status: 'IDLE',
    details: 'Định vị IP & hạ tầng mạng',
  },
  {
    id: 'firebase_auth',
    name: 'Firebase Auth',
    endpoint: 'Identity Platform',
    status: 'IDLE',
    details: 'Xác thực tài khoản người dùng',
  },
  {
    id: 'firestore',
    name: 'Cloud Firestore',
    endpoint: 'firestore.googleapis.com',
    status: 'IDLE',
    details: 'Cơ sở dữ liệu thời gian thực',
  },
  {
    id: 'signaling',
    name: 'Signaling Gateway',
    endpoint: '/api/calls',
    status: 'IDLE',
    details: 'Kênh báo hiệu cuộc gọi LiveKit',
  },
  {
    id: 'webrtc',
    name: 'WebRTC / ICE',
    endpoint: 'RTCPeerConnection',
    status: 'IDLE',
    details: 'Truyền thông media trực tiếp P2P',
  },
];

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMsg: string): Promise<T> {
  let timer: number | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      const err = new Error(timeoutMsg);
      err.name = 'TimeoutError';
      reject(err);
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) window.clearTimeout(timer);
  });
}

export async function checkTamiOs(): Promise<ServiceDiagnosticResult> {
  const t0 = performance.now();
  try {
    const res = await withTimeout(
      fetch(`/api/version?t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      }),
      4500,
      'Hết thời gian chờ phản hồi /api/version'
    );
    const latency = Math.max(1, Math.round(performance.now() - t0));
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as any;
      return {
        id: 'tamios',
        name: 'TamiOS Core',
        endpoint: '/api/version',
        status: 'CONNECTED',
        latencyMs: latency,
        details: `v${data?.version || '27.0'} · ${data?.buildGeneration || 'C26'}`,
      };
    }
    return {
      id: 'tamios',
      name: 'TamiOS Core',
      endpoint: '/api/version',
      status: 'FAILED',
      latencyMs: latency,
      error: `HTTP ${res.status}`,
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'TimeoutError' || String(err?.message || '').includes('Hết thời gian');
    return {
      id: 'tamios',
      name: 'TamiOS Core',
      endpoint: '/api/version',
      status: isTimeout ? 'TIMEOUT' : 'FAILED',
      error: isTimeout ? 'Quá thời gian (4.5s)' : err?.message || 'Lỗi mạng',
    };
  }
}

export async function checkGeoIp(): Promise<ServiceDiagnosticResult> {
  const t0 = performance.now();
  try {
    const res = await withTimeout(
      fetch(`/api/ip-location?t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      }),
      4500,
      'Hết thời gian chờ phản hồi /api/ip-location'
    );
    const latency = Math.max(1, Math.round(performance.now() - t0));
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as any;
      const ip = data?.ip || 'N/A';
      const code = data?.countryCode || 'VN';
      return {
        id: 'geoip',
        name: 'GeoIP Location',
        endpoint: '/api/ip-location',
        status: 'CONNECTED',
        latencyMs: latency,
        details: `${ip} (${code})`,
      };
    }
    return {
      id: 'geoip',
      name: 'GeoIP Location',
      endpoint: '/api/ip-location',
      status: 'FAILED',
      latencyMs: latency,
      error: `HTTP ${res.status}`,
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'TimeoutError' || String(err?.message || '').includes('Hết thời gian');
    return {
      id: 'geoip',
      name: 'GeoIP Location',
      endpoint: '/api/ip-location',
      status: isTimeout ? 'TIMEOUT' : 'FAILED',
      error: isTimeout ? 'Quá thời gian (4.5s)' : err?.message || 'Lỗi mạng',
    };
  }
}

export async function checkFirebaseAuth(): Promise<ServiceDiagnosticResult> {
  const t0 = performance.now();
  try {
    const authCheck = async (): Promise<{ isAuth: boolean; uid?: string }> => {
      const u = auth.currentUser;
      if (u) {
        await u.getIdToken(false);
        return { isAuth: true, uid: u.uid };
      }
      if (typeof (auth as any).authStateReady === 'function') {
        await (auth as any).authStateReady();
      }
      const finalUser = auth.currentUser;
      return { isAuth: Boolean(finalUser), uid: finalUser ? finalUser.uid : undefined };
    };

    const result = await withTimeout(authCheck(), 4500, 'Hết thời gian xác thực Firebase Auth');
    const latency = Math.max(1, Math.round(performance.now() - t0));
    return {
      id: 'firebase_auth',
      name: 'Firebase Auth',
      endpoint: 'Identity Platform',
      status: 'CONNECTED',
      latencyMs: latency,
      details: result.isAuth && result.uid ? `UID: ${result.uid.slice(0, 8)}...` : 'Sẵn sàng (Khách)',
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'TimeoutError' || String(err?.message || '').includes('Hết thời gian');
    return {
      id: 'firebase_auth',
      name: 'Firebase Auth',
      endpoint: 'Identity Platform',
      status: isTimeout ? 'TIMEOUT' : 'FAILED',
      error: isTimeout ? 'Quá thời gian (4.5s)' : err?.message || 'Lỗi xác thực',
    };
  }
}

export async function checkFirestore(): Promise<ServiceDiagnosticResult> {
  const t0 = performance.now();
  try {
    const connected = await withTimeout(testConnection(), 4500, 'Hết thời gian kết nối Cloud Firestore');
    const latency = Math.max(1, Math.round(performance.now() - t0));
    if (connected) {
      return {
        id: 'firestore',
        name: 'Cloud Firestore',
        endpoint: 'firestore.googleapis.com',
        status: 'CONNECTED',
        latencyMs: latency,
        details: `Dự án: ${firebaseConfig.projectId}`,
      };
    }
    return {
      id: 'firestore',
      name: 'Cloud Firestore',
      endpoint: 'firestore.googleapis.com',
      status: 'FAILED',
      latencyMs: latency,
      error: 'Không thể kết nối hoặc offline',
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'TimeoutError' || String(err?.message || '').includes('Hết thời gian');
    return {
      id: 'firestore',
      name: 'Cloud Firestore',
      endpoint: 'firestore.googleapis.com',
      status: isTimeout ? 'TIMEOUT' : 'FAILED',
      error: isTimeout ? 'Quá thời gian (4.5s)' : err?.message || 'Lỗi kết nối',
    };
  }
}

export async function checkSignaling(): Promise<ServiceDiagnosticResult> {
  const t0 = performance.now();
  try {
    const [restRes, sioRes] = await Promise.all([
      withTimeout(
        fetch('/api/calls?action=availability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ calleeId: 'ping' }),
        }),
        4500,
        'Hết thời gian phản hồi Signaling Gateway'
      ),
      withTimeout(
        fetch(`/socket.io/?EIO=4&transport=polling&t=${Date.now()}`, {
          method: 'GET',
          cache: 'no-store',
        }),
        4500,
        'Hết thời gian bắt tay Socket.IO'
      ).catch(() => null),
    ]);
    const latency = Math.max(1, Math.round(performance.now() - t0));
    const socketLive = Boolean(sioRes && (sioRes.ok || sioRes.status === 400));

    if (restRes.status === 200 || restRes.status === 401 || restRes.status === 400) {
      return {
        id: 'signaling',
        name: 'Signaling Gateway',
        endpoint: socketLive ? '/socket.io + /api/calls' : '/api/calls',
        status: 'CONNECTED',
        latencyMs: latency,
        details: socketLive
          ? 'Socket.IO & REST Gateway trực tuyến'
          : 'REST Signaling Gateway trực tuyến (Firestore fallback)',
      };
    }
    return {
      id: 'signaling',
      name: 'Signaling Gateway',
      endpoint: '/api/calls',
      status: 'FAILED',
      latencyMs: latency,
      error: `HTTP ${restRes.status}`,
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'TimeoutError' || String(err?.message || '').includes('Hết thời gian');
    return {
      id: 'signaling',
      name: 'Signaling Gateway',
      endpoint: '/api/calls',
      status: isTimeout ? 'TIMEOUT' : 'FAILED',
      error: isTimeout ? 'Quá thời gian (4.5s)' : err?.message || 'Lỗi kết nối gateway',
    };
  }
}

export async function checkWebRtc(): Promise<ServiceDiagnosticResult> {
  const t0 = performance.now();
  if (typeof window === 'undefined' || typeof (window as any).RTCPeerConnection === 'undefined') {
    return {
      id: 'webrtc',
      name: 'WebRTC / ICE',
      endpoint: 'RTCPeerConnection',
      status: 'FAILED',
      error: 'Trình duyệt không hỗ trợ WebRTC',
    };
  }

  let iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
  let turnConfigured = false;
  if (auth.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      const iceRes = await fetch('/api/calls?action=ice-config', {
        headers: {
          Authorization: `Bearer ${token}`,
          ...getTwoFactorAuthHeaders(auth.currentUser.uid),
        },
        cache: 'no-store',
      });
      if (iceRes.ok) {
        const d = (await iceRes.json().catch(() => null)) as any;
        if (Array.isArray(d?.iceServers) && d.iceServers.length > 0) {
          iceServers = d.iceServers;
        }
        turnConfigured = Boolean(d?.turnConfigured);
      }
    } catch {}
  }

  let pc: RTCPeerConnection | null = null;
  try {
    const probe = new Promise<boolean>((resolve) => {
      try {
        pc = new RTCPeerConnection({ iceServers });
        pc.createDataChannel('diagnostic_probe');
        let settled = false;

        pc.onicecandidate = (event) => {
          if (!settled && event.candidate) {
            settled = true;
            resolve(true);
          }
        };

        pc.createOffer()
          .then((offer) => pc?.setLocalDescription(offer))
          .catch(() => {
            if (!settled) {
              settled = true;
              resolve(false);
            }
          });

        window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(true);
          }
        }, 2200);
      } catch {
        resolve(false);
      }
    });

    const isReady = await withTimeout(probe, 4000, 'Hết thời gian thu thập ICE WebRTC');
    const latency = Math.max(1, Math.round(performance.now() - t0));
    if (isReady) {
      return {
        id: 'webrtc',
        name: 'WebRTC / ICE',
        endpoint: 'RTCPeerConnection',
        status: 'CONNECTED',
        latencyMs: latency,
        details: turnConfigured ? 'STUN + TURN Relay sẵn sàng' : 'STUN P2P sẵn sàng (chưa cấu hình TURN)',
      };
    }
    return {
      id: 'webrtc',
      name: 'WebRTC / ICE',
      endpoint: 'RTCPeerConnection',
      status: 'FAILED',
      latencyMs: latency,
      error: 'Không thể khởi tạo ICE Candidate',
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'TimeoutError' || String(err?.message || '').includes('Hết thời gian');
    return {
      id: 'webrtc',
      name: 'WebRTC / ICE',
      endpoint: 'RTCPeerConnection',
      status: isTimeout ? 'TIMEOUT' : 'FAILED',
      error: isTimeout ? 'Quá thời gian ICE (4.0s)' : err?.message || 'Lỗi WebRTC',
    };
  } finally {
    try {
      const target: any = pc;
      target?.close();
    } catch {}
  }
}

export async function runAllDiagnostics(
  onUpdate?: (result: ServiceDiagnosticResult, currentList: ServiceDiagnosticResult[]) => void
): Promise<ServiceDiagnosticResult[]> {
  const currentResults = [...INITIAL_DIAGNOSTIC_SERVICES].map((s) => ({
    ...s,
    status: 'CONNECTING' as DiagnosticStatus,
  }));

  if (onUpdate) {
    for (const s of currentResults) {
      onUpdate(s, [...currentResults]);
    }
  }

  const tasks: Array<{ id: DiagnosticServiceId; run: () => Promise<ServiceDiagnosticResult> }> = [
    { id: 'tamios', run: checkTamiOs },
    { id: 'geoip', run: checkGeoIp },
    { id: 'firebase_auth', run: checkFirebaseAuth },
    { id: 'firestore', run: checkFirestore },
    { id: 'signaling', run: checkSignaling },
    { id: 'webrtc', run: checkWebRtc },
  ];

  await Promise.allSettled(
    tasks.map(async (task) => {
      try {
        const res = await task.run();
        const idx = currentResults.findIndex((r) => r.id === task.id);
        if (idx !== -1) {
          currentResults[idx] = res;
          onUpdate?.(res, [...currentResults]);
        }
      } catch (err: any) {
        const idx = currentResults.findIndex((r) => r.id === task.id);
        if (idx !== -1) {
          const fallback: ServiceDiagnosticResult = {
            ...currentResults[idx],
            status: 'FAILED',
            error: err?.message || 'Lỗi không xác định',
          };
          currentResults[idx] = fallback;
          onUpdate?.(fallback, [...currentResults]);
        }
      }
    })
  );

  return currentResults;
}
