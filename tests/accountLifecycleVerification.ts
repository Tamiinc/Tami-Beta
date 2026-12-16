/**
 * TAMI CHAT 27 - ACCOUNT DEACTIVATION & PERMANENT DELETION VERIFICATION SUITE
 * Deterministically tests all 13 security, lifecycle, OTP, session-revocation,
 * 30-day recovery, and scheduled deletion cron scenarios.
 */

import {
  createAccountLifecycleHandlers,
  DELETION_GRACE_MS,
  OTP_MAX_VERIFY_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  type AccountAuditLogEntry,
  type AccountLifecycleStore,
  type StoredOtpRecord,
} from '../lib/server/accountLifecycleHandler';
import { EmailDeliveryError, type EmailTransportAdapter } from '../lib/server/emailOtpService';
import type { VerifiedFirebaseUser } from '../lib/server/firebaseServer';

interface TestResult {
  scenario: number;
  name: string;
  passed: boolean;
  details: string;
}

const results: TestResult[] = [];

function check(condition: boolean, scenario: number, name: string, details: string) {
  results.push({ scenario, name, passed: Boolean(condition), details });
}

class InMemoryLifecycleStore implements AccountLifecycleStore {
  users = new Map<string, { data: Record<string, any>; updateTime: string }>();
  publicProfiles = new Map<string, Record<string, any>>();
  presence = new Map<string, Record<string, any>>();
  otps = new Map<string, StoredOtpRecord>();
  auditLogs: AccountAuditLogEntry[] = [];
  revokedTokensForUids: string[] = [];
  deletedAuthUids = new Set<string>();
  authAccounts = new Map<string, { email?: string; emailVerified: boolean; disabled: boolean }>();
  purgedUids: string[] = [];
  conversationsAnonymized = new Set<string>();
  private seq = 1;

  seedActiveUser(uid: string, name: string, username: string, email: string) {
    this.users.set(uid, {
      data: {
        uid,
        account_id: uid,
        account_status: 'active',
        name,
        displayName: name,
        username,
        email,
        allowEmailSearch: true,
        showLastSeen: true,
        presencePrivacy: 'everyone',
      },
      updateTime: `ut_${this.seq++}`,
    });
    this.publicProfiles.set(uid, {
      uid,
      account_status: 'active',
      name,
      displayName: name,
      username,
      searchableEmail: email,
      searchName: name.toLowerCase(),
      searchUsername: username.toLowerCase(),
      searchTokens: [username.toLowerCase(), name.toLowerCase()],
    });
    this.presence.set(uid, {
      uid,
      isOnline: true,
      inCall: false,
      lastSeen: Date.now(),
      account_status: 'active',
    });
    this.authAccounts.set(uid, { email, emailVerified: true, disabled: false });
  }

  async hasWriteAuthority(): Promise<boolean> {
    return true;
  }

  async getUserDoc(uid: string) {
    const row = this.users.get(uid);
    if (!row) return { exists: false, data: null, updateTime: null };
    return { exists: true, data: { ...row.data }, updateTime: row.updateTime };
  }

  async patchUserDoc(
    uid: string,
    patch: Record<string, unknown>,
    precondition?: { exists?: boolean; updateTime?: string }
  ) {
    const existing = this.users.get(uid);
    if (precondition?.updateTime && existing && existing.updateTime !== precondition.updateTime) {
      throw new Error('OPTIMISTIC_LOCK_CONFLICT');
    }
    const nextUpdateTime = `ut_${this.seq++}`;
    this.users.set(uid, {
      data: { ...(existing?.data || {}), ...patch },
      updateTime: nextUpdateTime,
    });
    return { updateTime: nextUpdateTime };
  }

  async getPublicProfileDoc(uid: string) {
    const row = this.publicProfiles.get(uid);
    return { exists: Boolean(row), data: row ? { ...row } : null };
  }

  async patchPublicProfileDoc(uid: string, patch: Record<string, unknown>) {
    const existing = this.publicProfiles.get(uid) || {};
    this.publicProfiles.set(uid, { ...existing, ...patch });
  }

  async deletePublicProfileDoc(uid: string) {
    this.publicProfiles.delete(uid);
  }

