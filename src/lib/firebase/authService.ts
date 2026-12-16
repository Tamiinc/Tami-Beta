import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile as updateAuthProfile,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  updatePassword,
  GoogleAuthProvider,
  GithubAuthProvider,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
  limit,
  deleteField,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db, OperationType, handleFirestoreError } from './config';
import type {
  AccountLifecycleStatus,
  BusinessAdminMember,
  BusinessAdminRole,
  LanguageCode,
  PresencePrivacy,
  ProfileLinkItem,
  ProfileLinkKind,
  UserProfile,
} from '@/src/types/tami';

const USERS_COLLECTION = 'users';
const PUBLIC_PROFILES_COLLECTION = 'public_profiles';

const ALLOWED_USER_DOC_KEYS = new Set([
  'uid',
  'name',
  'displayName',
  'username',
  'email',
  'bio',
  'location',
  'roleLabel',
  'accountKind',
  'category',
  'website',
  'publicContact',
  'links',
  'pinnedPostId',
  'featuredJournalId',
  'featuredEventId',
  'featuredLink',
  'importantNotice',
  'businessAdmins',
  'businessAdminUids',
  'avatarUrl',
  'coverUrl',
  'customBackgroundUrl',
  'avatarStoragePath',
  'coverStoragePath',
  'customBackgroundStoragePath',
  'joinedAt',
  'postsCount',
  'followersCount',
  'followingCount',
  'showLastSeen',
  'presencePrivacy',
  'phone',
  'showPhoneTo',
  'allowEmailSearch',
  'protectProfileMedia',
  'searchName',
  'searchUsername',
  'verificationStatus',
  'verificationType',
  'verifiedAtMs',
  'businessLegalName',
  'verificationTokenJti',
  'verificationRequestId',
  'publicKeyJwk',
  'account_id',
  'account_status',
  'deactivated_at',
  'deletion_requested_at',
  'deletion_scheduled_at',
  'deletion_scheduled_atMs',
  'deletion_completed_at',
  'recovery_deadline',
  'recovery_deadlineMs',
  'email_verified',
  'sessionRevokedAtMs',
  'updated_at',
  'updatedAtMs',
  'createdAt',
  'updatedAt',
]);

