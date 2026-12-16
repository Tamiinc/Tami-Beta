import { auth } from './config';
import { detectDeviceMetadata, getPersistentDeviceId } from '@/src/lib/device/deviceId';
import type {
  TwoFactorDeviceSession,
  TwoFactorSetupPayload,
  TwoFactorStatus,
} from '@/src/types/tami';

const STORAGE_2FA_SESSION_KEY = 'tami_2fa_session_v1';

interface StoredTwoFactorSessionRecord {
  uid: string;
  token: string;
  deviceId: string;
  updatedAtMs: number;
}

export class TwoFactorApiError extends Error {
  code: string;
  status: number;
  lockoutUntilMs?: number | null;
  attemptsRemaining?: number | null;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    options?: {
      code?: string;
      status?: number;
      lockoutUntilMs?: number | null;
      attemptsRemaining?: number | null;
      retryAfterSeconds?: number;
    }
  ) {
    super(message);
    this.name = 'TwoFactorApiError';
    this.code = options?.code || 'TWO_FACTOR_ERROR';
    this.status = options?.status ?? 400;
    this.lockoutUntilMs = options?.lockoutUntilMs ?? null;
    this.attemptsRemaining = options?.attemptsRemaining ?? null;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

function readStoredTwoFactorSessionRecord(): StoredTwoFactorSessionRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_2FA_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTwoFactorSessionRecord>;
    if (
      !parsed ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.token !== 'string' ||
      !parsed.token
    ) {
      return null;
    }
    return {
      uid: parsed.uid,
      token: parsed.token,
      deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : '',
      updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : Date.now(),
    };
  } catch {
    return null;
  }
}

export function getStoredTwoFactorSessionToken(uid?: string | null): string | null {
  const rec = readStoredTwoFactorSessionRecord();
  if (!rec) return null;
  const targetUid = uid ?? auth.currentUser?.uid ?? null;
  if (targetUid && rec.uid !== targetUid) return null;
  const currentDeviceId = getPersistentDeviceId();
  if (rec.deviceId && rec.deviceId !== currentDeviceId) return null;
  return rec.token;
}

