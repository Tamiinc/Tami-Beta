import crypto from 'crypto';
import QRCode from 'qrcode';
import {
  createJsonResponse,
  createRequestId,
  firestoreCreateDoc,
  firestoreGetDoc,
  firestoreRunQuery,
  firestoreSetDoc,
  getOptionalServiceAccountToken,
  getRequestHeader,
  logServerError,
  requireAuthenticatedCaller,
  revokeUserRefreshTokensServer,
  TokenAuthError,
  type VerifiedFirebaseUser,
} from './firebaseServer.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodesBatch,
  generateTotpSecret,
  maskTotpSecret,
  signTwoFactorSessionToken,
  TOTP_ALGORITHM,
  TOTP_DIGITS,
  TOTP_PERIOD_SEC,
  verifyHashedRecoveryCode,
  verifyTotpCode,
  verifyTwoFactorSessionToken,
  type RecoveryCodeRecord,
} from './totpCrypto.js';
import { emitSessionRevokedToUser } from './callSignalingServer.js';

export const TWO_FA_MAX_FAILED_ATTEMPTS = 5;
export const TWO_FA_SETUP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const TWO_FA_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const TWO_FA_BASE_LOCKOUT_MS = 5 * 60 * 1000; // 5 minutes
export const TWO_FA_MAX_LOCKOUT_MS = 30 * 60 * 1000; // 30 minutes

export interface SecurityNotificationPayload {
  recipientId: string;
  type: 'security';
  actorId?: string;
  actorName: string;
  titleVi: string;
  titleEn: string;
  bodyVi: string;
  bodyEn: string;
  createdAtMs: number;
  createdAt: string;
  isRead: boolean;
  targetRoute: string;
}

export interface TwoFactorAuditLogEntry {
  uid: string;
  action: string;
  deviceId?: string | null;
  outcome: 'success' | 'failure' | 'locked';
  reason?: string | null;
  metadata?: Record<string, unknown>;
  createdAtMs: number;
  createdAt: string;
}

export interface TwoFactorSessionRecord {
  sessionId: string;
  uid: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  browser: string;
  os: string;
  ipAddress: string | null;
  city: string | null;
  country: string | null;
  authMethod: 'totp' | 'recovery' | 'setup' | 'password';
  authTimeSec: number;
  generation: number;
  twoFactorVerified: boolean;
  revokedAtMs: number | null;
  loginAtMs: number;
  lastSeenAtMs: number;
  status: 'active' | 'revoked';
}

export interface UserTwoFactorSecretRecord {
  uid: string;
  enabled: boolean;
  secretEncrypted: string | null;
  maskedSecret: string | null;
  generation: number;
  lastUsedStep: number | null;
  recoveryCodes: RecoveryCodeRecord[];
  pendingSecretEncrypted: string | null;
  pendingMode: 'enable' | 'relink' | null;
  pendingExpiresAtMs: number | null;
  failedAttempts: number;
  lockoutLevel: number;
  lockoutUntilMs: number | null;
  enabledAtMs: number | null;
  authenticatorLinkedAtMs: number | null;
  updatedAtMs: number;
}

export interface TwoFactorStore {
  getSecretRecord: (uid: string) => Promise<UserTwoFactorSecretRecord | null>;
  saveSecretRecord: (record: UserTwoFactorSecretRecord) => Promise<void>;
  getUserDoc: (uid: string) => Promise<{ exists: boolean; data: Record<string, any> | null }>;
  patchUserTwoFactorFields: (
    uid: string,
    patch: {
      twoFactorEnabled?: boolean;
      twoFactorUpdatedAtMs?: number | null;
      verifiedAuthTimes?: number[];
      sessionRevokedAtMs?: number | null;
    }
  ) => Promise<void>;
  getSession: (sessionId: string) => Promise<TwoFactorSessionRecord | null>;
  saveSession: (session: TwoFactorSessionRecord) => Promise<void>;
  listSessionsForUser: (uid: string) => Promise<TwoFactorSessionRecord[]>;
  listTrackedDevicesForUser: (uid: string) => Promise<Array<Record<string, any>>>;
  markTrackedDeviceLoggedOut: (
    uid: string,
    deviceId: string,
    callerDeviceId?: string | null
  ) => Promise<void>;
  writeAuditLog: (entry: TwoFactorAuditLogEntry) => Promise<void>;
  writeSecurityNotification: (notif: SecurityNotificationPayload) => Promise<void>;
  revokeRefreshTokens: (uid: string) => Promise<{ ok: boolean; reason?: string }>;
}

function emptySecretRecord(uid: string, nowMs: number): UserTwoFactorSecretRecord {
  return {
    uid,
    enabled: false,
    secretEncrypted: null,
    maskedSecret: null,
    generation: 0,
    lastUsedStep: null,
    recoveryCodes: [],
    pendingSecretEncrypted: null,
    pendingMode: null,
    pendingExpiresAtMs: null,
    failedAttempts: 0,
    lockoutLevel: 0,
    lockoutUntilMs: null,
    enabledAtMs: null,
    authenticatorLinkedAtMs: null,
    updatedAtMs: nowMs,
  };
}