export function sanitizeProfileHttpUrl(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function sanitizeProfileLinks(raw: unknown): ProfileLinkItem[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set<ProfileLinkKind>(['website', 'social', 'business', 'other']);
  const out: ProfileLinkItem[] = [];
  for (let i = 0; i < raw.length && out.length < 8; i++) {
    const item = raw[i] as Partial<ProfileLinkItem> | null;
    if (!item || typeof item !== 'object') continue;
    const cleanUrl = sanitizeProfileHttpUrl(item.url);
    if (!cleanUrl) continue;
    const label = String(item.label || cleanUrl.replace(/^https?:\/\//i, '').split('/')[0])
      .trim()
      .slice(0, 60);
    const kind: ProfileLinkKind =
      item.kind && validKinds.has(item.kind) ? item.kind : 'website';
    out.push({
      id: typeof item.id === 'string' && item.id ? item.id.slice(0, 60) : `lnk_${i}_${Date.now()}`,
      label,
      url: cleanUrl,
      kind,
    });
  }
  return out;
}

export function sanitizeProfileLinkItem(raw: unknown): ProfileLinkItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const arr = sanitizeProfileLinks([raw]);
  return arr[0] || null;
}

export function sanitizeBusinessAdmins(raw: unknown): {
  admins: BusinessAdminMember[];
  adminUids: string[];
} {
  if (!Array.isArray(raw)) return { admins: [], adminUids: [] };
  const validRoles = new Set<BusinessAdminRole>(['owner', 'admin', 'editor']);
  const seen = new Set<string>();
  const admins: BusinessAdminMember[] = [];
  for (const item of raw) {
    const row = item as Partial<BusinessAdminMember> | null;
    const uid = typeof row?.uid === 'string' ? row.uid.trim() : '';
    if (!uid || uid.length > 128 || seen.has(uid)) continue;
    seen.add(uid);
    const role: BusinessAdminRole =
      row?.role && validRoles.has(row.role) ? row.role : 'editor';
    admins.push({
      uid,
      role,
      ...(typeof row?.name === 'string' && row.name ? { name: row.name.slice(0, 100) } : {}),
      ...(typeof row?.username === 'string' && row.username
        ? { username: row.username.slice(0, 60) }
        : {}),
      ...(typeof row?.avatarUrl === 'string' && row.avatarUrl ? { avatarUrl: row.avatarUrl } : {}),
      addedAtMs: typeof row?.addedAtMs === 'number' ? row.addedAtMs : Date.now(),
      addedBy: typeof row?.addedBy === 'string' ? row.addedBy : uid,
    });
    if (admins.length >= 25) break;
  }
  return { admins, adminUids: admins.map((a) => a.uid) };
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const githubProvider = new GithubAuthProvider();
githubProvider.addScope('read:user');
githubProvider.addScope('user:email');

// Per-UID locks & pending sign-up metadata to eliminate concurrent profile creation races
// between `signUpWithEmail` / OAuth sign-in and `onAuthStateChanged`.
const inFlightProfileUpserts = new Map<string, Promise<UserProfile>>();
const pendingSignUpProfiles = new Map<string, { name: string; username: string }>();

/**
 * Normalizes text for accent-insensitive, case-insensitive, whitespace-trimmed account search.
 */
export function normalizeSearchText(input: string): string {
  return (input || '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Clamps display name to match Firestore rules (`1..100` chars).
 */
export function clampName(raw: string, fallback = 'Thành viên Tami Chat'): string {
  const cleaned = (raw || '').trim().replace(/\s+/g, ' ');
  if (cleaned.length > 0) return cleaned.slice(0, 100);
  return fallback.trim().slice(0, 100) || 'Tami Member';
}

/**
 * Normalizes `@username` consistently across sign-up, login, profile updates, and search (`1..50` chars).
 */
export function normalizeUsername(raw: string, fallback = 'member'): string {
  const cleaned = normalizeSearchText(raw)
    .replace(/^@+/, '')
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9._-]/g, '');
  if (cleaned.length > 0) return cleaned.slice(0, 50);

  const fb = normalizeSearchText(fallback)
    .replace(/^@+/, '')
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9._-]/g, '');
  return (fb || 'member').slice(0, 50);
}

function addPrefixes(set: Set<string>, rawWord: string, maxLen = 24): void {
  const clean = normalizeSearchText(rawWord).replace(/^@+/, '');
  if (!clean) return;
  if (clean.length === 1) {
    set.add(clean);
    return;
  }
  const capped = clean.slice(0, maxLen);
  for (let i = 2; i <= capped.length; i++) {
    set.add(capped.slice(0, i));
  }
}

/**
 * Builds prioritized search tokens ensuring full username, name, words, and email (when opted in)
 * are NEVER truncated before prefix expansion.
 */
export function buildSearchTokens(
  name: string,
  username: string,
  searchableEmail?: string | null
): string[] {
  const tokens = new Set<string>();
  const normName = normalizeSearchText(name);
  const normUser = normalizeUsername(username, '');
  const normEmail = searchableEmail ? normalizeSearchText(searchableEmail) : '';

  // 1. Prioritize exact match tokens first so they are always preserved
  if (normUser) {
    tokens.add(normUser);
  }
  if (normName) {
    tokens.add(normName);
    for (const part of normName.split(' ')) {
      if (part) tokens.add(part);
    }
  }
  if (normEmail) {
    tokens.add(normEmail);
    const localPart = normEmail.split('@')[0];
    if (localPart) tokens.add(localPart);
  }

  // 2. Username prefixes (high priority for `@username` search)
  if (normUser) {
    addPrefixes(tokens, normUser);
  }

  // 3. Name and word prefixes
  if (normName) {
    for (const part of normName.split(' ')) {
      addPrefixes(tokens, part);
    }
    addPrefixes(tokens, normName);
  }

  // 4. Opt-in email local-part prefixes
  if (normEmail) {
    const localPart = normEmail.split('@')[0];
    if (localPart) addPrefixes(tokens, localPart);
  }

  return Array.from(tokens).slice(0, 80);
}

/**
 * Syncs a sanitized, searchable discovery document to `public_profiles/{uid}`.
 * Uses full replacement (`setDoc` without `{ merge: true }`) so any legacy disallowed fields
 * (such as accidental `email` fields) are cleanly purged to satisfy `firestore.rules`.
 */
export async function syncPublicProfileDoc(profile: UserProfile): Promise<void> {
  if (profile.account_status && profile.account_status !== 'active') {
    return;
  }
  const pubRef = doc(db, PUBLIC_PROFILES_COLLECTION, profile.id);
  const existingSnap = await getDoc(pubRef).catch(() => null);
  const existingData = existingSnap?.exists() ? existingSnap.data() : null;
  if (existingData?.account_status && existingData.account_status !== 'active') {
    return;
  }

  const allowEmailSearch = Boolean(profile.allowEmailSearch);
  const tokenEmail = auth.currentUser?.email?.trim().toLowerCase() || '';
  const profileEmail = (profile.email || '').trim().toLowerCase();
  const searchableEmail =
    allowEmailSearch && tokenEmail && profileEmail === tokenEmail
      ? profileEmail
      : null;
  const displayName = clampName(profile.displayName || profile.name);
  const cleanUsername = normalizeUsername(profile.username, profile.id.slice(0, 8));
  const searchName = normalizeSearchText(displayName);
  const searchUsername = normalizeUsername(cleanUsername, profile.id.slice(0, 8));
  const searchTokens = buildSearchTokens(displayName, searchUsername, searchableEmail);

  const preservedVerification: Record<string, any> = {};
  if (existingData) {
    if (existingData.verificationStatus !== undefined) {
      preservedVerification.verificationStatus = existingData.verificationStatus;
    }
    if (existingData.verificationType !== undefined) {
      preservedVerification.verificationType = existingData.verificationType;
    }
    if (existingData.verifiedAtMs !== undefined) {
      preservedVerification.verifiedAtMs = existingData.verifiedAtMs;
    }
    if (existingData.businessLegalName !== undefined) {
      preservedVerification.businessLegalName = existingData.businessLegalName;
    }
    if (existingData.verificationTokenJti !== undefined) {
      preservedVerification.verificationTokenJti = existingData.verificationTokenJti;
    }
    if (existingData.verificationRequestId !== undefined) {
      preservedVerification.verificationRequestId = existingData.verificationRequestId;
    }
    if (existingData.createdAt !== undefined) {
      preservedVerification.createdAt = existingData.createdAt;
    }
  }

  const cleanWebsite = sanitizeProfileHttpUrl(profile.website) || null;
  const cleanLinks = sanitizeProfileLinks(profile.links);
  const cleanFeaturedLink = sanitizeProfileLinkItem(profile.featuredLink);
  const { admins, adminUids } = sanitizeBusinessAdmins(profile.businessAdmins);
  const resolvedAccountKind =
    profile.accountKind === 'business' ||
    preservedVerification.verificationType === 'business' ||
    profile.verificationType === 'business'
      ? 'business'
      : 'personal';

  const resolvedRoleLabel =
    typeof existingData?.roleLabel === 'string' && existingData.roleLabel
      ? existingData.roleLabel
      : profile.roleLabel || 'Thành viên';
  const resolvedPostsCount =
    typeof existingData?.postsCount === 'number' ? existingData.postsCount : profile.postsCount ?? 0;
  const resolvedFollowersCount =
    typeof existingData?.followersCount === 'number'
      ? existingData.followersCount
      : profile.followersCount ?? 0;
  const resolvedFollowingCount =
    typeof existingData?.followingCount === 'number'
      ? existingData.followingCount
      : profile.followingCount ?? 0;

  const publicProfilePayload: Record<string, any> = {
    uid: profile.id,
    account_status: existingData?.account_status || 'active',
    name: displayName,
    displayName,
    username: cleanUsername,
    bio: (profile.bio || '').slice(0, 500),
    location: profile.location || '',
    roleLabel: resolvedRoleLabel,
    accountKind: resolvedAccountKind,
    category: (profile.category || '').slice(0, 100),
    website: cleanWebsite,
    publicContact: (profile.publicContact || '').slice(0, 120),
    links: cleanLinks,
    pinnedPostId: profile.pinnedPostId || null,
    featuredJournalId: profile.featuredJournalId || null,
    featuredEventId: profile.featuredEventId || null,
    featuredLink: cleanFeaturedLink,
    importantNotice: (profile.importantNotice || '').slice(0, 320),
    businessAdmins: admins,
    businessAdminUids: adminUids,
    avatarUrl: profile.avatarUrl || null,
    coverUrl: profile.coverUrl || null,
    customBackgroundUrl: profile.customBackgroundUrl || null,
    joinedAt: profile.joinedAt || '',
    postsCount: resolvedPostsCount,
    followersCount: resolvedFollowersCount,
    followingCount: resolvedFollowingCount,
    showLastSeen: profile.showLastSeen ?? true,
    presencePrivacy:
      profile.presencePrivacy || (profile.showLastSeen === false ? 'nobody' : 'everyone'),
    showPhoneTo: profile.showPhoneTo || 'nobody',
    publicPhone:
      profile.showPhoneTo && profile.showPhoneTo !== 'nobody' && profile.phone
        ? profile.phone.trim().slice(0, 30)
        : null,
    allowEmailSearch,
    protectProfileMedia: profile.protectProfileMedia !== false,
    searchableEmail,
    searchName,
    searchUsername,
    searchTokens,
    ...preservedVerification,
    publicKeyJwk: profile.publicKeyJwk || null,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(pubRef, publicProfilePayload);
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      const { protectProfileMedia: _omit, ...legacyPayload } = publicProfilePayload;
      await setDoc(pubRef, legacyPayload);
    } else {
      throw err;
    }
  }
}

