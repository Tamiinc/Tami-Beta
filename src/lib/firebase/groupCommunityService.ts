import {
  collection,
  onSnapshot,
  orderBy,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from './config';
import { getTwoFactorAuthHeaders } from './twoFactorService';
import type {
  ChatConversation,
  ChatMediaType,
  CommunityAnnouncement,
  CommunityGroup,
  CommunityRole,
  ContentReport,
  GroupAuditLogEntry,
  GroupJoinRequest,
  GroupPermissions,
  GroupRole,
  LanguageCode,
} from '@/src/types/tami';

export const DEFAULT_GROUP_PERMISSIONS: GroupPermissions = {
  sendMode: 'all',
  allowImages: true,
  allowVideos: true,
  allowFiles: true,
  allowLinks: true,
  allowVoice: true,
  allowStickers: true,
  allowPolls: true,
  allowPin: false,
  allowDelete: false,
  allowMentionEveryone: true,
  allowCallRoles: 'all',
};

const GROUP_ROLE_RANK: Record<GroupRole, number> = {
  owner: 5,
  leader: 4,
  deputy: 3,
  admin: 2,
  member: 1,
};

export function getClientGroupRole(
  conv: Partial<ChatConversation> | null | undefined,
  uid?: string | null
): GroupRole {
  if (!conv || !uid) return 'member';
  if (conv.ownerId === uid) return 'owner';
  const r = conv.roles?.[uid];
  if (r === 'owner' || r === 'leader' || r === 'deputy' || r === 'admin' || r === 'member') {
    return r;
  }
  return 'member';
}

export function getGroupRoleRank(role: GroupRole): number {
  return GROUP_ROLE_RANK[role] || 1;
}

export function isClientGroupAdmin(
  conv: Partial<ChatConversation> | null | undefined,
  uid?: string | null
): boolean {
  const role = getClientGroupRole(conv, uid);
  return role === 'owner' || role === 'leader' || role === 'deputy' || role === 'admin';
}

export function getClientCommunityRole(
  comm: Partial<CommunityGroup> | null | undefined,
  uid?: string | null
): CommunityRole {
  if (!comm || !uid) return 'member';
  if (comm.ownerId === uid) return 'community_leader';
  const r = comm.roles?.[uid];
  if (r === 'community_leader' || r === 'community_deputy' || r === 'community_admin' || r === 'member') {
    return r;
  }
  return 'member';
}

export function isClientCommunityManager(
  comm: Partial<CommunityGroup> | null | undefined,
  uid?: string | null
): boolean {
  const role = getClientCommunityRole(comm, uid);
  return role === 'community_leader' || role === 'community_deputy' || role === 'community_admin';
}

export function formatGroupRoleLabel(role: GroupRole, language: 'vi' | 'en' = 'vi'): string {
  switch (role) {
    case 'owner':
      return language === 'vi' ? 'Chủ nhóm' : 'Group Owner';
    case 'leader':
      return language === 'vi' ? 'Trưởng nhóm' : 'Team Leader';
    case 'deputy':
      return language === 'vi' ? 'Phó nhóm' : 'Deputy';
    case 'admin':
      return language === 'vi' ? 'Quản trị viên' : 'Admin';
    case 'member':
    default:
      return language === 'vi' ? 'Thành viên' : 'Member';
  }
}

export function formatCommunityRoleLabel(
  role: CommunityRole,
  language: LanguageCode = 'vi'
): string {
  switch (role) {
    case 'community_leader':
      return language === 'vi' ? 'Trưởng cộng đồng' : 'Community Leader';
    case 'community_deputy':
      return language === 'vi' ? 'Phó cộng đồng' : 'Community Deputy';
    case 'community_admin':
      return language === 'vi' ? 'Quản trị viên cộng đồng' : 'Community Admin';
    case 'member':
    default:
      return language === 'vi' ? 'Thành viên cộng đồng' : 'Community Member';
  }
}

export function isUserMutedInGroup(
  conv: Partial<ChatConversation> | null | undefined,
  uid?: string | null
): boolean {
  if (!conv || !uid) return false;
  const record = conv.mutedUsers?.[uid];
  if (!record) return false;
  if (record.mutedUntilMs === null || record.mutedUntilMs === undefined) return true;
  return record.mutedUntilMs > Date.now();
}

export function canUserSendMessageInGroup(
  conv: Partial<ChatConversation> | null | undefined,
  uid?: string | null,
  options?: { mediaType?: ChatMediaType; hasLink?: boolean; isPoll?: boolean }
): { allowed: boolean; reason?: string } {
  if (!conv || !uid) return { allowed: true };
  if (!conv.isGroup) return { allowed: true };

  if (conv.bannedUsers?.includes(uid)) {
    return { allowed: false, reason: 'Tài khoản của bạn đã bị cấm khỏi nhóm này.' };
  }
  if (conv.participantIds && !conv.participantIds.includes(uid)) {
    return { allowed: false, reason: 'Bạn không còn là thành viên của nhóm này.' };
  }
  if (isUserMutedInGroup(conv, uid)) {
    return { allowed: false, reason: 'Bạn đang bị tạm tắt quyền gửi tin nhắn trong nhóm.' };
  }

  const isAdmin = isClientGroupAdmin(conv, uid);
  if (isAdmin) return { allowed: true };

  const perms = { ...DEFAULT_GROUP_PERMISSIONS, ...(conv.permissions || {}) };
  if (perms.sendMode === 'admins_only') {
    return {
      allowed: false,
      reason: 'Nhóm đang bật chế độ chỉ Trưởng/Phó nhóm & Quản trị viên được gửi tin nhắn.',
    };
  }

  if (perms.sendMode === 'custom') {
    if (options?.mediaType === 'image' && !perms.allowImages) {
      return { allowed: false, reason: 'Nhóm đã tắt quyền gửi hình ảnh với thành viên.' };
    }
    if (options?.mediaType === 'video' && !perms.allowVideos) {
      return { allowed: false, reason: 'Nhóm đã tắt quyền gửi video với thành viên.' };
    }
    if (options?.mediaType === 'file' && !perms.allowFiles) {
      return { allowed: false, reason: 'Nhóm đã tắt quyền gửi tệp với thành viên.' };
    }
    if (options?.mediaType === 'audio' && !perms.allowVoice) {
      return { allowed: false, reason: 'Nhóm đã tắt quyền gửi tin nhắn thoại.' };
    }
    if (options?.mediaType === 'sticker' && !perms.allowStickers) {
      return { allowed: false, reason: 'Nhóm đã tắt quyền gửi nhãn dán.' };
    }
    if (options?.isPoll && !perms.allowPolls) {
      return { allowed: false, reason: 'Nhóm đã tắt quyền tạo bình chọn với thành viên.' };
    }
    if (options?.hasLink && !perms.allowLinks) {
      return { allowed: false, reason: 'Nhóm đã tắt quyền gửi liên kết với thành viên.' };
    }
  }

  return { allowed: true };
}

/**
 * Authenticated wrapper around `/api/groups` (backed by Vercel Function & Express server).
 */
export async function callGroupsApi<T = any>(
  method: 'GET' | 'POST',
  payloadOrQuery: Record<string, any>
): Promise<T> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập tài khoản để thực hiện thao tác này.');
  }
  const idToken = await user.getIdToken();

  let url = '/api/groups';
  const init: RequestInit = {
    method,
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
      ...getTwoFactorAuthHeaders(user.uid),
    },
  };

  if (method === 'GET') {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(payloadOrQuery)) {
      if (v !== undefined && v !== null) params.set(k, String(v));
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  } else {
    init.body = JSON.stringify(payloadOrQuery);
  }

  const res = await fetch(url, init);
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok || !data?.ok) {
    const errMsg =
      data?.message ||
      data?.error ||
      `Yêu cầu thất bại (HTTP ${res.status}).`;
    throw new Error(errMsg);
  }
  return data as T;
}

