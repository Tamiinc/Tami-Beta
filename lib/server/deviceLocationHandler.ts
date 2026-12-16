import crypto from 'crypto';
import fs from 'fs';
import {
  createJsonResponse,
  firestoreDeleteDoc,
  firestoreGetDoc,
  firestoreRunQuery,
  firestoreSetDoc,
  getRequestHeader,
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
} from './firebaseServer.js';
import { handleIpLocationRequest } from './ipLocationHandler.js';
import {
  emitDeviceEventToUser,
  emitEventToDevice,
  isDeviceSocketOnline,
  registerDeviceLocationStreamHook,
} from './callSignalingServer.js';
import { sendDeviceRemotePush } from './turnAndPushService.js';

export type ServerDeviceStatus = 'active' | 'locked' | 'lost' | 'logged_out';

export interface ServerDeviceLocationPoint {
  lat: number;
  lng: number;
  accuracy?: number;
  address?: string;
  city?: string;
  country?: string;
  source?: 'gps' | 'ip' | 'manual' | 'sw';
  updatedAtMs: number;
}

export interface ServerDeviceRemoteAlarmState {
  alarmId: string;
  soundType: 'call_waiting';
  audioUrl: string;
  volume: number;
  durationMs: number;
  startedAtMs: number;
  endsAtMs: number;
  triggeredByDeviceId?: string | null;
  triggeredByDeviceName?: string | null;
}

export interface ServerDeviceNetworkInfo {
  type: 'wifi' | 'cellular' | 'ethernet' | 'offline';
  wifiSsid?: string;
  cellularType?: '4G' | '5G' | 'LTE' | '3G';
  simSlot?: 'SIM 1' | 'SIM 2';
  carrier?: string;
  signalStrength?: number; // 1 to 4
  isOnline: boolean;
}

export interface ServerDeviceBatteryInfo {
  levelPercent: number; // 0 to 100
  isCharging: boolean;
  chargingTime?: number;
  dischargingTime?: number;
  updatedAtMs?: number;
}