/**
 * Maps Firebase Auth error codes to user-friendly messages in Vietnamese and English.
 */
export function getAuthErrorMessage(code: string, language: LanguageCode = 'vi'): string {
  const isVi = language === 'vi';
  switch (code) {
    case 'auth/invalid-email':
      return isVi ? 'Địa chỉ email không đúng định dạng.' : 'Invalid email address.';
    case 'auth/user-disabled':
      return isVi ? 'Tài khoản này đã bị tạm khóa.' : 'This account has been disabled.';
    case 'auth/user-not-found':
      return isVi ? 'Không tìm thấy tài khoản với email này.' : 'No user found with this email.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return isVi ? 'Email hoặc mật khẩu không chính xác.' : 'Invalid email or password.';
    case 'auth/email-already-in-use':
      return isVi
        ? 'Email này đã được sử dụng bởi một tài khoản khác.'
        : 'This email is already registered.';
    case 'auth/weak-password':
      return isVi ? 'Mật khẩu quá yếu, cần tối thiểu 6 ký tự.' : 'Password is too weak (min 6 chars).';
    case 'auth/popup-closed-by-user':
      return isVi
        ? 'Cửa sổ đăng nhập đã bị đóng trước khi hoàn tất.'
        : 'Login popup was closed before completion.';
    case 'auth/popup-blocked':
      return isVi
        ? 'Trình duyệt đã chặn cửa sổ bật lên. Vui lòng cấp quyền mở popup.'
        : 'Popup was blocked by your browser.';
    case 'auth/account-exists-with-different-credential':
      return isVi
        ? 'Email này đã được đăng ký bằng phương thức khác (ví dụ Google hoặc Mật khẩu). Hãy đăng nhập bằng phương thức ban đầu để tránh tạo tài khoản trùng.'
        : 'This email is already linked to another sign-in method. Please sign in with your original method.';
    case 'auth/too-many-requests':
      return isVi
        ? 'Quá nhiều yêu cầu. Vui lòng đợi một lát rồi thử lại.'
        : 'Too many attempts. Please wait a moment and try again.';
    case 'auth/operation-not-allowed':
      return isVi
        ? 'Phương thức đăng nhập này chưa được kích hoạt trong Firebase Console.'
        : 'This sign-in provider is not enabled in Firebase Console.';
    case 'auth/unauthorized-domain':
      return isVi
        ? 'Tên miền chưa được thêm vào Authorized Domains trong Firebase Console.'
        : 'This domain is not in the Authorized Domains list in Firebase Console.';
    default:
      return isVi
        ? `Đã xảy ra lỗi xác thực (${code}). Vui lòng thử lại.`
        : `Authentication error (${code}). Please try again.`;
  }
}

export async function signInWithEmail(email: string, pass: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), pass);
  return cred.user;
}

export async function resetUserPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signUpWithEmail(
  email: string,
  pass: string,
  displayName: string,
  username: string
): Promise<UserProfile> {
  const emailLocal = email.trim().split('@')[0] || 'member';
  const normalizedName = clampName(displayName, emailLocal);
  const normalizedUsername = normalizeUsername(username, emailLocal);

  const cred = await createUserWithEmailAndPassword(auth, email.trim(), pass);
  const user = cred.user;

  // Store pending sign-up metadata immediately before any async await so concurrent
  // `onAuthStateChanged` calls use the exact user-chosen name & username.
  pendingSignUpProfiles.set(user.uid, {
    name: normalizedName,
    username: normalizedUsername,
  });

  if (normalizedName) {
    try {
      await updateAuthProfile(user, { displayName: normalizedName });
    } catch {
      // Non-fatal
    }
  }

  try {
    return await upsertUserProfile(user, {
      name: normalizedName,
      username: normalizedUsername,
    });
  } finally {
    pendingSignUpProfiles.delete(user.uid);
  }
}

export async function signInWithGoogle(): Promise<{ user: User; profile: UserProfile }> {
  const result = await signInWithPopup(auth, googleProvider);
  const profile = await upsertUserProfile(result.user);
  return { user: result.user, profile };
}