  async markPresenceHidden(uid: string, accountStatus: any) {
    this.presence.set(uid, {
      uid,
      isOnline: false,
      inCall: false,
      lastSeen: null,
      showLastSeen: false,
      presencePrivacy: 'nobody',
      account_status: accountStatus,
    });
  }

  async deletePresenceDoc(uid: string) {
    this.presence.delete(uid);
  }

  async getOtpDoc(docId: string) {
    const row = this.otps.get(docId);
    return { exists: Boolean(row), data: row ? { ...row } : null };
  }

  async setOtpDoc(docId: string, record: StoredOtpRecord) {
    this.otps.set(docId, { ...record });
  }

  async deleteOtpDoc(docId: string) {
    this.otps.delete(docId);
  }

  async writeAuditLog(entry: AccountAuditLogEntry) {
    this.auditLogs.push(entry);
  }

  async revokeAuthTokens(uid: string) {
    this.revokedTokensForUids.push(uid);
    return { ok: true };
  }

  async deleteAuthUser(uid: string) {
    this.deletedAuthUids.add(uid);
    this.authAccounts.delete(uid);
    return { ok: true };
  }

  async lookupAuthAccount(uid: string) {
    return this.authAccounts.get(uid) || null;
  }

  async queryDuePendingDeletions(nowMs: number) {
    const out: Array<{ id: string; data: Record<string, any>; updateTime: string | null }> = [];
    for (const [id, row] of this.users.entries()) {
      if (
        row.data.account_status === 'deletion_pending' &&
        typeof row.data.deletion_scheduled_atMs === 'number' &&
        row.data.deletion_scheduled_atMs <= nowMs
      ) {
        out.push({ id, data: { ...row.data }, updateTime: row.updateTime });
      }
    }
    return out;
  }

  async purgeUserEcosystemData(uid: string) {
    this.purgedUids.push(uid);
    this.publicProfiles.delete(uid);
    this.presence.delete(uid);
    this.conversationsAnonymized.add(`dm_${uid}_peer`);
    return {
      deletedDocs: 7,
      deletedMedia: 2,
      anonymizedConversations: 1,
      errorsCount: 0,
    };
  }
}