export interface ServerTrackedDeviceRecord {
  deviceId: string;
  uid: string;
  deviceName: string;
  platform: string;
  browser: string;
  os: string;
  isOnline: boolean;
  pushSubscribed?: boolean;
  ipAddress?: string;
  city?: string;
  country?: string;
  status: ServerDeviceStatus;
  lostMessage?: string;
  lockedByUid?: string | null;
  lockedByDeviceId?: string | null;
  lockedByDeviceName?: string | null;
  lockedAtMs?: number | null;
  activeAlarm?: ServerDeviceRemoteAlarmState | null;
  location?: ServerDeviceLocationPoint | null;
  networkInfo?: ServerDeviceNetworkInfo | null;
  batteryInfo?: ServerDeviceBatteryInfo | null;
  lastSyncedAtMs?: number;
  lastSeenAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

interface PersistedLockStatus {
  deviceId: string;
  uid: string;
  status: ServerDeviceStatus;
  lostMessage: string;
  lockedByUid: string | null;
  lockedByDeviceId: string | null;
  lockedByDeviceName: string | null;
  lockedAtMs: number | null;
  updatedAtMs: number;
}

interface DiskStoreShape {
  devices: Record<string, ServerTrackedDeviceRecord>;
  locksByDeviceId: Record<string, PersistedLockStatus>;
}

const STATE_FILE_PATH = '/tmp/tami_devices_state_v1.json';
const EPHEMERAL_SW_SECRET = crypto.randomBytes(32).toString('hex');
const VALID_DEVICE_ID_REGEX = /^[a-zA-Z0-9_:-]{4,120}$/;

const deviceMap = new Map<string, ServerTrackedDeviceRecord>();
const lockByDeviceIdMap = new Map<string, PersistedLockStatus>();
let storeLoaded = false;
let diskFlushTimer: ReturnType<typeof setTimeout> | null = null;

function ensureStoreLoaded() {
  if (storeLoaded) return;
  storeLoaded = true;
  try {
    if (!fs.existsSync(STATE_FILE_PATH)) return;
    const raw = fs.readFileSync(STATE_FILE_PATH, 'utf8');
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<DiskStoreShape>;
    if (parsed.devices && typeof parsed.devices === 'object') {
      for (const [k, rec] of Object.entries(parsed.devices)) {
        if (rec && rec.deviceId && rec.uid) {
          deviceMap.set(k, rec);
        }
      }
    }
    if (parsed.locksByDeviceId && typeof parsed.locksByDeviceId === 'object') {
      for (const [devId, lock] of Object.entries(parsed.locksByDeviceId)) {
        if (lock && lock.deviceId) {
          lockByDeviceIdMap.set(devId, lock);
        }
      }
    }
  } catch {
    // Ignore corrupt cache and start clean
  }
}

function scheduleDiskFlush() {
  if (diskFlushTimer) return;
  diskFlushTimer = setTimeout(() => {
    diskFlushTimer = null;
    try {
      const payload: DiskStoreShape = {
        devices: Object.fromEntries(deviceMap.entries()),
        locksByDeviceId: Object.fromEntries(lockByDeviceIdMap.entries()),
      };
      fs.writeFileSync(STATE_FILE_PATH, JSON.stringify(payload), 'utf8');
    } catch {
      // Non-fatal in read-only serverless fs
    }
  }, 250);
  diskFlushTimer.unref?.();
}

function makeStoreKey(uid: string, deviceId: string): string {
  return `${uid}::${deviceId}`;
}

function getSwSecret(): string {
  return (
    process.env.DEVICE_TELEMETRY_SECRET?.trim() ||
    process.env.OTP_HMAC_SECRET?.trim() ||
    process.env.VERIFICATION_SIGNING_SECRET?.trim() ||
    EPHEMERAL_SW_SECRET
  );
}

export function createDeviceSwToken(uid: string, deviceId: string): string {
  return crypto
    .createHmac('sha256', getSwSecret())
    .update(`${uid}::${deviceId}`)
    .digest('hex');
}

export function verifyDeviceSwToken(uid: string, deviceId: string, provided: string): boolean {
  if (!uid || !deviceId || !provided) return false;
  const expected = createDeviceSwToken(uid, deviceId);
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sanitizeString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function isValidDeviceId(val: unknown): val is string {
  return typeof val === 'string' && VALID_DEVICE_ID_REGEX.test(val.trim());
}

function isValidCoord(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (
    !Number.isFinite(nLat) ||
    !Number.isFinite(nLng) ||
    nLat < -90 ||
    nLat > 90 ||
    nLng < -180 ||
    nLng > 180
  ) {
    return null;
  }
  return {
    lat: Number(nLat.toFixed(6)),
    lng: Number(nLng.toFixed(6)),
  };
}

function isRestrictedStatus(status: ServerDeviceStatus): boolean {
  return status === 'locked' || status === 'lost' || status === 'logged_out';
}

function syncLockCacheFromRecord(rec: ServerTrackedDeviceRecord) {
  lockByDeviceIdMap.set(rec.deviceId, {
    deviceId: rec.deviceId,
    uid: rec.uid,
    status: rec.status,
    lostMessage: rec.lostMessage || '',
    lockedByUid: rec.lockedByUid ?? null,
    lockedByDeviceId: rec.lockedByDeviceId ?? null,
    lockedByDeviceName: rec.lockedByDeviceName ?? null,
    lockedAtMs: rec.lockedAtMs ?? null,
    updatedAtMs: rec.updatedAtMs,
  });
}

async function persistDeviceToFirestore(
  rec: ServerTrackedDeviceRecord,
  callerIdToken?: string
): Promise<void> {
  const dbToken = await resolveFirestoreBearerToken(callerIdToken).catch(() => null);
  if (!dbToken) return;
  try {
    await firestoreSetDoc(
      `users/${encodeURIComponent(rec.uid)}/tracked_devices/${encodeURIComponent(rec.deviceId)}`,
      rec as unknown as Record<string, unknown>,
      dbToken
    );
  } catch {
    // Non-fatal if Firestore rules have not been updated on the console yet
  }
}

function normalizeActiveAlarm(raw: any, nowMs = Date.now()): ServerDeviceRemoteAlarmState | null {
  if (!raw || typeof raw !== 'object') return null;
  const endsAtMs = Number(raw.endsAtMs || 0);
  if (!Number.isFinite(endsAtMs) || endsAtMs <= nowMs) return null;
  return {
    alarmId: String(raw.alarmId || `alarm-${nowMs}`),
    soundType: 'call_waiting',
    audioUrl: String(raw.audioUrl || '/assets/aistudio/clear_morning_chime__2__86717299.mp3'),
    volume: 1.0,
    durationMs: Number(raw.durationMs || 5 * 60 * 1000),
    startedAtMs: Number(raw.startedAtMs || nowMs),
    endsAtMs,
    triggeredByDeviceId:
      typeof raw.triggeredByDeviceId === 'string' ? raw.triggeredByDeviceId : null,
    triggeredByDeviceName:
      typeof raw.triggeredByDeviceName === 'string' ? raw.triggeredByDeviceName : null,
  };
}

function hydrateRecordFromDoc(
  uid: string,
  d: Record<string, any>,
  nowMs = Date.now()
): ServerTrackedDeviceRecord {
  const remoteUpdatedAt = typeof d.updatedAtMs === 'number' ? d.updatedAtMs : nowMs;
  return {
    deviceId: String(d.deviceId),
    uid,
    deviceName: String(d.deviceName || 'Thiết bị Tami'),
    platform: String(d.platform || 'web'),
    browser: String(d.browser || 'Browser'),
    os: String(d.os || 'Web'),
    isOnline: isDeviceSocketOnline(String(d.deviceId)),
    pushSubscribed: Boolean(d.pushSubscribed),
    ipAddress: typeof d.ipAddress === 'string' ? d.ipAddress : undefined,
    city: typeof d.city === 'string' ? d.city : undefined,
    country: typeof d.country === 'string' ? d.country : undefined,
    status:
      d.status === 'locked' || d.status === 'lost' || d.status === 'logged_out'
        ? d.status
        : 'active',
    lostMessage: typeof d.lostMessage === 'string' ? d.lostMessage : '',
    lockedByUid: typeof d.lockedByUid === 'string' ? d.lockedByUid : null,
    lockedByDeviceId: typeof d.lockedByDeviceId === 'string' ? d.lockedByDeviceId : null,
    lockedByDeviceName: typeof d.lockedByDeviceName === 'string' ? d.lockedByDeviceName : null,
    lockedAtMs: typeof d.lockedAtMs === 'number' ? d.lockedAtMs : null,
    activeAlarm: normalizeActiveAlarm(d.activeAlarm, nowMs),
    location: d.location && typeof d.location === 'object' ? d.location : null,
    lastSeenAtMs: typeof d.lastSeenAtMs === 'number' ? d.lastSeenAtMs : nowMs,
    createdAtMs: typeof d.createdAtMs === 'number' ? d.createdAtMs : nowMs,
    updatedAtMs: remoteUpdatedAt,
  };
}

async function findOrHydrateUserDevice(
  uid: string,
  deviceId: string,
  callerIdToken?: string
): Promise<ServerTrackedDeviceRecord | null> {
  ensureStoreLoaded();
  const key = makeStoreKey(uid, deviceId);
  const existing = deviceMap.get(key);
  if (existing) return existing;

  const dbToken = await resolveFirestoreBearerToken(callerIdToken).catch(() => null);
  if (!dbToken) return null;
  try {
    const snap = await firestoreGetDoc(
      `users/${encodeURIComponent(uid)}/tracked_devices/${encodeURIComponent(deviceId)}`,
      dbToken
    );
    if (snap.exists && snap.data && snap.data.deviceId) {
      const merged = hydrateRecordFromDoc(uid, snap.data);
      deviceMap.set(key, merged);
      syncLockCacheFromRecord(merged);
      scheduleDiskFlush();
      return merged;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

async function hydrateUserDevicesFromFirestore(
  uid: string,
  callerIdToken?: string
): Promise<ServerTrackedDeviceRecord[]> {
  ensureStoreLoaded();
  const nowMs = Date.now();
  const dbToken = await resolveFirestoreBearerToken(callerIdToken).catch(() => null);
  if (dbToken) {
    try {
      const rows = await firestoreRunQuery(
        {
          from: [{ collectionId: 'tracked_devices', allDescendants: false }],
          limit: 50,
        },
        dbToken,
        `users/${encodeURIComponent(uid)}`
      );
      for (const row of rows) {
        const d = row.data;
        if (!d || typeof d.deviceId !== 'string') continue;
        const key = makeStoreKey(uid, d.deviceId);
        const existing = deviceMap.get(key);
        const remoteUpdatedAt = typeof d.updatedAtMs === 'number' ? d.updatedAtMs : 0;
        if (!existing || remoteUpdatedAt >= (existing.updatedAtMs || 0)) {
          const merged = hydrateRecordFromDoc(uid, d, nowMs);
          deviceMap.set(key, merged);
          syncLockCacheFromRecord(merged);
        }
      }
      scheduleDiskFlush();
    } catch {
      // Non-fatal fallback to local server cache
    }
  }

  const out: ServerTrackedDeviceRecord[] = [];
  for (const rec of deviceMap.values()) {
    if (rec.uid === uid) {
      const freshAlarm = normalizeActiveAlarm(rec.activeAlarm, nowMs);
      if (rec.activeAlarm && !freshAlarm) {
        rec.activeAlarm = null;
      }
      out.push({
        ...rec,
        activeAlarm: freshAlarm,
        isOnline: isDeviceSocketOnline(rec.deviceId) || rec.isOnline,
      });
    }
  }
  return out.sort((a, b) => (b.lastSeenAtMs || 0) - (a.lastSeenAtMs || 0));
}

// Register Socket.IO real-time GPS stream hook so streamed frames persist
registerDeviceLocationStreamHook((frame) => {
  ensureStoreLoaded();
  const key = makeStoreKey(frame.uid, frame.deviceId);
  const existing = deviceMap.get(key);
  if (!existing) return;
  existing.isOnline = true;
  existing.lastSeenAtMs = frame.updatedAtMs;
  existing.updatedAtMs = frame.updatedAtMs;
  existing.location = {
    ...(existing.location || {}),
    lat: frame.lat,
    lng: frame.lng,
    ...(typeof frame.accuracy === 'number' ? { accuracy: frame.accuracy } : {}),
    ...(frame.address ? { address: frame.address } : {}),
    source:
      frame.source === 'ip' || frame.source === 'manual' || frame.source === 'sw'
        ? frame.source
        : 'gps',
    updatedAtMs: frame.updatedAtMs,
  };
  deviceMap.set(key, existing);
  scheduleDiskFlush();
});

export async function handleReverseGeocodeRequest(req: {
  httpMethod: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
}) {
  const method = (req.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return createJsonResponse(204, {});
  }
  if (method !== 'GET') {
    return createJsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  try {
    await requireAuthenticatedCaller(req.headers);
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, { ok: false, error: err.message });
    }
    return createJsonResponse(401, { ok: false, error: 'UNAUTHORIZED' });
  }

  const latParam = Array.isArray(req.query?.lat) ? req.query?.lat[0] : req.query?.lat;
  const lngParam = Array.isArray(req.query?.lng) ? req.query?.lng[0] : req.query?.lng;
  const coords = isValidCoord(latParam, lngParam);
  if (!coords) {
    return createJsonResponse(400, { ok: false, error: 'INVALID_COORDINATES' });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(coords.lat)
    )}&lon=${encodeURIComponent(String(coords.lng))}&accept-language=vi`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'TamiChat/27.0 (https://tami-chat.web.app)',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const json = (await res.json().catch(() => null)) as any;
      const address =
        typeof json?.display_name === 'string' && json.display_name.trim()
          ? json.display_name.trim().slice(0, 240)
          : `Tọa độ ${coords.lat}, ${coords.lng}`;
      return createJsonResponse(200, {
        ok: true,
        lat: coords.lat,
        lng: coords.lng,
        address,
        name: typeof json?.name === 'string' ? json.name : undefined,
      });
    }
  } catch {
    // Graceful coordinate fallback
  }

  return createJsonResponse(200, {
    ok: true,
    lat: coords.lat,
    lng: coords.lng,
    address: `Tọa độ ${coords.lat}, ${coords.lng}`,
  });
}

export async function handleDeviceRequest(req: {
  httpMethod: string;
  headers: Record<string, string | string[] | undefined>;
  body?: string | null;
  bodyObj?: Record<string, any>;
  query?: Record<string, string | string[] | undefined>;
  clientIp?: string | null;
  endpointHint?: string;
}) {
  ensureStoreLoaded();
  const method = (req.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return createJsonResponse(204, {});
  }

  let parsedBody: Record<string, any> = req.bodyObj && typeof req.bodyObj === 'object' ? req.bodyObj : {};
  if (req.body && !req.bodyObj) {
    try {
      parsedBody = JSON.parse(req.body);
    } catch {
      parsedBody = {};
    }
  }

  const rawAction =
    req.endpointHint ||
    (Array.isArray(req.query?.action) ? req.query?.action[0] : req.query?.action) ||
    parsedBody.action ||
    (method === 'GET' ? 'list' : 'register');
  const action = String(rawAction || 'list').toLowerCase();

  // 1. Authenticated / SW-token-verified device lock & alarm check endpoint
  if (action === 'check') {
    const rawDeviceId = Array.isArray(req.query?.deviceId)
      ? req.query?.deviceId[0]
      : req.query?.deviceId || parsedBody.deviceId;
    if (!isValidDeviceId(rawDeviceId)) {
      return createJsonResponse(400, { ok: false, error: 'INVALID_DEVICE_ID' });
    }
    const cleanId = rawDeviceId.trim();
    const swTokenHeader = getRequestHeader(req.headers, 'x-tami-sw-token').trim();
    const swTokenQuery = Array.isArray(req.query?.swToken)
      ? req.query?.swToken[0]
      : req.query?.swToken;
    const candidateUidRaw = Array.isArray(req.query?.uid)
      ? req.query?.uid[0]
      : req.query?.uid || parsedBody.uid;
    const candidateUid = sanitizeString(candidateUidRaw, 128);
    const swTokenCandidate = swTokenHeader || sanitizeString(swTokenQuery || parsedBody.swToken, 128);

    let authorizedUid = '';
    let idToken: string | undefined;
    try {
      const caller = await requireAuthenticatedCaller(req.headers);
      authorizedUid = caller.user.uid;
      idToken = caller.idToken;
    } catch {
      if (candidateUid && verifyDeviceSwToken(candidateUid, cleanId, swTokenCandidate)) {
        authorizedUid = candidateUid;
      } else {
        return createJsonResponse(401, {
          ok: false,
          error: 'UNAUTHORIZED_DEVICE_CHECK',
          known: false,
          isRestricted: false,
          status: 'active',
          lostMessage: '',
          updatedAtMs: 0,
        });
      }
    }

    const nowMs = Date.now();
    const scopedKey = makeStoreKey(authorizedUid, cleanId);
    let matchedDev: ServerTrackedDeviceRecord | null = deviceMap.get(scopedKey) || null;
    const rawLock = lockByDeviceIdMap.get(cleanId);
    let lock = rawLock && rawLock.uid === authorizedUid ? rawLock : undefined;

    if (!matchedDev && idToken) {
      matchedDev = await findOrHydrateUserDevice(authorizedUid, cleanId, idToken).catch(() => null);
      if (matchedDev) {
        const refreshedLock = lockByDeviceIdMap.get(cleanId);
        lock = refreshedLock && refreshedLock.uid === authorizedUid ? refreshedLock : undefined;
      }
    }

    const status: ServerDeviceStatus = matchedDev?.status || lock?.status || 'active';
    const activeAlarm = normalizeActiveAlarm(matchedDev?.activeAlarm, nowMs);
    return createJsonResponse(200, {
      ok: true,
      known: Boolean(matchedDev || lock),
      deviceId: cleanId,
      isRestricted: isRestrictedStatus(status),
      status,
      lostMessage: matchedDev?.lostMessage || lock?.lostMessage || '',
      lockedByUid: matchedDev?.lockedByUid ?? lock?.lockedByUid ?? null,
      lockedByDeviceId: matchedDev?.lockedByDeviceId ?? lock?.lockedByDeviceId ?? null,
      lockedByDeviceName: matchedDev?.lockedByDeviceName ?? lock?.lockedByDeviceName ?? null,
      lockedAtMs: matchedDev?.lockedAtMs ?? lock?.lockedAtMs ?? null,
      activeAlarm,
      updatedAtMs: matchedDev?.updatedAtMs || lock?.updatedAtMs || 0,
    });
  }

  // 2. Service Worker background location / ping acknowledgment endpoint
  if (action === 'sw-location') {
    if (method !== 'POST') {
      return createJsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    let uid = '';
    let idToken: string | undefined;
    const swTokenHeader = getRequestHeader(req.headers, 'x-tami-sw-token').trim();
    const rawDevId = parsedBody.deviceId;
    if (!isValidDeviceId(rawDevId)) {
      return createJsonResponse(400, { ok: false, error: 'INVALID_DEVICE_ID' });
    }
    const deviceId = rawDevId.trim();

    try {
      const caller = await requireAuthenticatedCaller(req.headers);
      uid = caller.user.uid;
      idToken = caller.idToken;
    } catch {
      const candidateUid = sanitizeString(parsedBody.uid, 128);
      const tokenCandidate = swTokenHeader || sanitizeString(parsedBody.swToken, 128);
      if (candidateUid && verifyDeviceSwToken(candidateUid, deviceId, tokenCandidate)) {
        uid = candidateUid;
      } else {
        return createJsonResponse(401, { ok: false, error: 'UNAUTHORIZED_SW_PING' });
      }
    }

    const key = makeStoreKey(uid, deviceId);
    const existing = deviceMap.get(key);
    const nowMs = Date.now();
    const coords = isValidCoord(parsedBody.lat, parsedBody.lng);

    if (existing) {
      existing.lastSeenAtMs = nowMs;
      existing.updatedAtMs = nowMs;
      if (coords) {
        existing.location = {
          ...(existing.location || {}),
          lat: coords.lat,
          lng: coords.lng,
          accuracy:
            typeof parsedBody.accuracy === 'number' && Number.isFinite(parsedBody.accuracy)
              ? Math.round(parsedBody.accuracy)
              : existing.location?.accuracy,
          address: sanitizeString(parsedBody.address, 240) || existing.location?.address,
          source: 'sw',
          updatedAtMs: nowMs,
        };
      }
      deviceMap.set(key, existing);
      scheduleDiskFlush();
      void persistDeviceToFirestore(existing, idToken);

      emitDeviceEventToUser(uid, 'device:location_update', {
        uid,
        deviceId,
        isOnline: existing.isOnline,
        location: existing.location,
        updatedAtMs: nowMs,
      });
    }

    return createJsonResponse(200, { ok: true, updatedAtMs: nowMs });
  }

  // All remaining routes require an authenticated Firebase caller
  let caller: Awaited<ReturnType<typeof requireAuthenticatedCaller>>;
  try {
    caller = await requireAuthenticatedCaller(req.headers);
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, { ok: false, error: err.message });
    }
    return createJsonResponse(401, { ok: false, error: 'UNAUTHORIZED' });
  }

  const uid = caller.user.uid;
  const idToken = caller.idToken;

  // 3. List signed-in devices
  if (action === 'list' && method === 'GET') {
    const devices = await hydrateUserDevicesFromFirestore(uid, idToken);
    return createJsonResponse(200, {
      ok: true,
      devices,
    });
  }

  // 4. Register / heartbeat current device
  if (action === 'register' && method === 'POST') {
    const rawDevId = parsedBody.deviceId;
    if (!isValidDeviceId(rawDevId)) {
      return createJsonResponse(400, { ok: false, error: 'INVALID_DEVICE_ID' });
    }
    const deviceId = rawDevId.trim();
    const key = makeStoreKey(uid, deviceId);
    const nowMs = Date.now();

    let existing = deviceMap.get(key);
    if (!existing) {
      const dbToken = await resolveFirestoreBearerToken(idToken).catch(() => null);
      if (dbToken) {
        try {
          const snap = await firestoreGetDoc(
            `users/${encodeURIComponent(uid)}/tracked_devices/${encodeURIComponent(deviceId)}`,
            dbToken
          );
          if (snap.exists && snap.data) {
            existing = snap.data as unknown as ServerTrackedDeviceRecord;
          }
        } catch {
          // Ignore
        }
      }
    }

    const existingLock = lockByDeviceIdMap.get(deviceId);
    let ipAddress = existing?.ipAddress;
    let city = existing?.city;
    let country = existing?.country;
    let initialLocation = existing?.location || null;

    if (!ipAddress || !initialLocation) {
      try {
        const ipRes = await handleIpLocationRequest({
          httpMethod: 'GET',
          headers: req.headers,
          clientIp: req.clientIp,
        });
        if (ipRes.statusCode === 200 && ipRes.body) {
          const geo = JSON.parse(ipRes.body);
          if (geo?.ip) ipAddress = String(geo.ip);
          if (geo?.city) city = String(geo.city);
          if (geo?.country) country = String(geo.country);
          if (
            !initialLocation &&
            typeof geo?.latitude === 'number' &&
            typeof geo?.longitude === 'number'
          ) {
            initialLocation = {
              lat: Number(geo.latitude.toFixed(6)),
              lng: Number(geo.longitude.toFixed(6)),
              accuracy: 5000,
              address: [geo.city, geo.country].filter(Boolean).join(', ') || 'Ước tính theo IP',
              city: geo.city || undefined,
              country: geo.country || undefined,
              source: 'ip',
              updatedAtMs: nowMs,
            };
          }
        }
      } catch {
        // Non-fatal IP fallback
      }
    }

    const effectiveStatus: ServerDeviceStatus =
      existingLock && existingLock.uid === uid
        ? existingLock.status
        : existing?.status || 'active';

    const record: ServerTrackedDeviceRecord = {
      deviceId,
      uid,
      deviceName:
        sanitizeString(parsedBody.deviceName, 80) || existing?.deviceName || 'Thiết bị Tami',
      platform: sanitizeString(parsedBody.platform, 40) || existing?.platform || 'desktop-web',
      browser: sanitizeString(parsedBody.browser, 40) || existing?.browser || 'Browser',
      os: sanitizeString(parsedBody.os, 40) || existing?.os || 'Web',
      isOnline: true,
      pushSubscribed:
        typeof parsedBody.pushSubscribed === 'boolean'
          ? parsedBody.pushSubscribed
          : existing?.pushSubscribed ?? false,
      ipAddress,
      city,
      country,
      status: effectiveStatus,
      lostMessage: existingLock?.lostMessage ?? existing?.lostMessage ?? '',
      lockedByUid: existingLock?.lockedByUid ?? existing?.lockedByUid ?? null,
      lockedByDeviceId: existingLock?.lockedByDeviceId ?? existing?.lockedByDeviceId ?? null,
      lockedByDeviceName: existingLock?.lockedByDeviceName ?? existing?.lockedByDeviceName ?? null,
      lockedAtMs: existingLock?.lockedAtMs ?? existing?.lockedAtMs ?? null,
      activeAlarm: normalizeActiveAlarm(existing?.activeAlarm, nowMs),
      location: initialLocation,
      networkInfo: (parsedBody.networkInfo as ServerDeviceNetworkInfo) || existing?.networkInfo || null,
      batteryInfo: (parsedBody.batteryInfo as ServerDeviceBatteryInfo) || existing?.batteryInfo || null,
      lastSyncedAtMs:
        typeof parsedBody.lastSyncedAtMs === 'number' ? parsedBody.lastSyncedAtMs : nowMs,
      lastSeenAtMs: nowMs,
      createdAtMs: existing?.createdAtMs || nowMs,
      updatedAtMs: nowMs,
    };

    deviceMap.set(key, record);
    syncLockCacheFromRecord(record);
    scheduleDiskFlush();
    await persistDeviceToFirestore(record, idToken);

    emitDeviceEventToUser(uid, 'device:updated', record);

    return createJsonResponse(200, {
      ok: true,
      device: record,
      isRestricted: isRestrictedStatus(record.status),
      swToken: createDeviceSwToken(uid, deviceId),
    });
  }

  // 5. Update GPS/manual location for a device
  if (action === 'location' && method === 'POST') {
    const rawDevId = parsedBody.deviceId;
    if (!isValidDeviceId(rawDevId)) {
      return createJsonResponse(400, { ok: false, error: 'INVALID_DEVICE_ID' });
    }
    const coords = isValidCoord(parsedBody.lat, parsedBody.lng);
    if (!coords) {
      return createJsonResponse(400, { ok: false, error: 'INVALID_COORDINATES' });
    }

    const deviceId = rawDevId.trim();
    const key = makeStoreKey(uid, deviceId);
    const nowMs = Date.now();
    const existing = deviceMap.get(key);
    if (!existing) {
      return createJsonResponse(404, { ok: false, error: 'DEVICE_NOT_REGISTERED' });
    }

    const accuracy =
      typeof parsedBody.accuracy === 'number' && Number.isFinite(parsedBody.accuracy) && parsedBody.accuracy >= 0
        ? Math.min(100000, Math.round(parsedBody.accuracy))
        : existing.location?.accuracy;
    const address =
      sanitizeString(parsedBody.address, 240) || existing.location?.address || undefined;
    const source: ServerDeviceLocationPoint['source'] =
      parsedBody.source === 'ip' || parsedBody.source === 'manual' || parsedBody.source === 'sw'
        ? parsedBody.source
        : 'gps';

    existing.isOnline = true;
    existing.lastSeenAtMs = nowMs;
    existing.lastSyncedAtMs = nowMs;
    existing.updatedAtMs = nowMs;
    if (parsedBody.networkInfo) {
      existing.networkInfo = parsedBody.networkInfo as ServerDeviceNetworkInfo;
    }
    if (parsedBody.batteryInfo) {
      existing.batteryInfo = parsedBody.batteryInfo as ServerDeviceBatteryInfo;
    }
    existing.location = {
      lat: coords.lat,
      lng: coords.lng,
      accuracy,
      address,
      city: sanitizeString(parsedBody.city, 80) || existing.city,
      country: sanitizeString(parsedBody.country, 80) || existing.country,
      source,
      updatedAtMs: nowMs,
    };

    deviceMap.set(key, existing);
    scheduleDiskFlush();
    void persistDeviceToFirestore(existing, idToken);

    emitDeviceEventToUser(uid, 'device:location_update', {
      uid,
      deviceId,
      isOnline: true,
      location: existing.location,
      updatedAtMs: nowMs,
    });

    return createJsonResponse(200, {
      ok: true,
      device: existing,
    });
  }

  // 6. Ping remote device to request immediate geolocation (even via Web Push when closed)
  if (action === 'ping-remote' && method === 'POST') {
    const targetDeviceId = parsedBody.targetDeviceId;
    if (!isValidDeviceId(targetDeviceId)) {
      return createJsonResponse(400, { ok: false, error: 'INVALID_TARGET_DEVICE_ID' });
    }
    const cleanTargetId = targetDeviceId.trim();
    const target = await findOrHydrateUserDevice(uid, cleanTargetId, idToken);
    if (!target) {
      return createJsonResponse(404, { ok: false, error: 'DEVICE_NOT_FOUND' });
    }

    const callerDeviceId = sanitizeString(parsedBody.callerDeviceId, 120);
    const nowMs = Date.now();
    const pingPayload = {
      uid,
      targetDeviceId: cleanTargetId,
      requestedByDeviceId: callerDeviceId || null,
      requestedAtMs: nowMs,
    };

    const reachedDevPing = emitEventToDevice(cleanTargetId, 'device:ping_location', pingPayload);
    const reachedUserPing = emitDeviceEventToUser(uid, 'device:ping_location', pingPayload);
    const socketReached = reachedDevPing || reachedUserPing;

    const pushResult = await sendDeviceRemotePush({
      uid,
      targetDeviceId: cleanTargetId,
      dbToken: idToken,
      payload: {
        type: 'TAMI_DEVICE_LOCATION_PING',
        uid,
        targetDeviceId: cleanTargetId,
        requestedAtMs: nowMs,
        title: 'Tami Định vị · Yêu cầu cập nhật vị trí',
        body: `Đang xác định vị trí thiết bị ${target.deviceName}`,
      },
    }).catch(() => ({ configured: false, sentCount: 0, failedCount: 0 }));

    logServerEvent('remote_device_location_ping', {
      uid,
      targetDeviceId: cleanTargetId,
      socketReached,
      pushSent: pushResult.sentCount,
    });

    return createJsonResponse(200, {
      ok: true,
      socketOnline: socketReached,
      pushResult,
      device: target,
    });
  }

  // 6b. Trigger remote 5-minute max-volume call waiting alarm sound on target device
  if (action === 'play-sound' && method === 'POST') {
    const targetDeviceId = parsedBody.targetDeviceId;
    if (!isValidDeviceId(targetDeviceId)) {
      return createJsonResponse(400, { ok: false, error: 'INVALID_TARGET_DEVICE_ID' });
    }
    const cleanTargetId = targetDeviceId.trim();
    const key = makeStoreKey(uid, cleanTargetId);
    const target = await findOrHydrateUserDevice(uid, cleanTargetId, idToken);
    if (!target) {
      return createJsonResponse(404, { ok: false, error: 'DEVICE_NOT_FOUND' });
    }

    const callerDeviceId = sanitizeString(parsedBody.callerDeviceId, 120) || null;
    const callerRecord = callerDeviceId ? deviceMap.get(makeStoreKey(uid, callerDeviceId)) : null;
    const callerName =
      sanitizeString(parsedBody.callerDeviceName, 80) ||
      callerRecord?.deviceName ||
      'Thiết bị điều khiển Tami';

    const nowMs = Date.now();
    const durationMs = 5 * 60 * 1000;
    const endsAtMs = nowMs + durationMs;
    const alarmState: ServerDeviceRemoteAlarmState = {
      alarmId: `alarm-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
      soundType: 'call_waiting',
      audioUrl: '/assets/aistudio/clear_morning_chime__2__86717299.mp3',
      volume: 1.0,
      durationMs,
      startedAtMs: nowMs,
      endsAtMs,
      triggeredByDeviceId: callerDeviceId,
      triggeredByDeviceName: callerName,
    };

    target.activeAlarm = alarmState;
    target.updatedAtMs = nowMs;
    deviceMap.set(key, target);
    scheduleDiskFlush();
    await persistDeviceToFirestore(target, idToken);

    const soundPayload = {
      uid,
      targetDeviceId: cleanTargetId,
      ...alarmState,
    };

    const reachedDevSound = emitEventToDevice(cleanTargetId, 'device:play_sound', soundPayload);
    const reachedUserSound = emitDeviceEventToUser(uid, 'device:play_sound', soundPayload);
    const socketReached = reachedDevSound || reachedUserSound;
    emitEventToDevice(cleanTargetId, 'device:updated', target);
    emitDeviceEventToUser(uid, 'device:updated', target);

    const pushResult = await sendDeviceRemotePush({
      uid,
      targetDeviceId: cleanTargetId,
      dbToken: idToken,
      payload: {
        type: 'TAMI_DEVICE_PLAY_SOUND',
        uid,
        targetDeviceId: cleanTargetId,
        ...alarmState,
        title: 'Đang tìm thiết bị · Chuông tối đa (5 phút)',
        body: `${callerName} đang phát âm thanh chờ cuộc gọi ở mức to nhất trong 5 phút.`,
      },
    }).catch(() => ({ configured: false, sentCount: 0, failedCount: 0 }));

    logServerEvent('remote_device_play_sound', {
      uid,
      targetDeviceId: cleanTargetId,
      durationMs,
      socketReached,
      pushSent: pushResult.sentCount,
    });

    return createJsonResponse(200, {
      ok: true,
      socketOnline: socketReached,
      pushResult,
      alarm: alarmState,
      device: target,
    });
  }

  // 6c. Stop remote alarm sound on target device
  if (action === 'stop-sound' && method === 'POST') {
    const targetDeviceId = parsedBody.targetDeviceId;
    if (!isValidDeviceId(targetDeviceId)) {
      return createJsonResponse(400, { ok: false, error: 'INVALID_TARGET_DEVICE_ID' });
    }
    const cleanTargetId = targetDeviceId.trim();
    const key = makeStoreKey(uid, cleanTargetId);
    const target = await findOrHydrateUserDevice(uid, cleanTargetId, idToken);
    if (!target) {
      return createJsonResponse(404, { ok: false, error: 'DEVICE_NOT_FOUND' });
    }

    const nowMs = Date.now();
    target.activeAlarm = null;
    target.updatedAtMs = nowMs;
    deviceMap.set(key, target);
    scheduleDiskFlush();
    await persistDeviceToFirestore(target, idToken);

    const stopPayload = {
      uid,
      targetDeviceId: cleanTargetId,
      stoppedAtMs: nowMs,
    };

    emitEventToDevice(cleanTargetId, 'device:stop_sound', stopPayload);
    emitDeviceEventToUser(uid, 'device:stop_sound', stopPayload);
    emitEventToDevice(cleanTargetId, 'device:updated', target);
    emitDeviceEventToUser(uid, 'device:updated', target);

    await sendDeviceRemotePush({
      uid,
      targetDeviceId: cleanTargetId,
      dbToken: idToken,
      payload: {
        type: 'TAMI_DEVICE_STOP_SOUND',
        uid,
        targetDeviceId: cleanTargetId,
        stoppedAtMs: nowMs,
      },
    }).catch(() => null);

    return createJsonResponse(200, {
      ok: true,
      device: target,
    });
  }

  // 7. Device security & management actions (lock, mark_lost, remote_logout, unlock, rename, delete)
  if (action === 'action' || ['lock', 'mark_lost', 'remote_logout', 'unlock', 'rename', 'delete'].includes(action)) {
    if (method !== 'POST') {
      return createJsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }
    const subAction = sanitizeString(parsedBody.subAction || parsedBody.action || action, 40).toLowerCase();
    const targetDeviceId = parsedBody.targetDeviceId;
    const callerDeviceId = parsedBody.callerDeviceId;

    if (!isValidDeviceId(targetDeviceId)) {
      return createJsonResponse(400, { ok: false, error: 'INVALID_TARGET_DEVICE_ID' });
    }
    const cleanTargetId = targetDeviceId.trim();
    const key = makeStoreKey(uid, cleanTargetId);
    const target = await findOrHydrateUserDevice(uid, cleanTargetId, idToken);
    if (!target) {
      return createJsonResponse(404, { ok: false, error: 'DEVICE_NOT_FOUND' });
    }

    const nowMs = Date.now();

    if (subAction === 'lock' || subAction === 'mark_lost' || subAction === 'remote_logout') {
      if (!isValidDeviceId(callerDeviceId)) {
        return createJsonResponse(400, { ok: false, error: 'INVALID_CALLER_DEVICE_ID' });
      }
      const cleanCallerId = callerDeviceId.trim();
      const callerRecord = deviceMap.get(makeStoreKey(uid, cleanCallerId));
      const callerName =
        sanitizeString(parsedBody.callerDeviceName, 80) ||
        callerRecord?.deviceName ||
        'Thiết bị quản trị Tami';

      const nextStatus: ServerDeviceStatus =
        subAction === 'remote_logout'
          ? 'logged_out'
          : subAction === 'mark_lost'
            ? 'lost'
            : 'locked';

      const customLine =
        sanitizeString(parsedBody.lostMessage, 240) ||
        (subAction === 'remote_logout'
          ? 'Phiên đăng nhập trên thiết bị này đã bị ngắt kết nối từ xa bởi chủ sở hữu.'
          : 'Vui lòng liên hệ chủ sở hữu tài khoản Tami Chat để trả lại thiết bị.');

      target.status = nextStatus;
      target.lostMessage = customLine;
      target.lockedByUid = uid;
      target.lockedByDeviceId = cleanCallerId;
      target.lockedByDeviceName = callerName;
      target.lockedAtMs = nowMs;
      target.updatedAtMs = nowMs;

      deviceMap.set(key, target);
      syncLockCacheFromRecord(target);
      scheduleDiskFlush();
      await persistDeviceToFirestore(target, idToken);

      const statusPayload = {
        uid,
        deviceId: cleanTargetId,
        status: target.status,
        lostMessage: target.lostMessage,
        lockedByUid: target.lockedByUid,
        lockedByDeviceId: target.lockedByDeviceId,
        lockedByDeviceName: target.lockedByDeviceName,
        lockedAtMs: target.lockedAtMs,
        updatedAtMs: nowMs,
      };

      emitEventToDevice(cleanTargetId, 'device:status_changed', statusPayload);
      emitDeviceEventToUser(uid, 'device:status_changed', statusPayload);
      emitEventToDevice(cleanTargetId, 'device:updated', target);
      emitDeviceEventToUser(uid, 'device:updated', target);

      await sendDeviceRemotePush({
        uid,
        targetDeviceId: cleanTargetId,
        dbToken: idToken,
        payload: {
          type: 'TAMI_DEVICE_LOCK_EVENT',
          ...statusPayload,
          title: 'Thiết bị này đã bị mất',
          body: customLine,
        },
      }).catch(() => null);

      logServerEvent('device_restricted_remotely', {
        uid,
        targetDeviceId: cleanTargetId,
        subAction,
        callerDeviceId: cleanCallerId,
      });

      return createJsonResponse(200, {
        ok: true,
        device: target,
      });
    }

    if (subAction === 'unlock') {
      if (!isValidDeviceId(callerDeviceId)) {
        return createJsonResponse(400, { ok: false, error: 'INVALID_CALLER_DEVICE_ID' });
      }
      const cleanCallerId = callerDeviceId.trim();

      if (cleanCallerId === cleanTargetId) {
        return createJsonResponse(403, {
          ok: false,
          error: 'SELF_UNLOCK_FORBIDDEN',
          message: 'Thiết bị đang bị khóa không thể tự mở khóa chính mình.',
        });
      }

      if (target.lockedByUid && target.lockedByUid !== uid) {
        return createJsonResponse(403, {
          ok: false,
          error: 'UNLOCK_ACCOUNT_MISMATCH',
          message: 'Chỉ tài khoản đã thực hiện khóa mới có quyền mở khóa thiết bị này.',
        });
      }

      if (target.lockedByDeviceId && target.lockedByDeviceId !== cleanCallerId) {
        return createJsonResponse(403, {
          ok: false,
          error: 'UNLOCK_DEVICE_MISMATCH',
          message: `Chỉ thiết bị đã khóa (${target.lockedByDeviceName || target.lockedByDeviceId}) mới có quyền mở khóa lại thiết bị này.`,
        });
      }

      target.status = 'active';
      target.lostMessage = '';
      target.lockedByUid = null;
      target.lockedByDeviceId = null;
      target.lockedByDeviceName = null;
      target.lockedAtMs = null;
      target.updatedAtMs = nowMs;

      deviceMap.set(key, target);
      syncLockCacheFromRecord(target);
      scheduleDiskFlush();
      await persistDeviceToFirestore(target, idToken);

      const unlockPayload = {
        uid,
        deviceId: cleanTargetId,
        status: 'active',
        lostMessage: '',
        lockedByUid: null,
        lockedByDeviceId: null,
        lockedByDeviceName: null,
        lockedAtMs: null,
        updatedAtMs: nowMs,
      };

      emitEventToDevice(cleanTargetId, 'device:status_changed', unlockPayload);
      emitDeviceEventToUser(uid, 'device:status_changed', unlockPayload);
      emitEventToDevice(cleanTargetId, 'device:updated', target);
      emitDeviceEventToUser(uid, 'device:updated', target);

      await sendDeviceRemotePush({
        uid,
        targetDeviceId: cleanTargetId,
        dbToken: idToken,
        payload: {
          type: 'TAMI_DEVICE_LOCK_EVENT',
          ...unlockPayload,
          title: 'Thiết bị đã được mở khóa',
          body: 'Chủ sở hữu đã mở khóa thiết bị trên Tami Chat.',
        },
      }).catch(() => null);

      logServerEvent('device_unlocked_by_locker', {
        uid,
        targetDeviceId: cleanTargetId,
        callerDeviceId: cleanCallerId,
      });

      return createJsonResponse(200, {
        ok: true,
        device: target,
      });
    }

    if (subAction === 'rename') {
      const nextName = sanitizeString(parsedBody.deviceName, 80);
      if (!nextName) {
        return createJsonResponse(400, { ok: false, error: 'INVALID_DEVICE_NAME' });
      }
      target.deviceName = nextName;
      target.updatedAtMs = nowMs;
      deviceMap.set(key, target);
      scheduleDiskFlush();
      void persistDeviceToFirestore(target, idToken);
      emitDeviceEventToUser(uid, 'device:updated', target);
      return createJsonResponse(200, { ok: true, device: target });
    }

    if (subAction === 'delete') {
      if (isRestrictedStatus(target.status)) {
        if (!isValidDeviceId(callerDeviceId) || callerDeviceId.trim() !== target.lockedByDeviceId) {
          return createJsonResponse(403, {
            ok: false,
            error: 'LOCKED_DEVICE_DELETE_FORBIDDEN',
            message: 'Chỉ thiết bị đã khóa mới có thể gỡ bỏ thiết bị đang bị khóa/mất.',
          });
        }
      }
      deviceMap.delete(key);
      lockByDeviceIdMap.delete(cleanTargetId);
      scheduleDiskFlush();
      const dbToken = await resolveFirestoreBearerToken(idToken).catch(() => null);
      if (dbToken) {
        void firestoreDeleteDoc(
          `users/${encodeURIComponent(uid)}/tracked_devices/${encodeURIComponent(cleanTargetId)}`,
          dbToken
        ).catch(() => {});
      }
      emitDeviceEventToUser(uid, 'device:deleted', { uid, deviceId: cleanTargetId });
      return createJsonResponse(200, { ok: true, deletedDeviceId: cleanTargetId });
    }

    return createJsonResponse(400, { ok: false, error: 'UNSUPPORTED_DEVICE_ACTION' });
  }

  logServerError('unknown_device_endpoint', new Error(`Unknown action: ${action}`), { uid });
  return createJsonResponse(400, { ok: false, error: 'UNKNOWN_DEVICE_ENDPOINT' });
}