export async function signInWithGithub(): Promise<{ user: User; profile: UserProfile }> {
  const result = await signInWithPopup(auth, githubProvider);
  const profile = await upsertUserProfile(result.user);
  return { user: result.user, profile };
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

function mapDocToProfile(uid: string, data: any, includePrivateEmail: boolean): UserProfile {
  const displayName = clampName(data.displayName || data.name || 'Thành viên Tami Chat');
  const allowEmailSearch = Boolean(data.allowEmailSearch);
  const { admins, adminUids } = sanitizeBusinessAdmins(data.businessAdmins);
  return {
    id: uid,
    name: displayName,
    displayName,
    username: normalizeUsername(data.username || '', uid.slice(0, 8)),
    email: includePrivateEmail ? data.email || '' : allowEmailSearch ? data.searchableEmail || '' : '',
    bio: data.bio || '',
    location: typeof data.location === 'string' ? data.location : '',
    roleLabel: data.roleLabel || 'Thành viên',
    accountKind:
      data.accountKind === 'business' || data.verificationType === 'business'
        ? 'business'
        : 'personal',
    category: typeof data.category === 'string' ? data.category : '',
    website: sanitizeProfileHttpUrl(data.website),
    publicContact: typeof data.publicContact === 'string' ? data.publicContact : '',
    links: sanitizeProfileLinks(data.links),
    pinnedPostId: typeof data.pinnedPostId === 'string' ? data.pinnedPostId : null,
    featuredJournalId: typeof data.featuredJournalId === 'string' ? data.featuredJournalId : null,
    featuredEventId: typeof data.featuredEventId === 'string' ? data.featuredEventId : null,
    featuredLink: sanitizeProfileLinkItem(data.featuredLink),
    importantNotice: typeof data.importantNotice === 'string' ? data.importantNotice : '',
    businessAdmins: admins,
    businessAdminUids: adminUids,
    avatarUrl: data.avatarUrl || data.photoURL || undefined,
    coverUrl: data.coverUrl || undefined,
    customBackgroundUrl: data.customBackgroundUrl || undefined,
    avatarStoragePath: typeof data.avatarStoragePath === 'string' ? data.avatarStoragePath : undefined,
    coverStoragePath: typeof data.coverStoragePath === 'string' ? data.coverStoragePath : undefined,
    customBackgroundStoragePath: typeof data.customBackgroundStoragePath === 'string' ? data.customBackgroundStoragePath : undefined,
    verificationStatus: data.verificationStatus || 'unverified',
    verificationType: data.verificationType || undefined,
    verifiedAtMs: typeof data.verifiedAtMs === 'number' ? data.verifiedAtMs : undefined,
    businessLegalName: typeof data.businessLegalName === 'string' ? data.businessLegalName : undefined,
    verificationTokenJti: typeof data.verificationTokenJti === 'string' ? data.verificationTokenJti : undefined,
    verificationRequestId: typeof data.verificationRequestId === 'string' ? data.verificationRequestId : undefined,
    joinedAt:
      data.joinedAt ||
      new Date().toLocaleDateString('vi-VN', { month: '2-digit', year: 'numeric' }),
    postsCount: data.postsCount ?? 0,
    followersCount: data.followersCount ?? 0,
    followingCount: data.followingCount ?? 0,
    showLastSeen: data.showLastSeen ?? true,
    presencePrivacy:
      data.presencePrivacy === 'everyone' ||
      data.presencePrivacy === 'followers' ||
      data.presencePrivacy === 'nobody'
        ? (data.presencePrivacy as PresencePrivacy)
        : data.showLastSeen === false
          ? 'nobody'
          : 'everyone',
    phone: typeof data.phone === 'string' ? data.phone : undefined,
    publicPhone: typeof data.publicPhone === 'string' ? data.publicPhone : undefined,
    showPhoneTo:
      data.showPhoneTo === 'everyone' ||
      data.showPhoneTo === 'followers' ||
      data.showPhoneTo === 'nobody'
        ? data.showPhoneTo
        : 'nobody',
    allowEmailSearch,
    protectProfileMedia: data.protectProfileMedia !== false,
    publicKeyJwk: data.publicKeyJwk || undefined,
    account_id: typeof data.account_id === 'string' ? data.account_id : uid,
    account_status: normalizeLifecycleStatus(data.account_status),
    deactivated_at: typeof data.deactivated_at === 'string' ? data.deactivated_at : null,
    deletion_requested_at:
      typeof data.deletion_requested_at === 'string' ? data.deletion_requested_at : null,
    deletion_scheduled_at:
      typeof data.deletion_scheduled_at === 'string' ? data.deletion_scheduled_at : null,
    deletion_scheduled_atMs:
      typeof data.deletion_scheduled_atMs === 'number' ? data.deletion_scheduled_atMs : null,
    deletion_completed_at:
      typeof data.deletion_completed_at === 'string' ? data.deletion_completed_at : null,
    recovery_deadline: typeof data.recovery_deadline === 'string' ? data.recovery_deadline : null,
    recovery_deadlineMs:
      typeof data.recovery_deadlineMs === 'number' ? data.recovery_deadlineMs : null,
    email_verified: typeof data.email_verified === 'boolean' ? data.email_verified : undefined,
    sessionRevokedAtMs:
      typeof data.sessionRevokedAtMs === 'number' ? data.sessionRevokedAtMs : null,
    updated_at: typeof data.updated_at === 'string' ? data.updated_at : null,
  };
}

function normalizeLifecycleStatus(raw: unknown): AccountLifecycleStatus {
  if (
    raw === 'active' ||
    raw === 'deactivated' ||
    raw === 'deletion_pending' ||
    raw === 'deletion_processing' ||
    raw === 'deleted'
  ) {
    return raw;
  }
  return 'active';
}

export async function sendVerificationEmailToCurrentUser(): Promise<void> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  if (!auth.currentUser) {
    throw new Error('NO_ACTIVE_AUTH_USER');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function reloadCurrentAuthUser(): Promise<{ emailVerified: boolean; email: string | null }> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  if (!auth.currentUser) {
    return { emailVerified: false, email: null };
  }
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return {
    emailVerified: Boolean(auth.currentUser.emailVerified),
    email: auth.currentUser.email || null,
  };
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  if (!uid) return null;
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const isSelf = auth.currentUser?.uid === uid;
  try {
    if (isSelf) {
      const snap = await getDoc(doc(db, USERS_COLLECTION, uid));
      if (!snap.exists()) {
        // Self `users/{uid}` doc does not exist yet — let caller create it via `upsertUserProfile`
        return null;
      }
      const profile = mapDocToProfile(uid, snap.data(), true);
      if ((profile.account_status || 'active') === 'active') {
        try {
          await syncPublicProfileDoc(profile);
        } catch (syncErr) {
          console.warn('[Public Profile Sync Warning]:', syncErr);
        }
      }
      return profile;
    }

    const pubSnap = await getDoc(doc(db, PUBLIC_PROFILES_COLLECTION, uid));
    if (pubSnap.exists()) {
      const pubData = pubSnap.data();
      if (pubData?.account_status && pubData.account_status !== 'active') {
        return null;
      }
      return mapDocToProfile(uid, pubData, false);
    }

    return null;
  } catch (error: any) {
    if (error?.code === 'permission-denied') {
      console.warn(
        '[Firestore Profile Read Warning]: Thiếu quyền đọc hồ sơ, đang chờ cập nhật Firestore Rules.'
      );
      return null;
    }
    handleFirestoreError(
      error,
      OperationType.GET,
      isSelf ? `${USERS_COLLECTION}/${uid}` : `${PUBLIC_PROFILES_COLLECTION}/${uid}`
    );
  }
}

export interface SearchRegisteredUsersOptions {
  throwOnError?: boolean;
  maxResults?: number;
}

export interface SearchRegisteredUsersResult {
  users: UserProfile[];
  matchedSelf: boolean;
}

function matchesSearchCandidate(
  sName: string,
  sUser: string,
  sEmail: string | null,
  allowEmail: boolean,
  normTerm: string
): boolean {
  if (!normTerm) return true;
  const terms = normTerm.split(' ').filter(Boolean);
  return terms.every(
    (t) =>
      sName.includes(t) ||
      sUser.includes(t) ||
      (allowEmail && Boolean(sEmail) && sEmail!.includes(t))
  );
}

/**
 * Detailed search returning matched users PLUS `matchedSelf` so callers can inform the user
 * cleanly if they searched for their own `@username` / display name / public email.
 */
export async function searchRegisteredUsersDetailed(
  queryText: string,
  excludeUid: string,
  options?: SearchRegisteredUsersOptions
): Promise<SearchRegisteredUsersResult> {
  const cleanRaw = queryText.trim();
  const normTerm = normalizeSearchText(cleanRaw.replace(/^@+/, ''));
  const compactUserQuery = normTerm.replace(/\s+/g, '');
  const maxResults = options?.maxResults ?? 40;

  const map = new Map<
    string,
    UserProfile & { _searchName?: string; _searchUser?: string; _searchableEmail?: string | null }
  >();
  let matchedSelf = false;

  const collectSnapshot = (snap: Awaited<ReturnType<typeof getDocs>>) => {
    for (const d of snap.docs) {
      const data: any = d.data();
      if (data?.account_status && data.account_status !== 'active') {
        continue;
      }
      const prof = mapDocToProfile(d.id, data, false);
      const allowEmail = Boolean(data.allowEmailSearch);
      const searchableEmail = allowEmail ? normalizeSearchText(data.searchableEmail || '') : null;
      const sName = normalizeSearchText(data.searchName || prof.name);
      const sUser = normalizeUsername(data.searchUsername || prof.username, d.id.slice(0, 8));

      if (d.id === excludeUid) {
        if (normTerm && matchesSearchCandidate(sName, sUser, searchableEmail, allowEmail, normTerm)) {
          matchedSelf = true;
        }
        continue;
      }

      if (map.has(d.id)) continue;
      map.set(d.id, {
        ...prof,
        email: searchableEmail || '',
        _searchName: sName,
        _searchUser: sUser,
        _searchableEmail: searchableEmail,
      });
    }
  };

  if (typeof auth.authStateReady === 'function') {
    try {
      await auth.authStateReady();
    } catch {
      // Non-fatal
    }
  }

  if (!auth.currentUser) {
    if (options?.throwOnError) {
      throw new Error(
        'AUTH_REQUIRED: Bạn cần đăng nhập để tìm kiếm danh sách tài khoản trên Tami Chat.'
      );
    }
    return { users: [], matchedSelf: false };
  }

  let publicReadSucceeded = false;
  let lastPermError: unknown = null;

  try {
    const queryTasks: Promise<void>[] = [];

    const runQuery = async (q: ReturnType<typeof query>) => {
      try {
        const snap = await getDocs(q);
        publicReadSucceeded = true;
        collectSnapshot(snap);
      } catch (err: any) {
        if (err?.code === 'permission-denied') {
          lastPermError = err;
        }
      }
    };

    if (normTerm) {
      // 1. Range prefix query on `searchUsername`
      if (compactUserQuery.length >= 1) {
        queryTasks.push(
          runQuery(
            query(
              collection(db, PUBLIC_PROFILES_COLLECTION),
              where('account_status', '==', 'active'),
              where('searchUsername', '>=', compactUserQuery),
              where('searchUsername', '<=', `${compactUserQuery}\uf8ff`),
              limit(maxResults)
            )
          )
        );
      }

      // 2. Range prefix query on `searchName`
      queryTasks.push(
        runQuery(
          query(
            collection(db, PUBLIC_PROFILES_COLLECTION),
            where('account_status', '==', 'active'),
            where('searchName', '>=', normTerm),
            where('searchName', '<=', `${normTerm}\uf8ff`),
            limit(maxResults)
          )
        )
      );

      // 3. Array-contains token query (covers word matches & prefixes)
      const firstToken = normTerm.split(' ')[0]?.slice(0, 24);
      if (firstToken && firstToken.length >= 2) {
        queryTasks.push(
          runQuery(
            query(
              collection(db, PUBLIC_PROFILES_COLLECTION),
              where('account_status', '==', 'active'),
              where('searchTokens', 'array-contains', firstToken),
              limit(maxResults)
            )
          )
        );
      }

      // 4. Exact public email query if query contains `@`
      if (normTerm.includes('@')) {
        queryTasks.push(
          runQuery(
            query(
              collection(db, PUBLIC_PROFILES_COLLECTION),
              where('account_status', '==', 'active'),
              where('searchableEmail', '==', normTerm),
              limit(10)
            )
          )
        );
      }
    }

    // 5. Broad scan on `public_profiles` (single-field index on `account_status` works even before composite index rollout)
    queryTasks.push(
      runQuery(
        query(
          collection(db, PUBLIC_PROFILES_COLLECTION),
          where('account_status', '==', 'active'),
          limit(200)
        )
      )
    );

    await Promise.all(queryTasks);

    if (!publicReadSucceeded && lastPermError && options?.throwOnError) {
      throw new Error(
        'PERMISSION_DENIED: Firestore đang chặn quyền đọc danh sách tài khoản (`public_profiles`). Hãy kiểm tra và xuất bản Firestore Rules trong Firebase Console.'
      );
    }

    const candidates = Array.from(map.values());
    if (!normTerm) {
      return { users: candidates.slice(0, maxResults), matchedSelf: false };
    }

    const filtered = candidates.filter((item) => {
      const sName = item._searchName || normalizeSearchText(item.name);
      const sUser = item._searchUser || normalizeUsername(item.username, item.id.slice(0, 8));
      const sEmail = item.allowEmailSearch ? item._searchableEmail || '' : '';
      return matchesSearchCandidate(sName, sUser, sEmail, Boolean(item.allowEmailSearch), normTerm);
    });

    filtered.sort((a, b) => {
      const aUser = a._searchUser || '';
      const bUser = b._searchUser || '';
      const aName = a._searchName || '';
      const bName = b._searchName || '';

      const score = (user: string, name: string) => {
        if (user === compactUserQuery || name === normTerm) return 0;
        if (user.startsWith(compactUserQuery) || name.startsWith(normTerm)) return 1;
        return 2;
      };
      return score(aUser, aName) - score(bUser, bName);
    });

    return {
      users: filtered.slice(0, maxResults),
      matchedSelf,
    };
  } catch (error) {
    if (options?.throwOnError) {
      throw error;
    }
    console.warn('[Search Users Warning]:', error);
    return { users: [], matchedSelf: false };
  }
}

/**
 * Searches real registered Firebase accounts exclusively from sanitized `public_profiles`,
 * matching displayName, @username, and (ONLY if opted in via `allowEmailSearch`) email.
 * Never reads private `users/{uid}` documents of other accounts and never returns fake users.
 */
export async function searchRegisteredUsers(
  queryText: string,
  excludeUid: string,
  options?: SearchRegisteredUsersOptions
): Promise<UserProfile[]> {
  const { users } = await searchRegisteredUsersDetailed(queryText, excludeUid, options);
  return users;
}

async function performUpsertUserProfile(
  user: User,
  customData?: Partial<UserProfile>
): Promise<UserProfile> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const activeUid = auth.currentUser?.uid || user.uid;
  if (!activeUid || activeUid !== user.uid) {
    throw new Error('PERMISSION_DENIED_UID_MISMATCH');
  }

  const pending = pendingSignUpProfiles.get(user.uid);
  const mergedCustom: Partial<UserProfile> | undefined = pending
    ? {
        ...customData,
        name: customData?.name || pending.name,
        username: customData?.username || pending.username,
      }
    : customData;

  const docRef = doc(db, USERS_COLLECTION, user.uid);
  const email = user.email || mergedCustom?.email || '';
  const emailLocal = email.split('@')[0] || '';
  const fallbackName = clampName(
    mergedCustom?.name || user.displayName || emailLocal || 'Thành viên Tami Chat'
  );
  const fallbackUsername = normalizeUsername(
    mergedCustom?.username || emailLocal || user.uid.slice(0, 8),
    user.uid.slice(0, 8)
  );

  try {
    const existingSnap = await getDoc(docRef);
    const now = new Date().toLocaleDateString('vi-VN', { month: '2-digit', year: 'numeric' });

    if (existingSnap.exists()) {
      const data = existingSnap.data();
      if (data?.account_status && data.account_status !== 'active') {
        return mapDocToProfile(user.uid, data, true);
      }
      const allowEmailSearch =
        mergedCustom?.allowEmailSearch !== undefined
          ? Boolean(mergedCustom.allowEmailSearch)
          : Boolean(data.allowEmailSearch ?? false);
      const displayName = clampName(
        mergedCustom?.name || data.name || data.displayName || fallbackName
      );
      const username = normalizeUsername(
        mergedCustom?.username || data.username || fallbackUsername,
        fallbackUsername
      );
      const resolvedEmail = email || data.email || '';
      const resolvedAvatar =
        mergedCustom?.avatarUrl !== undefined
          ? mergedCustom.avatarUrl
          : data.avatarUrl || user.photoURL || undefined;
      const resolvedBio =
        mergedCustom?.bio !== undefined
          ? mergedCustom.bio.slice(0, 500)
          : typeof data.bio === 'string'
            ? data.bio.slice(0, 500)
            : '';
      const resolvedLocation =
        mergedCustom?.location !== undefined
          ? mergedCustom.location.slice(0, 100)
          : data.location || 'Việt Nam';

      const { admins, adminUids } = sanitizeBusinessAdmins(
        mergedCustom?.businessAdmins !== undefined ? mergedCustom.businessAdmins : data.businessAdmins
      );

      const updatedProfile: UserProfile = {
        id: user.uid,
        name: displayName,
        displayName,
        username,
        email: resolvedEmail,
        bio: resolvedBio,
        location: resolvedLocation,
        roleLabel: mergedCustom?.roleLabel ?? (data.roleLabel || 'Thành viên'),
        accountKind:
          mergedCustom?.accountKind ??
          (data.accountKind === 'business' || data.verificationType === 'business'
            ? 'business'
            : 'personal'),
        category: mergedCustom?.category ?? (typeof data.category === 'string' ? data.category : ''),
        website: sanitizeProfileHttpUrl(
          mergedCustom?.website !== undefined ? mergedCustom.website : data.website
        ),
        publicContact:
          mergedCustom?.publicContact ??
          (typeof data.publicContact === 'string' ? data.publicContact : ''),
        links: sanitizeProfileLinks(
          mergedCustom?.links !== undefined ? mergedCustom.links : data.links
        ),
        pinnedPostId:
          mergedCustom?.pinnedPostId !== undefined
            ? mergedCustom.pinnedPostId
            : data.pinnedPostId || null,
        featuredJournalId:
          mergedCustom?.featuredJournalId !== undefined
            ? mergedCustom.featuredJournalId
            : data.featuredJournalId || null,
        featuredEventId:
          mergedCustom?.featuredEventId !== undefined
            ? mergedCustom.featuredEventId
            : data.featuredEventId || null,
        featuredLink: sanitizeProfileLinkItem(
          mergedCustom?.featuredLink !== undefined ? mergedCustom.featuredLink : data.featuredLink
        ),
        importantNotice:
          mergedCustom?.importantNotice ??
          (typeof data.importantNotice === 'string' ? data.importantNotice : ''),
        businessAdmins: admins,
        businessAdminUids: adminUids,
        avatarUrl: resolvedAvatar,
        coverUrl:
          mergedCustom?.coverUrl !== undefined
            ? mergedCustom.coverUrl
            : data.coverUrl || undefined,
        avatarStoragePath:
          mergedCustom?.avatarStoragePath !== undefined
            ? mergedCustom.avatarStoragePath
            : data.avatarStoragePath || undefined,
        coverStoragePath:
          mergedCustom?.coverStoragePath !== undefined
            ? mergedCustom.coverStoragePath
            : data.coverStoragePath || undefined,
        verificationStatus: data.verificationStatus || 'unverified',
        verificationType: data.verificationType || undefined,
        verifiedAtMs: typeof data.verifiedAtMs === 'number' ? data.verifiedAtMs : undefined,
        businessLegalName: data.businessLegalName || undefined,
        verificationTokenJti: data.verificationTokenJti || undefined,
        verificationRequestId: data.verificationRequestId || undefined,
        joinedAt: data.joinedAt || now,
        postsCount: data.postsCount ?? 0,
        followersCount: data.followersCount ?? 0,
        followingCount: data.followingCount ?? 0,
        showLastSeen:
          mergedCustom?.presencePrivacy !== undefined
            ? mergedCustom.presencePrivacy !== 'nobody'
            : mergedCustom?.showLastSeen !== undefined
              ? Boolean(mergedCustom.showLastSeen)
              : Boolean(data.showLastSeen ?? true),
        presencePrivacy:
          mergedCustom?.presencePrivacy ||
          (data.presencePrivacy === 'everyone' ||
          data.presencePrivacy === 'followers' ||
          data.presencePrivacy === 'nobody'
            ? data.presencePrivacy
            : data.showLastSeen === false
              ? 'nobody'
              : 'everyone'),
        allowEmailSearch,
        protectProfileMedia:
          mergedCustom?.protectProfileMedia !== undefined
            ? Boolean(mergedCustom.protectProfileMedia)
            : data.protectProfileMedia !== false,
        publicKeyJwk: data.publicKeyJwk || undefined,
      };

      // Only write allowed mutable fields when custom data is provided or profile metadata needs backfill
      const patchPayload: Record<string, any> = {};
      if (updatedProfile.name !== data.name) {
        patchPayload.name = updatedProfile.name;
        patchPayload.displayName = updatedProfile.name;
        patchPayload.searchName = normalizeSearchText(updatedProfile.name);
      }
      if (updatedProfile.username !== data.username) {
        patchPayload.username = updatedProfile.username;
        patchPayload.searchUsername = updatedProfile.username;
      }
      if (updatedProfile.email !== (data.email || '')) {
        patchPayload.email = updatedProfile.email;
      }
      if ((updatedProfile.avatarUrl || null) !== (data.avatarUrl || null)) {
        patchPayload.avatarUrl = updatedProfile.avatarUrl || null;
      }
      if (mergedCustom?.coverUrl !== undefined && (updatedProfile.coverUrl || null) !== (data.coverUrl || null)) {
        patchPayload.coverUrl = updatedProfile.coverUrl || null;
      }
      if (mergedCustom?.bio !== undefined || typeof data.bio !== 'string') {
        patchPayload.bio = updatedProfile.bio;
      }
      if (mergedCustom?.location !== undefined) {
        patchPayload.location = updatedProfile.location;
      }
      if (typeof data.allowEmailSearch !== 'boolean' || mergedCustom?.allowEmailSearch !== undefined) {
        patchPayload.allowEmailSearch = allowEmailSearch;
      }
      if (mergedCustom?.protectProfileMedia !== undefined) {
        patchPayload.protectProfileMedia = Boolean(mergedCustom.protectProfileMedia);
      }
      if (typeof data.showLastSeen !== 'boolean' || mergedCustom?.showLastSeen !== undefined) {
        patchPayload.showLastSeen = updatedProfile.showLastSeen;
      }
      if (!data.presencePrivacy || mergedCustom?.presencePrivacy !== undefined) {
        patchPayload.presencePrivacy = updatedProfile.presencePrivacy;
      }

      for (const existingKey of Object.keys(data)) {
        if (!ALLOWED_USER_DOC_KEYS.has(existingKey)) {
          patchPayload[existingKey] = deleteField();
        }
      }

      if (Object.keys(patchPayload).length > 0) {
        patchPayload.updatedAt = serverTimestamp();
        try {
          await updateDoc(docRef, patchPayload);
        } catch (err: any) {
          if (err?.code === 'permission-denied' && 'protectProfileMedia' in patchPayload) {
            const { protectProfileMedia: _omit, ...fallbackPatch } = patchPayload;
            if (Object.keys(fallbackPatch).length > 1) {
              await updateDoc(docRef, fallbackPatch);
            }
          } else {
            throw err;
          }
        }
      }

      try {
        await syncPublicProfileDoc(updatedProfile);
      } catch (syncErr: any) {
        console.error('[Firestore Public Profile Sync Error]:', syncErr);
        handleFirestoreError(syncErr, OperationType.WRITE, `${PUBLIC_PROFILES_COLLECTION}/${user.uid}`);
      }
      return updatedProfile;
    } else {
      const allowEmailSearch = Boolean(mergedCustom?.allowEmailSearch ?? false);
      const newProfile: UserProfile = {
        id: user.uid,
        name: fallbackName,
        displayName: fallbackName,
        username: fallbackUsername,
        email,
        bio: (mergedCustom?.bio || 'Thành viên mới của Tami Chat.').slice(0, 500),
        location: (mergedCustom?.location || 'Việt Nam').slice(0, 100),
        roleLabel: 'Thành viên',
        avatarUrl: mergedCustom?.avatarUrl || user.photoURL || undefined,
        coverUrl: mergedCustom?.coverUrl || undefined,
        joinedAt: now,
        postsCount: 0,
        followersCount: 0,
        followingCount: 0,
        showLastSeen: mergedCustom?.showLastSeen ?? true,
        presencePrivacy: mergedCustom?.presencePrivacy || 'everyone',
        allowEmailSearch,
        protectProfileMedia: mergedCustom?.protectProfileMedia ?? true,
      };

      const initialDocPayload: Record<string, any> = {
        uid: user.uid,
        name: newProfile.name,
        displayName: newProfile.name,
        username: newProfile.username,
        email: newProfile.email,
        bio: newProfile.bio,
        location: newProfile.location,
        roleLabel: 'Thành viên',
        avatarUrl: newProfile.avatarUrl || null,
        coverUrl: newProfile.coverUrl || null,
        joinedAt: newProfile.joinedAt,
        postsCount: 0,
        followersCount: 0,
        followingCount: 0,
        showLastSeen: Boolean(newProfile.showLastSeen),
        presencePrivacy: newProfile.presencePrivacy || 'everyone',
        allowEmailSearch,
        protectProfileMedia: Boolean(newProfile.protectProfileMedia),
        searchName: normalizeSearchText(newProfile.name),
        searchUsername: newProfile.username,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(docRef, initialDocPayload);
      } catch (err: any) {
        if (err?.code === 'permission-denied') {
          const { protectProfileMedia: _omit, ...fallbackDoc } = initialDocPayload;
          await setDoc(docRef, fallbackDoc);
        } else {
          throw err;
        }
      }

      try {
        await syncPublicProfileDoc(newProfile);
      } catch (syncErr: any) {
        console.error('[Firestore Public Profile Sync Error]:', syncErr);
        handleFirestoreError(syncErr, OperationType.WRITE, `${PUBLIC_PROFILES_COLLECTION}/${user.uid}`);
      }
      return newProfile;
    }
  } catch (error: any) {
    console.error('[Firestore Profile Sync Error]:', error);
    handleFirestoreError(error, OperationType.WRITE, `${USERS_COLLECTION}/${user.uid}`);
  }
}

