/**
 * TAMI CHAT 27 - FULL TWO-FACTOR AUTHENTICATION (2FA) VERIFICATION SUITE
 * Verifies RFC 6238 TOTP generation/anti-replay, AES-256-GCM secret encryption,
 * QR setup & mandatory first-OTP gating, login challenge, brute-force lockout,
 * recovery code hashing/one-time usage/regeneration, Authenticator relinking,
 * device/session revocation, and zero-bypass backend guards.
 */

import assert from 'node:assert/strict';
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encodeBase32,
  encryptTotpSecret,
  generateRecoveryCodesBatch,
  generateTotp,
  generateTotpAtCounter,
  generateTotpSecret,
  TOTP_PERIOD_SEC,
  verifyHashedRecoveryCode,
  verifyTotpCode,
  verifyTwoFactorSessionToken,
} from '../lib/server/totpCrypto';
import {
  assertTwoFactorVerifiedForServerCaller,
  handleTwoFactorRequest,
  TWO_FA_MAX_FAILED_ATTEMPTS,
  TWO_FA_SETUP_TTL_MS,
  type SecurityNotificationPayload,
  type TwoFactorAuditLogEntry,
  type TwoFactorSessionRecord,
  type TwoFactorStore,
  type UserTwoFactorSecretRecord,
} from '../lib/server/twoFactorHandler';
import { TokenAuthError, type VerifiedFirebaseUser } from '../lib/server/firebaseServer';

class InMemoryTwoFactorStore implements TwoFactorStore {
  secrets = new Map<string, UserTwoFactorSecretRecord>();
  users = new Map<string, Record<string, any>>();
  sessions = new Map<string, TwoFactorSessionRecord>();
  trackedDevices = new Map<string, Array<Record<string, any>>>();
  auditLogs: TwoFactorAuditLogEntry[] = [];
  notifications: SecurityNotificationPayload[] = [];
  refreshTokenRevocations: string[] = [];

  seedUser(uid: string, overrides: Record<string, any> = {}) {
    this.users.set(uid, {
      uid,
      email: `${uid}@tami.chat`,
      username: uid,
      name: `User ${uid}`,
      account_status: 'active',
      twoFactorEnabled: false,
      verifiedAuthTimes: [],
      ...overrides,
    });
  }

  seedTrackedDevice(uid: string, device: Record<string, any>) {
    const list = this.trackedDevices.get(uid) || [];
    const idx = list.findIndex((d) => d.deviceId === device.deviceId);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...device };
    } else {
      list.push(device);
    }
    this.trackedDevices.set(uid, list);
  }

  async getSecretRecord(uid: string) {
    const rec = this.secrets.get(uid);
    return rec ? structuredClone(rec) : null;
  }

  async saveSecretRecord(record: UserTwoFactorSecretRecord) {
    this.secrets.set(record.uid, structuredClone(record));
  }

  async getUserDoc(uid: string) {
    const u = this.users.get(uid);
    return { exists: Boolean(u), data: u ? structuredClone(u) : null };
  }

  async patchUserTwoFactorFields(
    uid: string,
    patch: {
      twoFactorEnabled?: boolean;
      twoFactorUpdatedAtMs?: number | null;
      verifiedAuthTimes?: number[];
      sessionRevokedAtMs?: number | null;
    }
  ) {
    const prev = this.users.get(uid) || { uid };
    this.users.set(uid, { ...prev, ...patch });
  }

  async getSession(sessionId: string) {
    const s = this.sessions.get(sessionId);
    return s ? structuredClone(s) : null;
  }

  async saveSession(session: TwoFactorSessionRecord) {
    this.sessions.set(session.sessionId, structuredClone(session));
  }

  async listSessionsForUser(uid: string) {
    return Array.from(this.sessions.values())
      .filter((s) => s.uid === uid)
      .map((s) => structuredClone(s))
      .sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
  }

  async listTrackedDevicesForUser(uid: string) {
    return (this.trackedDevices.get(uid) || []).map((d) => ({ ...d }));
  }

  async markTrackedDeviceLoggedOut(uid: string, deviceId: string, callerDeviceId?: string | null) {
    const list = this.trackedDevices.get(uid) || [];
    for (const d of list) {
      if (d.deviceId === deviceId) {
        d.status = 'logged_out';
        d.isOnline = false;
        d.revokedByDeviceId = callerDeviceId || null;
      }
    }
  }

  async writeAuditLog(entry: TwoFactorAuditLogEntry) {
    this.auditLogs.push(structuredClone(entry));
  }

  async writeSecurityNotification(notif: SecurityNotificationPayload) {
    this.notifications.push(structuredClone(notif));
  }

  async revokeRefreshTokens(uid: string) {
    this.refreshTokenRevocations.push(uid);
    return { ok: true };
  }
}

