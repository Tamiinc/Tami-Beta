/**
 * TAMI CHAT 27 — P0 SECURITY, AUTHENTICATION, POST-LOGIN QUERIES & VIDEO QUALITY VERIFICATION SUITE
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

import {
  createAccountLifecycleHandlers,
  type AccountAuditLogEntry,
  type AccountLifecycleStore,
  type StoredOtpRecord,
} from '../lib/server/accountLifecycleHandler';
import type { EmailTransportAdapter } from '../lib/server/emailOtpService';
import { TokenAuthError, type VerifiedFirebaseUser } from '../lib/server/firebaseServer';
import { isAllowedSocketOrigin } from '../lib/server/callSignalingServer';
import {
  createDeviceSwToken,
  handleDeviceRequest,
} from '../lib/server/deviceLocationHandler';
import {
  extractSpreadsheetText,
  parseSpreadsheetBuffer,
} from '../lib/shared/xlsxReader';
import { isResolutionHd } from '../src/lib/call/networkMonitor';
import {
  computeWebRtcStatsSnapshot,
  selectAdaptiveVideoTier,
  tuneCallSdp,
} from '../src/lib/call/webrtcManager';

let passed = 0;
let failed = 0;

async function runCheck(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`[PASS] ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`[FAIL] ${name}: ${err?.message || err}`);
  }
}

class MockLifecycleStore implements AccountLifecycleStore {
  users = new Map<string, { data: Record<string, any>; updateTime: string }>();
  publicProfiles = new Map<string, Record<string, any>>();
  presence = new Map<string, Record<string, any>>();
  otps = new Map<string, StoredOtpRecord>();
  auditLogs: AccountAuditLogEntry[] = [];
  revokedTokensForUids: string[] = [];
  deletedAuthUids = new Set<string>();
  authAccounts = new Map<string, { email?: string; emailVerified: boolean; disabled: boolean }>();
  private seq = 1;

  async hasWriteAuthority(): Promise<boolean> {
    return true;
  }
  async getUserDoc(uid: string) {
    const row = this.users.get(uid);
    if (!row) return { exists: false, data: null, updateTime: null };
    return { exists: true, data: { ...row.data }, updateTime: row.updateTime };
  }
  async patchUserDoc(uid: string, patch: Record<string, unknown>) {
    const existing = this.users.get(uid);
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
    this.publicProfiles.set(uid, { ...(this.publicProfiles.get(uid) || {}), ...patch });
  }
  async deletePublicProfileDoc(uid: string) {
    this.publicProfiles.delete(uid);
  }
  async markPresenceHidden(uid: string, accountStatus: any) {
    this.presence.set(uid, { uid, isOnline: false, account_status: accountStatus });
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
  async queryDuePendingDeletions() {
    return [];
  }
  async purgeUserEcosystemData() {
    return { deletedDocs: 0, deletedMedia: 0, anonymizedConversations: 0, errorsCount: 0 };
  }
}

const noopEmailTransport: EmailTransportAdapter = {
  async sendOtpEmail() {
    return { provider: 'mock_smtp', messageId: 'mock-id' };
  },
};

const ROOT = process.cwd();

async function main() {
  // 1. PILLAR 1: Logout All Devices & Auth Route Gating
  await runCheck('logout_all_devices revokes refresh tokens & updates sessionRevokedAtMs', async () => {
    const store = new MockLifecycleStore();
    store.users.set('u_1', {
      data: { uid: 'u_1', account_status: 'active', email: 'u1@example.com' },
      updateTime: 'ut_1',
    });
    store.authAccounts.set('u_1', { email: 'u1@example.com', emailVerified: true, disabled: false });

    const verifyCaller = async (
      headers: Record<string, string | string[] | undefined>
    ): Promise<{ user: VerifiedFirebaseUser; idToken: string }> => {
      const authHeader = typeof headers.authorization === 'string' ? headers.authorization : '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (token === 'valid_u1') {
        return {
          user: {
            uid: 'u_1',
            email: 'u1@example.com',
            emailVerified: true,
            authTime: 1_700_000_000,
          },
          idToken: token,
        };
      }
      throw new TokenAuthError('UNAUTHORIZED', 401);
    };

    const { handleAccountRequest } = createAccountLifecycleHandlers({
      store,
      verifyCaller,
      emailTransport: noopEmailTransport,
      now: () => 1_700_000_123_456,
    });

    const unauthRes = await handleAccountRequest({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({ action: 'logout_all_devices' }),
    });
    assert.equal(unauthRes.statusCode, 401);

    const okRes = await handleAccountRequest({
      httpMethod: 'POST',
      headers: { authorization: 'Bearer valid_u1' },
      body: JSON.stringify({ action: 'logout_all_devices' }),
    });
    assert.equal(okRes.statusCode, 200);
    const body = JSON.parse(okRes.body);
    assert.equal(body.ok, true);
    assert.equal(body.sessionRevokedAtMs, 1_700_000_123_456);
    assert.deepEqual(store.revokedTokensForUids, ['u_1']);
    assert.equal(store.users.get('u_1')?.data.account_status, 'active');
    assert.equal(store.users.get('u_1')?.data.sessionRevokedAtMs, 1_700_000_123_456);
    assert.equal(store.auditLogs[0]?.action, 'account_logout_all_devices');
  });

  await runCheck('Client auth router removes guest bypass & gates private routes when unauthenticated', () => {
    const authPagesSrc = fs.readFileSync(path.join(ROOT, 'src/pages/AuthPages.tsx'), 'utf8');
    assert.equal(authPagesSrc.includes('Tiếp tục với tư cách khách'), false);

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    assert.match(appSrc, /if\s*\(\s*!isAuthenticated\s*\)/);
    assert.match(appSrc, /<RouteSkeletonFallback\s*\/>/);

    const appStateSrc = fs.readFileSync(path.join(ROOT, 'src/context/AppStateContext.tsx'), 'utf8');
    assert.match(appStateSrc, /purgeClientSessionStorage/);
    assert.match(appStateSrc, /logoutAllDevices/);
    assert.match(appStateSrc, /auth:session_revoked/);
    assert.equal(appStateSrc.includes('useState<Conversation[]>(initialConversations)'), false);
  });

  // 2. PILLAR 2: Post-login Missing Permissions & Composite Indexes
  await runCheck('Firestore rules split list vs get & allow legacy public_profiles active backfill', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    assert.match(
      rules,
      /match \/tracked_devices\/\{deviceId\}[\s\S]*allow get, delete:[\s\S]*allow list:\s*if isOwner\(userId\);/
    );
    assert.match(
      rules,
      /match \/cloud_items\/\{itemId\}[\s\S]*allow get:[\s\S]*allow list:\s*if isOwner\(userId\);/
    );
    assert.match(
      rules,
      /!\('account_status' in resource\.data\) && request\.resource\.data\.account_status == 'active'/
    );

    const indexes = JSON.parse(fs.readFileSync(path.join(ROOT, 'firestore.indexes.json'), 'utf8'));
    const pubIndexes = (indexes.indexes || []).filter(
      (idx: any) => idx.collectionGroup === 'public_profiles'
    );
    assert.ok(pubIndexes.length >= 5, 'Expected >= 5 composite indexes for public_profiles');

    const authSvcSrc = fs.readFileSync(path.join(ROOT, 'src/lib/firebase/authService.ts'), 'utf8');
    const activeFilters = authSvcSrc.match(/where\('account_status', '==', 'active'\)/g) || [];
    assert.ok(activeFilters.length >= 5, 'All public_profiles queries must filter active accounts');
  });

  // 3. PILLAR 3: Video Quality, SDP, ABR, Real Stats Delta & Strict HD Badge
  await runCheck('tuneCallSdp optimizes Opus & video bitrate parameters cleanly', () => {
    const rawSdp = [
      'v=0',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10;useinbandfec=1',
      'm=video 9 UDP/TLS/RTP/SAVPF 96',
      'a=rtpmap:96 VP9/90000',
    ].join('\r\n');

    const tuned = tuneCallSdp(rawSdp);
    assert.match(tuned, /a=fmtp:111 .*maxaveragebitrate=48000/);
    assert.match(tuned, /a=fmtp:111 .*usedtx=0/);
    assert.match(tuned, /a=fmtp:96 .*x-google-start-bitrate=1200/);
    assert.match(tuned, /a=fmtp:96 .*x-google-max-bitrate=2800/);
  });

  await runCheck('selectAdaptiveVideoTier & computeWebRtcStatsSnapshot measure real bitrate & strictly gate HD', () => {
    assert.equal(selectAdaptiveVideoTier({ rttMs: 40, packetLossPct: 0.2, jitterMs: 5 }).tier, 'hd');
    assert.equal(selectAdaptiveVideoTier({ rttMs: 280, packetLossPct: 1.0, jitterMs: 12 }).tier, 'sd');
    assert.equal(selectAdaptiveVideoTier({ rttMs: 520, packetLossPct: 8.5, jitterMs: 90 }).tier, 'low');

    assert.equal(isResolutionHd(1280, 720), true);
    assert.equal(isResolutionHd(640, 360), false);
    assert.equal(isResolutionHd(0, 0), false);

    const codecs = [{ id: 'c1', type: 'codec', mimeType: 'video/VP9' }];
    const snap1 = computeWebRtcStatsSnapshot(
      [
        ...codecs,
        {
          id: 'in_v',
          type: 'inbound-rtp',
          kind: 'video',
          bytesReceived: 100_000,
          packetsReceived: 100,
          packetsLost: 0,
          frameWidth: 1280,
          frameHeight: 720,
          framesPerSecond: 30,
          jitter: 0.012,
          codecId: 'c1',
        },
        { id: 'out_v', type: 'outbound-rtp', kind: 'video', bytesSent: 50_000 },
      ],
      { prevInBytes: 0, prevOutBytes: 0, prevPacketsLost: 0, prevPacketsReceived: 0, prevTimestampMs: 0 },
      1_000
    );

    const snap2 = computeWebRtcStatsSnapshot(
      [
        ...codecs,
        { id: 'tp', type: 'transport', selectedCandidatePairId: 'cp1' },
        { id: 'lc1', type: 'local-candidate', candidateType: 'host' },
        { id: 'rc1', type: 'remote-candidate', candidateType: 'srflx' },
        {
          id: 'cp1',
          type: 'candidate-pair',
          state: 'succeeded',
          nominated: true,
          localCandidateId: 'lc1',
          remoteCandidateId: 'rc1',
          currentRoundTripTime: 0.036,
        },
        {
          id: 'in_v',
          type: 'inbound-rtp',
          kind: 'video',
          bytesReceived: 400_000,
          packetsReceived: 300,
          packetsLost: 0,
          frameWidth: 1280,
          frameHeight: 720,
          framesPerSecond: 30,
          jitter: 0.01,
          codecId: 'c1',
        },
        { id: 'out_v', type: 'outbound-rtp', kind: 'video', bytesSent: 350_000 },
      ],
      snap1.next,
      3_000
    );

    assert.equal(snap2.route, 'p2p_srflx');
    assert.equal(snap2.sample.rttMs, 36);
    assert.equal(snap2.sample.recvKbps, 1200);
    assert.equal(snap2.sample.sendKbps, 1200);
    assert.equal(snap2.sample.bitrateKbps, 2400);
    assert.equal(snap2.sample.isHdVerified, true);
    assert.equal(snap2.sample.codec, 'VP9');

    const callModalSrc = fs.readFileSync(path.join(ROOT, 'src/components/call/CallModal.tsx'), 'utf8');
    assert.match(callModalSrc, /VideoPresets\.h720/);
    assert.match(callModalSrc, /isMeasuredHdVideo/);
    assert.equal(callModalSrc.includes('blur(0.35px)'), false);
  });

  // 4. PILLAR 4: Security Hardening (CORS, Device Check, Firestore RBAC, XLSX Replacement)
  await runCheck('Socket.IO CORS allowlist permits trusted domains and rejects spoofed origins', () => {
    assert.equal(isAllowedSocketOrigin('https://tami-chat.vercel.app'), true);
    assert.equal(isAllowedSocketOrigin('http://localhost:3000'), true);
    assert.equal(isAllowedSocketOrigin('https://tami-chat-preview.vercel.app'), true);
    assert.equal(isAllowedSocketOrigin('https://evil.com'), false);
    assert.equal(isAllowedSocketOrigin('https://tami-chat.vercel.app.evil.com'), false);
    assert.equal(isAllowedSocketOrigin('https://evil-tami-chat.vercel.app'), false);
    assert.equal(isAllowedSocketOrigin('javascript:alert(1)'), false);
  });

  await runCheck('Device location check rejects unauthenticated callers and validates HMAC swToken', async () => {
    const devId = 'dev-security-check-001';
    const uid = 'uid-owner-123';
    const validSwToken = createDeviceSwToken(uid, devId);

    const unauth = await handleDeviceRequest({
      httpMethod: 'GET',
      headers: {},
      query: { action: 'check', deviceId: devId },
    });
    assert.equal(unauth.statusCode, 401);
    const unauthData = JSON.parse(unauth.body);
    assert.equal(unauthData.ok, false);
    assert.equal(unauthData.known, false);

    const forged = await handleDeviceRequest({
      httpMethod: 'GET',
      headers: { 'x-tami-sw-token': '0'.repeat(64) },
      query: { action: 'check', deviceId: devId, uid },
    });
    assert.equal(forged.statusCode, 401);

    const valid = await handleDeviceRequest({
      httpMethod: 'GET',
      headers: { 'x-tami-sw-token': validSwToken },
      query: { action: 'check', deviceId: devId, uid },
    });
    assert.equal(valid.statusCode, 200);
    const validData = JSON.parse(valid.body);
    assert.equal(validData.ok, true);
    assert.equal(validData.deviceId, devId);
  });

  await runCheck('Firestore rules enforce community role protection, manager moderation & self-only event RSVP', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    assert.match(
      rules,
      /!request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\.hasAny\(\['roles', 'ownerId', 'subGroupIds'\]\)/
    );
    assert.match(
      rules,
      /match \/join_requests\/\{requestId\}[\s\S]*allow update:\s*if isGroupManagerData\(conversationData\(convId\)\)/
    );
    assert.match(
      rules,
      /match \/reports\/\{reportId\}[\s\S]*allow update:\s*if isGroupManagerData\(conversationData\(convId\)\)/
    );
    assert.match(rules, /isSelfListToggle\(request\.resource\.data\.get\('attendeeIds', \[\]\)/);
  });

  await runCheck('OOXML XLSX parser reads sheets safely & vulnerable xlsx dependency is removed', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(Boolean(pkg.dependencies?.xlsx), false);

    const zip = new JSZip();
    zip.file(
      'xl/workbook.xml',
      '<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="DoanhThu" sheetId="1" r:id="rId1"/></sheets></workbook>'
    );
    zip.file(
      'xl/_rels/workbook.xml.rels',
      '<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'
    );
    zip.file(
      'xl/sharedStrings.xml',
      '<?xml version="1.0"?><sst><si><t>Tháng</t></si><si><t>Doanh số</t></si></sst>'
    );
    zip.file(
      'xl/worksheets/sheet1.xml',
      '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>T12</t></is></c><c r="B2"><v>4200</v></c></row></sheetData></worksheet>'
    );
    const xlsxBuf = await zip.generateAsync({ type: 'uint8array' });
    const parsed = await parseSpreadsheetBuffer(xlsxBuf, 'report.xlsx');
    assert.equal(parsed.sheets.length, 1);
    assert.equal(parsed.sheets[0].name, 'DoanhThu');
    assert.deepEqual(parsed.sheets[0].rows, [
      ['Tháng', 'Doanh số'],
      ['T12', '4200'],
    ]);
    const text = await extractSpreadsheetText(xlsxBuf, 'report.xlsx');
    assert.match(text, /--- Sheet: DoanhThu ---/);
    assert.match(text, /T12,4200/);

    const oleHeader = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    await assert.rejects(() => parseSpreadsheetBuffer(oleHeader, 'legacy.xls'));
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