export async function upsertUserProfile(
  user: User,
  customData?: Partial<UserProfile>
): Promise<UserProfile> {
  const existingTask = inFlightProfileUpserts.get(user.uid);
  if (existingTask) {
    const prevProfile = await existingTask;
    if (!customData) {
      return prevProfile;
    }
  }

  const task = performUpsertUserProfile(user, customData).finally(() => {
    if (inFlightProfileUpserts.get(user.uid) === task) {
      inFlightProfileUpserts.delete(user.uid);
    }
  });
  inFlightProfileUpserts.set(user.uid, task);
  return task;
}

export type MutableProfilePatch = Partial<
  Pick<
    UserProfile,
    | 'name'
    | 'username'
    | 'bio'
    | 'location'
    | 'roleLabel'
    | 'accountKind'
    | 'category'
    | 'website'
    | 'publicContact'
    | 'links'
    | 'pinnedPostId'
    | 'featuredJournalId'
    | 'featuredEventId'
    | 'featuredLink'
    | 'importantNotice'
    | 'businessAdmins'
    | 'businessAdminUids'
    | 'showLastSeen'
    | 'presencePrivacy'
    | 'phone'
    | 'showPhoneTo'
    | 'allowEmailSearch'
    | 'protectProfileMedia'
    | 'avatarUrl'
    | 'coverUrl'
    | 'customBackgroundUrl'
    | 'avatarStoragePath'
    | 'coverStoragePath'
    | 'customBackgroundStoragePath'
  >