export function storeTwoFactorSessionToken(uid: string, token: string): void {
  if (typeof window === 'undefined' || !uid || !token) return;
  try {
    const record: StoredTwoFactorSessionRecord = {
      uid,
      token,
      deviceId: getPersistentDeviceId(),
      updatedAtMs: Date.now(),
    };
    window.localStorage.setItem(STORAGE_2FA_SESSION_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function clearStoredTwoFactorSession(uid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (uid) {
      const rec = readStoredTwoFactorSessionRecord();
      if (rec && rec.uid !== uid) return;
    }
    window.localStorage.removeItem(STORAGE_2FA_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getTwoFactorAuthHeaders(uid?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Tami-Device-Id': getPersistentDeviceId(),
  };
  const token = getStoredTwoFactorSessionToken(uid);
  if (token) {
    headers['X-Tami-2FA-Session'] = token;
  }
  return headers;
}

async function getFreshBearerToken(forceRefresh = false): Promise<{ uid: string; idToken: string }> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const user = auth.currentUser;
  if (!user) {
    throw new TwoFactorApiError('Bạn cần đăng nhập để thực hiện thao tác xác minh hai bước.', {
      code: 'MISSING_AUTH_TOKEN',
      status: 401,
    });
  }
  const idToken = await user.getIdToken(forceRefresh);
  return { uid: user.uid, idToken };
}

async function requestTwoFactorEndpoint<T>(
  action: string,
  options: {
    method: 'GET' | 'POST';
    body?: Record<string, unknown>;
    forceRefreshToken?: boolean;
  }
): Promise<T> {
  const { uid, idToken } = await getFreshBearerToken(options.forceRefreshToken ?? false);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  const endpoint = `/api/2fa?action=${encodeURIComponent(action)}`;

  try {
    const res = await fetch(endpoint, {
      method: options.method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...getTwoFactorAuthHeaders(uid),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok || data.ok === false) {
      const code =
        typeof data.error === 'string' && data.error ? data.error : `HTTP_${res.status}`;
      const message =
        typeof data.message === 'string' && data.message
          ? data.message
          : typeof data.error === 'string' && data.error
            ? data.error
            : `Yêu cầu xác minh hai bước thất bại (HTTP ${res.status}).`;

      throw new TwoFactorApiError(message, {
        code,
        status: res.status,
        lockoutUntilMs: typeof data.lockoutUntilMs === 'number' ? data.lockoutUntilMs : null,
        attemptsRemaining:
          typeof data.attemptsRemaining === 'number' ? data.attemptsRemaining : null,
        retryAfterSeconds:
          typeof data.retryAfterSeconds === 'number' ? data.retryAfterSeconds : undefined,
      });
    }

    return data as T;
  } catch (err: any) {
    if (err instanceof TwoFactorApiError) {
      throw err;
    }
    if (err?.name === 'AbortError') {
      throw new TwoFactorApiError('Hết thời gian chờ phản hồi từ máy chủ 2FA. Vui lòng thử lại.', {
        code: 'REQUEST_TIMEOUT',
        status: 408,
      });
    }
    throw new TwoFactorApiError(err?.message || 'Lỗi kết nối máy chủ xác minh hai bước.', {
      code: 'NETWORK_ERROR',
      status: 500,
    });
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function fetchTwoFactorStatus(forceRefreshToken = false): Promise<TwoFactorStatus> {
  return requestTwoFactorEndpoint<TwoFactorStatus>('status', {
    method: 'GET',
    forceRefreshToken,
  });
}

export async function startTwoFactorSetup(params: {
  mode: 'enable' | 'relink';
  currentOtp?: string;
  recoveryCode?: string;
  forceRefreshToken?: boolean;
}): Promise<TwoFactorSetupPayload> {
  const meta = detectDeviceMetadata();
  return requestTwoFactorEndpoint<TwoFactorSetupPayload>('setup', {
    method: 'POST',
    forceRefreshToken: params.forceRefreshToken ?? true,
    body: {
      mode: params.mode,
      deviceId: meta.deviceId,
      deviceName: meta.deviceName,
      platform: meta.platform,
      browser: meta.browser,
      os: meta.os,
      ...(params.currentOtp ? { currentOtp: params.currentOtp.replace(/\D/g, '').slice(0, 6) } : {}),
      ...(params.recoveryCode ? { recoveryCode: params.recoveryCode.trim().toUpperCase() } : {}),
    },
  });
}

export async function verifyTwoFactorSetup(params: {
  otp: string;
  regenerateRecoveryCodes?: boolean;
}): Promise<{
  ok: boolean;
  enabled: boolean;
  sessionVerified: boolean;
  sessionToken?: string;
  recoveryCodes?: string[];
  relinked?: boolean;
}> {
  const meta = detectDeviceMetadata();
  const res = await requestTwoFactorEndpoint<{
    ok: boolean;
    enabled: boolean;
    sessionVerified: boolean;
    sessionToken?: string;
    recoveryCodes?: string[];
    relinked?: boolean;
  }>('verify_setup', {
    method: 'POST',
    forceRefreshToken: true,
    body: {
      otp: params.otp.replace(/\D/g, '').slice(0, 6),
      deviceId: meta.deviceId,
      deviceName: meta.deviceName,
      platform: meta.platform,
      browser: meta.browser,
      os: meta.os,
      ...(typeof params.regenerateRecoveryCodes === 'boolean'
        ? { regenerateRecoveryCodes: params.regenerateRecoveryCodes }
        : {}),
    },
  });

  const uid = auth.currentUser?.uid;
  if (uid && res.sessionToken) {
    storeTwoFactorSessionToken(uid, res.sessionToken);
  }
  return res;
}

export async function cancelTwoFactorSetup(): Promise<{
  ok: boolean;
  pendingSetup?: boolean;
}> {
  return requestTwoFactorEndpoint<{ ok: boolean; pendingSetup?: boolean }>('cancel_setup', {
    method: 'POST',
    body: {
      deviceId: getPersistentDeviceId(),
    },
  });
}

export async function verifyTwoFactorLogin(otp: string): Promise<{
  ok: boolean;
  sessionVerified: boolean;
  sessionToken?: string;
  isNewDevice?: boolean;
}> {
  const meta = detectDeviceMetadata();
  const res = await requestTwoFactorEndpoint<{
    ok: boolean;
    sessionVerified: boolean;
    sessionToken?: string;
    isNewDevice?: boolean;
  }>('login', {
    method: 'POST',
    body: {
      otp: otp.replace(/\D/g, '').slice(0, 6),
      deviceId: meta.deviceId,
      deviceName: meta.deviceName,
      platform: meta.platform,
      browser: meta.browser,
      os: meta.os,
    },
  });

  const uid = auth.currentUser?.uid;
  if (uid && res.sessionToken) {
    storeTwoFactorSessionToken(uid, res.sessionToken);
  }
  return res;
}

export async function verifyTwoFactorRecovery(recoveryCode: string): Promise<{
  ok: boolean;
  sessionVerified: boolean;
  sessionToken?: string;
  recoveryCodesRemaining?: number;
}> {
  const meta = detectDeviceMetadata();
  const res = await requestTwoFactorEndpoint<{
    ok: boolean;
    sessionVerified: boolean;
    sessionToken?: string;
    recoveryCodesRemaining?: number;
  }>('recovery', {
    method: 'POST',
    body: {
      recoveryCode: recoveryCode.trim().toUpperCase(),
      deviceId: meta.deviceId,
      deviceName: meta.deviceName,
      platform: meta.platform,
      browser: meta.browser,
      os: meta.os,
    },
  });

  const uid = auth.currentUser?.uid;
  if (uid && res.sessionToken) {
    storeTwoFactorSessionToken(uid, res.sessionToken);
  }
  return res;
}

export async function regenerateTwoFactorRecoveryCodes(params: {
  otp: string;
  forceRefreshToken?: boolean;
}): Promise<{
  ok: boolean;
  recoveryCodes: string[];
}> {
  const digits = params.otp.replace(/\D/g, '').slice(0, 6);
  return requestTwoFactorEndpoint<{ ok: boolean; recoveryCodes: string[] }>(
    'regenerate_recovery_codes',
    {
      method: 'POST',
      forceRefreshToken: params.forceRefreshToken ?? true,
      body: {
        currentOtp: digits,
        otp: digits,
        deviceId: getPersistentDeviceId(),
      },
    }
  );
}

export async function disableTwoFactor(params: {
  otp?: string;
  recoveryCode?: string;
  forceRefreshToken?: boolean;
}): Promise<{
  ok: boolean;
  enabled: boolean;
}> {
  const res = await requestTwoFactorEndpoint<{ ok: boolean; enabled: boolean }>('disable', {
    method: 'POST',
    forceRefreshToken: params.forceRefreshToken ?? true,
    body: {
      deviceId: getPersistentDeviceId(),
      ...(params.otp ? { otp: params.otp.replace(/\D/g, '').slice(0, 6) } : {}),
      ...(params.recoveryCode ? { recoveryCode: params.recoveryCode.trim().toUpperCase() } : {}),
    },
  });

  const uid = auth.currentUser?.uid;
  if (uid && res.enabled === false) {
    clearStoredTwoFactorSession(uid);
  }
  return res;
}

export async function fetchTwoFactorSessions(): Promise<{
  sessions: TwoFactorDeviceSession[];
  currentDeviceId: string;
}> {
  const res = await requestTwoFactorEndpoint<{
    sessions?: TwoFactorDeviceSession[];
    currentDeviceId?: string;
  }>('sessions', {
    method: 'GET',
  });
  return {
    sessions: Array.isArray(res.sessions) ? res.sessions : [],
    currentDeviceId: res.currentDeviceId || getPersistentDeviceId(),
  };
}

export async function revokeTwoFactorSession(params: {
  scope: 'device' | 'all_other' | 'all';
  deviceId?: string;
  sessionId?: string;
}): Promise<{
  ok: boolean;
  revokedSelf?: boolean;
  revokedDeviceId?: string;
}> {
  const res = await requestTwoFactorEndpoint<{
    ok: boolean;
    revokedSelf?: boolean;
    revokedDeviceId?: string;
  }>('sessions_revoke', {
    method: 'POST',
    body: {
      scope: params.scope,
      deviceId: params.deviceId || getPersistentDeviceId(),
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
    },
  });

  const uid = auth.currentUser?.uid;
  if (params.scope === 'all' || res.revokedSelf) {
    clearStoredTwoFactorSession(uid);
  }
  return res;
}
