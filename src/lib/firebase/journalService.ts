import { auth } from './config';
import { getTwoFactorAuthHeaders } from './twoFactorService';
import type {
  JournalItem,
  JournalStatus,
  JournalVisibility,
  PostMediaItem,
} from '@/src/types/tami';

export interface JournalDraftData {
  content: string;
  visibility: JournalVisibility;
  allowedViewerIds: string[];
  expiresConsent: boolean;
  expiresInHours: number;
  notifyAudience: boolean;
  mediaAssets: PostMediaItem[];
  updatedAtMs: number;
}

const JOURNAL_DRAFT_PREFIX = 'tami_journal_draft_';
const POST_DRAFT_PREFIX = 'tami_post_draft_';

async function getOptionalToken(): Promise<string | null> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return null;
  return await user.getIdToken().catch(() => null);
}

async function requireToken(): Promise<string> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập để thực hiện thao tác nhật ký.');
  }
  return await user.getIdToken();
}

function normalizeJournalRecord(raw: any): JournalItem {
  const createdAtMs = Number(raw.createdAtMs || Date.now());
  const updatedAtMs = Number(raw.updatedAtMs || createdAtMs);
  return {
    id: String(raw.journal_id || raw.id || ''),
    journal_id: String(raw.journal_id || raw.id || ''),
    author_id: String(raw.author_id || ''),
    authorName: String(raw.authorName || 'Thành viên Tami Chat'),
    authorUsername: String(raw.authorUsername || 'member'),
    authorAvatar: typeof raw.authorAvatar === 'string' ? raw.authorAvatar : undefined,
    postedByUid: typeof raw.postedByUid === 'string' ? raw.postedByUid : undefined,
    postedByName: typeof raw.postedByName === 'string' ? raw.postedByName : undefined,
    content: typeof raw.content === 'string' ? raw.content : '',
    media_assets: Array.isArray(raw.media_assets) ? raw.media_assets : [],
    visibility: (raw.visibility || 'public') as JournalVisibility,
    allowed_viewer_ids: Array.isArray(raw.allowed_viewer_ids) ? raw.allowed_viewer_ids : [],
    created_at: String(raw.created_at || new Date(createdAtMs).toISOString()),
    updated_at: String(raw.updated_at || new Date(updatedAtMs).toISOString()),
    expires_at: typeof raw.expires_at === 'string' ? raw.expires_at : null,
    createdAtMs,
    updatedAtMs,
    expiresAtMs: typeof raw.expiresAtMs === 'number' ? raw.expiresAtMs : null,
    status: (raw.status || 'active') as JournalStatus,
    is_featured: Boolean(raw.is_featured),
    notify_audience: Boolean(raw.notify_audience),
  };
}

export async function fetchProfileJournals(
  authorId: string,
  options?: { includeArchived?: boolean }
): Promise<JournalItem[]> {
  if (!authorId || authorId.startsWith('user-')) return [];
  const token = await getOptionalToken();
  const qs = new URLSearchParams({ authorId });
  if (options?.includeArchived) qs.set('includeArchived', '1');
  const res = await fetch(`/api/journals?${qs.toString()}`, {
    method: 'GET',
    headers: token
      ? { Authorization: `Bearer ${token}`, ...getTwoFactorAuthHeaders(auth.currentUser?.uid) }
      : {},
    cache: 'no-store',
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(err.message || `Không thể tải nhật ký (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as { journals?: any[] };
  return (json.journals || []).map(normalizeJournalRecord);
}

export async function createJournalEntry(params: {
  authorId?: string;
  content: string;
  mediaAssets: PostMediaItem[];
  visibility: JournalVisibility;
  allowedViewerIds?: string[];
  expiresConsent?: boolean;
  expiresInHours?: number;
  isFeatured?: boolean;
  notifyAudience?: boolean;
}): Promise<JournalItem> {
  const token = await requireToken();
  const res = await fetch('/api/journals', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify({
      authorId: params.authorId,
      content: params.content,
      media_assets: params.mediaAssets,
      visibility: params.visibility,
      allowed_viewer_ids: params.allowedViewerIds || [],
      expiresConsent: Boolean(params.expiresConsent),
      expiresInHours: params.expiresConsent ? params.expiresInHours : null,
      is_featured: Boolean(params.isFeatured),
      notify_audience: Boolean(params.notifyAudience),
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { journal?: any; message?: string };
  if (!res.ok || !json.journal) {
    throw new Error(json.message || `Không thể đăng nhật ký (HTTP ${res.status}).`);
  }
  return normalizeJournalRecord(json.journal);
}

export async function updateJournalEntry(params: {
  journalId: string;
  content?: string;
  mediaAssets?: PostMediaItem[];
  visibility?: JournalVisibility;
  allowedViewerIds?: string[];
  status?: JournalStatus;
  isFeatured?: boolean;
  expiresConsent?: boolean;
  expiresInHours?: number;
  clearExpiry?: boolean;
}): Promise<JournalItem> {
  const token = await requireToken();
  const res = await fetch('/api/journals', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify({
      journal_id: params.journalId,
      ...(params.content !== undefined ? { content: params.content } : {}),
      ...(params.mediaAssets !== undefined ? { media_assets: params.mediaAssets } : {}),
      ...(params.visibility !== undefined ? { visibility: params.visibility } : {}),
      ...(params.allowedViewerIds !== undefined
        ? { allowed_viewer_ids: params.allowedViewerIds }
        : {}),
      ...(params.status !== undefined ? { status: params.status } : {}),
      ...(params.isFeatured !== undefined ? { is_featured: params.isFeatured } : {}),
      ...(params.expiresConsent !== undefined
        ? { expiresConsent: params.expiresConsent, expiresInHours: params.expiresInHours }
        : {}),
      ...(params.clearExpiry !== undefined ? { clearExpiry: params.clearExpiry } : {}),
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { journal?: any; message?: string };
  if (!res.ok || !json.journal) {
    throw new Error(json.message || `Không thể cập nhật nhật ký (HTTP ${res.status}).`);
  }
  return normalizeJournalRecord(json.journal);
}

export async function deleteJournalEntry(journalId: string): Promise<void> {
  const token = await requireToken();
  const res = await fetch(`/api/journals?journalId=${encodeURIComponent(journalId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(json.message || `Không thể xóa nhật ký (HTTP ${res.status}).`);
  }
}

export function saveJournalDraft(uid: string, draft: JournalDraftData): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${JOURNAL_DRAFT_PREFIX}${uid}`, JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadJournalDraft(uid: string): JournalDraftData | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${JOURNAL_DRAFT_PREFIX}${uid}`);
    if (!raw) return null;
    return JSON.parse(raw) as JournalDraftData;
  } catch {
    return null;
  }
}

export function clearJournalDraft(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${JOURNAL_DRAFT_PREFIX}${uid}`);
  } catch {
    // Ignore
  }
}

export interface PostDraftData {
  content: string;
  privacy: 'public' | 'followers' | 'private';
  media: PostMediaItem[];
  updatedAtMs: number;
}

export function savePostDraft(uid: string, draft: PostDraftData): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${POST_DRAFT_PREFIX}${uid}`, JSON.stringify(draft));
  } catch {
    // Ignore
  }
}

export function loadPostDraft(uid: string): PostDraftData | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${POST_DRAFT_PREFIX}${uid}`);
    if (!raw) return null;
    return JSON.parse(raw) as PostDraftData;
  } catch {
    return null;
  }
}

export function clearPostDraft(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${POST_DRAFT_PREFIX}${uid}`);
  } catch {
    // Ignore
  }
}