>;

export async function updateUserProfile(uid: string, patch: MutableProfilePatch): Promise<void> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const activeUser = auth.currentUser;
  if (!activeUser || activeUser.uid !== uid) {
    throw new Error('PERMISSION_DENIED_UID_MISMATCH');
  }

  const docRef = doc(db, USERS_COLLECTION, activeUser.uid);
  try {
    const existingSnap = await getDoc(docRef);
    if (!existingSnap.exists()) {
      await upsertUserProfile(activeUser, patch);
      return;
    }

    const existingData = existingSnap.data();
    if (existingData?.account_status && existingData.account_status !== 'active') {
      throw new Error('ACCOUNT_NOT_ACTIVE');
    }
    const cleanPatch: Record<string, any> = {
      updatedAt: serverTimestamp(),
    };
    for (const existingKey of Object.keys(existingData)) {
      if (!ALLOWED_USER_DOC_KEYS.has(existingKey)) {
        cleanPatch[existingKey] = deleteField();
      }
    }
    if (patch.name !== undefined) {
      cleanPatch.name = clampName(patch.name);
      cleanPatch.displayName = cleanPatch.name;
      cleanPatch.searchName = normalizeSearchText(cleanPatch.name);
    }
    if (patch.username !== undefined) {
      cleanPatch.username = normalizeUsername(patch.username, activeUser.uid.slice(0, 8));
      cleanPatch.searchUsername = cleanPatch.username;
    }
    if (patch.bio !== undefined) {
      cleanPatch.bio = patch.bio.slice(0, 500);
    }
    if (patch.location !== undefined) {
      cleanPatch.location = patch.location.slice(0, 100);
    }
    if (patch.roleLabel !== undefined) {
      cleanPatch.roleLabel = patch.roleLabel.slice(0, 80);
    }
    if (patch.accountKind !== undefined) {
      cleanPatch.accountKind = patch.accountKind === 'business' ? 'business' : 'personal';
    }
    if (patch.category !== undefined) {
      cleanPatch.category = patch.category.slice(0, 100);
    }
    if (patch.website !== undefined) {
      cleanPatch.website = sanitizeProfileHttpUrl(patch.website) || null;
    }
    if (patch.publicContact !== undefined) {
      cleanPatch.publicContact = patch.publicContact.slice(0, 120);
    }
    if (patch.links !== undefined) {
      cleanPatch.links = sanitizeProfileLinks(patch.links);
    }
    if (patch.pinnedPostId !== undefined) {
      cleanPatch.pinnedPostId = patch.pinnedPostId || null;
    }
    if (patch.featuredJournalId !== undefined) {
      cleanPatch.featuredJournalId = patch.featuredJournalId || null;
    }
    if (patch.featuredEventId !== undefined) {
      cleanPatch.featuredEventId = patch.featuredEventId || null;
    }
    if (patch.featuredLink !== undefined) {
      cleanPatch.featuredLink = sanitizeProfileLinkItem(patch.featuredLink);
    }
    if (patch.importantNotice !== undefined) {
      cleanPatch.importantNotice = patch.importantNotice.slice(0, 320);
    }
    if (patch.businessAdmins !== undefined) {
      const { admins, adminUids } = sanitizeBusinessAdmins(patch.businessAdmins);
      cleanPatch.businessAdmins = admins;
      cleanPatch.businessAdminUids = adminUids;
    }
    if (patch.presencePrivacy !== undefined) {
      cleanPatch.presencePrivacy = patch.presencePrivacy;
      cleanPatch.showLastSeen = patch.presencePrivacy !== 'nobody';
    } else if (patch.showLastSeen !== undefined) {
      cleanPatch.showLastSeen = Boolean(patch.showLastSeen);
      cleanPatch.presencePrivacy = patch.showLastSeen ? 'everyone' : 'nobody';
    }
    if (patch.allowEmailSearch !== undefined) {
      cleanPatch.allowEmailSearch = Boolean(patch.allowEmailSearch);
    }
    if (patch.protectProfileMedia !== undefined) {
      cleanPatch.protectProfileMedia = Boolean(patch.protectProfileMedia);
    }
    if (patch.phone !== undefined) {
      cleanPatch.phone = patch.phone ? patch.phone.trim().slice(0, 30) : null;
    }
    if (patch.showPhoneTo !== undefined) {
      cleanPatch.showPhoneTo = patch.showPhoneTo;
    }
    if (patch.avatarUrl !== undefined) {
      cleanPatch.avatarUrl = patch.avatarUrl || null;
    }
    if (patch.coverUrl !== undefined) {
      cleanPatch.coverUrl = patch.coverUrl || null;
    }
    if (patch.customBackgroundUrl !== undefined) {
      cleanPatch.customBackgroundUrl = patch.customBackgroundUrl || null;
    }
    if (patch.avatarStoragePath !== undefined) {
      cleanPatch.avatarStoragePath = patch.avatarStoragePath || null;
    }
    if (patch.coverStoragePath !== undefined) {
      cleanPatch.coverStoragePath = patch.coverStoragePath || null;
    }
    if (patch.customBackgroundStoragePath !== undefined) {
      cleanPatch.customBackgroundStoragePath = patch.customBackgroundStoragePath || null;
    }

    try {
      await updateDoc(docRef, cleanPatch);
    } catch (err: any) {
      if (err?.code === 'permission-denied' && 'protectProfileMedia' in cleanPatch) {
        const { protectProfileMedia: _omit, ...fallbackPatch } = cleanPatch;
        if (Object.keys(fallbackPatch).length > 1) {
          await updateDoc(docRef, fallbackPatch);
        }
      } else {
        throw err;
      }
    }

    const freshSnap = await getDoc(docRef);
    if (freshSnap.exists()) {
      const fullProfile = mapDocToProfile(activeUser.uid, freshSnap.data(), true);
      try {
        await syncPublicProfileDoc(fullProfile);
      } catch (syncErr: any) {
        console.error('[Firestore Public Profile Sync Error]:', syncErr);
        handleFirestoreError(syncErr, OperationType.UPDATE, `${PUBLIC_PROFILES_COLLECTION}/${activeUser.uid}`);
      }
    }

    if (cleanPatch.name || patch.avatarUrl) {
      try {
        await updateAuthProfile(activeUser, {
          ...(cleanPatch.name ? { displayName: cleanPatch.name } : {}),
          ...(patch.avatarUrl ? { photoURL: patch.avatarUrl } : {}),
        });
      } catch {
        // Non-fatal
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${USERS_COLLECTION}/${activeUser.uid}`);
  }
}

export async function changeUserPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const activeUser = auth.currentUser;
  if (!activeUser || !activeUser.email) {
    throw new Error('NO_EMAIL_SESSION');
  }
  const credential = EmailAuthProvider.credential(activeUser.email, currentPassword);
  await reauthenticateWithCredential(activeUser, credential);
  await updatePassword(activeUser, newPassword);
}

export function getCurrentAuthProviderIds(): string[] {
  const user = auth.currentUser;
  if (!user || !user.providerData) return [];
  return user.providerData.map((p) => p.providerId).filter(Boolean);
}

export async function reauthenticateCurrentUser(params?: { password?: string }): Promise<void> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const user = auth.currentUser;
  if (!user) {
    throw new Error('NO_USER_SESSION');
  }
  if (params?.password && user.email) {
    const cred = EmailAuthProvider.credential(user.email, params.password);
    await reauthenticateWithCredential(user, cred);
    return;
  }
  const providerId = user.providerData?.[0]?.providerId;
  if (providerId === 'google.com') {
    const provider = new GoogleAuthProvider();
    await reauthenticateWithPopup(user, provider);
    return;
  }
  if (providerId === 'github.com') {
    const provider = new GithubAuthProvider();
    await reauthenticateWithPopup(user, provider);
    return;
  }
  if (user.email && params?.password) {
    const cred = EmailAuthProvider.credential(user.email, params.password);
    await reauthenticateWithCredential(user, cred);
    return;
  }
  throw new Error('REAUTH_METHOD_NOT_SUPPORTED');
}

