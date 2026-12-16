import { auth } from './config';
import { getTwoFactorAuthHeaders } from './twoFactorService';
import type { ProfileEventItem } from '@/src/types/tami';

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
    throw new Error('Vui lòng đăng nhập để thực hiện thao tác sự kiện.');
  }
  return await user.getIdToken();
}

export async function fetchProfileEvents(authorId: string): Promise<ProfileEventItem[]> {
  if (!authorId || authorId.startsWith('user-')) return [];
  const token = await getOptionalToken();
  const res = await fetch(`/api/events?authorId=${encodeURIComponent(authorId)}`, {
    method: 'GET',
    headers: token
      ? { Authorization: `Bearer ${token}`, ...getTwoFactorAuthHeaders(auth.currentUser?.uid) }
      : {},
    cache: 'no-store',
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(json.message || `Không thể tải sự kiện (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as { events?: ProfileEventItem[] };
  return Array.isArray(json.events) ? json.events : [];
}

export async function createProfileEvent(params: {
  authorId?: string;
  title: string;
  description: string;
  startAtMs: number;
  endAtMs?: number | null;
  location?: string;
  onlineUrl?: string;
  coverUrl?: string;
  visibility: 'public' | 'followers';
  isFeatured?: boolean;
}): Promise<ProfileEventItem> {
  const token = await requireToken();
  const res = await fetch('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify(params),
  });
  const json = (await res.json().catch(() => ({}))) as {
    event?: ProfileEventItem;
    message?: string;
  };
  if (!res.ok || !json.event) {
    throw new Error(json.message || `Không thể tạo sự kiện (HTTP ${res.status}).`);
  }
  return json.event;
}

export async function updateProfileEvent(params: {
  eventId: string;
  title?: string;
  description?: string;
  startAtMs?: number;
  endAtMs?: number | null;
  location?: string | null;
  onlineUrl?: string | null;
  coverUrl?: string | null;
  visibility?: 'public' | 'followers';
  isFeatured?: boolean;
  status?: 'active' | 'cancelled';
}): Promise<ProfileEventItem> {
  const token = await requireToken();
  const res = await fetch('/api/events', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify(params),
  });
  const json = (await res.json().catch(() => ({}))) as {
    event?: ProfileEventItem;
    message?: string;
  };
  if (!res.ok || !json.event) {
    throw new Error(json.message || `Không thể cập nhật sự kiện (HTTP ${res.status}).`);
  }
  return json.event;
}

export async function rsvpProfileEvent(
  eventId: string,
  rsvpStatus: 'going' | 'interested' | 'none'
): Promise<ProfileEventItem> {
  const token = await requireToken();
  const res = await fetch('/api/events', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
    body: JSON.stringify({
      action: 'rsvp',
      eventId,
      rsvpStatus,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    event?: ProfileEventItem;
    message?: string;
  };
  if (!res.ok || !json.event) {
    throw new Error(json.message || `Không thể cập nhật trạng thái tham gia (HTTP ${res.status}).`);
  }
  return json.event;
}

export async function deleteProfileEvent(eventId: string): Promise<void> {
  const token = await requireToken();
  const res = await fetch(`/api/events?eventId=${encodeURIComponent(eventId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
    },
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(json.message || `Không thể xóa sự kiện (HTTP ${res.status}).`);
  }
}