async function runTests() {
  console.log('=================================================================');
  console.log('TAMI CHAT 27: ACCOUNT DEACTIVATION & PERMANENT DELETION SUITE');
  console.log('=================================================================\n');

  let currentNowMs = Date.UTC(2026, 11, 1, 10, 0, 0);
  const store = new InMemoryLifecycleStore();
  let lastSentOtp = '';
  let failEmailNext = false;

  const emailTransport: EmailTransportAdapter = {
    async sendOtpEmail(params) {
      if (failEmailNext) {
        throw new EmailDeliveryError('SMTP_FAILED', 'Không thể gửi email SMTP.', 502);
      }
      lastSentOtp = params.otpCode;
      return { provider: 'mock_smtp', messageId: 'mock-msg-id' };
    },
  };

  const callerRegistry = new Map<string, VerifiedFirebaseUser>();
  const setTokenUser = (token: string, uid: string, email: string, authTimeMs: number) => {
    callerRegistry.set(token, {
      uid,
      email,
      emailVerified: true,
      name: uid,
      authTime: Math.floor(authTimeMs / 1000),
    });
  };

  const verifyCaller = async (headers: Record<string, string | string[] | undefined>) => {
    const authHdr = String(headers.authorization || headers.Authorization || '');
    const token = authHdr.replace(/^Bearer\s+/i, '').trim();
    const user = callerRegistry.get(token);
    if (!user) throw new Error('UNAUTHENTICATED');
    return { user, idToken: token };
  };

  const api = createAccountLifecycleHandlers({
    store,
    emailTransport,
    verifyCaller,
    now: () => currentNowMs,
  });

  const callEndpoint = async (
    actionHint: string,
    method: 'GET' | 'POST',
    token: string,
    body?: Record<string, unknown>
  ) => {
    const res = await api.handleAccountRequest({
      httpMethod: method,
      headers: { authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : null,
      actionHint,
    });
    return {
      statusCode: res.statusCode,
      json: JSON.parse(res.body || '{}') as Record<string, any>,
    };
  };

  // Seed users
  store.seedActiveUser('uid-alice', 'Alice Nguyen', 'alice', 'alice@tami.app');
  store.seedActiveUser('uid-bob', 'Bob Tran', 'bob', 'bob@tami.app');

  const aliceTokenDevice1 = 'tok_alice_dev1';
  setTokenUser(aliceTokenDevice1, 'uid-alice', 'alice@tami.app', currentNowMs);
  currentNowMs += 5_000;

  // Scenario 1: Deactivate with valid OTP
  {
    const otpRes = await callEndpoint('otp_send', 'POST', aliceTokenDevice1, {
      purpose: 'deactivate',
    });
    const sentOtp = lastSentOtp;
    const deactRes = await callEndpoint('deactivate', 'POST', aliceTokenDevice1, {
      otp: sentOtp,
    });
    const userDoc = store.users.get('uid-alice')?.data;

    check(
      otpRes.statusCode === 200 &&
        deactRes.statusCode === 200 &&
        userDoc?.account_status === 'deactivated' &&
        Boolean(userDoc?.deactivated_at) &&
        !userDoc?.deletion_scheduled_at,
      1,
      'Deactivate Account with Valid Email OTP',
      'OTP sent, verified, transitions account_status="deactivated" without starting 30-day deletion.'
    );
  }

  // Scenario 2: Deactivated user hidden from search / profile / presence
  {
    const pubDoc = store.publicProfiles.get('uid-alice');
    const presDoc = store.presence.get('uid-alice');
    check(
      pubDoc?.account_status === 'deactivated' &&
        Array.isArray(pubDoc?.searchTokens) &&
        pubDoc.searchTokens.length === 0 &&
        presDoc?.isOnline === false &&
        presDoc?.account_status === 'deactivated',
      2,
      'Deactivated Account Hidden from Search & Presence',
      'Public profile marked non-active with empty searchTokens and presence marked hidden/offline.'
    );
  }

  // Scenario 3: Multi-device forced logout / revoked token rejection
  {
    const oldDeviceStatus = await callEndpoint('status', 'GET', aliceTokenDevice1);
    currentNowMs += 5_000;
    const oldDeviceMutateAttempt = await callEndpoint('otp_send', 'POST', aliceTokenDevice1, {
      purpose: 'deactivate',
    });
    const aliceTokenFresh = 'tok_alice_fresh_login';
    setTokenUser(aliceTokenFresh, 'uid-alice', 'alice@tami.app', currentNowMs);
    const freshStatus = await callEndpoint('status', 'GET', aliceTokenFresh);

    check(
      oldDeviceStatus.json.sessionRevoked === true &&
        oldDeviceMutateAttempt.statusCode === 401 &&
        freshStatus.json.sessionRevoked === false &&
        store.revokedTokensForUids.includes('uid-alice'),
      3,
      'Multi-Device Forced Logout & Session Revocation',
      'Pre-deactivation token reports sessionRevoked=true and refresh tokens revoked; fresh login token is accepted.'
    );
  }

  // Scenario 4: Reactivate deactivated account with valid OTP
  {
    const aliceTokenFresh = 'tok_alice_fresh_login';
    const otpRes = await callEndpoint('otp_send', 'POST', aliceTokenFresh, {
      purpose: 'reactivate',
      email: 'alice@tami.app',
    });
    const reactRes = await callEndpoint('reactivate', 'POST', aliceTokenFresh, {
      otp: lastSentOtp,
      email: 'alice@tami.app',
    });
    const userDoc = store.users.get('uid-alice')?.data;
    const pubDoc = store.publicProfiles.get('uid-alice');

    check(
      otpRes.statusCode === 200 &&
        reactRes.statusCode === 200 &&
        userDoc?.account_status === 'active' &&
        userDoc?.deactivated_at === null &&
        pubDoc?.account_status === 'active' &&
        Array.isArray(pubDoc?.searchTokens) &&
        pubDoc.searchTokens.length > 0,
      4,
      'Reactivate Deactivated Account with Valid OTP',
      'Account restored to "active" with public profile and search tokens restored.'
    );
  }

  // Scenario 5: Permanent deletion requires explicit confirmation + OTP before starting 30-day schedule
  {
    currentNowMs += OTP_RESEND_COOLDOWN_MS + 1000;
    const aliceActiveToken = 'tok_alice_active_del';
    setTokenUser(aliceActiveToken, 'uid-alice', 'alice@tami.app', currentNowMs);

    const noConfirmOtp = await callEndpoint('otp_send', 'POST', aliceActiveToken, {
      purpose: 'delete_permanent',
      confirmedWarning: false,
    });
    const afterNoConfirmStatus = store.users.get('uid-alice')?.data?.account_status;

    const okOtp = await callEndpoint('otp_send', 'POST', aliceActiveToken, {
      purpose: 'delete_permanent',
      confirmedWarning: true,
    });
    const delOtp = lastSentOtp;
    const noConfirmDelete = await callEndpoint('delete', 'POST', aliceActiveToken, {
      otp: delOtp,
      confirmedWarning: false,
    });

    const delOk = await callEndpoint('delete', 'POST', aliceActiveToken, {
      otp: delOtp,
      confirmedWarning: true,
    });
    const docAfter = store.users.get('uid-alice')?.data;
    const expectedScheduledMs = currentNowMs + DELETION_GRACE_MS;

    check(
      noConfirmOtp.statusCode === 400 &&
        afterNoConfirmStatus === 'active' &&
        okOtp.statusCode === 200 &&
        noConfirmDelete.statusCode === 400 &&
        delOk.statusCode === 200 &&
        docAfter?.account_status === 'deletion_pending' &&
        docAfter?.deletion_scheduled_atMs === expectedScheduledMs,
      5,
      'Permanent Deletion Requires Explicit Confirmation + Valid OTP',
      'Unconfirmed warning blocked; confirmed warning + valid OTP schedules deletion exactly +30 days.'
    );
  }

  // Scenario 6: Wrong OTP rejected + attempt counter & max-attempts lockout
  {
    store.seedActiveUser('uid-lock', 'Lock User', 'lockuser', 'lock@tami.app');
    const lockTok = 'tok_lock';
    setTokenUser(lockTok, 'uid-lock', 'lock@tami.app', currentNowMs);
    await callEndpoint('otp_send', 'POST', lockTok, { purpose: 'deactivate' });

    const statuses: number[] = [];
    for (let i = 0; i < OTP_MAX_VERIFY_ATTEMPTS; i++) {
      const wrongOtp = lastSentOtp === '000000' ? '111111' : '000000';
      const r = await callEndpoint('deactivate', 'POST', lockTok, { otp: wrongOtp });
      statuses.push(r.statusCode);
    }
    const stillActive = store.users.get('uid-lock')?.data?.account_status === 'active';
    check(
      statuses.slice(0, OTP_MAX_VERIFY_ATTEMPTS - 1).every((s) => s === 400) &&
        statuses[OTP_MAX_VERIFY_ATTEMPTS - 1] === 429 &&
        stillActive,
      6,
      'Wrong OTP Rejected & Max-Attempts Lockout Enforced',
      `Failed attempts returned ${statuses.join(', ')}, leaving account "active".`
    );
  }

  // Scenario 7: Expired OTP rejected + single-use replay rejected
  {
    store.seedActiveUser('uid-exp', 'Exp User', 'expuser', 'exp@tami.app');
    const expTok = 'tok_exp';
    setTokenUser(expTok, 'uid-exp', 'exp@tami.app', currentNowMs);
    await callEndpoint('otp_send', 'POST', expTok, { purpose: 'deactivate' });
    const otp1 = lastSentOtp;

    // Advance past 10m TTL
    currentNowMs += OTP_TTL_MS + 5_000;
    const expiredRes = await callEndpoint('deactivate', 'POST', expTok, { otp: otp1 });

    // Send fresh OTP and use once, then replay
    await callEndpoint('otp_send', 'POST', expTok, { purpose: 'deactivate' });
    const otp2 = lastSentOtp;
    const validRes = await callEndpoint('deactivate', 'POST', expTok, { otp: otp2 });
    const replayReactivateWithWrongPurposeOrUsed = await callEndpoint('otp_send', 'POST', expTok, {
      purpose: 'reactivate',
    });
    const replayTok = 'tok_exp_relogin';
    setTokenUser(replayTok, 'uid-exp', 'exp@tami.app', currentNowMs);
    // Test replay against same doc by using old consumed deactivate OTP on fresh active user
    store.seedActiveUser('uid-replay', 'Replay', 'replay', 'replay@tami.app');
    const rTok = 'tok_replay';
    setTokenUser(rTok, 'uid-replay', 'replay@tami.app', currentNowMs);
    await callEndpoint('otp_send', 'POST', rTok, { purpose: 'deactivate' });
    const onceOtp = lastSentOtp;
    await callEndpoint('deactivate', 'POST', rTok, { otp: onceOtp });
    // Restore directly to active in store to test replaying the already-used OTP record
    await store.patchUserDoc('uid-replay', { account_status: 'active' });
    const replayRes = await callEndpoint('deactivate', 'POST', rTok, { otp: onceOtp });

    check(
      expiredRes.statusCode === 410 &&
        expiredRes.json.error === 'OTP_EXPIRED' &&
        validRes.statusCode === 200 &&
        replayRes.statusCode === 410 &&
        replayRes.json.error === 'OTP_ALREADY_USED' &&
        replayReactivateWithWrongPurposeOrUsed.statusCode === 200,
      7,
      'Expired OTP & Single-Use OTP Replay Rejected',
      'Expired OTP returned 410 OTP_EXPIRED; replayed OTP returned 410 OTP_ALREADY_USED.'
    );
  }

  // Scenario 8: Email delivery failure fails closed & leaves account unchanged
  {
    store.seedActiveUser('uid-mailfail', 'Mail Fail', 'mailfail', 'mailfail@tami.app');
    const mfTok = 'tok_mf';
    setTokenUser(mfTok, 'uid-mailfail', 'mailfail@tami.app', currentNowMs);
    failEmailNext = true;
    const failRes = await callEndpoint('otp_send', 'POST', mfTok, { purpose: 'deactivate' });
    failEmailNext = false;
    const otpCleared = !(await store.getOtpDoc('uid-mailfail_deactivate')).exists;
    const userStillActive = store.users.get('uid-mailfail')?.data?.account_status === 'active';

    check(
      failRes.statusCode >= 500 && otpCleared && userStillActive,
      8,
      'Email Delivery Failure Fails Closed & Rolls Back OTP',
      'SMTP failure returned 502, deleted pending OTP, and kept account status "active".'
    );
  }

  // Scenario 9 & 10: Recovery within 30 days restores "active" & cancels scheduled deletion
  {
    // Alice entered deletion_pending in Scenario 5 at initial clock; recover at +15 days
    currentNowMs += 15 * 24 * 60 * 60 * 1000;
    const aliceRecoverTok = 'tok_alice_recover';
    setTokenUser(aliceRecoverTok, 'uid-alice', 'alice@tami.app', currentNowMs);

    const recOtpRes = await callEndpoint('otp_send', 'POST', aliceRecoverTok, {
      purpose: 'recover_delete',
      email: 'alice@tami.app',
    });
    const recRes = await callEndpoint('recover', 'POST', aliceRecoverTok, {
      otp: lastSentOtp,
      email: 'alice@tami.app',
    });
    const aliceDoc = store.users.get('uid-alice')?.data;
    const alicePub = store.publicProfiles.get('uid-alice');

    check(
      recOtpRes.statusCode === 200 &&
        recRes.statusCode === 200 &&
        aliceDoc?.account_status === 'active' &&
        aliceDoc?.deletion_scheduled_at === null &&
        aliceDoc?.recovery_deadline === null &&
        alicePub?.account_status === 'active',
      9,
      'Recovery Within 30 Days Restores Account & Profile',
      'Verified recovery OTP at +15d cleared deletion schedule and restored active profile.'
    );

    // Advance past 30 days and run scheduled cron -> Alice must be skipped & remain active!
    currentNowMs += 20 * 24 * 60 * 60 * 1000;
    const cronAfterRecovery = await api.runScheduledAccountDeletions('test_after_recovery');
    check(
      store.users.get('uid-alice')?.data?.account_status === 'active' &&
        !store.deletedAuthUids.has('uid-alice') &&
        cronAfterRecovery.deletedAccounts === 0,
      10,
      'Recovery Cancels Scheduled Deletion (Cron Skips Account)',
      'After advancing past 30 days, cron did not delete recovered account.'
    );
  }

  // Scenario 11: Recovery blocked after deletion_processing / deleted or expired 30-day deadline
  {
    store.seedActiveUser('uid-late', 'Late User', 'lateuser', 'late@tami.app');
    const lateTok = 'tok_late';
    setTokenUser(lateTok, 'uid-late', 'late@tami.app', currentNowMs);
    await callEndpoint('otp_send', 'POST', lateTok, {
      purpose: 'delete_permanent',
      confirmedWarning: true,
    });
    await callEndpoint('delete', 'POST', lateTok, {
      otp: lastSentOtp,
      confirmedWarning: true,
    });

    // Advance 31 days without recovering
    currentNowMs += 31 * 24 * 60 * 60 * 1000;
    const lateReloginTok = 'tok_late_after31d';
    setTokenUser(lateReloginTok, 'uid-late', 'late@tami.app', currentNowMs);
    const expiredRecOtp = await callEndpoint('otp_send', 'POST', lateReloginTok, {
      purpose: 'recover_delete',
      email: 'late@tami.app',
    });

    // Also verify recovery blocked when status is 'deletion_processing'
    store.seedActiveUser('uid-proc', 'Proc User', 'proc', 'proc@tami.app');
    await store.patchUserDoc('uid-proc', { account_status: 'deletion_processing' });
    const procTok = 'tok_proc';
    setTokenUser(procTok, 'uid-proc', 'proc@tami.app', currentNowMs);
    const procRecRes = await callEndpoint('recover', 'POST', procTok, {
      otp: '123456',
    });

    check(
      expiredRecOtp.statusCode === 410 &&
        expiredRecOtp.json.error === 'RECOVERY_DEADLINE_EXPIRED' &&
        procRecRes.statusCode === 409 &&
        procRecRes.json.error === 'ACCOUNT_ALREADY_DELETED',
      11,
      'Recovery Blocked After Deadline Expiry or Processing',
      'Returned 410 RECOVERY_DEADLINE_EXPIRED after 31 days and 409 ACCOUNT_ALREADY_DELETED during processing.'
    );
  }

  // Scenario 12: Scheduled 30-day cron executes permanent deletion when deletion_scheduled_at <= now
  {
    const cronSummary = await api.runScheduledAccountDeletions('test_30d_worker');
    const deletedDoc = store.users.get('uid-late')?.data;
    const auditFound = store.auditLogs.some(
      (a) => a.account_id === 'uid-late' && a.action === 'account_permanently_deleted'
    );

    check(
      cronSummary.deletedAccounts === 1 &&
        deletedDoc?.account_status === 'deleted' &&
        deletedDoc?.email === '' &&
        store.deletedAuthUids.has('uid-late') &&
        store.purgedUids.includes('uid-late') &&
        !store.publicProfiles.has('uid-late') &&
        !store.presence.has('uid-late') &&
        auditFound,
      12,
      'Scheduled 30-Day Cron Executes Full Permanent Deletion',
      'Transitioned deletion_pending -> deletion_processing -> deleted, deleted Auth user, wiped PII, purged ecosystem data, and wrote audit log.'
    );
  }

  // Scenario 13: Cross-user unauthorized deactivation/deletion rejected
  {
    const bobTok = 'tok_bob_attacker';
    setTokenUser(bobTok, 'uid-bob', 'bob@tami.app', currentNowMs);
    const crossDeact = await callEndpoint('otp_send', 'POST', bobTok, {
      purpose: 'deactivate',
      targetUid: 'uid-alice',
    });
    const crossDel = await callEndpoint('delete', 'POST', bobTok, {
      otp: '123456',
      confirmedWarning: true,
      account_id: 'uid-alice',
    });

    check(
      crossDeact.statusCode === 403 &&
        crossDeact.json.error === 'FORBIDDEN_ACCOUNT_OWNER_ONLY' &&
        crossDel.statusCode === 403 &&
        store.users.get('uid-alice')?.data?.account_status === 'active',
      13,
      'Cross-User Unauthorized Deactivation/Deletion Rejected',
      'Attempt by another authenticated UID to target uid-alice was blocked with 403 FORBIDDEN_ACCOUNT_OWNER_ONLY.'
    );
  }

  // Print Summary
  let passedCount = 0;
  for (const r of results) {
    if (r.passed) passedCount++;
    const tag = r.passed ? 'PASS' : 'FAIL';
    console.log(`[${tag}] Scenario ${r.scenario}: ${r.name} — ${r.details}`);
  }
  console.log('\n=================================================================');
  console.log(`ACCOUNT LIFECYCLE VERIFICATION COMPLETE: ${passedCount}/${results.length} PASSED`);
  console.log('=================================================================');
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

void runTests();
