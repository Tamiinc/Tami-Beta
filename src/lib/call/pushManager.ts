import { auth } from '@/src/lib/firebase/config';
import { getPersistentDeviceId } from '@/src/lib/device/deviceId';
import { getTwoFactorAuthHeaders } from '@/src/lib/firebase/twoFactorService';

export interface WebPushCapabilityStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  serverConfigured: boolean;
  subscribed: boolean;
  isIOS: boolean;
  isStandalonePwa: boolean;
  limitationNote: string | null;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function detectIosAndStandalone(): { isIOS: boolean; isStandalonePwa: boolean } {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isIOS: false, isStandalonePwa: false };
  }
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  const isStandalonePwa =
    Boolean((navigator as any).standalone) ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;
  return { isIOS, isStandalonePwa };
}

export async function ensurePushServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    return await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export async function fetchPushServerConfig(): Promise<{
  pushConfigured: boolean;
  vapidPublicKey: string | null;
}> {
  try {
    const res = await fetch('/api/calls?action=push-config', { cache: 'no-store' });
    if (!res.ok) return { pushConfigured: false, vapidPublicKey: null };
    const data = (await res.json().catch(() => null)) as any;
    return {
      pushConfigured: Boolean(data?.pushConfigured && data?.vapidPublicKey),
      vapidPublicKey: typeof data?.vapidPublicKey === 'string' ? data.vapidPublicKey : null,
    };
  } catch {
    return { pushConfigured: false, vapidPublicKey: null };
  }
}

export async function inspectWebPushStatus(): Promise<WebPushCapabilityStatus> {
  const { isIOS, isStandalonePwa } = detectIosAndStandalone();
  const permission: NotificationPermission | 'unsupported' =
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported';

  const hasApis =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  let limitationNote: string | null = null;
  if (isIOS && !isStandalonePwa) {
    limitationNote =
      'Trên iOS Safari, thông báo đẩy nền (Web Push) chỉ hoạt động sau khi bạn thêm Tami Chat vào Màn hình chính (PWA).';
  } else if (!hasApis) {
    limitationNote =
      'Trình duyệt hiện tại không hỗ trợ Web Push nền; cuộc gọi đến vẫn hoạt động khi bạn mở ứng dụng.';
  } else {
    limitationNote =
      'Khi ứng dụng đang chạy nền trên trình duyệt hỗ trợ, bạn sẽ nhận được thông báo cuộc gọi đến. Trên một số thiết bị di động ở chế độ tiết kiệm pin, hệ điều hành có thể trì hoãn hoặc chặn âm chuông tự động cho đến khi bạn chạm vào thông báo.';
  }

  const cfg = await fetchPushServerConfig();
  if (!cfg.pushConfigured && hasApis && !limitationNote.includes('VAPID')) {
    limitationNote =
      'Máy chủ chưa cấu hình khóa VAPID Web Push (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY), chỉ gửi được thông báo cục bộ khi tab hoặc Service Worker đang hoạt động.';
  }

  let subscribed = false;
  if (hasApis) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      subscribed = Boolean(sub);
    } catch {
      subscribed = false;
    }
  }

  return {
    supported: hasApis && !(isIOS && !isStandalonePwa),
    permission,
    serverConfigured: cfg.pushConfigured,
    subscribed,
    isIOS,
    isStandalonePwa,
    limitationNote,
  };
}

export async function subscribeIncomingCallWebPush(): Promise<{
  ok: boolean;
  reason?: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { ok: false, reason: 'Trình duyệt không hỗ trợ Notification API.' };
  }

  const { isIOS, isStandalonePwa } = detectIosAndStandalone();
  if (isIOS && !isStandalonePwa) {
    return {
      ok: false,
      reason: 'Hãy cài đặt Tami Chat ra Màn hình chính (PWA) trên iOS để bật thông báo cuộc gọi nền.',
    };
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, reason: 'Bạn đã từ chối quyền thông báo trên trình duyệt.' };
  }

  const cfg = await fetchPushServerConfig();
  if (!cfg.pushConfigured || !cfg.vapidPublicKey) {
    return {
      ok: false,
      reason: 'Máy chủ chưa cấu hình VAPID Web Push, đã bật thông báo cục bộ trong phiên hiện tại.',
    };
  }

  const reg = await ensurePushServiceWorkerRegistration();
  if (!reg || !reg.pushManager) {
    return { ok: false, reason: 'Service Worker PushManager không khả dụng trên trình duyệt này.' };
  }

  const user = auth.currentUser;
  if (!user) {
    return { ok: false, reason: 'Cần đăng nhập để liên kết thiết bị nhận cuộc gọi.' };
  }

  try {
    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey) as BufferSource,
      });
    }

    const idToken = await user.getIdToken();
    const res = await fetch('/api/calls?action=push-subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...getTwoFactorAuthHeaders(user.uid),
      },
      body: JSON.stringify({
        subscription: subscription.toJSON(),
        platform: isIOS ? 'ios-pwa' : /Android/i.test(navigator.userAgent) ? 'android-web' : 'desktop-web',
        deviceId: getPersistentDeviceId(),
      }),
    });

    if (!res.ok) {
      return { ok: false, reason: 'Không lưu được đăng ký Web Push lên máy chủ.' };
    }

    return { ok: true };
  } catch (err: any) {
    return { ok: false, reason: err?.message || 'Đăng ký Web Push thất bại.' };
  }
}

export async function unsubscribeIncomingCallWebPush(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    const user = auth.currentUser;
    if (user && endpoint) {
      const idToken = await user.getIdToken();
      await fetch('/api/calls?action=push-unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...getTwoFactorAuthHeaders(user.uid),
        },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
    }
  } catch {
    // Non-fatal
  }
}

export async function verifyIncomingCallLiveStatus(callId: string): Promise<{
  active: boolean;
  expired?: boolean;
  call?: Record<string, any>;
}> {
  const user = auth.currentUser;
  if (!user || !callId) return { active: false };
  try {
    const idToken = await user.getIdToken();
    const res = await fetch(
      `/api/calls?action=status&callId=${encodeURIComponent(callId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
          ...getTwoFactorAuthHeaders(user.uid),
        },
        cache: 'no-store',
      }
    );
    if (!res.ok) return { active: false };
    const data = (await res.json().catch(() => null)) as any;
    return {
      active: Boolean(data?.active),
      expired: Boolean(data?.expired),
      call: data?.call,
    };
  } catch {
    return { active: false };
  }
}