export function subscribeCommunities(
  currentUid: string | null | undefined,
  onData: (communities: CommunityGroup[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'communities'),
    (snap) => {
      const items: CommunityGroup[] = snap.docs
        .map((d) => {
          const data = d.data();
          const memberIds: string[] = Array.isArray(data.memberIds) ? data.memberIds : [];
          return {
            id: d.id,
            name: String(data.name || 'Cộng đồng Tami'),
            slug: String(data.slug || d.id),
            category: (['design', 'tech', 'lifestyle', 'music'].includes(data.category)
              ? data.category
              : 'tech') as CommunityGroup['category'],
            descriptionVi: String(data.descriptionVi || ''),
            descriptionEn: String(data.descriptionEn || data.descriptionVi || ''),
            membersCount:
              typeof data.membersCount === 'number' ? data.membersCount : memberIds.length,
            activeTopicsCount: Number(data.activeTopicsCount || 0),
            coverUrl: data.coverUrl || undefined,
            isJoined: Boolean(currentUid && memberIds.includes(currentUid)),
            ownerId: data.ownerId || undefined,
            roles: data.roles || undefined,
            memberIds,
            pendingMemberIds: Array.isArray(data.pendingMemberIds) ? data.pendingMemberIds : [],
            memberDetails: data.memberDetails || undefined,
            requireApproval: Boolean(data.requireApproval),
            rules: typeof data.rules === 'string' ? data.rules : '',
            subGroupIds: Array.isArray(data.subGroupIds) ? data.subGroupIds : [],
            createdAtMs: data.createdAtMs || undefined,
            updatedAtMs: data.updatedAtMs || undefined,
          };
        })
        .sort((a, b) => (b.membersCount || 0) - (a.membersCount || 0));
      onData(items);
    },
    () => {
      // Non-fatal fallback
    }
  );
}

