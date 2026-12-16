import type { DeviceStatus } from '@/src/types/tami';

const STORAGE_E2EE_DEVICE_ID_KEY = 'tami_e2ee_device_id_v2';
const STORAGE_DEVICE_ID_KEY = 'tami_device_id';
const STORAGE_LOCK_TOMBSTONE_KEY = 'tami_device_lock_tombstone_v1';
const STORAGE_DEVICE_NAME_KEY = 'tami_device_custom_name_v1';

export const TAMI_DEVICE_IDB_NAME = 'tami_device_db';
export const TAMI_DEVICE_IDB_STORE = 'device_state';

export interface DeviceLockTombstone {
  deviceId: string;
  uid?: string;
  status: Exclude<DeviceStatus, 'active'>;
  lostMessage: string;
  lockedByUid?: string | null;
  lockedByDeviceId?: string | null;
  lockedByDeviceName?: string | null;
  lockedAtMs?: number | null;
  updatedAtMs: number;
}

export interface CachedDeviceLocation {
  lat: number;
  lng: number;
  accuracy?: number;
  address?: string;
  source?: string;
  updatedAtMs: number;
}

function openDeviceIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(TAMI_DEVICE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(TAMI_DEVICE_IDB_STORE)) {
          db.createObjectStore(TAMI_DEVICE_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openDeviceIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(TAMI_DEVICE_IDB_STORE, 'readwrite');
      tx.objectStore(TAMI_DEVICE_IDB_STORE).put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDeviceIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TAMI_DEVICE_IDB_STORE, 'readonly');
      const req = tx.objectStore(TAMI_DEVICE_IDB_STORE).get(key);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as T) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export function getPersistentDeviceId(): string {
  if (typeof window === 'undefined') return 'dev-server';
  let id =
    window.localStorage.getItem(STORAGE_DEVICE_ID_KEY) ||
    window.localStorage.getItem(STORAGE_E2EE_DEVICE_ID_KEY);

  if (!id) {
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    id = `dev-${rand}`;
  }

  try {
    window.localStorage.setItem(STORAGE_DEVICE_ID_KEY, id);
    window.localStorage.setItem(STORAGE_E2EE_DEVICE_ID_KEY, id);
  } catch {
    // Ignore private browsing quota errors
  }

  void idbSet('device_meta', { deviceId: id, updatedAtMs: Date.now() });
  return id;
}

export interface StoredDeviceMeta {
  deviceId: string;
  uid?: string | null;
  swToken?: string | null;
  updatedAtMs: number;
}

export async function getSwMetaFromIdb(): Promise<StoredDeviceMeta | null> {
  return idbGet<StoredDeviceMeta>('device_meta');
}

export async function syncDeviceAuthContextToIdb(uid: string | null): Promise<void> {
  const deviceId = getPersistentDeviceId();
  if (!uid) {
    await idbSet('device_meta', {
      deviceId,
      uid: null,
      swToken: null,
      updatedAtMs: Date.now(),
    });
    return;
  }
  const existing = await idbGet<StoredDeviceMeta>('device_meta');
  await idbSet('device_meta', {
    deviceId,
    uid,
    swToken: existing?.uid === uid ? existing.swToken ?? null : null,
    updatedAtMs: Date.now(),
  });
}

export async function saveCachedLocationToIdb(loc: CachedDeviceLocation): Promise<void> {
  await idbSet('last_location', loc);
}

export async function clearSessionDeviceStateFromIdb(
  preserveLockTombstone = false
): Promise<void> {
  const deviceId = getPersistentDeviceId();
  await idbSet('device_meta', {
    deviceId,
    uid: null,
    swToken: null,
    updatedAtMs: Date.now(),
  });
  await idbSet('last_location', null);
  if (!preserveLockTombstone) {
    await clearLocalLockTombstone();
  }
}

export function getLocalLockTombstone(): DeviceLockTombstone | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_LOCK_TOMBSTONE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DeviceLockTombstone;
    if (!parsed || !parsed.status || parsed.status === ('active' as any)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getLockTombstoneAsync(): Promise<DeviceLockTombstone | null> {
  const local = getLocalLockTombstone();
  if (local) return local;
  const fromIdb = await idbGet<DeviceLockTombstone>('lock_tombstone');
  if (fromIdb && fromIdb.status) {
    try {
      window.localStorage.setItem(STORAGE_LOCK_TOMBSTONE_KEY, JSON.stringify(fromIdb));
    } catch {
      // Ignore
    }
    return fromIdb;
  }
  return null;
}

export async function setLocalLockTombstone(tombstone: DeviceLockTombstone): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_LOCK_TOMBSTONE_KEY, JSON.stringify(tombstone));
    } catch {
      // Ignore
    }
  }
  await idbSet('lock_tombstone', tombstone);
}

export async function clearLocalLockTombstone(): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_LOCK_TOMBSTONE_KEY);
    } catch {
      // Ignore
    }
  }
  await idbSet('lock_tombstone', null);
}

export function getSavedCustomDeviceName(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(STORAGE_DEVICE_NAME_KEY);
  } catch {
    return null;
  }
}

export function saveCustomDeviceName(name: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_DEVICE_NAME_KEY, name.trim());
  } catch {
    // Ignore
  }
}

export function detectDeviceMetadata(): {
  deviceId: string;
  deviceName: string;
  platform: string;
  browser: string;
  os: string;
} {
  const deviceId = getPersistentDeviceId();
  if (typeof navigator === 'undefined') {
    return {
      deviceId,
      deviceName: 'Tami Web Device',
      platform: 'desktop-web',
      browser: 'Unknown',
      os: 'Unknown',
    };
  }

  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  const isAndroid = /Android/i.test(ua);
  const isStandalone =
    Boolean((navigator as any).standalone) ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;

  let os = 'Web OS';
  if (isIOS) os = /iPad/i.test(ua) ? 'iPadOS' : 'iOS';
  else if (isAndroid) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Google Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Mozilla Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  const platform = isIOS
    ? isStandalone
      ? 'ios-pwa'
      : 'ios-web'
    : isAndroid
      ? isStandalone
        ? 'android-pwa'
        : 'android-web'
      : isStandalone
        ? 'desktop-pwa'
        : 'desktop-web';

  const savedCustom = getSavedCustomDeviceName();
  const deviceName = savedCustom || `${browser} trên ${os}${isStandalone ? ' (PWA)' : ''}`;

  return {
    deviceId,
    deviceName,
    platform,
    browser,
    os,
  };
}
