import { auth } from '@/src/lib/firebase/config';
import { callSignalingClient } from '@/src/lib/call/signalingClient';
import { getTwoFactorAuthHeaders } from '@/src/lib/firebase/twoFactorService';
import {
  detectDeviceMetadata,
  getPersistentDeviceId,
  getSwMetaFromIdb,
  saveCachedLocationToIdb,
  syncDeviceAuthContextToIdb,
  TAMI_DEVICE_IDB_NAME,
  TAMI_DEVICE_IDB_STORE,
} from '@/src/lib/device/deviceId';
import {
  detectRealBatteryInfo,
  detectRealNetworkInfo,
} from '@/src/lib/device/deviceTelemetry';
import type { DeviceBatteryInfo, DeviceNetworkInfo, DeviceRemoteAlarmState, DeviceStatus, TrackedDevice } from '@/src/types/tami';

async function saveSwTokenToIdb(uid: string, deviceId: string, swToken: string): Promise<void> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return;
  try {
    const req = indexedDB.open(TAMI_DEVICE_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TAMI_DEVICE_IDB_STORE)) {
        db.createObjectStore(TAMI_DEVICE_IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction(TAMI_DEVICE_IDB_STORE, 'readwrite');
        tx.objectStore(TAMI_DEVICE_IDB_STORE).put(
          { uid, deviceId, swToken, updatedAtMs: Date.now() },
          'device_meta'
        );
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      } catch {
        db.close();
      }
    };
  } catch {
    // Ignore IDB failure
  }
}

async function getBearer(): Promise<string | null> {
  await auth.authStateReady();
  const u = auth.currentUser;
  if (!u) return null;
  return u.getIdToken();
}

export async function registerCurrentDevice(pushSubscribed?: boolean): Promise<{
  ok: boolean;
  device?: TrackedDevice;
  isRestricted?: boolean;
}> {
  const token = await getBearer();
  if (!token || !auth.currentUser) return { ok: false };

  const meta = detectDeviceMetadata();
  const [batteryInfo, networkInfo] = await Promise.all([
    detectRealBatteryInfo().catch(() => null),
    Promise.resolve(detectRealNetworkInfo()),
  ]);

  const res = await fetch('/api/devices/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify({
      ...meta,
      batteryInfo,
      networkInfo,
      lastSyncedAtMs: Date.now(),
      ...(typeof pushSubscribed === 'boolean' ? { pushSubscribed } : {}),
    }),
  });

  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    device?: TrackedDevice;
    isRestricted?: boolean;
    swToken?: string;
  } | null;

  if (!res.ok || !data?.ok || !data.device) {
    return { ok: false };
  }

  if (data.swToken && auth.currentUser?.uid) {
    await saveSwTokenToIdb(auth.currentUser.uid, meta.deviceId, data.swToken);
  } else {
    await syncDeviceAuthContextToIdb(auth.currentUser?.uid || null);
  }

  return {
    ok: true,
    device: data.device,
    isRestricted: Boolean(data.isRestricted),
  };
}

