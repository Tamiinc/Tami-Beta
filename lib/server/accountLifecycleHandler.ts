import crypto from 'crypto';
import {
  assertActiveAccountServer,
  createJsonResponse,
  createRequestId,
  deleteFirebaseAuthUserServer,
  deleteStorageObjectOptional,
  extractBearerToken,
  firestoreCreateDoc,
  firestoreDeleteDoc,
  firestoreGetDoc,
  firestoreRunQuery,
  firestoreSetDoc,
  getAuthAccountLookupServer,
  getOptionalServiceAccountToken,
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  revokeUserRefreshTokensServer,
  TokenAuthError,
  verifyFirebaseIdToken,
  type VerifiedFirebaseUser,
} from './firebaseServer.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import {
  createProductionEmailTransport,
  EmailDeliveryError,
  maskEmailAddress,
  type AccountOtpPurpose,
  type EmailTransportAdapter,
} from './emailOtpService.js';
import {
  deleteCloudinaryResource,
  extractCloudinaryPublicId,
  inferCloudinaryResourceFromMessageMeta,
  isOwnedCloudinaryPublicId,
} from './cloudinary.js';
import { emitSessionRevokedToUser } from './callSignalingServer.js';

export type AccountLifecycleStatus =
  | 'active'
  | 'deactivated'
  | 'deactivated_by_admin'
  | 'deletion_pending'
  | 'deletion_processing'
  | 'deleted';

export const DELETION_GRACE_DAYS = 30;
export const DELETION_GRACE_MS = DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000;
export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_RESEND_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const OTP_MAX_RESENDS_PER_WINDOW = 5;
export const OTP_MAX_VERIFY_ATTEMPTS = 5;

const ALLOWED_PURPOSES = new Set<AccountOtpPurpose>([
  'deactivate',
  'delete_permanent',
  'reactivate',
  'recover_delete',
]);

const EPHEMERAL_OTP_SECRET = crypto.randomBytes(32).toString('hex');

function getOtpHmacSecret(): string {
  const explicit = process.env.OTP_HMAC_SECRET?.trim();
  if (explicit && explicit.length >= 16) return explicit;
  const fallback =
    process.env.VERIFICATION_SIGNING_SECRET?.trim() ||
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
    EPHEMERAL_OTP_SECRET;
  return crypto.createHash('sha256').update(`${fallback}:tami-account-otp-v1`).digest('hex');
}

export function generateSixDigitOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function hashOtpValue(params: {
  uid: string;
  purpose: AccountOtpPurpose;
  salt: string;
  otp: string;
}): string {
  return crypto
    .createHmac('sha256', getOtpHmacSecret())
    .update(`${params.uid}:${params.purpose}:${params.salt}:${params.otp}`)
    .digest('hex');
}

function timingSafeHexEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function constantTimeStringEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') return JSON.parse(raw || '{}');
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