export function createFirestoreTwoFactorStore(): TwoFactorStore {
  const requireServiceToken = async (): Promise<string> => {
    const token = await getOptionalServiceAccountToken().catch(() => null);
    if (!token) {
      throw new TokenAuthError('SERVICE_ACCOUNT_NOT_CONFIGURED', 503);
    }
    return token;
  };

  return {
    async getSecretRecord(uid) {
      const token = await getOptionalServiceAccountToken().catch(() => null);
      if (!token) return null;
      const snap = await firestoreGetDoc(`user_two_factor/${encodeURIComponent(uid)}`, token);
      if (!snap.exists || !snap.data) return null;
      return snap.data as UserTwoFactorSecretRecord;
    },

    async saveSecretRecord(record) {
      const token = await requireServiceToken();
      await firestoreSetDoc(
        `user_two_factor/${encodeURIComponent(record.uid)}`,
        record as unknown as Record<string, unknown>,
        token
      );
    },

    async getUserDoc(uid) {
      const token = await getOptionalServiceAccountToken().catch(() => null);
      if (!token) return { exists: false, data: null };
      const snap = await firestoreGetDoc(`users/${encodeURIComponent(uid)}`, token);
      return { exists: snap.exists, data: snap.data };
    },

    async patchUserTwoFactorFields(uid, patch) {
      const token = await requireServiceToken();
      const cleanPatch: Record<string, unknown> = {};
      if (patch.twoFactorEnabled !== undefined) cleanPatch.twoFactorEnabled = patch.twoFactorEnabled;
      if (patch.twoFactorUpdatedAtMs !== undefined) {
        cleanPatch.twoFactorUpdatedAtMs = patch.twoFactorUpdatedAtMs;
      }
      if (patch.verifiedAuthTimes !== undefined) {
        cleanPatch.verifiedAuthTimes = patch.verifiedAuthTimes;
      }
      if (patch.sessionRevokedAtMs !== undefined) {
        cleanPatch.sessionRevokedAtMs = patch.sessionRevokedAtMs;
      }
      const keys = Object.keys(cleanPatch);
      if (keys.length === 0) return;
      await firestoreSetDoc(`users/${encodeURIComponent(uid)}`, cleanPatch, token, keys);
    },

    async getSession(sessionId) {
      const token = await getOptionalServiceAccountToken().catch(() => null);
      if (!token) return null;
      const snap = await firestoreGetDoc(`two_factor_sessions/${encodeURIComponent(sessionId)}`, token);
      if (!snap.exists || !snap.data) return null;
      return snap.data as TwoFactorSessionRecord;
    },

    async saveSession(session) {
      const token = await requireServiceToken();
      await firestoreSetDoc(
        `two_factor_sessions/${encodeURIComponent(session.sessionId)}`,
        session as unknown as Record<string, unknown>,
        token
      );
    },

    async listSessionsForUser(uid) {
      const token = await getOptionalServiceAccountToken().catch(() => null);
      if (!token) return [];
      const rows = await firestoreRunQuery(
        {
          from: [{ collectionId: 'two_factor_sessions' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'uid' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
          limit: 50,
        },
        token
      ).catch(() => []);
      return rows
        .map((r) => r.data as TwoFactorSessionRecord)
        .sort((a, b) => (b.lastSeenAtMs || 0) - (a.lastSeenAtMs || 0));
    },

    async listTrackedDevicesForUser(uid) {
      const token = await getOptionalServiceAccountToken().catch(() => null);
      if (!token) return [];
      const rows = await firestoreRunQuery(
        { from: [{ collectionId: 'devices' }], limit: 50 },
        token,
        `users/${encodeURIComponent(uid)}`
      ).catch(() => []);
      return rows.map((r) => ({ id: r.id, ...r.data }));
    },

    async markTrackedDeviceLoggedOut(uid, deviceId, callerDeviceId) {
      const token = await getOptionalServiceAccountToken().catch(() => null);
      if (!token || !deviceId) return;
      const nowMs = Date.now();
      const patch = {
        status: 'logged_out',
        isOnline: false,
        revokedByDeviceId: callerDeviceId || null,
        updatedAtMs: nowMs,
      };
      await firestoreSetDoc(
        `users/${encodeURIComponent(uid)}/devices/${encodeURIComponent(deviceId)}`,
        patch,
        token,
        Object.keys(patch)
      ).catch(() => {});
    },

    async writeAuditLog(entry) {
      const token = await getOptionalServiceAccountToken().catch(() => null);
      if (!token) return;
      await firestoreCreateDoc(
        'two_factor_audit_logs',
        entry as unknown as Record<string, unknown>,
        token
      ).catch((err) => {
        logServerError('two_factor_audit_log_failed', err, { action: entry.action });
      });
    },

    async writeSecurityNotification(notif) {
      const token = await getOptionalServiceAccountToken().catch(() => null);
      if (!token) return;
      await firestoreCreateDoc(
        'notifications',
        notif as unknown as Record<string, unknown>,
        token
      ).catch((err) => {
        logServerError('two_factor_notification_failed', err, { recipientId: notif.recipientId });
      });
    },

    async revokeRefreshTokens(uid) {
      return revokeUserRefreshTokensServer(uid);
    },
  };
}

function parseBody(raw: unknown, bodyObj?: Record<string, any>): Record<string, any> {
  if (bodyObj && typeof bodyObj === 'object') return bodyObj;
  if (!raw) return {};
  if (typeof raw === 'string') return JSON.parse(raw || '{}');
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

function parseUserAgentDetails(ua: string): {
  browser: string;
  os: string;
  platform: string;
  deviceName: string;
} {
  const cleanUa = ua || '';
  let os = 'Web OS';
  if (/iPhone|iPod/i.test(cleanUa)) os = 'iOS';
  else if (/iPad/i.test(cleanUa)) os = 'iPadOS';
  else if (/Android/i.test(cleanUa)) os = 'Android';
  else if (/Windows/i.test(cleanUa)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(cleanUa)) os = 'macOS';
  else if (/Linux/i.test(cleanUa)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(cleanUa)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(cleanUa)) browser = 'Opera';
  else if (/Chrome\//i.test(cleanUa)) browser = 'Google Chrome';
  else if (/Firefox\//i.test(cleanUa)) browser = 'Mozilla Firefox';
  else if (/Safari\//i.test(cleanUa)) browser = 'Safari';

  const platform =
    os === 'iOS' || os === 'iPadOS'
      ? 'ios-web'
      : os === 'Android'
        ? 'android-web'
        : 'desktop-web';

  return {
    browser,
    os,
    platform,
    deviceName: `${browser} trên ${os}`,
  };
}

function extractClientIp(
  headers: Record<string, string | string[] | undefined>,
  fallbackIp?: string | null
): string | null {
  const xff = getRequestHeader(headers, 'x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = getRequestHeader(headers, 'x-real-ip').trim();
  if (realIp) return realIp;
  return fallbackIp || null;
}

function resolveDeviceContext(
  headers: Record<string, string | string[] | undefined>,
  body: Record<string, any>,
  clientIp?: string | null
) {
  const headerDeviceId = getRequestHeader(headers, 'x-tami-device-id').trim();
  const bodyDeviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
  const deviceId = bodyDeviceId || headerDeviceId || 'dev-unknown';
  const uaParsed = parseUserAgentDetails(getRequestHeader(headers, 'user-agent'));
  return {
    deviceId,
    deviceName:
      typeof body.deviceName === 'string' && body.deviceName.trim()
        ? body.deviceName.trim().slice(0, 100)
        : uaParsed.deviceName,
    platform:
      typeof body.platform === 'string' && body.platform.trim()
        ? body.platform.trim().slice(0, 40)
        : uaParsed.platform,
    browser:
      typeof body.browser === 'string' && body.browser.trim()
        ? body.browser.trim().slice(0, 60)
        : uaParsed.browser,
    os:
      typeof body.os === 'string' && body.os.trim()
        ? body.os.trim().slice(0, 60)
        : uaParsed.os,
    ipAddress: extractClientIp(headers, clientIp),
    city: getRequestHeader(headers, 'x-vercel-ip-city').trim() || null,
    country: getRequestHeader(headers, 'x-vercel-ip-country').trim() || null,
  };
}

async function verifySessionHeaderAgainstStore(params: {
  caller: VerifiedFirebaseUser;
  headers: Record<string, string | string[] | undefined>;
  secretRecord: UserTwoFactorSecretRecord | null;
  store: TwoFactorStore;
  nowMs: number;
}): Promise<{ verified: boolean; reason: string | null; sessionId: string | null }> {
  const sessionToken = getRequestHeader(params.headers, 'x-tami-2fa-session').trim();
  if (!sessionToken) {
    return { verified: false, reason: 'MISSING_2FA_SESSION', sessionId: null };
  }

  const verifiedToken = verifyTwoFactorSessionToken(sessionToken, params.nowMs);
  if (!verifiedToken.ok) {
    return { verified: false, reason: verifiedToken.reason, sessionId: null };
  }

  const claims = verifiedToken.claims;
  if (claims.uid !== params.caller.uid) {
    return { verified: false, reason: 'SESSION_UID_MISMATCH', sessionId: null };
  }

  const headerDeviceId = getRequestHeader(params.headers, 'x-tami-device-id').trim();
  if (headerDeviceId && claims.deviceId !== headerDeviceId) {
    return { verified: false, reason: 'SESSION_DEVICE_MISMATCH', sessionId: null };
  }

  if (
    typeof params.caller.authTime === 'number' &&
    Math.abs(claims.authTimeSec - params.caller.authTime) > 5
  ) {
    return { verified: false, reason: 'SESSION_AUTH_TIME_MISMATCH', sessionId: null };
  }

  if (!params.secretRecord || !params.secretRecord.enabled) {
    return { verified: false, reason: 'TWO_FACTOR_NOT_ENABLED', sessionId: null };
  }

  if (claims.generation !== params.secretRecord.generation) {
    return { verified: false, reason: 'SESSION_GENERATION_MISMATCH', sessionId: null };
  }

  const storedSession = await params.store.getSession(claims.sessionId);
  if (
    !storedSession ||
    storedSession.uid !== params.caller.uid ||
    storedSession.deviceId !== claims.deviceId ||
    storedSession.status !== 'active' ||
    storedSession.revokedAtMs !== null ||
    !storedSession.twoFactorVerified ||
    storedSession.generation !== params.secretRecord.generation
  ) {
    return { verified: false, reason: 'SESSION_REVOKED', sessionId: null };
  }

  return { verified: true, reason: null, sessionId: storedSession.sessionId };
}

export async function assertTwoFactorVerifiedForServerCaller(params: {
  caller: VerifiedFirebaseUser;
  headers: Record<string, string | string[] | undefined>;
  userData?: Record<string, any> | null;
  store?: TwoFactorStore;
  nowMs?: number;
}): Promise<void> {
  const store = params.store || createFirestoreTwoFactorStore();
  const nowMs = params.nowMs ?? Date.now();

  let userData = params.userData;
  if (!userData) {
    const snap = await store.getUserDoc(params.caller.uid);
    userData = snap.data;
  }

  const secretRecord = await store.getSecretRecord(params.caller.uid);
  const twoFactorEnabled = Boolean(userData?.twoFactorEnabled || secretRecord?.enabled);
  if (!twoFactorEnabled) {
    return;
  }

  const check = await verifySessionHeaderAgainstStore({
    caller: params.caller,
    headers: params.headers,
    secretRecord,
    store,
    nowMs,
  });

  if (!check.verified) {
    throw new TokenAuthError('TWO_FACTOR_REQUIRED', 403);
  }
}

export interface TwoFactorHandlerDependencies {
  store?: TwoFactorStore;
  verifyCaller?: (
    headers: Record<string, string | string[] | undefined>
  ) => Promise<{ user: VerifiedFirebaseUser; idToken: string }>;
  nowMs?: () => number;
}

export async function handleTwoFactorRequest(
  req: ServerFunctionRequest & {
    query?: Record<string, string | string[] | undefined>;
    actionHint?: string;
    bodyObj?: Record<string, any>;
    clientIp?: string | null;
  },
  deps: TwoFactorHandlerDependencies = {}
): Promise<ServerFunctionResponse> {
  const requestId = createRequestId();
  const method = (req.httpMethod || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    return createJsonResponse(200, { ok: true, requestId });
  }

  const store = deps.store || createFirestoreTwoFactorStore();
  const verifyCaller = deps.verifyCaller || requireAuthenticatedCaller;
  const nowFn = deps.nowMs || (() => Date.now());
  const nowMs = nowFn();

  const queryAction = Array.isArray(req.query?.action) ? req.query?.action[0] : req.query?.action;
  const rawAction = String(req.actionHint || queryAction || 'status')
    .trim()
    .toLowerCase();

  try {
    const { user } = await verifyCaller(req.headers);
    const userDocSnap = await store.getUserDoc(user.uid);
    const userData = userDocSnap.data;
    const secretRec = (await store.getSecretRecord(user.uid)) || emptySecretRecord(user.uid, nowMs);

    const buildAudit = async (
      action: string,
      outcome: 'success' | 'failure' | 'locked',
      deviceId?: string | null,
      reason?: string | null,
      metadata?: Record<string, unknown>
    ) => {
      await store.writeAuditLog({
        uid: user.uid,
        action,
        deviceId: deviceId || null,
        outcome,
        reason: reason || null,
        metadata,
        createdAtMs: nowMs,
        createdAt: new Date(nowMs).toISOString(),
      });
    };

    const buildSecurityNotif = async (titleVi: string, titleEn: string, bodyVi: string, bodyEn: string) => {
      await store.writeSecurityNotification({
        recipientId: user.uid,
        type: 'security',
        actorId: user.uid,
        actorName: 'Tami Security',
        titleVi,
        titleEn,
        bodyVi,
        bodyEn,
        createdAtMs: nowMs,
        createdAt: new Date(nowMs).toISOString(),
        isRead: false,
        targetRoute: 'settings',
      });
    };

    if (method === 'GET' && rawAction === 'status') {
      const currentDeviceId = getRequestHeader(req.headers, 'x-tami-device-id').trim() || 'dev-unknown';
      const sessions = await store.listSessionsForUser(user.uid);
      const activeSessions = sessions.filter((s) => s.status === 'active' && s.revokedAtMs === null);
      const enabled = Boolean(secretRec.enabled && secretRec.secretEncrypted);

      let sessionVerified = !enabled;
      let sessionReason: string | null = null;
      if (enabled) {
        const check = await verifySessionHeaderAgainstStore({
          caller: user,
          headers: req.headers,
          secretRecord: secretRec,
          store,
          nowMs,
        });
        sessionVerified = check.verified;
        sessionReason = check.reason;
      }

      const pendingValid = Boolean(
        secretRec.pendingSecretEncrypted &&
          secretRec.pendingExpiresAtMs &&
          nowMs <= secretRec.pendingExpiresAtMs
      );
      const recoveryCodesRemaining = (secretRec.recoveryCodes || []).filter(
        (r) => r.usedAtMs === null || r.usedAtMs === undefined
      ).length;

      return createJsonResponse(200, {
        ok: true,
        requestId,
        enabled,
        twoFactorRequired: enabled,
        sessionVerified,
        sessionReason,
        pendingSetup: pendingValid,
        pendingMode: pendingValid ? secretRec.pendingMode : null,
        pendingExpiresAtMs: pendingValid ? secretRec.pendingExpiresAtMs : null,
        enabledAtMs: secretRec.enabledAtMs,
        authenticatorLinkedAtMs: secretRec.authenticatorLinkedAtMs,
        updatedAtMs: secretRec.updatedAtMs,
        recoveryCodesRemaining,
        maskedSecret: enabled ? secretRec.maskedSecret : null,
        lockoutUntilMs:
          secretRec.lockoutUntilMs && secretRec.lockoutUntilMs > nowMs
            ? secretRec.lockoutUntilMs
            : null,
        failedAttempts: secretRec.failedAttempts || 0,
        activeSessionsCount: Math.max(activeSessions.length, 1),
        currentDeviceId,
        requiresReauthForChanges: false,
      });
    }

    if (method === 'GET' && rawAction === 'sessions') {
      const currentDeviceId = getRequestHeader(req.headers, 'x-tami-device-id').trim() || 'dev-unknown';
      const sessions = await store.listSessionsForUser(user.uid);
      const activeSessions = sessions
        .filter((s) => s.status === 'active' && s.revokedAtMs === null)
        .sort((a, b) => (b.lastSeenAtMs || 0) - (a.lastSeenAtMs || 0))
        .map((s) => ({
          sessionId: s.sessionId,
          deviceId: s.deviceId,
          deviceName: s.deviceName,
          platform: s.platform,
          browser: s.browser,
          os: s.os,
          ipAddress: s.ipAddress,
          city: s.city,
          country: s.country,
          isOnline: s.deviceId === currentDeviceId || nowMs - s.lastSeenAtMs < 5 * 60 * 1000,
          isCurrentDevice: s.deviceId === currentDeviceId,
          twoFactorVerified: s.twoFactorVerified,
          authMethod: s.authMethod,
          loginAtMs: s.loginAtMs,
          lastSeenAtMs: s.lastSeenAtMs,
          status: s.status,
        }));

      return createJsonResponse(200, {
        ok: true,
        requestId,
        sessions: activeSessions,
        currentDeviceId,
      });
    }

    if (method !== 'POST') {
      return createJsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED', requestId });
    }

    let body: Record<string, any> = {};
    try {
      body = parseBody(req.body, req.bodyObj);
    } catch {
      return createJsonResponse(400, { ok: false, error: 'INVALID_JSON', requestId });
    }

    const devCtx = resolveDeviceContext(req.headers, body, req.clientIp);

    if (rawAction === 'setup') {
      const mode: 'enable' | 'relink' = body.mode === 'relink' ? 'relink' : 'enable';
      if (mode === 'enable' && secretRec.enabled) {
        return createJsonResponse(409, {
          ok: false,
          error: 'TWO_FACTOR_ALREADY_ENABLED',
          message: 'Xác minh hai bước (2FA) đã được bật trên tài khoản này.',
          requestId,
        });
      }

      if (mode === 'relink') {
        if (!secretRec.enabled || !secretRec.secretEncrypted) {
          return createJsonResponse(400, {
            ok: false,
            error: 'TWO_FACTOR_NOT_ENABLED',
            message: 'Tài khoản chưa bật 2FA.',
            requestId,
          });
        }
        const currentSecret = decryptTotpSecret(secretRec.secretEncrypted);
        const currentOtp = typeof body.currentOtp === 'string' ? body.currentOtp : '';
        const recoveryCode = typeof body.recoveryCode === 'string' ? body.recoveryCode : '';
        if (currentOtp) {
          const check = verifyTotpCode({
            secretBase32: currentSecret,
            code: currentOtp,
            nowMs,
            lastUsedStep: secretRec.lastUsedStep,
          });
          if (!check.valid) {
            return createJsonResponse(401, {
              ok: false,
              error: check.reason === 'REPLAY_DETECTED' ? 'OTP_REPLAY_DETECTED' : 'INVALID_OTP',
              message: 'Mã OTP hiện tại không hợp lệ hoặc đã được sử dụng.',
              requestId,
            });
          }
          secretRec.lastUsedStep = check.matchedStep ?? secretRec.lastUsedStep;
        } else if (recoveryCode) {
          const matched = verifyHashedRecoveryCode({
            uid: user.uid,
            inputCode: recoveryCode,
            records: secretRec.recoveryCodes || [],
          });
          if (!matched) {
            return createJsonResponse(401, {
              ok: false,
              error: 'INVALID_RECOVERY_CODE',
              message: 'Mã khôi phục dự phòng không hợp lệ hoặc đã dùng.',
              requestId,
            });
          }
          matched.usedAtMs = nowMs;
        } else {
          return createJsonResponse(400, {
            ok: false,
            error: 'PROOF_REQUIRED',
            message: 'Cần xác thực mã OTP hiện tại hoặc mã khôi phục để đổi Authenticator.',
            requestId,
          });
        }
      }

      const { base32 } = generateTotpSecret(20);
      const accountLabel = String(
        user.email || userData?.email || userData?.username || user.uid
      );
      const issuer = 'Tami Chat';
      const otpauthUri = buildOtpAuthUri({
        issuer,
        accountLabel,
        secretBase32: base32,
        digits: TOTP_DIGITS,
        period: TOTP_PERIOD_SEC,
        algorithm: TOTP_ALGORITHM,
      });
      const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
        width: 240,
        margin: 1,
        errorCorrectionLevel: 'M',
      });
      const expiresAtMs = nowMs + TWO_FA_SETUP_TTL_MS;

      secretRec.pendingSecretEncrypted = encryptTotpSecret(base32);
      secretRec.pendingMode = mode;
      secretRec.pendingExpiresAtMs = expiresAtMs;
      secretRec.updatedAtMs = nowMs;
      await store.saveSecretRecord(secretRec);

      await buildAudit('2fa_setup_started', 'success', devCtx.deviceId, null, { mode });

      return createJsonResponse(200, {
        ok: true,
        requestId,
        mode,
        otpauthUri,
        qrDataUrl,
        manualEntryKey: base32,
        maskedSecret: maskTotpSecret(base32),
        issuer,
        accountLabel,
        periodSeconds: TOTP_PERIOD_SEC,
        digits: TOTP_DIGITS,
        algorithm: TOTP_ALGORITHM,
        expiresAtMs,
      });
    }

    if (rawAction === 'cancel_setup') {
      secretRec.pendingSecretEncrypted = null;
      secretRec.pendingMode = null;
      secretRec.pendingExpiresAtMs = null;
      secretRec.updatedAtMs = nowMs;
      await store.saveSecretRecord(secretRec);
      return createJsonResponse(200, {
        ok: true,
        requestId,
        pendingSetup: false,
      });
    }

    if (rawAction === 'verify_setup') {
      if (!secretRec.pendingSecretEncrypted || !secretRec.pendingMode) {
        return createJsonResponse(400, {
          ok: false,
          error: 'PENDING_2FA_SETUP_NOT_FOUND',
          message: 'Không có phiên thiết lập 2FA nào đang chờ xác nhận.',
          requestId,
        });
      }
      if (!secretRec.pendingExpiresAtMs || nowMs > secretRec.pendingExpiresAtMs) {
        secretRec.pendingSecretEncrypted = null;
        secretRec.pendingMode = null;
        secretRec.pendingExpiresAtMs = null;
        secretRec.updatedAtMs = nowMs;
        await store.saveSecretRecord(secretRec);
        return createJsonResponse(400, {
          ok: false,
          error: 'PENDING_2FA_SETUP_EXPIRED',
          message: 'Phiên thiết lập mã QR đã hết hạn. Vui lòng tạo mã mới.',
          requestId,
        });
      }

      const pendingSecret = decryptTotpSecret(secretRec.pendingSecretEncrypted);
      const otpInput = typeof body.otp === 'string' ? body.otp : '';
      const check = verifyTotpCode({
        secretBase32: pendingSecret,
        code: otpInput,
        nowMs,
      });
      if (!check.valid) {
        await buildAudit('2fa_setup_verify', 'failure', devCtx.deviceId, check.reason);
        return createJsonResponse(401, {
          ok: false,
          error: 'INVALID_OTP',
          message: 'Mã OTP 6 chữ số không đúng. Vui lòng kiểm tra lại đồng hồ thiết bị.',
          requestId,
        });
      }

      const wasRelink = secretRec.pendingMode === 'relink';
      const nextGeneration = (secretRec.generation || 0) + 1;
      const shouldCreateRecoveryCodes =
        !wasRelink || body.regenerateRecoveryCodes === true || (secretRec.recoveryCodes || []).length === 0;
      const batch = shouldCreateRecoveryCodes ? generateRecoveryCodesBatch(user.uid, 10) : null;

      if (wasRelink) {
        const existingSessions = await store.listSessionsForUser(user.uid);
        for (const s of existingSessions) {
          if (s.status === 'active' && s.revokedAtMs === null) {
            await store.saveSession({
              ...s,
              status: 'revoked',
              revokedAtMs: nowMs,
            });
          }
        }
      }

      secretRec.enabled = true;
      secretRec.secretEncrypted = secretRec.pendingSecretEncrypted;
      secretRec.maskedSecret = maskTotpSecret(pendingSecret);
      secretRec.generation = nextGeneration;
      secretRec.lastUsedStep = check.matchedStep ?? null;
      if (batch) {
        secretRec.recoveryCodes = batch.hashedRecords;
      }
      secretRec.pendingSecretEncrypted = null;
      secretRec.pendingMode = null;
      secretRec.pendingExpiresAtMs = null;
      secretRec.failedAttempts = 0;
      secretRec.lockoutLevel = 0;
      secretRec.lockoutUntilMs = null;
      secretRec.enabledAtMs = secretRec.enabledAtMs || nowMs;
      secretRec.authenticatorLinkedAtMs = nowMs;
      secretRec.updatedAtMs = nowMs;
      await store.saveSecretRecord(secretRec);

      const authTimeSec =
        typeof user.authTime === 'number' ? user.authTime : Math.floor(nowMs / 1000);
      const sessionId = crypto.randomUUID();
      const sessionRecord: TwoFactorSessionRecord = {
        sessionId,
        uid: user.uid,
        deviceId: devCtx.deviceId,
        deviceName: devCtx.deviceName,
        platform: devCtx.platform,
        browser: devCtx.browser,
        os: devCtx.os,
        ipAddress: devCtx.ipAddress,
        city: devCtx.city,
        country: devCtx.country,
        authMethod: 'setup',
        authTimeSec,
        generation: nextGeneration,
        twoFactorVerified: true,
        revokedAtMs: null,
        loginAtMs: nowMs,
        lastSeenAtMs: nowMs,
        status: 'active',
      };
      await store.saveSession(sessionRecord);

      const sessionToken = signTwoFactorSessionToken({
        v: 1,
        uid: user.uid,
        deviceId: devCtx.deviceId,
        sessionId,
        authTimeSec,
        generation: nextGeneration,
        iatMs: nowMs,
        expMs: nowMs + TWO_FA_SESSION_TTL_MS,
      });

      await store.patchUserTwoFactorFields(user.uid, {
        twoFactorEnabled: true,
        twoFactorUpdatedAtMs: nowMs,
      });

      await buildAudit(
        wasRelink ? '2fa_relinked' : '2fa_enabled',
        'success',
        devCtx.deviceId
      );
      await buildSecurityNotif(
        wasRelink ? 'Đã liên kết lại Authenticator 2FA' : 'Đã bật xác minh hai bước (2FA)',
        wasRelink ? 'Authenticator 2FA Relinked' : 'Two-Factor Authentication Enabled',
        wasRelink
          ? `Ứng dụng Authenticator đã được đổi trên ${devCtx.deviceName}. Các phiên cũ đã bị thu hồi.`
          : `Tài khoản của bạn đã được kích hoạt bảo mật hai lớp (2FA) trên ${devCtx.deviceName}.`,
        wasRelink
          ? `Authenticator was relinked on ${devCtx.deviceName}. Previous sessions were revoked.`
          : `Two-factor authentication was enabled on ${devCtx.deviceName}.`
      );

      return createJsonResponse(200, {
        ok: true,
        requestId,
        enabled: true,
        sessionVerified: true,
        sessionToken,
        relinked: wasRelink,
        ...(batch ? { recoveryCodes: batch.plaintextCodes } : {}),
      });
    }

    if (rawAction === 'login' || rawAction === 'recovery') {
      if (!secretRec.enabled || !secretRec.secretEncrypted) {
        return createJsonResponse(400, {
          ok: false,
          error: 'TWO_FACTOR_NOT_ENABLED',
          message: 'Tài khoản chưa bật xác minh hai bước.',
          requestId,
        });
      }

      if (secretRec.lockoutUntilMs && nowMs < secretRec.lockoutUntilMs) {
        await buildAudit('2fa_challenge_blocked', 'locked', devCtx.deviceId, 'TOO_MANY_ATTEMPTS');
        return createJsonResponse(429, {
          ok: false,
          error: 'TOO_MANY_ATTEMPTS',
          lockoutUntilMs: secretRec.lockoutUntilMs,
          attemptsRemaining: 0,
          message: 'Tài khoản đang tạm khóa thử mã 2FA do nhập sai nhiều lần.',
          requestId,
        });
      }

      const handleFailedAttempt = async (errorCode: string, message: string) => {
        const nextFailed = (secretRec.failedAttempts || 0) + 1;
        if (nextFailed >= TWO_FA_MAX_FAILED_ATTEMPTS) {
          const nextLockLevel = (secretRec.lockoutLevel || 0) + 1;
          const lockDuration = Math.min(
            TWO_FA_MAX_LOCKOUT_MS,
            TWO_FA_BASE_LOCKOUT_MS * Math.pow(2, Math.max(0, nextLockLevel - 1))
          );
          const lockoutUntilMs = nowMs + lockDuration;
          secretRec.failedAttempts = 0;
          secretRec.lockoutLevel = nextLockLevel;
          secretRec.lockoutUntilMs = lockoutUntilMs;
          secretRec.updatedAtMs = nowMs;
          await store.saveSecretRecord(secretRec);
          await buildAudit('2fa_challenge_locked', 'locked', devCtx.deviceId, errorCode, {
            lockoutUntilMs,
          });
          await buildSecurityNotif(
            'Cảnh báo: Nhập sai mã 2FA nhiều lần',
            'Security Alert: Repeated Failed 2FA Attempts',
            `Hệ thống tạm khóa xác thực 2FA trên ${devCtx.deviceName} do nhập sai quá ${TWO_FA_MAX_FAILED_ATTEMPTS} lần.`,
            `2FA verification was temporarily locked on ${devCtx.deviceName} after ${TWO_FA_MAX_FAILED_ATTEMPTS} failed attempts.`
          );
          return createJsonResponse(429, {
            ok: false,
            error: 'TOO_MANY_ATTEMPTS',
            lockoutUntilMs,
            attemptsRemaining: 0,
            message: 'Bạn đã nhập sai quá 5 lần. Tài khoản tạm khóa thử mã 2FA.',
            requestId,
          });
        }

        secretRec.failedAttempts = nextFailed;
        secretRec.updatedAtMs = nowMs;
        await store.saveSecretRecord(secretRec);
        await buildAudit('2fa_challenge_failed', 'failure', devCtx.deviceId, errorCode);
        return createJsonResponse(401, {
          ok: false,
          error: errorCode,
          attemptsRemaining: TWO_FA_MAX_FAILED_ATTEMPTS - nextFailed,
          message,
          requestId,
        });
      };

      let usedRecoveryRemaining: number | undefined;

      if (rawAction === 'login') {
        const currentSecret = decryptTotpSecret(secretRec.secretEncrypted);
        const otpInput = typeof body.otp === 'string' ? body.otp : '';
        const check = verifyTotpCode({
          secretBase32: currentSecret,
          code: otpInput,
          nowMs,
          lastUsedStep: secretRec.lastUsedStep,
        });
        if (!check.valid) {
          if (check.reason === 'REPLAY_DETECTED') {
            await buildAudit('2fa_login_replay', 'failure', devCtx.deviceId, 'OTP_REPLAY_DETECTED');
            return createJsonResponse(401, {
              ok: false,
              error: 'OTP_REPLAY_DETECTED',
              message: 'Mã OTP này đã được sử dụng. Vui lòng chờ mã 6 số mới.',
              requestId,
            });
          }
          return handleFailedAttempt(
            'INVALID_OTP',
            'Mã OTP 6 chữ số không chính xác hoặc đã hết hạn.'
          );
        }
        secretRec.lastUsedStep = check.matchedStep ?? secretRec.lastUsedStep;
      } else {
        const recoveryInput = typeof body.recoveryCode === 'string' ? body.recoveryCode : '';
        const matched = verifyHashedRecoveryCode({
          uid: user.uid,
          inputCode: recoveryInput,
          records: secretRec.recoveryCodes || [],
        });
        if (!matched) {
          return handleFailedAttempt(
            'INVALID_RECOVERY_CODE',
            'Mã khôi phục dự phòng không hợp lệ hoặc đã được sử dụng.'
          );
        }
        matched.usedAtMs = nowMs;
        usedRecoveryRemaining = (secretRec.recoveryCodes || []).filter(
          (r) => r.usedAtMs === null || r.usedAtMs === undefined
        ).length;
      }

      secretRec.failedAttempts = 0;
      secretRec.lockoutLevel = 0;
      secretRec.lockoutUntilMs = null;
      secretRec.updatedAtMs = nowMs;
      await store.saveSecretRecord(secretRec);

      const priorSessions = await store.listSessionsForUser(user.uid);
      const isNewDevice = !priorSessions.some(
        (s) => s.deviceId === devCtx.deviceId && s.status === 'active' && s.revokedAtMs === null
      );

      // Supersede older active sessions for the same deviceId to keep session list clean
      for (const s of priorSessions) {
        if (s.deviceId === devCtx.deviceId && s.status === 'active' && s.revokedAtMs === null) {
          await store.saveSession({
            ...s,
            status: 'revoked',
            revokedAtMs: nowMs,
          });
        }
      }

      const authTimeSec =
        typeof user.authTime === 'number' ? user.authTime : Math.floor(nowMs / 1000);
      const sessionId = crypto.randomUUID();
      const sessionRecord: TwoFactorSessionRecord = {
        sessionId,
        uid: user.uid,
        deviceId: devCtx.deviceId,
        deviceName: devCtx.deviceName,
        platform: devCtx.platform,
        browser: devCtx.browser,
        os: devCtx.os,
        ipAddress: devCtx.ipAddress,
        city: devCtx.city,
        country: devCtx.country,
        authMethod: rawAction === 'recovery' ? 'recovery' : 'totp',
        authTimeSec,
        generation: secretRec.generation,
        twoFactorVerified: true,
        revokedAtMs: null,
        loginAtMs: nowMs,
        lastSeenAtMs: nowMs,
        status: 'active',
      };
      await store.saveSession(sessionRecord);

      const sessionToken = signTwoFactorSessionToken({
        v: 1,
        uid: user.uid,
        deviceId: devCtx.deviceId,
        sessionId,
        authTimeSec,
        generation: secretRec.generation,
        iatMs: nowMs,
        expMs: nowMs + TWO_FA_SESSION_TTL_MS,
      });

      await buildAudit(
        rawAction === 'recovery' ? '2fa_recovery_login' : '2fa_totp_login',
        'success',
        devCtx.deviceId,
        null,
        { isNewDevice }
      );
      if (isNewDevice || rawAction === 'recovery') {
        await buildSecurityNotif(
          rawAction === 'recovery'
            ? 'Đăng nhập bằng mã khôi phục 2FA'
            : 'Phát hiện đăng nhập 2FA trên thiết bị mới',
          rawAction === 'recovery'
            ? 'Login Using 2FA Recovery Code'
            : 'New Device 2FA Login Detected',
          `Tài khoản vừa xác minh 2FA thành công trên ${devCtx.deviceName}${
            devCtx.ipAddress ? ` (${devCtx.ipAddress})` : ''
          }.`,
          `Your account completed 2FA verification on ${devCtx.deviceName}.`
        );
      }

      return createJsonResponse(200, {
        ok: true,
        requestId,
        sessionVerified: true,
        sessionToken,
        isNewDevice,
        ...(usedRecoveryRemaining !== undefined
          ? { recoveryCodesRemaining: usedRecoveryRemaining }
          : {}),
      });
    }

    if (rawAction === 'regenerate_recovery_codes') {
      if (!secretRec.enabled || !secretRec.secretEncrypted) {
        return createJsonResponse(400, {
          ok: false,
          error: 'TWO_FACTOR_NOT_ENABLED',
          message: 'Tài khoản chưa bật 2FA.',
          requestId,
        });
      }
      const currentSecret = decryptTotpSecret(secretRec.secretEncrypted);
      const otpInput = String(body.currentOtp || body.otp || '');
      const check = verifyTotpCode({
        secretBase32: currentSecret,
        code: otpInput,
        nowMs,
        lastUsedStep: secretRec.lastUsedStep,
      });
      if (!check.valid) {
        return createJsonResponse(401, {
          ok: false,
          error: check.reason === 'REPLAY_DETECTED' ? 'OTP_REPLAY_DETECTED' : 'INVALID_OTP',
          message: 'Mã OTP 6 chữ số không đúng hoặc đã được sử dụng.',
          requestId,
        });
      }

      const batch = generateRecoveryCodesBatch(user.uid, 10);
      secretRec.lastUsedStep = check.matchedStep ?? secretRec.lastUsedStep;
      secretRec.recoveryCodes = batch.hashedRecords;
      secretRec.updatedAtMs = nowMs;
      await store.saveSecretRecord(secretRec);

      await buildAudit('2fa_recovery_codes_regenerated', 'success', devCtx.deviceId);
      await buildSecurityNotif(
        'Đã tạo lại bộ mã khôi phục 2FA',
        '2FA Recovery Codes Regenerated',
        '10 mã khôi phục mới đã được tạo. Toàn bộ mã khôi phục cũ đã bị vô hiệu hóa.',
        '10 new recovery codes were generated and all old recovery codes were invalidated.'
      );

      return createJsonResponse(200, {
        ok: true,
        requestId,
        recoveryCodes: batch.plaintextCodes,
      });
    }

    if (rawAction === 'disable') {
      if (!secretRec.enabled || !secretRec.secretEncrypted) {
        return createJsonResponse(200, {
          ok: true,
          requestId,
          enabled: false,
        });
      }

      const currentSecret = decryptTotpSecret(secretRec.secretEncrypted);
      const otpInput = typeof body.otp === 'string' ? body.otp : '';
      const recoveryInput = typeof body.recoveryCode === 'string' ? body.recoveryCode : '';

      let verified = false;
      if (otpInput) {
        const check = verifyTotpCode({
          secretBase32: currentSecret,
          code: otpInput,
          nowMs,
          lastUsedStep: secretRec.lastUsedStep,
        });
        verified = check.valid;
      } else if (recoveryInput) {
        const matched = verifyHashedRecoveryCode({
          uid: user.uid,
          inputCode: recoveryInput,
          records: secretRec.recoveryCodes || [],
        });
        verified = Boolean(matched);
      }

      if (!verified) {
        await buildAudit('2fa_disable_failed', 'failure', devCtx.deviceId, 'INVALID_PROOF');
        return createJsonResponse(401, {
          ok: false,
          error: otpInput ? 'INVALID_OTP' : 'INVALID_RECOVERY_CODE',
          message: 'Mã xác minh không chính xác. Không thể tắt 2FA.',
          requestId,
        });
      }

      const sessions = await store.listSessionsForUser(user.uid);
      for (const s of sessions) {
        if (s.status === 'active' && s.revokedAtMs === null) {
          await store.saveSession({
            ...s,
            status: 'revoked',
            revokedAtMs: nowMs,
          });
        }
      }

      secretRec.enabled = false;
      secretRec.secretEncrypted = null;
      secretRec.maskedSecret = null;
      secretRec.generation = (secretRec.generation || 0) + 1;
      secretRec.lastUsedStep = null;
      secretRec.recoveryCodes = [];
      secretRec.pendingSecretEncrypted = null;
      secretRec.pendingMode = null;
      secretRec.pendingExpiresAtMs = null;
      secretRec.failedAttempts = 0;
      secretRec.lockoutLevel = 0;
      secretRec.lockoutUntilMs = null;
      secretRec.updatedAtMs = nowMs;
      await store.saveSecretRecord(secretRec);

      await store.patchUserTwoFactorFields(user.uid, {
        twoFactorEnabled: false,
        twoFactorUpdatedAtMs: nowMs,
      });

      await buildAudit('2fa_disabled', 'success', devCtx.deviceId);
      await buildSecurityNotif(
        'Xác minh hai bước (2FA) đã bị tắt',
        'Two-Factor Authentication Disabled',
        `Bảo mật 2FA đã được tắt trên ${devCtx.deviceName}.`,
        `Two-factor authentication was disabled on ${devCtx.deviceName}.`
      );

      return createJsonResponse(200, {
        ok: true,
        requestId,
        enabled: false,
      });
    }

    if (rawAction === 'sessions_revoke') {
      const scope =
        body.scope === 'all' || body.scope === 'all_other' ? body.scope : 'device';
      const callerDeviceId = devCtx.deviceId;
      const targetDeviceId =
        typeof body.deviceId === 'string' && body.deviceId.trim()
          ? body.deviceId.trim()
          : '';
      const targetSessionId =
        typeof body.sessionId === 'string' && body.sessionId.trim()
          ? body.sessionId.trim()
          : '';

      const sessions = await store.listSessionsForUser(user.uid);
      let revokedCount = 0;
      let revokedSelf = false;

      for (const s of sessions) {
        if (s.status !== 'active' || s.revokedAtMs !== null) continue;
        const shouldRevoke =
          scope === 'all' ||
          (scope === 'all_other' && s.deviceId !== callerDeviceId) ||
          (scope === 'device' &&
            ((targetSessionId && s.sessionId === targetSessionId) ||
              (targetDeviceId && s.deviceId === targetDeviceId)));

        if (shouldRevoke) {
          await store.saveSession({
            ...s,
            status: 'revoked',
            revokedAtMs: nowMs,
          });
          await store.markTrackedDeviceLoggedOut(user.uid, s.deviceId, callerDeviceId);
          revokedCount++;
          if (s.deviceId === callerDeviceId) {
            revokedSelf = true;
          }
        }
      }

      if (scope === 'device' && targetDeviceId) {
        await store.markTrackedDeviceLoggedOut(user.uid, targetDeviceId, callerDeviceId);
        if (targetDeviceId === callerDeviceId) {
          revokedSelf = true;
        }
      }

      if (scope === 'all') {
        revokedSelf = true;
        await store.patchUserTwoFactorFields(user.uid, {
          sessionRevokedAtMs: nowMs,
        });
        await store.revokeRefreshTokens(user.uid);
        emitSessionRevokedToUser(user.uid, nowMs);
      }

      await buildAudit('2fa_sessions_revoked', 'success', callerDeviceId, null, {
        scope,
        targetDeviceId: targetDeviceId || null,
        revokedCount,
      });

      return createJsonResponse(200, {
        ok: true,
        requestId,
        scope,
        revokedCount,
        revokedSelf,
        ...(targetDeviceId ? { revokedDeviceId: targetDeviceId } : {}),
      });
    }

    return createJsonResponse(400, {
      ok: false,
      error: 'UNKNOWN_2FA_ACTION',
      message: `Hành động 2FA không hợp lệ: ${rawAction}`,
      requestId,
    });
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, {
        ok: false,
        error: err.message,
        message: err.message,
        requestId,
      });
    }
    logServerError('two_factor_handler_error', err, { requestId, action: rawAction });
    return createJsonResponse(500, {
      ok: false,
      error: 'INTERNAL_2FA_ERROR',
      message: 'Lỗi máy chủ xử lý xác minh hai bước.',
      requestId,
    });
  }
}