function makeCaller(uid: string, authTimeSec: number): VerifiedFirebaseUser {
  return {
    uid,
    email: `${uid}@tami.chat`,
    emailVerified: true,
    authTime: authTimeSec,
  };
}

function parseRes(res: { statusCode: number; body: string }) {
  return {
    status: res.statusCode,
    data: JSON.parse(res.body || '{}') as Record<string, any>,
  };
}

async function runTests() {
  // 1. Cryptographic TOTP RFC 6238, Base32, AES-256-GCM & anti-replay
  {
    const rfcSecret = encodeBase32(Buffer.from('12345678901234567890', 'ascii'));
    assert.equal(rfcSecret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    // RFC 6238 SHA-1 test vector at t = 59s (step 1) -> 94287082 (8 digits) / 287082 (6 digits)
    assert.equal(generateTotpAtCounter(rfcSecret, 1, 8), '94287082');
    assert.equal(generateTotpAtCounter(rfcSecret, 1, 6), '287082');
    assert.equal(generateTotp(rfcSecret, 59_000), '287082');

    const { raw, base32 } = generateTotpSecret(20);
    assert.equal(raw.length, 20);
    assert.ok(base32.length >= 32);

    const enc = encryptTotpSecret(base32);
    assert.ok(!enc.includes(base32), 'Encrypted TOTP secret must not contain plaintext Base32');
    assert.equal(decryptTotpSecret(enc), base32);

    const uri = buildOtpAuthUri({
      issuer: 'Tami Chat',
      accountLabel: 'alice@tami.chat',
      secretBase32: base32,
    });
    assert.ok(uri.startsWith('otpauth://totp/'));
    assert.ok(uri.includes(`secret=${base32}`));
    assert.ok(uri.includes('algorithm=SHA1'));
    assert.ok(uri.includes('digits=6'));
    assert.ok(uri.includes('period=30'));

    // Window tolerance (±1 step) & monotonic anti-replay
    const step100TimeMs = 100 * TOTP_PERIOD_SEC * 1000;
    const prevStepCode = generateTotpAtCounter(base32, 99);
    const currStepCode = generateTotpAtCounter(base32, 100);
    const nextStepCode = generateTotpAtCounter(base32, 101);
    const outOfWindowCode = generateTotpAtCounter(base32, 98);

    assert.equal(
      verifyTotpCode({ secretBase32: base32, code: outOfWindowCode, nowMs: step100TimeMs }).valid,
      false
    );
    const okPrev = verifyTotpCode({ secretBase32: base32, code: prevStepCode, nowMs: step100TimeMs });
    assert.equal(okPrev.valid, true);
    assert.equal(okPrev.matchedStep, 99);

    // Replaying step 99 fails when lastUsedStep >= 99
    const replayPrev = verifyTotpCode({
      secretBase32: base32,
      code: prevStepCode,
      nowMs: step100TimeMs,
      lastUsedStep: 99,
    });
    assert.equal(replayPrev.valid, false);
    assert.equal(replayPrev.reason, 'REPLAY_DETECTED');

    // Step 100 and 101 remain valid when advancing forward
    assert.equal(
      verifyTotpCode({
        secretBase32: base32,
        code: currStepCode,
        nowMs: step100TimeMs,
        lastUsedStep: 99,
      }).valid,
      true
    );
    assert.equal(
      verifyTotpCode({
        secretBase32: base32,
        code: nextStepCode,
        nowMs: step100TimeMs,
        lastUsedStep: 100,
      }).valid,
      true
    );

    // Recovery code hashing & one-time verification
    const batch = generateRecoveryCodesBatch('u_crypto', 10);
    assert.equal(batch.plaintextCodes.length, 10);
    assert.equal(batch.hashedRecords.length, 10);
    assert.ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(batch.plaintextCodes[0]));
    const matched = verifyHashedRecoveryCode({
      uid: 'u_crypto',
      inputCode: batch.plaintextCodes[0].toLowerCase().replace(/-/g, ' '),
      records: batch.hashedRecords,
    });
    assert.ok(matched);
    matched.usedAtMs = Date.now();
    assert.equal(
      verifyHashedRecoveryCode({
        uid: 'u_crypto',
        inputCode: batch.plaintextCodes[0],
        records: batch.hashedRecords,
      }),
      null
    );
  }

  // 2. End-to-End Flow: QR Setup -> Cancel -> Mandatory First OTP -> Recovery -> Login Gate
  {
    const store = new InMemoryTwoFactorStore();
    const uid = 'alice_2fa';
    store.seedUser(uid);
    let currentTimeMs = 1_765_800_000_000;
    const authTime1 = Math.floor(currentTimeMs / 1000);
    const verifyCaller = async (headers: Record<string, string | string[] | undefined>) => {
      const authHeader = String(headers.authorization || '');
      const token = authHeader.replace(/^Bearer\s+/i, '');
      const authTimeMatch = /auth:(\d+)/.exec(token);
      return {
        user: makeCaller(uid, authTimeMatch ? Number(authTimeMatch[1]) : authTime1),
        idToken: token || `auth:${authTime1}`,
      };
    };

    const devAHeaders = {
      authorization: `Bearer auth:${authTime1}`,
      'x-tami-device-id': 'device_laptop_A',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
    };

    // Initial status: disabled, no 2FA required
    const initStatus = parseRes(
      await handleTwoFactorRequest(
        { httpMethod: 'GET', actionHint: 'status', headers: devAHeaders },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(initStatus.status, 200);
    assert.equal(initStatus.data.enabled, false);
    assert.equal(initStatus.data.twoFactorRequired, false);

    // Start setup -> generates secret + QR while keeping enabled = false
    const setupStart = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'setup',
          headers: devAHeaders,
          bodyObj: { mode: 'enable', deviceId: 'device_laptop_A' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(setupStart.status, 200);
    assert.ok(String(setupStart.data.qrDataUrl).startsWith('data:image/png;base64,'));
    assert.ok(String(setupStart.data.otpauthUri).startsWith('otpauth://totp/'));
    assert.ok(String(setupStart.data.manualEntryKey).length >= 32);

    const statusWhilePending = parseRes(
      await handleTwoFactorRequest(
        { httpMethod: 'GET', actionHint: 'status', headers: devAHeaders },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(statusWhilePending.data.enabled, false);
    assert.equal(statusWhilePending.data.pendingSetup, true);

    // Cancel setup clears pending setup
    const cancelRes = parseRes(
      await handleTwoFactorRequest(
        { httpMethod: 'POST', actionHint: 'cancel_setup', headers: devAHeaders, bodyObj: {} },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.pendingSetup, false);
    assert.equal((await store.getSecretRecord(uid))?.pendingSecretEncrypted, null);

    // Restart setup, test expired setup rejection, then fresh setup
    const setupStart2 = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'setup',
          headers: devAHeaders,
          bodyObj: { mode: 'enable', deviceId: 'device_laptop_A' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    const pendingSecret = String(setupStart2.data.manualEntryKey);

    // Verify expired pending setup fails
    const expiredCheck = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'verify_setup',
          headers: devAHeaders,
          bodyObj: {
            otp: generateTotp(pendingSecret, currentTimeMs + TWO_FA_SETUP_TTL_MS + 1000),
            deviceId: 'device_laptop_A',
          },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs + TWO_FA_SETUP_TTL_MS + 1000 }
      )
    );
    assert.equal(expiredCheck.status, 400);
    assert.equal(expiredCheck.data.error, 'PENDING_2FA_SETUP_EXPIRED');

    // Fresh setup again
    const setupStart3 = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'setup',
          headers: devAHeaders,
          bodyObj: { mode: 'enable', deviceId: 'device_laptop_A' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    const secretA = String(setupStart3.data.manualEntryKey);

    // Wrong OTP does NOT enable 2FA
    const wrongSetupOtp = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'verify_setup',
          headers: devAHeaders,
          bodyObj: { otp: '000000', deviceId: 'device_laptop_A' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(wrongSetupOtp.status, 401);
    assert.equal(store.users.get(uid)?.twoFactorEnabled, false);

    // Correct first OTP activates 2FA & returns 10 recovery codes + sessionToken
    const validSetupOtp = generateTotp(secretA, currentTimeMs);
    const verifySetupRes = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'verify_setup',
          headers: devAHeaders,
          bodyObj: { otp: validSetupOtp, deviceId: 'device_laptop_A' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(verifySetupRes.status, 200);
    assert.equal(verifySetupRes.data.enabled, true);
    assert.equal(verifySetupRes.data.sessionVerified, true);
    assert.ok(Array.isArray(verifySetupRes.data.recoveryCodes));
    assert.equal(verifySetupRes.data.recoveryCodes.length, 10);
    const sessionTokenA = String(verifySetupRes.data.sessionToken);
    const tokenClaimsCheck = verifyTwoFactorSessionToken(sessionTokenA, currentTimeMs);
    assert.equal(tokenClaimsCheck.ok, true);
    const recoveryCodes1: string[] = verifySetupRes.data.recoveryCodes;

    // Secret record persisted encrypted, never plaintext, and status masks secret
    const savedRec = await store.getSecretRecord(uid);
    assert.ok(savedRec?.secretEncrypted && !savedRec.secretEncrypted.includes(secretA));
    const statusAfterEnable = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'GET',
          actionHint: 'status',
          headers: { ...devAHeaders, 'x-tami-2fa-session': sessionTokenA },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(statusAfterEnable.data.enabled, true);
    assert.equal(statusAfterEnable.data.sessionVerified, true);
    assert.ok(!JSON.stringify(statusAfterEnable.data).includes(secretA));

    // 3. New login from Device B must be blocked by zero-bypass guard until OTP succeeds
    currentTimeMs += 60_000; // +60s (2 time steps ahead)
    const authTime2 = Math.floor(currentTimeMs / 1000);
    const devBHeaders = {
      authorization: `Bearer auth:${authTime2}`,
      'x-tami-device-id': 'device_phone_B',
      'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1',
    };

    const devBStatus = parseRes(
      await handleTwoFactorRequest(
        { httpMethod: 'GET', actionHint: 'status', headers: devBHeaders },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(devBStatus.data.enabled, true);
    assert.equal(devBStatus.data.twoFactorRequired, true);
    assert.equal(devBStatus.data.sessionVerified, false);

    // Zero-bypass guard blocks protected server calls without verified 2FA session
    await assert.rejects(
      () =>
        assertTwoFactorVerifiedForServerCaller({
          caller: makeCaller(uid, authTime2),
          headers: devBHeaders,
          userData: store.users.get(uid) || null,
          store,
          nowMs: currentTimeMs,
        }),
      (err: any) => err instanceof TokenAuthError && err.message === 'TWO_FACTOR_REQUIRED' && err.status === 403
    );

    // Also blocks reusing Device A's 2FA token on Device B (device + authTime bound!)
    await assert.rejects(
      () =>
        assertTwoFactorVerifiedForServerCaller({
          caller: makeCaller(uid, authTime2),
          headers: { ...devBHeaders, 'x-tami-2fa-session': sessionTokenA },
          userData: store.users.get(uid) || null,
          store,
          nowMs: currentTimeMs,
        }),
      (err: any) => err instanceof TokenAuthError && err.message === 'TWO_FACTOR_REQUIRED'
    );

    // Test OTP replay rejection + valid OTP on Device B
    const devBOtp = generateTotp(secretA, currentTimeMs);
    const devBLogin = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'login',
          headers: devBHeaders,
          bodyObj: { otp: devBOtp, deviceId: 'device_phone_B' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(devBLogin.status, 200);
    assert.equal(devBLogin.data.sessionVerified, true);
    assert.equal(devBLogin.data.isNewDevice, true);
    const sessionTokenB = String(devBLogin.data.sessionToken);

    // Replaying exact same OTP fails with OTP_REPLAY_DETECTED
    const replayAttempt = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'login',
          headers: devBHeaders,
          bodyObj: { otp: devBOtp, deviceId: 'device_phone_B' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(replayAttempt.status, 401);
    assert.equal(replayAttempt.data.error, 'OTP_REPLAY_DETECTED');

    // Protected backend call now succeeds for Device B with valid X-Tami-2FA-Session
    await assertTwoFactorVerifiedForServerCaller({
      caller: makeCaller(uid, authTime2),
      headers: { ...devBHeaders, 'x-tami-2fa-session': sessionTokenB },
      userData: store.users.get(uid) || null,
      store,
      nowMs: currentTimeMs,
    });

    // 4. Brute-force lockout on Device C after failed attempts reach max
    currentTimeMs += 60_000;
    const authTime3 = Math.floor(currentTimeMs / 1000);
    const devCHeaders = {
      authorization: `Bearer auth:${authTime3}`,
      'x-tami-device-id': 'device_tablet_C',
    };

    const initialAttempts = (await store.getSecretRecord(uid))?.failedAttempts || 0;
    const neededToLockout = TWO_FA_MAX_FAILED_ATTEMPTS - initialAttempts;

    for (let i = 1; i <= neededToLockout; i++) {
      const failRes = parseRes(
        await handleTwoFactorRequest(
          {
            httpMethod: 'POST',
            actionHint: 'login',
            headers: devCHeaders,
            bodyObj: { otp: '999999', deviceId: 'device_tablet_C' },
          },
          { store, verifyCaller, nowMs: () => currentTimeMs }
        )
      );
      if (i < neededToLockout) {
        assert.equal(failRes.status, 401);
        assert.equal(failRes.data.attemptsRemaining, neededToLockout - i);
      } else {
        assert.equal(failRes.status, 429);
        assert.equal(failRes.data.error, 'TOO_MANY_ATTEMPTS');
        assert.ok(Number(failRes.data.lockoutUntilMs) > currentTimeMs);
      }
    }

    // Even valid OTP is rejected while locked out
    const validWhileLocked = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'login',
          headers: devCHeaders,
          bodyObj: { otp: generateTotp(secretA, currentTimeMs), deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(validWhileLocked.status, 429);
    assert.equal(validWhileLocked.data.error, 'TOO_MANY_ATTEMPTS');

    // Advance past 5-min lockout -> recovery code succeeds once and cannot be reused
    currentTimeMs += 6 * 60_000;
    const recLogin = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'recovery',
          headers: devCHeaders,
          bodyObj: { recoveryCode: recoveryCodes1[0], deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(recLogin.status, 200);
    assert.equal(recLogin.data.sessionVerified, true);
    assert.equal(recLogin.data.recoveryCodesRemaining, 9);
    const sessionTokenC = String(recLogin.data.sessionToken);

    const recReuse = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'recovery',
          headers: devCHeaders,
          bodyObj: { recoveryCode: recoveryCodes1[0], deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(recReuse.status, 401);
    assert.equal(recReuse.data.error, 'INVALID_RECOVERY_CODE');

    // 5. Device/Session listing & revocation (single device, all_other, all)
    const sessionsListRes = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'GET',
          actionHint: 'sessions',
          headers: { ...devCHeaders, 'x-tami-2fa-session': sessionTokenC },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(sessionsListRes.status, 200);
    assert.equal(sessionsListRes.data.sessions.length, 3);
    assert.equal(sessionsListRes.data.sessions[0].deviceId, 'device_tablet_C');
    assert.equal(sessionsListRes.data.sessions[0].isCurrentDevice, true);

    // Revoke single Device B
    const revokeSingleRes = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'sessions_revoke',
          headers: { ...devCHeaders, 'x-tami-2fa-session': sessionTokenC },
          bodyObj: { scope: 'device', deviceId: 'device_phone_B' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(revokeSingleRes.status, 200);
    assert.equal(revokeSingleRes.data.revokedDeviceId, 'device_phone_B');

    // Device B session token is now rejected by server guard
    await assert.rejects(
      () =>
        assertTwoFactorVerifiedForServerCaller({
          caller: makeCaller(uid, authTime2),
          headers: { ...devBHeaders, 'x-tami-2fa-session': sessionTokenB },
          userData: store.users.get(uid) || null,
          store,
          nowMs: currentTimeMs,
        }),
      (err: any) => err instanceof TokenAuthError && err.message === 'TWO_FACTOR_REQUIRED'
    );

    // Revoke all_other from Device C -> Device A is also revoked, Device C stays valid
    const revokeOtherRes = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'sessions_revoke',
          headers: { ...devCHeaders, 'x-tami-2fa-session': sessionTokenC },
          bodyObj: { scope: 'all_other', deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(revokeOtherRes.status, 200);

    await assertTwoFactorVerifiedForServerCaller({
      caller: makeCaller(uid, authTime3),
      headers: { ...devCHeaders, 'x-tami-2fa-session': sessionTokenC },
      userData: store.users.get(uid) || null,
      store,
      nowMs: currentTimeMs,
    });
    await assert.rejects(
      () =>
        assertTwoFactorVerifiedForServerCaller({
          caller: makeCaller(uid, authTime1),
          headers: { ...devAHeaders, 'x-tami-2fa-session': sessionTokenA },
          userData: store.users.get(uid) || null,
          store,
          nowMs: currentTimeMs,
        }),
      (err: any) => err instanceof TokenAuthError && err.message === 'TWO_FACTOR_REQUIRED'
    );

    // 6. Regenerate recovery codes (invalidates old codes, creates 10 fresh codes)
    currentTimeMs += 60_000;
    const authTimeFresh = Math.floor(currentTimeMs / 1000);
    const freshHeaders = {
      authorization: `Bearer auth:${authTimeFresh}`,
      'x-tami-device-id': 'device_tablet_C',
    };
    const reloginForFreshAuth = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'login',
          headers: freshHeaders,
          bodyObj: { otp: generateTotp(secretA, currentTimeMs), deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    const freshToken = String(reloginForFreshAuth.data.sessionToken);

    currentTimeMs += 30_000; // Advance 30s so OTP is a brand new step
    const regenRes = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'regenerate_recovery_codes',
          headers: { ...freshHeaders, 'x-tami-2fa-session': freshToken },
          bodyObj: { currentOtp: generateTotp(secretA, currentTimeMs), deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(regenRes.status, 200);
    assert.equal(regenRes.data.recoveryCodes.length, 10);
    const recoveryCodes2: string[] = regenRes.data.recoveryCodes;

    // Old unused recovery code #2 from batch 1 is now invalid
    const oldBatchCodeCheck = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'recovery',
          headers: freshHeaders,
          bodyObj: { recoveryCode: recoveryCodes1[1], deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(oldBatchCodeCheck.status, 401);

    // 7. Relink Authenticator -> new secret invalidates old secret & increments generation
    currentTimeMs += 30_000;
    const relinkStart = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'setup',
          headers: { ...freshHeaders, 'x-tami-2fa-session': freshToken },
          bodyObj: {
            mode: 'relink',
            currentOtp: generateTotp(secretA, currentTimeMs),
            deviceId: 'device_tablet_C',
          },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(relinkStart.status, 200);
    const secretB = String(relinkStart.data.manualEntryKey);
    assert.notEqual(secretB, secretA);

    currentTimeMs += 30_000;
    const relinkVerify = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'verify_setup',
          headers: { ...freshHeaders, 'x-tami-2fa-session': freshToken },
          bodyObj: { otp: generateTotp(secretB, currentTimeMs), deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(relinkVerify.status, 200);
    assert.equal(relinkVerify.data.relinked, true);
    const relinkedToken = String(relinkVerify.data.sessionToken);

    // Old session token (gen 1) is rejected after relink (gen 2)
    await assert.rejects(
      () =>
        assertTwoFactorVerifiedForServerCaller({
          caller: makeCaller(uid, authTimeFresh),
          headers: { ...freshHeaders, 'x-tami-2fa-session': freshToken },
          userData: store.users.get(uid) || null,
          store,
          nowMs: currentTimeMs,
        }),
      (err: any) => err instanceof TokenAuthError && err.message === 'TWO_FACTOR_REQUIRED'
    );

    // Revoke ALL sessions -> refreshes token revocation and marks sessionRevokedAtMs
    const revokeAllRes = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'sessions_revoke',
          headers: { ...freshHeaders, 'x-tami-2fa-session': relinkedToken },
          bodyObj: { scope: 'all', deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(revokeAllRes.status, 200);
    assert.ok(store.refreshTokenRevocations.includes(uid));
    assert.ok(typeof store.users.get(uid)?.sessionRevokedAtMs === 'number');

    // 8. Re-login after revoke all & Disable 2FA (rejects wrong OTP, succeeds with secretB or recoveryCodes2[0])
    currentTimeMs += 30_000;
    const authTime4 = Math.floor(currentTimeMs / 1000);
    const finalHeaders = {
      authorization: `Bearer auth:${authTime4}`,
      'x-tami-device-id': 'device_tablet_C',
    };
    const reloginAfterAll = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'login',
          headers: finalHeaders,
          bodyObj: { otp: generateTotp(secretB, currentTimeMs), deviceId: 'device_tablet_C' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(reloginAfterAll.status, 200);
    const tokenFinal = String(reloginAfterAll.data.sessionToken);

    currentTimeMs += 30_000;
    const disableWrong = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'disable',
          headers: { ...finalHeaders, 'x-tami-2fa-session': tokenFinal },
          bodyObj: { otp: '111111' },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(disableWrong.status, 401);

    const disableOk = parseRes(
      await handleTwoFactorRequest(
        {
          httpMethod: 'POST',
          actionHint: 'disable',
          headers: { ...finalHeaders, 'x-tami-2fa-session': tokenFinal },
          bodyObj: { recoveryCode: recoveryCodes2[0] },
        },
        { store, verifyCaller, nowMs: () => currentTimeMs }
      )
    );
    assert.equal(disableOk.status, 200);
    assert.equal(disableOk.data.enabled, false);
    assert.equal(store.users.get(uid)?.twoFactorEnabled, false);
    assert.equal((await store.getSecretRecord(uid))?.secretEncrypted, null);

    // 9. Security audit check: no secret or recovery code ever leaked in audit logs or notifications
    const serializedAudit = JSON.stringify(store.auditLogs);
    const serializedNotifs = JSON.stringify(store.notifications);
    assert.ok(!serializedAudit.includes(secretA) && !serializedAudit.includes(secretB));
    assert.ok(!serializedNotifs.includes(secretA) && !serializedNotifs.includes(secretB));
    for (const rc of [...recoveryCodes1, ...recoveryCodes2]) {
      assert.ok(!serializedAudit.includes(rc));
      assert.ok(!serializedNotifs.includes(rc));
    }
    assert.ok(store.notifications.length >= 4);
  }

  console.log('✓ Two-Factor Authentication (2FA) verification suite passed all checks.');
}

runTests().catch((err) => {
  console.error('✗ Two-Factor Authentication verification failed:', err);
  process.exit(1);
});