export function subscribeCommunityAnnouncements(
  communityId: string,
  onData: (items: CommunityAnnouncement[]) => void
): Unsubscribe {
  if (!communityId || communityId.startsWith('comm-')) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'communities', communityId, 'announcements'),
    orderBy('createdAtMs', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            communityId: String(data.communityId || communityId),
            authorId: String(data.authorId || ''),
            authorName: String(data.authorName || 'Thành viên'),
            authorRole: (data.authorRole || 'community_leader') as CommunityRole,
            title: String(data.title || ''),
            content: String(data.content || ''),
            pinned: Boolean(data.pinned),
            createdAtMs: Number(data.createdAtMs || 0),
          };
        })
      );
    },
    () => onData([])
  );
}

export function subscribeGroupJoinRequests(
  conversationId: string,
  onData: (items: GroupJoinRequest[]) => void
): Unsubscribe {
  if (!conversationId || conversationId.startsWith('conv-')) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'conversations', conversationId, 'join_requests'),
    where('status', '==', 'pending')
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
      );
    },
    () => onData([])
  );
}

export function subscribeCommunityJoinRequests(
  communityId: string,
  onData: (items: GroupJoinRequest[]) => void
): Unsubscribe {
  if (!communityId || communityId.startsWith('comm-')) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'communities', communityId, 'join_requests'),
    where('status', '==', 'pending')
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
      );
    },
    () => onData([])
  );
}

export function subscribeGroupAuditLogs(
  conversationId: string,
  onData: (items: GroupAuditLogEntry[]) => void
): Unsubscribe {
  if (!conversationId || conversationId.startsWith('conv-')) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'conversations', conversationId, 'audit_logs'),
    orderBy('createdAtMs', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.slice(0, 50).map((d) => ({ id: d.id, ...(d.data() as any) })));
    },
    () => onData([])
  );
}

export function subscribeCommunityAuditLogs(
  communityId: string,
  onData: (items: GroupAuditLogEntry[]) => void
): Unsubscribe {
  if (!communityId || communityId.startsWith('comm-')) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'communities', communityId, 'audit_logs'),
    orderBy('createdAtMs', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.slice(0, 50).map((d) => ({ id: d.id, ...(d.data() as any) })));
    },
    () => onData([])
  );
}

export function subscribeGroupReports(
  conversationId: string,
  onData: (items: ContentReport[]) => void
): Unsubscribe {
  if (!conversationId || conversationId.startsWith('conv-')) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'conversations', conversationId, 'reports'),
    orderBy('createdAtMs', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
    },
    () => onData([])
  );
}