function normalizeSearchText(input: string): string {
  return (input || '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

function buildRestoredSearchTokens(
  name: string,
  username: string,
  searchableEmail: string | null
): string[] {
  const tokens = new Set<string>();
  const normName = normalizeSearchText(name);
  const normUser = normalizeSearchText(username).replace(/^@+/, '').replace(/\s+/g, '');
  const normEmail = searchableEmail ? normalizeSearchText(searchableEmail) : '';

  const addPrefixes = (rawWord: string) => {
    const clean = normalizeSearchText(rawWord).replace(/^@+/, '');
    if (!clean) return;
    if (clean.length === 1) {
      tokens.add(clean);
      return;
    }
    const capped = clean.slice(0, 24);
    for (let i = 2; i <= capped.length; i++) {
      tokens.add(capped.slice(0, i));
    }
  };

  if (normUser) tokens.add(normUser);
  if (normName) {
    tokens.add(normName);
    for (const part of normName.split(' ')) {
      if (part) tokens.add(part);
    }
  }
  if (normEmail) {
    tokens.add(normEmail);
    const local = normEmail.split('@')[0];
    if (local) tokens.add(local);
  }
  if (normUser) addPrefixes(normUser);
  if (normName) {
    for (const part of normName.split(' ')) addPrefixes(part);
    addPrefixes(normName);
  }
  if (normEmail) {
    const local = normEmail.split('@')[0];
    if (local) addPrefixes(local);
  }
  return Array.from(tokens).slice(0, 80);
}

export interface StoredOtpRecord {
  uid: string;
  purpose: AccountOtpPurpose;
  email: string;
  otp_hash: string;
  otp_salt: string;
  created_at_ms: number;
  expires_at_ms: number;
  attempts: number;
  max_attempts: number;
  resend_count: number;
  resend_window_start_ms: number;
  last_sent_at_ms: number;
  used_at_ms: number | null;
  invalidated: boolean;
  request_id: string;
}

export interface AccountAuditLogEntry {
  account_id: string;
  action: string;
  previous_status?: string | null;
  next_status?: string | null;
  reason?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
  created_at_ms: number;
}

export interface AccountLifecycleStore {
  hasWriteAuthority: () => Promise<boolean>;
  getUserDoc: (
    uid: string,
    callerIdToken?: string
  ) => Promise<{ exists: boolean; data: Record<string, any> | null; updateTime: string | null }>;
  patchUserDoc: (
    uid: string,
    patch: Record<string, unknown>,
    precondition?: { exists?: boolean; updateTime?: string }
  ) => Promise<{ updateTime: string | null }>;
  getPublicProfileDoc: (uid: string) => Promise<{ exists: boolean; data: Record<string, any> | null }>;
  patchPublicProfileDoc: (uid: string, patch: Record<string, unknown>) => Promise<void>;
  deletePublicProfileDoc: (uid: string) => Promise<void>;
  markPresenceHidden: (uid: string, accountStatus: AccountLifecycleStatus) => Promise<void>;
  deletePresenceDoc: (uid: string) => Promise<void>;
  getOtpDoc: (docId: string) => Promise<{ exists: boolean; data: StoredOtpRecord | null }>;
  setOtpDoc: (docId: string, record: StoredOtpRecord) => Promise<void>;
  deleteOtpDoc: (docId: string) => Promise<void>;
  writeAuditLog: (entry: AccountAuditLogEntry) => Promise<void>;
  revokeAuthTokens: (uid: string) => Promise<{ ok: boolean; reason?: string }>;
  deleteAuthUser: (uid: string) => Promise<{ ok: boolean; reason?: string }>;
  lookupAuthAccount: (
    uid: string
  ) => Promise<{ email?: string; emailVerified: boolean; disabled: boolean } | null>;
  queryDuePendingDeletions: (
    nowMs: number,
    limitCount?: number
  ) => Promise<Array<{ id: string; data: Record<string, any>; updateTime: string | null }>>;
  purgeUserEcosystemData: (
    uid: string
  ) => Promise<{ deletedDocs: number; deletedMedia: number; anonymizedConversations: number; errorsCount: number }>;
}

async function runCollectionQuery(
  collectionId: string,
  fieldPath: string,
  value: string,
  serviceToken: string,
  parentPath = '',
  limitCount = 200
) {
  return firestoreRunQuery(
    {
      from: [{ collectionId }],
      where: {
        fieldFilter: {
          field: { fieldPath },
          op: 'EQUAL',
          value: { stringValue: value },
        },
      },
      limit: limitCount,
    },
    serviceToken,
    parentPath
  ).catch(() => []);
}

async function deleteMediaItemsForOwner(
  items: any[],
  uid: string
): Promise<number> {
  let removed = 0;
  for (const m of items) {
    const meta = inferCloudinaryResourceFromMessageMeta({
      storagePath: m?.storagePath,
      url: m?.url,
      mediaType: m?.type,
      mimeType: m?.mimeType,
    });
    const publicId =
      meta.publicId ||
      extractCloudinaryPublicId({
        publicId: m?.publicId,
        storagePath: m?.storagePath,
        url: m?.url,
      });

    if (publicId && isOwnedCloudinaryPublicId(publicId, uid)) {
      const res = await deleteCloudinaryResource({
        publicId,
        ownerUid: uid,
        resourceType: meta.resourceType,
        deliveryType: meta.deliveryType,
      }).catch(() => ({ deleted: false }));
      if (res.deleted) removed++;
    } else if (
      typeof m?.storagePath === 'string' &&
      m.storagePath.includes(`/${uid}/`) &&
      !m.storagePath.includes('..')
    ) {
      const ok = await deleteStorageObjectOptional(m.storagePath).catch(() => false);
      if (ok) removed++;
    }
  }
  return removed;
}

export function createFirestoreAccountStore(): AccountLifecycleStore {
  const requireServiceToken = async (): Promise<string> => {
    const token = await getOptionalServiceAccountToken().catch(() => null);
    if (!token) {
      throw new TokenAuthError('SERVICE_ACCOUNT_NOT_CONFIGURED', 503);
    }
    return token;
  };

  return {
    async hasWriteAuthority() {
      const token = await getOptionalServiceAccountToken().catch(() => null);
      return Boolean(token);
    },

    async getUserDoc(uid, callerIdToken) {
      const serviceToken = await getOptionalServiceAccountToken().catch(() => null);
      const token = serviceToken || callerIdToken || null;
      if (!token) {
        throw new TokenAuthError('MISSING_AUTH_TOKEN', 401);
      }
      return firestoreGetDoc(`users/${encodeURIComponent(uid)}`, token);
    },

    async patchUserDoc(uid, patch, precondition) {
      const token = await requireServiceToken();
      const mask = Object.keys(patch);
      const res = await firestoreSetDoc(
        `users/${encodeURIComponent(uid)}`,
        patch,
        token,
        mask,
        precondition
      );
      return { updateTime: res.updateTime };
    },

    async getPublicProfileDoc(uid) {
      const token = await requireServiceToken();
      const snap = await firestoreGetDoc(`public_profiles/${encodeURIComponent(uid)}`, token);
      return { exists: snap.exists, data: snap.data };
    },

    async patchPublicProfileDoc(uid, patch) {
      const token = await requireServiceToken();
      const mask = Object.keys(patch);
      await firestoreSetDoc(`public_profiles/${encodeURIComponent(uid)}`, patch, token, mask);
    },

    async deletePublicProfileDoc(uid) {
      const token = await requireServiceToken();
      await firestoreDeleteDoc(`public_profiles/${encodeURIComponent(uid)}`, token);
    },

    async markPresenceHidden(uid, accountStatus) {
      const token = await requireServiceToken();
      const payload: Record<string, unknown> = {
        uid,
        isOnline: false,
        inCall: false,
        showLastSeen: false,
        presencePrivacy: 'nobody',
        lastSeen: 0,
        account_status: accountStatus,
      };
      await firestoreSetDoc(
        `presence/${encodeURIComponent(uid)}`,
        payload,
        token,
        Object.keys(payload)
      ).catch(() => {});
    },

    async deletePresenceDoc(uid) {
      const token = await requireServiceToken();
      await firestoreDeleteDoc(`presence/${encodeURIComponent(uid)}`, token).catch(() => {});
    },

    async getOtpDoc(docId) {
      const token = await requireServiceToken();
      const snap = await firestoreGetDoc(`account_otps/${encodeURIComponent(docId)}`, token);
      return { exists: snap.exists, data: snap.data as StoredOtpRecord | null };
    },

    async setOtpDoc(docId, record) {
      const token = await requireServiceToken();
      await firestoreSetDoc(`account_otps/${encodeURIComponent(docId)}`, record as Record<string, any>, token);
    },

    async deleteOtpDoc(docId) {
      const token = await requireServiceToken();
      await firestoreDeleteDoc(`account_otps/${encodeURIComponent(docId)}`, token).catch(() => {});
    },

    async writeAuditLog(entry) {
      const token = await requireServiceToken();
      await firestoreCreateDoc('account_audit_logs', entry as Record<string, any>, token).catch(
        (err) => {
          logServerError('account_audit_log_write_failed', err, { action: entry.action });
        }
      );
    },

    async revokeAuthTokens(uid) {
      return revokeUserRefreshTokensServer(uid);
    },

    async deleteAuthUser(uid) {
      return deleteFirebaseAuthUserServer(uid);
    },

    async lookupAuthAccount(uid) {
      return getAuthAccountLookupServer(uid);
    },

    async queryDuePendingDeletions(nowMs, limitCount = 25) {
      const token = await requireServiceToken();
      return firestoreRunQuery(
        {
          from: [{ collectionId: 'users' }],
          where: {
            compositeFilter: {
              op: 'AND',
              filters: [
                {
                  fieldFilter: {
                    field: { fieldPath: 'account_status' },
                    op: 'EQUAL',
                    value: { stringValue: 'deletion_pending' },
                  },
                },
                {
                  fieldFilter: {
                    field: { fieldPath: 'deletion_scheduled_atMs' },
                    op: 'LESS_THAN_OR_EQUAL',
                    value: { integerValue: String(nowMs) },
                  },
                },
              ],
            },
          },
          limit: limitCount,
        },
        token
      );
    },

    async purgeUserEcosystemData(uid) {
      const token = await requireServiceToken();
      let deletedDocs = 0;
      let deletedMedia = 0;
      let anonymizedConversations = 0;
      let errorsCount = 0;

      // 0. Remove avatar/cover assets referenced on user profile
      const userSnap = await firestoreGetDoc(`users/${encodeURIComponent(uid)}`, token).catch(() => ({
        exists: false,
        data: null,
      }));
      if (userSnap.exists && userSnap.data) {
        const mediaCandidates = [
          {
            storagePath: userSnap.data.avatarStoragePath,
            url: userSnap.data.avatarUrl,
            type: 'image',
          },
          {
            storagePath: userSnap.data.coverStoragePath,
            url: userSnap.data.coverUrl,
            type: 'image',
          },
        ].filter((m) => m.storagePath || m.url);
        deletedMedia += await deleteMediaItemsForOwner(mediaCandidates, uid);
      }

      // 1. Delete user-owned subcollections
      const subcollections = ['devices', 'bookmarks', 'private_settings', 'ai_schedules', 'contact_aliases'];
      for (const sub of subcollections) {
        const subRows = await firestoreRunQuery(
          { from: [{ collectionId: sub }], limit: 200 },
          token,
          `users/${encodeURIComponent(uid)}`
        ).catch(() => []);
        for (const r of subRows) {
          try {
            await firestoreDeleteDoc(`users/${encodeURIComponent(uid)}/${sub}/${encodeURIComponent(r.id)}`, token);
            deletedDocs++;
          } catch {
            errorsCount++;
          }
        }
      }

      // 2. Delete OTP docs for user
      for (const purpose of ALLOWED_PURPOSES) {
        await firestoreDeleteDoc(`account_otps/${encodeURIComponent(`${uid}_${purpose}`)}`, token).catch(
          () => {}
        );
      }

      // 3. Delete public profile & presence
      await firestoreDeleteDoc(`public_profiles/${encodeURIComponent(uid)}`, token).catch(() => {});
      await firestoreDeleteDoc(`presence/${encodeURIComponent(uid)}`, token).catch(() => {});

      // 4. Posts & attachments
      const postRows = await runCollectionQuery('posts', 'authorId', uid, token);
      for (const post of postRows) {
        if (Array.isArray(post.data.media)) {
          deletedMedia += await deleteMediaItemsForOwner(post.data.media, uid);
        }
        try {
          await firestoreDeleteDoc(`posts/${encodeURIComponent(post.id)}`, token);
          deletedDocs++;
        } catch {
          errorsCount++;
        }
      }

      // 5. Journals & attachments
      const journalRows = await runCollectionQuery('journals', 'author_id', uid, token);
      for (const j of journalRows) {
        if (Array.isArray(j.data.media_assets)) {
          deletedMedia += await deleteMediaItemsForOwner(j.data.media_assets, uid);
        }
        try {
          await firestoreDeleteDoc(`journals/${encodeURIComponent(j.id)}`, token);
          deletedDocs++;
        } catch {
          errorsCount++;
        }
      }

      // 6. Events & Videos
      const eventRows = await runCollectionQuery('events', 'authorId', uid, token);
      for (const ev of eventRows) {
        try {
          await firestoreDeleteDoc(`events/${encodeURIComponent(ev.id)}`, token);
          deletedDocs++;
        } catch {
          errorsCount++;
        }
      }

      const videoRows = await runCollectionQuery('videos', 'authorId', uid, token);
      for (const v of videoRows) {
        deletedMedia += await deleteMediaItemsForOwner(
          [{ storagePath: v.data.storagePath, url: v.data.videoUrl, type: 'video' }],
          uid
        );
        try {
          await firestoreDeleteDoc(`videos/${encodeURIComponent(v.id)}`, token);
          deletedDocs++;
        } catch {
          errorsCount++;
        }
      }

      // 7. Follows, Blocks, Notifications
      const [f1, f2, b1, b2, n1, n2] = await Promise.all([
        runCollectionQuery('follows', 'followerId', uid, token),
        runCollectionQuery('follows', 'followingId', uid, token),
        runCollectionQuery('blocks', 'blockerId', uid, token),
        runCollectionQuery('blocks', 'blockedId', uid, token),
        runCollectionQuery('notifications', 'recipientId', uid, token),
        runCollectionQuery('notifications', 'actorId', uid, token),
      ]);

      for (const row of [...f1, ...f2]) {
        await firestoreDeleteDoc(`follows/${encodeURIComponent(row.id)}`, token)
          .then(() => { deletedDocs++; })
          .catch(() => { errorsCount++; });
      }
      for (const row of [...b1, ...b2]) {
        await firestoreDeleteDoc(`blocks/${encodeURIComponent(row.id)}`, token)
          .then(() => { deletedDocs++; })
          .catch(() => { errorsCount++; });
      }
      for (const row of [...n1, ...n2]) {
        await firestoreDeleteDoc(`notifications/${encodeURIComponent(row.id)}`, token)
          .then(() => { deletedDocs++; })
          .catch(() => { errorsCount++; });
      }

      // 8. Media assets owned by user
      const assetRows = await runCollectionQuery('media_assets', 'ownerId', uid, token);
      for (const asset of assetRows) {
        deletedMedia += await deleteMediaItemsForOwner([asset.data], uid);
        try {
          await firestoreDeleteDoc(`media_assets/${encodeURIComponent(asset.id)}`, token);
          deletedDocs++;
        } catch {
          errorsCount++;
        }
      }

      // 9. Anonymize user identity in shared conversations (preserving conversation structure for other participants)
      const convRows = await firestoreRunQuery(
        {
          from: [{ collectionId: 'conversations' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'participantIds' },
              op: 'ARRAY_CONTAINS',
              value: { stringValue: uid },
            },
          },
          limit: 100,
        },
        token
      ).catch(() => []);

      for (const conv of convRows) {
        try {
          const existingDetails =
            conv.data.participantDetails && typeof conv.data.participantDetails === 'object'
              ? { ...conv.data.participantDetails }
              : {};
          existingDetails[uid] = {
            uid,
            name: 'Tài khoản đã xóa',
            username: 'deleted_user',
            avatarUrl: null,
            roleLabel: 'Đã xóa',
          };
          const nextRoles =
            conv.data.roles && typeof conv.data.roles === 'object'
              ? { ...conv.data.roles }
              : undefined;
          if (nextRoles && uid in nextRoles) {
            delete nextRoles[uid];
          }
          const patch: Record<string, unknown> = {
            participantDetails: existingDetails,
            updatedAtMs: Date.now(),
          };
          if (nextRoles) patch.roles = nextRoles;
          await firestoreSetDoc(
            `conversations/${encodeURIComponent(conv.id)}`,
            patch,
            token,
            Object.keys(patch)
          );
          anonymizedConversations++;
        } catch {
          errorsCount++;
        }
      }

      return { deletedDocs, deletedMedia, anonymizedConversations, errorsCount };
    },
  };
}

export interface AccountLifecycleDependencies {
  store?: AccountLifecycleStore;
  emailTransport?: EmailTransportAdapter;
  verifyCaller?: (
    headers: Record<string, string | string[] | undefined>
  ) => Promise<{ user: VerifiedFirebaseUser; idToken: string }>;
  now?: () => number;
}

function normalizeAccountStatus(raw: unknown): AccountLifecycleStatus {
  if (
    raw === 'active' ||
    raw === 'deactivated' ||
    raw === 'deactivated_by_admin' ||
    raw === 'deletion_pending' ||
    raw === 'deletion_processing' ||
    raw === 'deleted'
  ) {
    return raw;
  }
  return 'active';
}

export function createAccountLifecycleHandlers(deps: AccountLifecycleDependencies = {}) {
  const store = deps.store || createFirestoreAccountStore();
  const emailTransport = deps.emailTransport || createProductionEmailTransport();
  const verifyCaller = deps.verifyCaller || requireAuthenticatedCaller;
  const now = deps.now || (() => Date.now());

  async function requireVerifiedEmailForCaller(
    user: VerifiedFirebaseUser,
    userDocData: Record<string, any> | null
  ): Promise<{ email: string }> {
    let email = (user.email || '').trim().toLowerCase();
    let emailVerified = user.emailVerified === true;

    if (!emailVerified || !email) {
      const authLookup = await store.lookupAuthAccount(user.uid).catch(() => null);
      if (authLookup?.email && authLookup.emailVerified) {
        email = authLookup.email.trim().toLowerCase();
        emailVerified = true;
      }
    }

    if (!email) {
      throw new TokenAuthError('ACCOUNT_EMAIL_REQUIRED', 400);
    }
    if (!emailVerified) {
      throw new TokenAuthError('EMAIL_NOT_VERIFIED', 403);
    }

    const docEmail =
      typeof userDocData?.email === 'string' ? userDocData.email.trim().toLowerCase() : '';
    if (docEmail && docEmail !== email) {
      throw new TokenAuthError('REGISTERED_EMAIL_MISMATCH', 403);
    }

    return { email };
  }

  function assertOwnerTargetMatch(callerUid: string, body: Record<string, any>) {
    const requestedTarget =
      typeof body.targetUid === 'string' && body.targetUid.trim()
        ? body.targetUid.trim()
        : typeof body.accountId === 'string' && body.accountId.trim()
          ? body.accountId.trim()
          : typeof body.account_id === 'string' && body.account_id.trim()
            ? body.account_id.trim()
            : '';

    if (requestedTarget && requestedTarget !== callerUid) {
      throw new TokenAuthError('FORBIDDEN_ACCOUNT_OWNER_ONLY', 403);
    }
  }

  function assertSessionNotRevoked(
    caller: VerifiedFirebaseUser,
    userData: Record<string, any> | null
  ) {
    const revokedAtMs =
      typeof userData?.sessionRevokedAtMs === 'number' ? userData.sessionRevokedAtMs : null;
    if (
      revokedAtMs &&
      typeof caller.authTime === 'number' &&
      caller.authTime * 1000 < revokedAtMs - 1000
    ) {
      throw new TokenAuthError('SESSION_REVOKED', 401);
    }
  }

  async function verifyAndConsumeOtp(params: {
    uid: string;
    purpose: AccountOtpPurpose;
    otpInput: string;
    expectedEmail: string;
    currentMs: number;
  }): Promise<void> {
    const cleanOtp = params.otpInput.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      throw new TokenAuthError('INVALID_OTP_FORMAT', 400);
    }

    const docId = `${params.uid}_${params.purpose}`;
    const snap = await store.getOtpDoc(docId);
    if (!snap.exists || !snap.data) {
      throw new TokenAuthError('OTP_NOT_FOUND', 400);
    }

    const rec = snap.data;
    if (rec.invalidated || rec.used_at_ms !== null) {
      throw new TokenAuthError('OTP_ALREADY_USED', 410);
    }
    if (rec.email.toLowerCase() !== params.expectedEmail.toLowerCase()) {
      throw new TokenAuthError('OTP_EMAIL_MISMATCH', 403);
    }
    if (params.currentMs > rec.expires_at_ms) {
      await store.setOtpDoc(docId, { ...rec, invalidated: true });
      throw new TokenAuthError('OTP_EXPIRED', 410);
    }
    if (rec.attempts >= (rec.max_attempts || OTP_MAX_VERIFY_ATTEMPTS)) {
      await store.setOtpDoc(docId, { ...rec, invalidated: true });
      throw new TokenAuthError('OTP_ATTEMPTS_EXCEEDED', 429);
    }

    const providedHash = hashOtpValue({
      uid: params.uid,
      purpose: params.purpose,
      salt: rec.otp_salt,
      otp: cleanOtp,
    });

    if (!timingSafeHexEquals(providedHash, rec.otp_hash)) {
      const nextAttempts = (rec.attempts || 0) + 1;
      const exhausted = nextAttempts >= (rec.max_attempts || OTP_MAX_VERIFY_ATTEMPTS);
      await store.setOtpDoc(docId, {
        ...rec,
        attempts: nextAttempts,
        invalidated: exhausted,
      });
      throw new TokenAuthError(exhausted ? 'OTP_ATTEMPTS_EXCEEDED' : 'OTP_INVALID', exhausted ? 429 : 400);
    }

    // Consume OTP (single-use)
    await store.setOtpDoc(docId, {
      ...rec,
      used_at_ms: params.currentMs,
      invalidated: true,
    });
  }

  async function restorePublicProfile(uid: string, userData: Record<string, any> | null, nowMs: number) {
    const pubSnap = await store.getPublicProfileDoc(uid);
    const name = String(userData?.name || userData?.displayName || 'Thành viên Tami Chat');
    const username = String(userData?.username || uid.slice(0, 8));
    const allowEmailSearch = Boolean(userData?.allowEmailSearch);
    const email = typeof userData?.email === 'string' ? userData.email.trim().toLowerCase() : '';
    const searchableEmail = allowEmailSearch && email ? email : null;
    const searchName = normalizeSearchText(name);
    const searchUsername = normalizeSearchText(username).replace(/^@+/, '').replace(/\s+/g, '');
    const searchTokens = buildRestoredSearchTokens(name, searchUsername, searchableEmail);

    if (pubSnap.exists) {
      await store.patchPublicProfileDoc(uid, {
        account_status: 'active',
        name,
        displayName: name,
        username,
        searchName,
        searchUsername,
        searchableEmail,
        searchTokens,
        updatedAtMs: nowMs,
      });
    } else if (userData) {
      await store.patchPublicProfileDoc(uid, {
        uid,
        account_status: 'active',
        name,
        displayName: name,
        username,
        bio: typeof userData.bio === 'string' ? userData.bio : '',
        location: typeof userData.location === 'string' ? userData.location : '',
        roleLabel: String(userData.roleLabel || 'Thành viên'),
        accountKind: userData.accountKind === 'business' ? 'business' : 'personal',
        avatarUrl: userData.avatarUrl || null,
        coverUrl: userData.coverUrl || null,
        joinedAt: userData.joinedAt || '',
        postsCount: Number(userData.postsCount || 0),
        followersCount: Number(userData.followersCount || 0),
        followingCount: Number(userData.followingCount || 0),
        showLastSeen: userData.showLastSeen ?? true,
        presencePrivacy: userData.presencePrivacy || 'everyone',
        allowEmailSearch,
        searchableEmail,
        searchName,
        searchUsername,
        searchTokens,
        updatedAtMs: nowMs,
      });
    }
  }

  async function runScheduledAccountDeletions(source = 'cron'): Promise<{
    ok: boolean;
    scanned: number;
    processed: number;
    deletedAccounts: number;
    skippedRecoveredOrConcurrent: number;
    errorsCount: number;
    executedAt: string;
  }> {
    const startMs = now();
    const hasAuthority = await store.hasWriteAuthority();
    if (!hasAuthority) {
      throw new TokenAuthError('SERVICE_ACCOUNT_NOT_CONFIGURED', 503);
    }

    const candidates = await store.queryDuePendingDeletions(startMs, 25);
    let processed = 0;
    let deletedAccounts = 0;
    let skippedRecoveredOrConcurrent = 0;
    let errorsCount = 0;

    for (const row of candidates) {
      const uid = row.id;
      const fresh = await store.getUserDoc(uid).catch(() => ({
        exists: false,
        data: null,
        updateTime: null,
      }));
      if (!fresh.exists || !fresh.data) {
        skippedRecoveredOrConcurrent++;
        continue;
      }

      const freshStatus = normalizeAccountStatus(fresh.data.account_status);
      const scheduledMs =
        typeof fresh.data.deletion_scheduled_atMs === 'number'
          ? fresh.data.deletion_scheduled_atMs
          : fresh.data.deletion_scheduled_at
            ? Date.parse(String(fresh.data.deletion_scheduled_at))
            : NaN;

      // Double-check user hasn't recovered and 30-day deadline has truly elapsed
      if (freshStatus !== 'deletion_pending' || !Number.isFinite(scheduledMs) || scheduledMs > now()) {
        skippedRecoveredOrConcurrent++;
        continue;
      }

      const lockNowMs = now();
      const lockNowIso = new Date(lockNowMs).toISOString();

      try {
        await store.patchUserDoc(
          uid,
          {
            account_status: 'deletion_processing',
            sessionRevokedAtMs: lockNowMs,
            updated_at: lockNowIso,
            updatedAtMs: lockNowMs,
          },
          fresh.updateTime ? { updateTime: fresh.updateTime } : undefined
        );
      } catch {
        // Optimistic lock conflict (e.g. user recovered concurrently or another worker claimed it)
        skippedRecoveredOrConcurrent++;
        continue;
      }

      processed++;
      try {
        await store.revokeAuthTokens(uid);
        const purgeSummary = await store.purgeUserEcosystemData(uid);
        const authDel = await store.deleteAuthUser(uid);

        const doneMs = now();
        const doneIso = new Date(doneMs).toISOString();

        await store.patchUserDoc(uid, {
          account_id: uid,
          uid,
          account_status: 'deleted',
          name: 'Tài khoản đã xóa',
          displayName: 'Tài khoản đã xóa',
          username: `deleted_${uid.slice(0, 8)}`,
          email: '',
          bio: '',
          location: '',
          publicContact: '',
          website: null,
          links: [],
          featuredLink: null,
          importantNotice: '',
          avatarUrl: null,
          coverUrl: null,
          avatarStoragePath: null,
          coverStoragePath: null,
          publicKeyJwk: null,
          allowEmailSearch: false,
          showLastSeen: false,
          presencePrivacy: 'nobody',
          searchName: '',
          searchUsername: '',
          deactivated_at: null,
          deletion_requested_at: fresh.data.deletion_requested_at || null,
          deletion_scheduled_at: fresh.data.deletion_scheduled_at || null,
          deletion_scheduled_atMs: null,
          recovery_deadline: null,
          recovery_deadlineMs: null,
          deletion_completed_at: doneIso,
          sessionRevokedAtMs: doneMs,
          updated_at: doneIso,
          updatedAtMs: doneMs,
        });

        await store.writeAuditLog({
          account_id: uid,
          action: 'account_permanently_deleted',
          previous_status: 'deletion_processing',
          next_status: 'deleted',
          reason: `scheduled_30d_job:${source}`,
          metadata: {
            deletedDocs: purgeSummary.deletedDocs,
            deletedMedia: purgeSummary.deletedMedia,
            anonymizedConversations: purgeSummary.anonymizedConversations,
            authDeleted: authDel.ok,
          },
          created_at: doneIso,
          created_at_ms: doneMs,
        });

        deletedAccounts++;
      } catch (err) {
        errorsCount++;
        logServerError('account_permanent_deletion_worker_error', err, { uid });
      }
    }

    const summary = {
      ok: errorsCount === 0,
      scanned: candidates.length,
      processed,
      deletedAccounts,
      skippedRecoveredOrConcurrent,
      errorsCount,
      executedAt: new Date(now()).toISOString(),
    };
    logServerEvent('scheduled_account_deletions_completed', { source, ...summary });
    return summary;
  }

  async function handleAccountRequest(
    req: ServerFunctionRequest & {
      query?: Record<string, string | string[] | undefined>;
      actionHint?: string;
    }
  ): Promise<ServerFunctionResponse> {
    const requestId = createRequestId();
    const method = (req.httpMethod || 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      return createJsonResponse(200, { ok: true, requestId });
    }

    const queryAction = Array.isArray(req.query?.action) ? req.query?.action[0] : req.query?.action;
    const rawAction = String(req.actionHint || queryAction || '').toLowerCase();

    try {
      // Cron trigger endpoint for scheduled 30-day permanent deletions
      if (rawAction === 'cron_delete') {
        if (method !== 'POST' && method !== 'GET') {
          return createJsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED', requestId });
        }
        const validSecrets = [process.env.CRON_SECRET, process.env.CLEANUP_CRON_SECRET].filter(
          (v): v is string => typeof v === 'string' && v.trim().length > 0
        );
        if (validSecrets.length === 0) {
          return createJsonResponse(503, {
            ok: false,
            error: 'CRON_SECRET_NOT_CONFIGURED',
            requestId,
          });
        }
        const bearer = extractBearerToken(req.headers) || '';
        const authorized = Boolean(bearer && validSecrets.some((s) => constantTimeStringEquals(bearer, s)));
        if (!authorized) {
          return createJsonResponse(401, { ok: false, error: 'UNAUTHORIZED', requestId });
        }
        const summary = await runScheduledAccountDeletions('http_cron');
        return createJsonResponse(200, { requestId, ...summary });
      }

      const { user, idToken } = await verifyCaller(req.headers);

      if (method === 'GET' && (rawAction === 'status' || !rawAction)) {
        const snap = await store.getUserDoc(user.uid, idToken);
        const data = snap.data || {};
        const status = normalizeAccountStatus(data.account_status);
        const revokedAtMs =
          typeof data.sessionRevokedAtMs === 'number' ? data.sessionRevokedAtMs : null;
        const sessionRevoked = Boolean(
          revokedAtMs && typeof user.authTime === 'number' && user.authTime * 1000 < revokedAtMs - 1000
        );
        const recoveryDeadlineMs =
          typeof data.recovery_deadlineMs === 'number'
            ? data.recovery_deadlineMs
            : data.recovery_deadline
              ? Date.parse(String(data.recovery_deadline))
              : null;

        return createJsonResponse(200, {
          ok: true,
          requestId,
          account_id: user.uid,
          account_status: status,
          emailVerified: user.emailVerified,
          maskedEmail: user.email ? maskEmailAddress(user.email) : null,
          deactivated_at: data.deactivated_at || null,
          deletion_requested_at: data.deletion_requested_at || null,
          deletion_scheduled_at: data.deletion_scheduled_at || null,
          deletion_completed_at: data.deletion_completed_at || null,
          recovery_deadline: data.recovery_deadline || null,
          recoveryEligible: Boolean(
            status === 'deletion_pending' &&
              recoveryDeadlineMs &&
              Number.isFinite(recoveryDeadlineMs) &&
              now() <= recoveryDeadlineMs
          ),
          sessionRevoked,
          updated_at: data.updated_at || null,
        });
      }

      if (method !== 'POST') {
        return createJsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED', requestId });
      }

      let body: Record<string, any> = {};
      try {
        body = parseBody(req.body);
      } catch {
        return createJsonResponse(400, { ok: false, error: 'INVALID_JSON', requestId });
      }

      const action = rawAction || String(body.action || '').toLowerCase();
      assertOwnerTargetMatch(user.uid, body);

      if (!(await store.hasWriteAuthority())) {
        return createJsonResponse(503, {
          ok: false,
          error: 'SERVICE_ACCOUNT_NOT_CONFIGURED',
          message:
            'Máy chủ chưa cấu hình FIREBASE_SERVICE_ACCOUNT_JSON để thực thi thay đổi trạng thái tài khoản an toàn.',
          requestId,
        });
      }

      const currentMs = now();
      const currentIso = new Date(currentMs).toISOString();
      const userSnap = await store.getUserDoc(user.uid, idToken);
      const userData = userSnap.data;
      const currentStatus = normalizeAccountStatus(userData?.account_status);

      // 0. Logout All Devices (revokes Firebase refresh tokens + stamps sessionRevokedAtMs while keeping active account_status)
      if (action === 'logout_all_devices' || action === 'logout-all') {
        assertSessionNotRevoked(user, userData);
        if (currentStatus !== 'active') {
          return createJsonResponse(409, {
            ok: false,
            error: 'INVALID_ACCOUNT_STATE',
            message: `Tài khoản đang ở trạng thái "${currentStatus}", không thể thực hiện thao tác này.`,
            requestId,
          });
        }

        await store.patchUserDoc(user.uid, {
          account_id: user.uid,
          uid: user.uid,
          account_status: 'active',
          sessionRevokedAtMs: currentMs,
          updated_at: currentIso,
          updatedAtMs: currentMs,
        });
        const revokeRes = await store.revokeAuthTokens(user.uid);
        emitSessionRevokedToUser(user.uid, currentMs);

        await store.writeAuditLog({
          account_id: user.uid,
          action: 'account_logout_all_devices',
          previous_status: currentStatus,
          next_status: currentStatus,
          metadata: {
            sessionRevokedAtMs: currentMs,
            tokensRevoked: revokeRes.ok,
          },
          created_at: currentIso,
          created_at_ms: currentMs,
        });

        return createJsonResponse(200, {
          ok: true,
          requestId,
          account_id: user.uid,
          account_status: currentStatus,
          loggedOutAllDevices: true,
          tokensRevoked: revokeRes.ok,
          sessionRevokedAtMs: currentMs,
          updated_at: currentIso,
        });
      }

      const { email: verifiedEmail } = await requireVerifiedEmailForCaller(user, userData);

      // Optional client-supplied email check (for Reactivation/Recovery screen typing confirmation)
      if (typeof body.email === 'string' && body.email.trim()) {
        if (body.email.trim().toLowerCase() !== verifiedEmail.toLowerCase()) {
          return createJsonResponse(403, {
            ok: false,
            error: 'EMAIL_MISMATCH',
            message: 'Email nhập vào không khớp với email đã xác minh của tài khoản này.',
            requestId,
          });
        }
      }

      // 1. Send Email OTP
      if (action === 'otp_send' || action === 'send_otp') {
        const purpose = String(body.purpose || '') as AccountOtpPurpose;
        if (!ALLOWED_PURPOSES.has(purpose)) {
          return createJsonResponse(400, {
            ok: false,
            error: 'INVALID_OTP_PURPOSE',
            message: 'Mục đích xác thực OTP không hợp lệ.',
            requestId,
          });
        }

        if (purpose === 'deactivate' || purpose === 'delete_permanent') {
          assertSessionNotRevoked(user, userData);
          if (currentStatus !== 'active') {
            return createJsonResponse(409, {
              ok: false,
              error: 'INVALID_ACCOUNT_STATE',
              message: `Tài khoản đang ở trạng thái "${currentStatus}", không thể thực hiện yêu cầu này.`,
              requestId,
            });
          }
          if (purpose === 'delete_permanent' && body.confirmedWarning !== true) {
            return createJsonResponse(400, {
              ok: false,
              error: 'CONFIRMATION_REQUIRED',
              message: 'Bạn phải xác nhận cảnh báo xóa vĩnh viễn sau 30 ngày trước khi gửi OTP.',
              requestId,
            });
          }
        } else if (purpose === 'reactivate') {
          if (currentStatus !== 'deactivated') {
            return createJsonResponse(409, {
              ok: false,
              error: 'ACCOUNT_NOT_DEACTIVATED',
              message: 'Tài khoản hiện không ở trạng thái vô hiệu hóa.',
              requestId,
            });
          }
        } else if (purpose === 'recover_delete') {
          if (currentStatus === 'deletion_processing' || currentStatus === 'deleted') {
            return createJsonResponse(409, {
              ok: false,
              error: 'ACCOUNT_ALREADY_DELETED',
              message: 'Quá trình xóa vĩnh viễn đã bắt đầu hoặc hoàn tất, không thể khôi phục.',
              requestId,
            });
          }
          if (currentStatus !== 'deletion_pending') {
            return createJsonResponse(409, {
              ok: false,
              error: 'ACCOUNT_NOT_DELETION_PENDING',
              message: 'Tài khoản không có lịch xóa vĩnh viễn đang chờ.',
              requestId,
            });
          }
          const deadlineMs =
            typeof userData?.recovery_deadlineMs === 'number'
              ? userData.recovery_deadlineMs
              : userData?.recovery_deadline
                ? Date.parse(String(userData.recovery_deadline))
                : 0;
          if (!deadlineMs || currentMs > deadlineMs) {
            return createJsonResponse(410, {
              ok: false,
              error: 'RECOVERY_DEADLINE_EXPIRED',
              message: 'Đã quá thời hạn 30 ngày khôi phục tài khoản.',
              requestId,
            });
          }
        }

        const docId = `${user.uid}_${purpose}`;
        const existingOtpSnap = await store.getOtpDoc(docId);
        const prev = existingOtpSnap.data;

        if (prev && currentMs - prev.last_sent_at_ms < OTP_RESEND_COOLDOWN_MS) {
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((OTP_RESEND_COOLDOWN_MS - (currentMs - prev.last_sent_at_ms)) / 1000)
          );
          return createJsonResponse(429, {
            ok: false,
            error: 'OTP_COOLDOWN',
            retryAfterSeconds,
            message: `Vui lòng chờ ${retryAfterSeconds} giây trước khi gửi lại mã OTP.`,
            requestId,
          });
        }

        const inSameWindow =
          prev && currentMs - prev.resend_window_start_ms < OTP_RESEND_WINDOW_MS;
        const nextResendCount = inSameWindow ? (prev.resend_count || 0) + 1 : 1;
        const nextWindowStart = inSameWindow ? prev.resend_window_start_ms : currentMs;
        if (nextResendCount > OTP_MAX_RESENDS_PER_WINDOW) {
          return createJsonResponse(429, {
            ok: false,
            error: 'OTP_RESEND_LIMIT',
            message: 'Bạn đã gửi lại OTP quá nhiều lần trong 1 giờ. Vui lòng thử lại sau.',
            requestId,
          });
        }

        const otpCode = generateSixDigitOtp();
        const salt = crypto.randomBytes(16).toString('hex');
        const otpHash = hashOtpValue({ uid: user.uid, purpose, salt, otp: otpCode });

        const otpRecord: StoredOtpRecord = {
          uid: user.uid,
          purpose,
          email: verifiedEmail,
          otp_hash: otpHash,
          otp_salt: salt,
          created_at_ms: currentMs,
          expires_at_ms: currentMs + OTP_TTL_MS,
          attempts: 0,
          max_attempts: OTP_MAX_VERIFY_ATTEMPTS,
          resend_count: nextResendCount,
          resend_window_start_ms: nextWindowStart,
          last_sent_at_ms: currentMs,
          used_at_ms: null,
          invalidated: false,
          request_id: requestId,
        };

        // Persist pending OTP record, then send real email; fail closed & rollback if email delivery fails
        await store.setOtpDoc(docId, otpRecord);
        try {
          const scheduledDateText =
            purpose === 'delete_permanent'
              ? new Date(currentMs + DELETION_GRACE_MS).toLocaleDateString('vi-VN')
              : undefined;
          await emailTransport.sendOtpEmail({
            to: verifiedEmail,
            purpose,
            otpCode,
            accountName: String(userData?.name || user.name || 'Thành viên Tami Chat'),
            expiresInMinutes: Math.round(OTP_TTL_MS / 60_000),
            scheduledDeletionDateText: scheduledDateText,
          });
        } catch (err) {
          await store.deleteOtpDoc(docId);
          if (err instanceof EmailDeliveryError) {
            return createJsonResponse(err.status, {
              ok: false,
              error: err.code,
              message: err.message,
              requestId,
            });
          }
          return createJsonResponse(502, {
            ok: false,
            error: 'EMAIL_DELIVERY_FAILED',
            message: 'Không thể gửi email OTP. Trạng thái tài khoản không bị thay đổi.',
            requestId,
          });
        }

        await store.writeAuditLog({
          account_id: user.uid,
          action: `otp_sent_${purpose}`,
          previous_status: currentStatus,
          next_status: currentStatus,
          metadata: { maskedEmail: maskEmailAddress(verifiedEmail) },
          created_at: currentIso,
          created_at_ms: currentMs,
        });

        return createJsonResponse(200, {
          ok: true,
          requestId,
          purpose,
          maskedEmail: maskEmailAddress(verifiedEmail),
          expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
          cooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
        });
      }

      // 2. Deactivate Account (reversible, NO 30-day deletion)
      if (action === 'deactivate') {
        assertSessionNotRevoked(user, userData);
        if (currentStatus !== 'active') {
          return createJsonResponse(409, {
            ok: false,
            error: 'INVALID_ACCOUNT_STATE',
            message: `Tài khoản đang ở trạng thái "${currentStatus}", không thể vô hiệu hóa.`,
            requestId,
          });
        }
        await verifyAndConsumeOtp({
          uid: user.uid,
          purpose: 'deactivate',
          otpInput: String(body.otp || ''),
          expectedEmail: verifiedEmail,
          currentMs,
        });

        await store.patchUserDoc(user.uid, {
          account_id: user.uid,
          uid: user.uid,
          account_status: 'deactivated',
          deactivated_at: currentIso,
          email_verified: true,
          sessionRevokedAtMs: currentMs,
          updated_at: currentIso,
          updatedAtMs: currentMs,
        });

        const pubSnap = await store.getPublicProfileDoc(user.uid);
        if (pubSnap.exists) {
          await store.patchPublicProfileDoc(user.uid, {
            account_status: 'deactivated',
            searchableEmail: null,
            searchTokens: [],
            searchName: '',
            searchUsername: '',
            updatedAtMs: currentMs,
          });
        }
        await store.markPresenceHidden(user.uid, 'deactivated');
        const revokeRes = await store.revokeAuthTokens(user.uid);

        await store.writeAuditLog({
          account_id: user.uid,
          action: 'account_deactivated',
          previous_status: currentStatus,
          next_status: 'deactivated',
          metadata: { tokensRevoked: revokeRes.ok },
          created_at: currentIso,
          created_at_ms: currentMs,
        });

        return createJsonResponse(200, {
          ok: true,
          requestId,
          account_id: user.uid,
          account_status: 'deactivated',
          deactivated_at: currentIso,
          loggedOutAllDevices: true,
          tokensRevoked: revokeRes.ok,
        });
      }

      // 3. Schedule Permanent Account Deletion (30-day pending window)
      if (action === 'delete' || action === 'delete_permanent') {
        assertSessionNotRevoked(user, userData);
        if (currentStatus !== 'active') {
          return createJsonResponse(409, {
            ok: false,
            error: 'INVALID_ACCOUNT_STATE',
            message: `Tài khoản đang ở trạng thái "${currentStatus}", không thể yêu cầu xóa.`,
            requestId,
          });
        }
        if (body.confirmedWarning !== true) {
          return createJsonResponse(400, {
            ok: false,
            error: 'CONFIRMATION_REQUIRED',
            message: 'Bạn phải xác nhận cảnh báo xóa vĩnh viễn sau 30 ngày trước khi tiếp tục.',
            requestId,
          });
        }

        await verifyAndConsumeOtp({
          uid: user.uid,
          purpose: 'delete_permanent',
          otpInput: String(body.otp || ''),
          expectedEmail: verifiedEmail,
          currentMs,
        });

        const scheduledMs = currentMs + DELETION_GRACE_MS;
        const scheduledIso = new Date(scheduledMs).toISOString();

        await store.patchUserDoc(user.uid, {
          account_id: user.uid,
          uid: user.uid,
          account_status: 'deletion_pending',
          deletion_requested_at: currentIso,
          deletion_scheduled_at: scheduledIso,
          deletion_scheduled_atMs: scheduledMs,
          recovery_deadline: scheduledIso,
          recovery_deadlineMs: scheduledMs,
          email_verified: true,
          sessionRevokedAtMs: currentMs,
          updated_at: currentIso,
          updatedAtMs: currentMs,
        });

        const pubSnap = await store.getPublicProfileDoc(user.uid);
        if (pubSnap.exists) {
          await store.patchPublicProfileDoc(user.uid, {
            account_status: 'deletion_pending',
            searchableEmail: null,
            searchTokens: [],
            searchName: '',
            searchUsername: '',
            updatedAtMs: currentMs,
          });
        }
        await store.markPresenceHidden(user.uid, 'deletion_pending');
        const revokeRes = await store.revokeAuthTokens(user.uid);

        await store.writeAuditLog({
          account_id: user.uid,
          action: 'account_deletion_scheduled',
          previous_status: currentStatus,
          next_status: 'deletion_pending',
          metadata: {
            deletion_scheduled_at: scheduledIso,
            tokensRevoked: revokeRes.ok,
          },
          created_at: currentIso,
          created_at_ms: currentMs,
        });

        return createJsonResponse(200, {
          ok: true,
          requestId,
          account_id: user.uid,
          account_status: 'deletion_pending',
          deletion_requested_at: currentIso,
          deletion_scheduled_at: scheduledIso,
          recovery_deadline: scheduledIso,
          loggedOutAllDevices: true,
          tokensRevoked: revokeRes.ok,
        });
      }

      // 4. Reactivate Deactivated Account
      if (action === 'reactivate') {
        if (currentStatus === 'deactivated_by_admin') {
          return createJsonResponse(403, {
            ok: false,
            error: 'ACCOUNT_DEACTIVATED_BY_ADMIN',
            message: 'Tài khoản đã bị quản trị viên vô hiệu hóa. Người dùng không thể tự kích hoạt lại.',
            requestId,
          });
        }
        if (currentStatus !== 'deactivated') {
          return createJsonResponse(409, {
            ok: false,
            error: 'ACCOUNT_NOT_DEACTIVATED',
            message: 'Tài khoản không ở trạng thái vô hiệu hóa để kích hoạt lại.',
            requestId,
          });
        }
        await verifyAndConsumeOtp({
          uid: user.uid,
          purpose: 'reactivate',
          otpInput: String(body.otp || ''),
          expectedEmail: verifiedEmail,
          currentMs,
        });

        await store.patchUserDoc(user.uid, {
          account_id: user.uid,
          account_status: 'active',
          deactivated_at: null,
          updated_at: currentIso,
          updatedAtMs: currentMs,
        });
        await restorePublicProfile(user.uid, userData, currentMs);

        await store.writeAuditLog({
          account_id: user.uid,
          action: 'account_reactivated',
          previous_status: 'deactivated',
          next_status: 'active',
          created_at: currentIso,
          created_at_ms: currentMs,
        });

        return createJsonResponse(200, {
          ok: true,
          requestId,
          account_id: user.uid,
          account_status: 'active',
          updated_at: currentIso,
        });
      }

      // 5. Recover Account within 30-day Pending Deletion Window
      if (action === 'recover' || action === 'recover_delete') {
        if (currentStatus === 'deletion_processing' || currentStatus === 'deleted') {
          return createJsonResponse(409, {
            ok: false,
            error: 'ACCOUNT_ALREADY_DELETED',
            message: 'Tài khoản đã bước vào hoặc hoàn tất xóa vĩnh viễn, không thể khôi phục.',
            requestId,
          });
        }
        if (currentStatus !== 'deletion_pending') {
          return createJsonResponse(409, {
            ok: false,
            error: 'ACCOUNT_NOT_DELETION_PENDING',
            message: 'Tài khoản không có lịch xóa vĩnh viễn đang chờ.',
            requestId,
          });
        }

        const deadlineMs =
          typeof userData?.recovery_deadlineMs === 'number'
            ? userData.recovery_deadlineMs
            : userData?.recovery_deadline
              ? Date.parse(String(userData.recovery_deadline))
              : 0;
        if (!deadlineMs || currentMs > deadlineMs) {
          return createJsonResponse(410, {
            ok: false,
            error: 'RECOVERY_DEADLINE_EXPIRED',
            message: 'Đã hết thời hạn 30 ngày khôi phục tài khoản.',
            requestId,
          });
        }

        await verifyAndConsumeOtp({
          uid: user.uid,
          purpose: 'recover_delete',
          otpInput: String(body.otp || ''),
          expectedEmail: verifiedEmail,
          currentMs,
        });

        await store.patchUserDoc(user.uid, {
          account_id: user.uid,
          account_status: 'active',
          deletion_requested_at: null,
          deletion_scheduled_at: null,
          deletion_scheduled_atMs: null,
          recovery_deadline: null,
          recovery_deadlineMs: null,
          updated_at: currentIso,
          updatedAtMs: currentMs,
        });
        await restorePublicProfile(user.uid, userData, currentMs);

        await store.writeAuditLog({
          account_id: user.uid,
          action: 'account_deletion_cancelled_and_recovered',
          previous_status: 'deletion_pending',
          next_status: 'active',
          created_at: currentIso,
          created_at_ms: currentMs,
        });

        return createJsonResponse(200, {
          ok: true,
          requestId,
          account_id: user.uid,
          account_status: 'active',
          updated_at: currentIso,
        });
      }

      return createJsonResponse(400, {
        ok: false,
        error: 'UNKNOWN_ACCOUNT_ACTION',
        message: 'Hành động quản lý tài khoản không hợp lệ.',
        requestId,
      });
    } catch (err: unknown) {
      if (err instanceof TokenAuthError) {
        const messageMap: Record<string, string> = {
          MISSING_AUTH_TOKEN: 'Bạn cần đăng nhập để thực hiện thao tác này.',
          SESSION_REVOKED: 'Phiên đăng nhập này đã bị thu hồi. Vui lòng đăng nhập lại.',
          EMAIL_NOT_VERIFIED:
            'Email tài khoản của bạn chưa được xác minh. Vui lòng xác minh email trước khi nhận OTP.',
          ACCOUNT_EMAIL_REQUIRED: 'Tài khoản cần có địa chỉ email đã đăng ký để nhận OTP.',
          REGISTERED_EMAIL_MISMATCH: 'Email tài khoản không khớp với hồ sơ hệ thống.',
          FORBIDDEN_ACCOUNT_OWNER_ONLY:
            'Bạn chỉ được phép thực hiện thao tác này cho chính tài khoản của mình.',
          INVALID_OTP_FORMAT: 'Mã OTP phải gồm đúng 6 chữ số.',
          OTP_NOT_FOUND: 'Chưa có mã OTP hợp lệ. Vui lòng yêu cầu gửi mã OTP mới.',
          OTP_ALREADY_USED: 'Mã OTP đã được sử dụng hoặc đã bị thay thế. Vui lòng gửi mã mới.',
          OTP_EXPIRED: 'Mã OTP đã hết hạn. Vui lòng yêu cầu gửi lại mã mới.',
          OTP_INVALID: 'Mã OTP không chính xác. Vui lòng kiểm tra lại.',
          OTP_ATTEMPTS_EXCEEDED:
            'Bạn đã nhập sai OTP quá số lần cho phép. Vui lòng gửi mã OTP mới.',
          OTP_EMAIL_MISMATCH: 'Mã OTP không khớp với email tài khoản hiện tại.',
          ACCOUNT_DEACTIVATED: 'Tài khoản đang bị vô hiệu hóa.',
          ACCOUNT_DELETION_PENDING: 'Tài khoản đang trong thời gian chờ xóa vĩnh viễn.',
          ACCOUNT_DELETION_PROCESSING: 'Tài khoản đang được xử lý xóa vĩnh viễn.',
          ACCOUNT_DELETED: 'Tài khoản đã bị xóa vĩnh viễn.',
          SERVICE_ACCOUNT_NOT_CONFIGURED:
            'Máy chủ chưa cấu hình FIREBASE_SERVICE_ACCOUNT_JSON.',
        };
        return createJsonResponse(err.status, {
          ok: false,
          error: err.message,
          message: messageMap[err.message] || err.message,
          requestId,
        });
      }

      logServerError('account_lifecycle_handler_error', err, { requestId, action: rawAction });
      return createJsonResponse(500, {
        ok: false,
        error: 'SERVER_ERROR',
        message: 'Lỗi máy chủ khi xử lý yêu cầu tài khoản.',
        requestId,
      });
    }
  }

  return {
    handleAccountRequest,
    runScheduledAccountDeletions,
    assertActiveAccountServer,
  };
}

const defaultHandlers = createAccountLifecycleHandlers();
export const handleAccountLifecycleRequest = defaultHandlers.handleAccountRequest;
export const runScheduledAccountDeletions = defaultHandlers.runScheduledAccountDeletions;