export async function fetchTrackedDevices(): Promise<TrackedDevice[]> {
  const token = await getBearer();
  if (!token) return [];
  const res = await fetch('/api/devices', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const data = (await res.json().catch(() => null)) as { ok?: boolean; devices?: TrackedDevice[] } | null;
  return Array.isArray(data?.devices) ? data!.devices : [];
}

export async function reverseGeocodeCoords(lat: number, lng: number): Promise<string> {
  try {
    const token = await getBearer();
    if (!token) return `Tọa độ ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const res = await fetch(
      `/api/geocode/reverse?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
        },
      }
    );
    if (!res.ok) return `Tọa độ ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const json = (await res.json().catch(() => null)) as { address?: string } | null;
    return json?.address || `Tọa độ ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  } catch {
    return `Tọa độ ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
}

export async function publishCurrentDeviceLocation(params: {
  lat: number;
  lng: number;
  accuracy?: number;
  address?: string;
  source?: 'gps' | 'ip' | 'manual' | 'sw';
  persistRest?: boolean;
}): Promise<TrackedDevice | null> {
  const deviceId = getPersistentDeviceId();
  const updatedAtMs = Date.now();

  void saveCachedLocationToIdb({
    lat: params.lat,
    lng: params.lng,
    accuracy: params.accuracy,
    address: params.address,
    source: params.source || 'gps',
    updatedAtMs,
  });

  callSignalingClient.emitDeviceLocationStream({
    deviceId,
    lat: params.lat,
    lng: params.lng,
    accuracy: params.accuracy,
    address: params.address,
    source: params.source || 'gps',
    updatedAtMs,
  });

  if (params.persistRest === false) return null;

  const token = await getBearer();
  if (!token) return null;

  const res = await fetch('/api/devices/location', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify({
      deviceId,
      lat: params.lat,
      lng: params.lng,
      accuracy: params.accuracy,
      address: params.address,
      source: params.source || 'gps',
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as { ok?: boolean; device?: TrackedDevice } | null;
  return data?.device || null;
}

export async function requestRemoteDeviceLocationPing(targetDeviceId: string): Promise<{
  ok: boolean;
  socketOnline?: boolean;
  pushSentCount?: number;
  error?: string;
}> {
  const token = await getBearer();
  if (!token) return { ok: false, error: 'Chưa đăng nhập' };
  const res = await fetch('/api/devices/ping-remote', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify({
      targetDeviceId,
      callerDeviceId: getPersistentDeviceId(),
    }),
  });
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data?.ok) {
    return { ok: false, error: data?.message || 'Không gửi được yêu cầu định vị từ xa.' };
  }
  return {
    ok: true,
    socketOnline: Boolean(data.socketOnline),
    pushSentCount: Number(data.pushResult?.sentCount || 0),
  };
}

export async function performDeviceSecurityAction(params: {
  subAction: 'lock' | 'mark_lost' | 'remote_logout' | 'unlock' | 'rename' | 'delete';
  targetDeviceId: string;
  lostMessage?: string;
  deviceName?: string;
}): Promise<{ ok: boolean; device?: TrackedDevice; message?: string }> {
  const token = await getBearer();
  if (!token) return { ok: false, message: 'Chưa đăng nhập.' };

  const meta = detectDeviceMetadata();
  const res = await fetch('/api/devices/action', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify({
      subAction: params.subAction,
      targetDeviceId: params.targetDeviceId,
      callerDeviceId: meta.deviceId,
      callerDeviceName: meta.deviceName,
      lostMessage: params.lostMessage,
      deviceName: params.deviceName,
    }),
  });

  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data?.ok) {
    return {
      ok: false,
      message: data?.message || data?.error || `Thao tác thất bại (HTTP ${res.status}).`,
    };
  }
  return {
    ok: true,
    device: data.device as TrackedDevice | undefined,
  };
}

export async function playRemoteDeviceSound(targetDeviceId: string): Promise<{
  ok: boolean;
  socketOnline?: boolean;
  pushSentCount?: number;
  device?: TrackedDevice;
  error?: string;
}> {
  const token = await getBearer();
  if (!token) return { ok: false, error: 'Chưa đăng nhập' };
  const meta = detectDeviceMetadata();
  const res = await fetch('/api/devices/play-sound', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify({
      targetDeviceId,
      callerDeviceId: meta.deviceId,
      callerDeviceName: meta.deviceName,
    }),
  });
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data?.ok) {
    return {
      ok: false,
      error: data?.message || data?.error || 'Không gửi được lệnh phát âm thanh từ xa.',
    };
  }
  return {
    ok: true,
    socketOnline: Boolean(data.socketOnline),
    pushSentCount: Number(data.pushResult?.sentCount || 0),
    device: data.device as TrackedDevice | undefined,
  };
}

export async function stopRemoteDeviceSound(targetDeviceId: string): Promise<{
  ok: boolean;
  device?: TrackedDevice;
  error?: string;
}> {
  const token = await getBearer();
  if (!token) return { ok: false, error: 'Chưa đăng nhập' };
  const res = await fetch('/api/devices/stop-sound', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify({
      targetDeviceId,
      callerDeviceId: getPersistentDeviceId(),
    }),
  });
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data?.ok) {
    return {
      ok: false,
      error: data?.message || data?.error || 'Không thể dừng phát âm thanh từ xa.',
    };
  }
  return {
    ok: true,
    device: data.device as TrackedDevice | undefined,
  };
}

export async function checkCurrentDeviceLockStatus(): Promise<{
  ok: boolean;
  known: boolean;
  isRestricted: boolean;
  status: DeviceStatus;
  lostMessage: string;
  lockedByUid?: string | null;
  lockedByDeviceId?: string | null;
  lockedByDeviceName?: string | null;
  lockedAtMs?: number | null;
  activeAlarm?: DeviceRemoteAlarmState | null;
  updatedAtMs: number;
}> {
  const deviceId = getPersistentDeviceId();
  try {
    const token = await getBearer().catch(() => null);
    const swMeta = !token ? await getSwMetaFromIdb().catch(() => null) : null;
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
      Object.assign(headers, getTwoFactorAuthHeaders(auth.currentUser?.uid));
    } else if (swMeta?.swToken) {
      headers['x-tami-sw-token'] = swMeta.swToken;
    }
    const qs = new URLSearchParams({ deviceId });
    if (!token && swMeta?.uid) {
      qs.set('uid', swMeta.uid);
    }
    const res = await fetch(`/api/devices/check?${qs.toString()}`, {
      method: 'GET',
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      cache: 'no-store',
    });
    if (!res.ok) {
      return {
        ok: false,
        known: false,
        isRestricted: false,
        status: 'active',
        lostMessage: '',
        updatedAtMs: 0,
      };
    }
    const data = (await res.json().catch(() => null)) as any;
    return {
      ok: Boolean(data?.ok),
      known: Boolean(data?.known),
      isRestricted: Boolean(data?.isRestricted),
      status: (data?.status as DeviceStatus) || 'active',
      lostMessage: typeof data?.lostMessage === 'string' ? data.lostMessage : '',
      lockedByUid: typeof data?.lockedByUid === 'string' ? data.lockedByUid : null,
      lockedByDeviceId: typeof data?.lockedByDeviceId === 'string' ? data.lockedByDeviceId : null,
      lockedByDeviceName:
        typeof data?.lockedByDeviceName === 'string' ? data.lockedByDeviceName : null,
      lockedAtMs: typeof data?.lockedAtMs === 'number' ? data.lockedAtMs : null,
      activeAlarm: (data?.activeAlarm as DeviceRemoteAlarmState | null) || null,
      updatedAtMs: typeof data?.updatedAtMs === 'number' ? data.updatedAtMs : 0,
    };
  } catch {
    return {
      ok: false,
      known: false,
      isRestricted: false,
      status: 'active',
      lostMessage: '',
      updatedAtMs: 0,
    };
  }
}

export async function captureSingleHighAccuracyGps(): Promise<{
  lat: number;
  lng: number;
  accuracy: number;
  address: string;
}> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Trình duyệt không hỗ trợ định vị GPS.');
  }

  const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 4000,
    });
  });

  const lat = Number(pos.coords.latitude.toFixed(6));
  const lng = Number(pos.coords.longitude.toFixed(6));
  const accuracy = Math.round(pos.coords.accuracy || 20);
  const address = await reverseGeocodeCoords(lat, lng);
  return { lat, lng, accuracy, address };
}
