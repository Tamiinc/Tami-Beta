import {
  assertActiveAccountServer,
  createJsonResponse,
  createRequestId,
  firestoreCreateDoc,
  firestoreGetDoc,
  firestoreRunQuery,
  firestoreSetDoc,
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
} from './firebaseServer.js';
import crypto from 'crypto';

export type ServerGroupRole = 'owner' | 'deputy' | 'admin' | 'member';
export type ServerCommunityRole = 'community_leader' | 'community_deputy' | 'member';

export const DEFAULT_GROUP_PERMISSIONS = {
  sendMode: 'all' as 'all' | 'admins_only' | 'custom',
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
  allowCallRoles: 'all' as 'all' | 'admins_only',
};

interface RateBucket {
  timestamps: number[];
}

const rateMap = new Map<string, RateBucket>();

function checkRateLimit(uid: string, actionGroup: string, maxRequests: number, windowMs: number): boolean {
  const key = `${uid}:${actionGroup}`;
  const now = Date.now();
  const bucket = rateMap.get(key) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);
  if (bucket.timestamps.length >= maxRequests) {
    rateMap.set(key, bucket);
    return false;
  }
  bucket.timestamps.push(now);
  rateMap.set(key, bucket);
  return true;
}

export function getGroupRole(convData: Record<string, any> | null, uid: string): ServerGroupRole {
  if (!convData) return 'member';
  if (convData.ownerId === uid) return 'owner';
  const r = convData.roles && typeof convData.roles === 'object' ? convData.roles[uid] : undefined;
  if (r === 'owner' || r === 'deputy' || r === 'admin' || r === 'member') {
    return r;
  }
  return 'member';
}

export function isGroupAdminRole(role: ServerGroupRole): boolean {
  return role === 'owner' || role === 'deputy' || role === 'admin';
}

function getRoleRank(role: ServerGroupRole): number {
  switch (role) {
    case 'owner':
      return 4;
    case 'deputy':
      return 3;
    case 'admin':
      return 2;
    case 'member':
    default:
      return 1;
  }
}

export function getCommunityRole(commData: Record<string, any> | null, uid: string): ServerCommunityRole {
  if (!commData) return 'member';
  if (commData.ownerId === uid) return 'community_leader';
  const r = commData.roles && typeof commData.roles === 'object' ? commData.roles[uid] : undefined;
  if (r === 'community_leader' || r === 'community_deputy' || r === 'member') {
    return r;
  }
  return 'member';
}

export function isCommunityManagerRole(role: ServerCommunityRole): boolean {
  return role === 'community_leader' || role === 'community_deputy';
}

function generateInviteCode(): string {
  return crypto.randomBytes(5).toString('hex').toUpperCase();
}

function formatNowTime(): string {
  return new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

async function writeAuditLog(
  targetType: 'group' | 'community',
  targetId: string,
  entry: {
    actorUid: string;
    actorName?: string;
    actorRole: string;
    action: string;
    targetUid?: string | null;
    targetName?: string | null;
    details?: string;
    outcome: 'success' | 'denied';
  },
  bearerToken: string | null
): Promise<void> {
  const collectionPath =
    targetType === 'group'
      ? `conversations/${targetId}/audit_logs`
      : `communities/${targetId}/audit_logs`;
  try {
    await firestoreCreateDoc(
      collectionPath,
      {
        targetId,
        targetType,
        actorUid: entry.actorUid,
        actorName: entry.actorName || '',
        actorRole: entry.actorRole,
        action: entry.action,
        targetUid: entry.targetUid || null,
        targetName: entry.targetName || null,
        details: entry.details || '',
        outcome: entry.outcome,
        createdAtMs: Date.now(),
      },
      bearerToken
    );
  } catch (err) {
    logServerError('AUDIT_LOG_WRITE_WARN', err, { targetType, targetId, action: entry.action });
  }
}

function sanitizePermissions(input: any, existing?: any) {
  const base = { ...DEFAULT_GROUP_PERMISSIONS, ...(existing || {}) };
  if (!input || typeof input !== 'object') return base;
  return {
    sendMode:
      input.sendMode === 'all' || input.sendMode === 'admins_only' || input.sendMode === 'custom'
        ? input.sendMode
        : base.sendMode,
    allowImages: typeof input.allowImages === 'boolean' ? input.allowImages : base.allowImages,
    allowVideos: typeof input.allowVideos === 'boolean' ? input.allowVideos : base.allowVideos,
    allowFiles: typeof input.allowFiles === 'boolean' ? input.allowFiles : base.allowFiles,
    allowLinks: typeof input.allowLinks === 'boolean' ? input.allowLinks : base.allowLinks,
    allowVoice: typeof input.allowVoice === 'boolean' ? input.allowVoice : base.allowVoice,
    allowStickers: typeof input.allowStickers === 'boolean' ? input.allowStickers : base.allowStickers,
    allowPolls: typeof input.allowPolls === 'boolean' ? input.allowPolls : base.allowPolls,
    allowPin: typeof input.allowPin === 'boolean' ? input.allowPin : base.allowPin,
    allowDelete: typeof input.allowDelete === 'boolean' ? input.allowDelete : base.allowDelete,
    allowMentionEveryone:
      typeof input.allowMentionEveryone === 'boolean'
        ? input.allowMentionEveryone
        : base.allowMentionEveryone,
    allowCallRoles:
      input.allowCallRoles === 'all' || input.allowCallRoles === 'admins_only'
        ? input.allowCallRoles
        : base.allowCallRoles,
  };
}

export async function handleGroupsRequest(req: {
  httpMethod: string;
  headers: Record<string, string | string[] | undefined>;
  body: string | null;
  query?: Record<string, string | string[] | undefined>;
}) {
  const requestId = createRequestId();
  try {
    const method = (req.httpMethod || 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      return createJsonResponse(200, { ok: true, requestId });
    }
    if (method !== 'GET' && method !== 'POST') {
      return createJsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED', requestId });
    }

    const { user, idToken } = await requireAuthenticatedCaller(req.headers);
    const bearerToken = await resolveFirestoreBearerToken(idToken);
    await assertActiveAccountServer(user.uid, bearerToken, user);

    if (!checkRateLimit(user.uid, 'groups_api', 60, 60_000)) {
      return createJsonResponse(429, {
        ok: false,
        error: 'RATE_LIMITED',
        message: 'Thao tác quá nhanh. Vui lòng thử lại sau ít giây.',
        requestId,
      });
    }

    if (method === 'GET') {
      const entity = String(req.query?.entity || 'community');
      const action = String(req.query?.action || 'list');
      const targetId = String(req.query?.targetId || '').trim();
      const limitCount = Math.min(50, Math.max(5, Number(req.query?.limit || 20)));
      const search = String(req.query?.search || '').trim().toLowerCase();
      const page = Math.max(0, Number(req.query?.page || 0));

      if (entity === 'group' && action === 'list_members' && targetId) {
        const snap = await firestoreGetDoc(`conversations/${targetId}`, bearerToken);
        if (!snap.exists || !snap.data) {
          return createJsonResponse(404, { ok: false, error: 'GROUP_NOT_FOUND', requestId });
        }
        const ids: string[] = Array.isArray(snap.data.participantIds) ? snap.data.participantIds : [];
        if (!ids.includes(user.uid)) {
          return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_NOT_MEMBER', requestId });
        }
        const details: Record<string, any> = snap.data.participantDetails || {};
        const roles: Record<string, ServerGroupRole> = snap.data.roles || {};
        const muted: Record<string, any> = snap.data.mutedUsers || {};

        let members = ids.map((uid) => ({
          uid,
          name: details[uid]?.name || 'Thành viên',
          username: details[uid]?.username || uid.slice(0, 8),
          avatarUrl: details[uid]?.avatarUrl || null,
          role: snap.data!.ownerId === uid ? 'owner' : roles[uid] || 'member',
          muted: muted[uid] || null,
        }));

        if (search) {
          members = members.filter(
            (m) =>
              m.name.toLowerCase().includes(search) ||
              m.username.toLowerCase().includes(search)
          );
        }

        members.sort((a, b) => getRoleRank(b.role as ServerGroupRole) - getRoleRank(a.role as ServerGroupRole));
        const total = members.length;
        const slice = members.slice(page * limitCount, (page + 1) * limitCount);
        return createJsonResponse(200, {
          ok: true,
          members: slice,
          total,
          hasMore: (page + 1) * limitCount < total,
          requestId,
        });
      }

      if (action === 'list_audit_logs' && targetId) {
        const parentCollection = entity === 'community' ? 'communities' : 'conversations';
        const snap = await firestoreGetDoc(`${parentCollection}/${targetId}`, bearerToken);
        if (!snap.exists || !snap.data) {
          return createJsonResponse(404, { ok: false, error: 'TARGET_NOT_FOUND', requestId });
        }
        if (entity === 'group') {
          const ids: string[] = Array.isArray(snap.data.participantIds) ? snap.data.participantIds : [];
          if (!ids.includes(user.uid)) {
            return createJsonResponse(403, { ok: false, error: 'FORBIDDEN', requestId });
          }
        }
        const rows = await firestoreRunQuery(
          {
            from: [{ collectionId: 'audit_logs' }],
            orderBy: [{ field: { fieldPath: 'createdAtMs' }, direction: 'DESCENDING' }],
            limit: limitCount,
          },
          bearerToken,
          `${parentCollection}/${targetId}`
        );
        return createJsonResponse(200, {
          ok: true,
          logs: rows.map((r) => ({ id: r.id, ...r.data })),
          requestId,
        });
      }

      // List communities
      const rows = await firestoreRunQuery(
        {
          from: [{ collectionId: 'communities' }],
          orderBy: [{ field: { fieldPath: 'membersCount' }, direction: 'DESCENDING' }],
          limit: 40,
        },
        bearerToken
      );
      return createJsonResponse(200, {
        ok: true,
        communities: rows.map((r) => ({ id: r.id, ...r.data })),
        requestId,
      });
    }

    let body: Record<string, any> = {};
    try {
      body = req.body ? JSON.parse(req.body) : {};
    } catch {
      return createJsonResponse(400, { ok: false, error: 'INVALID_JSON', requestId });
    }

    const entity = String(body.entity || 'group');
    const action = String(body.action || '');
    const actorName = String(body.actorName || user.name || 'Thành viên').slice(0, 100);

    // =========================================================================
    // COMMUNITY ACTIONS (§9.4 — strictly isolated from linked sub-group roles)
    // =========================================================================
    if (entity === 'community') {
      const communityId = String(body.communityId || '').trim();

      if (action === 'create_community') {
        const name = String(body.name || '').trim().slice(0, 120);
        if (!name) {
          return createJsonResponse(400, { ok: false, error: 'INVALID_NAME', requestId });
        }
        const newId = `comm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const slug =
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '') || newId;
        const now = Date.now();
        const docData = {
          name,
          slug,
          category: ['design', 'tech', 'lifestyle', 'music'].includes(body.category)
            ? body.category
            : 'tech',
          descriptionVi: String(body.descriptionVi || body.description || '').slice(0, 1000),
          descriptionEn: String(body.descriptionEn || body.description || '').slice(0, 1000),
          rules: String(body.rules || '1. Tôn trọng thành viên.\n2. Không spam hoặc chia sẻ nội dung vi phạm.').slice(0, 3000),
          coverUrl: typeof body.coverUrl === 'string' ? body.coverUrl : null,
          ownerId: user.uid,
          roles: { [user.uid]: 'community_leader' },
          memberIds: [user.uid],
          pendingMemberIds: [],
          memberDetails: {
            [user.uid]: {
              uid: user.uid,
              name: actorName,
              username: String(body.actorUsername || user.email?.split('@')[0] || user.uid.slice(0, 8)),
              avatarUrl: body.actorAvatar || null,
            },
          },
          requireApproval: Boolean(body.requireApproval),
          membersCount: 1,
          activeTopicsCount: 0,
          subGroupIds: [],
          createdAtMs: now,
          updatedAtMs: now,
        };
        await firestoreSetDoc(`communities/${newId}`, docData, bearerToken);
        await writeAuditLog(
          'community',
          newId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: 'community_leader',
            action: 'create_community',
            details: `Tạo cộng đồng "${name}"`,
            outcome: 'success',
          },
          bearerToken
        );
        logServerEvent('COMMUNITY_CREATED', { requestId, communityId: newId, uid: user.uid });
        return createJsonResponse(201, { ok: true, community: { id: newId, ...docData }, requestId });
      }

      if (!communityId) {
        return createJsonResponse(400, { ok: false, error: 'MISSING_COMMUNITY_ID', requestId });
      }

      const commSnap = await firestoreGetDoc(`communities/${communityId}`, bearerToken);
      if (!commSnap.exists || !commSnap.data) {
        return createJsonResponse(404, { ok: false, error: 'COMMUNITY_NOT_FOUND', requestId });
      }
      const comm = commSnap.data;
      const commRole = getCommunityRole(comm, user.uid);

      if (action === 'update_community') {
        if (!isCommunityManagerRole(commRole)) {
          await writeAuditLog(
            'community',
            communityId,
            {
              actorUid: user.uid,
              actorName,
              actorRole: commRole,
              action,
              details: 'Từ chối chỉnh sửa thông tin cộng đồng (không đủ quyền)',
              outcome: 'denied',
            },
            bearerToken
          );
          return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_COMMUNITY_ROLE', requestId });
        }
        const patch: Record<string, unknown> = { updatedAtMs: Date.now() };
        const mask: string[] = ['updatedAtMs'];
        if (typeof body.name === 'string' && body.name.trim()) {
          patch.name = body.name.trim().slice(0, 120);
          mask.push('name');
        }
        if (typeof body.descriptionVi === 'string') {
          patch.descriptionVi = body.descriptionVi.slice(0, 1000);
          patch.descriptionEn = body.descriptionVi.slice(0, 1000);
          mask.push('descriptionVi', 'descriptionEn');
        }
        if (typeof body.rules === 'string') {
          patch.rules = body.rules.slice(0, 3000);
          mask.push('rules');
        }
        if (typeof body.requireApproval === 'boolean') {
          patch.requireApproval = body.requireApproval;
          mask.push('requireApproval');
        }
        if (typeof body.coverUrl === 'string' || body.coverUrl === null) {
          patch.coverUrl = body.coverUrl;
          mask.push('coverUrl');
        }
        await firestoreSetDoc(`communities/${communityId}`, patch, bearerToken, mask);
        await writeAuditLog(
          'community',
          communityId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: commRole,
            action,
            details: `Cập nhật thông tin cộng đồng`,
            outcome: 'success',
          },
          bearerToken
        );
        return createJsonResponse(200, { ok: true, requestId });
      }

      if (action === 'join_community') {
        if (!checkRateLimit(user.uid, 'community_join', 10, 60_000)) {
          return createJsonResponse(429, { ok: false, error: 'RATE_LIMITED', requestId });
        }
        const memberIds: string[] = Array.isArray(comm.memberIds) ? [...comm.memberIds] : [];
        if (memberIds.includes(user.uid)) {
          return createJsonResponse(200, { ok: true, status: 'already_member', requestId });
        }
        if (comm.requireApproval) {
          const reqId = `creq_${user.uid}`;
          await firestoreSetDoc(
            `communities/${communityId}/join_requests/${reqId}`,
            {
              targetId: communityId,
              targetType: 'community',
              requesterId: user.uid,
              requesterName: actorName,
              requesterUsername: String(body.actorUsername || user.uid.slice(0, 8)),
              requesterAvatar: body.actorAvatar || null,
              note: String(body.note || '').slice(0, 200),
              status: 'pending',
              createdAtMs: Date.now(),
            },
            bearerToken
          );
          const pendingIds = Array.from(new Set([...(comm.pendingMemberIds || []), user.uid]));
          await firestoreSetDoc(
            `communities/${communityId}`,
            { pendingMemberIds: pendingIds, updatedAtMs: Date.now() },
            bearerToken,
            ['pendingMemberIds', 'updatedAtMs']
          );
          return createJsonResponse(200, { ok: true, status: 'pending_approval', requestId });
        }

        const nextMembers = Array.from(new Set([...memberIds, user.uid]));
        const nextRoles = { ...(comm.roles || {}), [user.uid]: comm.roles?.[user.uid] || 'member' };
        const nextDetails = {
          ...(comm.memberDetails || {}),
          [user.uid]: {
            uid: user.uid,
            name: actorName,
            username: String(body.actorUsername || user.uid.slice(0, 8)),
            avatarUrl: body.actorAvatar || null,
          },
        };
        await firestoreSetDoc(
          `communities/${communityId}`,
          {
            memberIds: nextMembers,
            membersCount: nextMembers.length,
            roles: nextRoles,
            memberDetails: nextDetails,
            updatedAtMs: Date.now(),
          },
          bearerToken,
          ['memberIds', 'membersCount', 'roles', 'memberDetails', 'updatedAtMs']
        );
        return createJsonResponse(200, { ok: true, status: 'joined', requestId });
      }

      if (action === 'leave_community') {
        if (comm.ownerId === user.uid) {
          return createJsonResponse(400, {
            ok: false,
            error: 'OWNER_CANNOT_LEAVE',
            message: 'Trưởng cộng đồng cần chuyển quyền trước khi rời cộng đồng.',
            requestId,
          });
        }
        const nextMembers = (Array.isArray(comm.memberIds) ? comm.memberIds : []).filter(
          (id: string) => id !== user.uid
        );
        const nextRoles = { ...(comm.roles || {}) };
        delete nextRoles[user.uid];
        await firestoreSetDoc(
          `communities/${communityId}`,
          {
            memberIds: nextMembers,
            membersCount: Math.max(0, nextMembers.length),
            roles: nextRoles,
            updatedAtMs: Date.now(),
          },
          bearerToken,
          ['memberIds', 'membersCount', 'roles', 'updatedAtMs']
        );
        return createJsonResponse(200, { ok: true, status: 'left', requestId });
      }

      if (action === 'review_community_join') {
        if (!isCommunityManagerRole(commRole)) {
          return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_COMMUNITY_ROLE', requestId });
        }
        const joinRequestId = String(body.requestId || '');
        const requesterId = String(body.requesterId || '');
        const decision = body.decision === 'approve' ? 'approved' : 'rejected';
        if (!joinRequestId || !requesterId) {
          return createJsonResponse(400, { ok: false, error: 'MISSING_REQUEST_PARAMS', requestId });
        }
        await firestoreSetDoc(
          `communities/${communityId}/join_requests/${joinRequestId}`,
          {
            status: decision,
            reviewedBy: user.uid,
            reviewedAtMs: Date.now(),
          },
          bearerToken,
          ['status', 'reviewedBy', 'reviewedAtMs']
        );

        const nextPending = (comm.pendingMemberIds || []).filter((id: string) => id !== requesterId);
        const nextMembers =
          decision === 'approved'
            ? Array.from(new Set([...(comm.memberIds || []), requesterId]))
            : [...(comm.memberIds || [])];
        const nextRoles = { ...(comm.roles || {}) };
        if (decision === 'approved' && !nextRoles[requesterId]) {
          nextRoles[requesterId] = 'member';
        }
        await firestoreSetDoc(
          `communities/${communityId}`,
          {
            pendingMemberIds: nextPending,
            memberIds: nextMembers,
            membersCount: nextMembers.length,
            roles: nextRoles,
            updatedAtMs: Date.now(),
          },
          bearerToken,
          ['pendingMemberIds', 'memberIds', 'membersCount', 'roles', 'updatedAtMs']
        );
        await writeAuditLog(
          'community',
          communityId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: commRole,
            action: decision === 'approved' ? 'approve_join_request' : 'reject_join_request',
            targetUid: requesterId,
            outcome: 'success',
          },
          bearerToken
        );
        return createJsonResponse(200, { ok: true, decision, requestId });
      }

      if (action === 'assign_community_role') {
        if (commRole !== 'community_leader') {
          await writeAuditLog(
            'community',
            communityId,
            {
              actorUid: user.uid,
              actorName,
              actorRole: commRole,
              action,
              targetUid: String(body.targetUid || ''),
              outcome: 'denied',
            },
            bearerToken
          );
          return createJsonResponse(403, { ok: false, error: 'ONLY_LEADER_CAN_ASSIGN', requestId });
        }
        const targetUid = String(body.targetUid || '');
        const newRole = body.role as ServerCommunityRole;
        if (!targetUid || !['community_leader', 'community_deputy', 'member'].includes(newRole)) {
          return createJsonResponse(400, { ok: false, error: 'INVALID_ROLE', requestId });
        }
        if (targetUid === comm.ownerId && newRole !== 'community_leader') {
          return createJsonResponse(400, {
            ok: false,
            error: 'CANNOT_DEMOTE_LAST_LEADER',
            message: 'Không thể hạ quyền trưởng cộng đồng duy nhất.',
            requestId,
          });
        }
        const nextRoles = { ...(comm.roles || {}), [targetUid]: newRole };
        const patch: Record<string, unknown> = { roles: nextRoles, updatedAtMs: Date.now() };
        const mask = ['roles', 'updatedAtMs'];
        if (newRole === 'community_leader' && targetUid !== comm.ownerId) {
          nextRoles[comm.ownerId] = 'community_deputy';
          patch.ownerId = targetUid;
          mask.push('ownerId');
        }
        await firestoreSetDoc(`communities/${communityId}`, patch, bearerToken, mask);
        await writeAuditLog(
          'community',
          communityId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: commRole,
            action: 'assign_community_role',
            targetUid,
            details: `Gán vai trò cộng đồng: ${newRole}`,
            outcome: 'success',
          },
          bearerToken
        );
        return createJsonResponse(200, { ok: true, requestId });
      }

      if (action === 'add_announcement') {
        if (!isCommunityManagerRole(commRole)) {
          return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_COMMUNITY_ROLE', requestId });
        }
        const title = String(body.title || '').trim().slice(0, 140);
        const content = String(body.content || '').trim().slice(0, 3000);
        if (!title || !content) {
          return createJsonResponse(400, { ok: false, error: 'MISSING_ANNOUNCEMENT_CONTENT', requestId });
        }
        const created = await firestoreCreateDoc(
          `communities/${communityId}/announcements`,
          {
            communityId,
            authorId: user.uid,
            authorName: actorName,
            authorRole: commRole,
            title,
            content,
            pinned: Boolean(body.pinned),
            createdAtMs: Date.now(),
          },
          bearerToken
        );
        await firestoreSetDoc(
          `communities/${communityId}`,
          {
            activeTopicsCount: Number(comm.activeTopicsCount || 0) + 1,
            updatedAtMs: Date.now(),
          },
          bearerToken,
          ['activeTopicsCount', 'updatedAtMs']
        );
        await writeAuditLog(
          'community',
          communityId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: commRole,
            action: 'add_announcement',
            details: title,
            outcome: 'success',
          },
          bearerToken
        );
        return createJsonResponse(201, { ok: true, announcement: { id: created.id, ...created.data }, requestId });
      }

      if (action === 'create_subgroup') {
        // CRITICAL §9.4 RULE:
        // Only creator becomes sub-group 'owner'. Community leaders NOT explicitly assigned in the
        // sub-group do NOT automatically receive sub-group admin rights.
        const memberIds: string[] = Array.isArray(comm.memberIds) ? comm.memberIds : [];
        if (!memberIds.includes(user.uid) && !isCommunityManagerRole(commRole)) {
          return createJsonResponse(403, {
            ok: false,
            error: 'JOIN_COMMUNITY_FIRST',
            message: 'Hãy tham gia cộng đồng trước khi tạo nhóm trò chuyện con.',
            requestId,
          });
        }
        const groupName = String(body.groupName || '').trim().slice(0, 100);
        if (!groupName) {
          return createJsonResponse(400, { ok: false, error: 'MISSING_GROUP_NAME', requestId });
        }
        const now = Date.now();
        const convId = `grp_${now}_${crypto.randomBytes(3).toString('hex')}`;
        const inviteCode = generateInviteCode();
        const rawMembers: string[] = Array.isArray(body.participantIds) ? body.participantIds : [];
        const uniqueMembers = Array.from(new Set([user.uid, ...rawMembers])).slice(0, 200);
        const roles: Record<string, ServerGroupRole> = {};
        for (const mUid of uniqueMembers) {
          roles[mUid] = mUid === user.uid ? 'owner' : 'member';
        }
        const participantDetails: Record<string, any> = {
          ...(body.participantDetails || {}),
          [user.uid]: {
            uid: user.uid,
            name: actorName,
            username: String(body.actorUsername || user.uid.slice(0, 8)),
            avatarUrl: body.actorAvatar || null,
          },
        };
        const convDoc = {
          isGroup: true,
          communityId,
          groupName,
          description: String(body.description || '').slice(0, 500),
          rules: String(body.rules || '').slice(0, 2000),
          ownerId: user.uid,
          roles,
          permissions: DEFAULT_GROUP_PERMISSIONS,
          mutedUsers: {},
          bannedUsers: [],
          pinnedMessageIds: [],
          inviteCode,
          inviteEnabled: true,
          requireJoinApproval: Boolean(body.requireJoinApproval),
          participantIds: uniqueMembers,
          participantDetails,
          unreadCounts: {},
          lastMessage: `${actorName} đã tạo nhóm con trong cộng đồng ${comm.name}`,
          lastMessageAt: formatNowTime(),
          updatedAtMs: now,
          createdAtMs: now,
        };
        await firestoreSetDoc(`conversations/${convId}`, convDoc, bearerToken);
        const nextSubGroups = Array.from(new Set([...(comm.subGroupIds || []), convId]));
        await firestoreSetDoc(
          `communities/${communityId}`,
          { subGroupIds: nextSubGroups, updatedAtMs: now },
          bearerToken,
          ['subGroupIds', 'updatedAtMs']
        );
        await writeAuditLog(
          'community',
          communityId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: commRole,
            action: 'create_subgroup',
            details: `Tạo nhóm con "${groupName}" (ID: ${convId})`,
            outcome: 'success',
          },
          bearerToken
        );
        return createJsonResponse(201, { ok: true, group: { id: convId, ...convDoc }, requestId });
      }

      if (action === 'report_content') {
        if (!checkRateLimit(user.uid, 'report', 5, 60_000)) {
          return createJsonResponse(429, { ok: false, error: 'RATE_LIMITED', requestId });
        }
        const reason = String(body.reason || '').trim().slice(0, 500);
        if (!reason) {
          return createJsonResponse(400, { ok: false, error: 'MISSING_REASON', requestId });
        }
        const created = await firestoreCreateDoc(
          `communities/${communityId}/reports`,
          {
            targetId: communityId,
            targetType: 'community',
            reporterId: user.uid,
            reporterName: actorName,
            reportedUid: typeof body.reportedUid === 'string' ? body.reportedUid : null,
            reason,
            status: 'pending',
            createdAtMs: Date.now(),
          },
          bearerToken
        );
        return createJsonResponse(201, { ok: true, reportId: created.id, requestId });
      }

      return createJsonResponse(400, { ok: false, error: 'UNSUPPORTED_COMMUNITY_ACTION', requestId });
    }

    // =========================================================================
    // GROUP CHAT & CONVERSATION MODERATION ACTIONS (§9.1, §9.2, §9.3, §9.5)
    // =========================================================================
    const groupId = String(body.groupId || body.conversationId || '').trim();

    if (action === 'create_group') {
      const groupName = String(body.groupName || '').trim().slice(0, 100);
      if (!groupName) {
        return createJsonResponse(400, { ok: false, error: 'MISSING_GROUP_NAME', requestId });
      }
      const rawMembers: string[] = Array.isArray(body.participantIds) ? body.participantIds : [];
      const uniqueMembers = Array.from(new Set([user.uid, ...rawMembers])).slice(0, 200);
      if (uniqueMembers.length < 2) {
        return createJsonResponse(400, {
          ok: false,
          error: 'MIN_TWO_MEMBERS_REQUIRED',
          message: 'Nhóm trò chuyện cần tối thiểu 2 thành viên.',
          requestId,
        });
      }
      const now = Date.now();
      const convId = `grp_${now}_${crypto.randomBytes(3).toString('hex')}`;
      const inviteCode = generateInviteCode();
      const roles: Record<string, ServerGroupRole> = {};
      for (const uid of uniqueMembers) {
        roles[uid] = uid === user.uid ? 'owner' : 'member';
      }
      const participantDetails: Record<string, any> = {
        ...(body.participantDetails || {}),
        [user.uid]: {
          uid: user.uid,
          name: actorName,
          username: String(body.actorUsername || user.uid.slice(0, 8)),
          avatarUrl: body.actorAvatar || null,
        },
      };
      const convDoc = {
        isGroup: true,
        groupName,
        description: String(body.description || '').slice(0, 500),
        rules: String(body.rules || '').slice(0, 2000),
        ownerId: user.uid,
        roles,
        permissions: DEFAULT_GROUP_PERMISSIONS,
        mutedUsers: {},
        bannedUsers: [],
        pinnedMessageIds: [],
        inviteCode,
        inviteEnabled: true,
        requireJoinApproval: Boolean(body.requireJoinApproval),
        participantIds: uniqueMembers,
        participantDetails,
        unreadCounts: {},
        lastMessage: `${actorName} đã tạo nhóm "${groupName}"`,
        lastMessageAt: formatNowTime(),
        updatedAtMs: now,
        createdAtMs: now,
      };
      await firestoreSetDoc(`conversations/${convId}`, convDoc, bearerToken);
      await writeAuditLog(
        'group',
        convId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: 'owner',
          action: 'create_group',
          details: `Tạo nhóm "${groupName}" (${uniqueMembers.length} thành viên)`,
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(201, { ok: true, group: { id: convId, ...convDoc }, requestId });
    }

    if (action === 'join_by_invite') {
      if (!checkRateLimit(user.uid, 'group_join', 8, 60_000)) {
        return createJsonResponse(429, { ok: false, error: 'RATE_LIMITED', requestId });
      }
      const inviteCode = String(body.inviteCode || '').trim().toUpperCase();
      if (!inviteCode) {
        return createJsonResponse(400, { ok: false, error: 'MISSING_INVITE_CODE', requestId });
      }
      let matchedConv: { id: string; data: Record<string, any> } | null = null;
      if (groupId) {
        const direct = await firestoreGetDoc(`conversations/${groupId}`, bearerToken);
        if (direct.exists && direct.data) {
          matchedConv = { id: direct.id, data: direct.data };
        }
      } else {
        const rows = await firestoreRunQuery(
          {
            from: [{ collectionId: 'conversations' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'inviteCode' },
                op: 'EQUAL',
                value: { stringValue: inviteCode },
              },
            },
            limit: 1,
          },
          bearerToken
        );
        matchedConv = rows[0] || null;
      }

      if (!matchedConv || !matchedConv.data.isGroup || matchedConv.data.inviteCode !== inviteCode) {
        return createJsonResponse(404, {
          ok: false,
          error: 'INVALID_INVITE_CODE',
          message: 'Mã hoặc liên kết mời nhóm không hợp lệ hoặc đã thay đổi.',
          requestId,
        });
      }
      if (matchedConv.data.inviteEnabled === false) {
        return createJsonResponse(403, {
          ok: false,
          error: 'INVITE_DISABLED',
          message: 'Quản trị viên đã tắt tính năng tham gia bằng liên kết mời.',
          requestId,
        });
      }
      const banned: string[] = Array.isArray(matchedConv.data.bannedUsers)
        ? matchedConv.data.bannedUsers
        : [];
      if (banned.includes(user.uid)) {
        return createJsonResponse(403, {
          ok: false,
          error: 'USER_BANNED_FROM_GROUP',
          message: 'Tài khoản của bạn đang bị cấm tham gia nhóm này.',
          requestId,
        });
      }

      const existingIds: string[] = Array.isArray(matchedConv.data.participantIds)
        ? matchedConv.data.participantIds
        : [];
      if (existingIds.includes(user.uid)) {
        return createJsonResponse(200, {
          ok: true,
          status: 'already_member',
          groupId: matchedConv.id,
          requestId,
        });
      }

      if (matchedConv.data.requireJoinApproval) {
        const reqId = `greq_${user.uid}`;
        await firestoreSetDoc(
          `conversations/${matchedConv.id}/join_requests/${reqId}`,
          {
            targetId: matchedConv.id,
            targetType: 'group',
            requesterId: user.uid,
            requesterName: actorName,
            requesterUsername: String(body.actorUsername || user.uid.slice(0, 8)),
            requesterAvatar: body.actorAvatar || null,
            note: String(body.note || '').slice(0, 200),
            status: 'pending',
            createdAtMs: Date.now(),
          },
          bearerToken
        );
        return createJsonResponse(200, {
          ok: true,
          status: 'pending_approval',
          groupId: matchedConv.id,
          requestId,
        });
      }

      const nextIds = Array.from(new Set([...existingIds, user.uid]));
      const nextRoles = { ...(matchedConv.data.roles || {}), [user.uid]: 'member' };
      const nextDetails = {
        ...(matchedConv.data.participantDetails || {}),
        [user.uid]: {
          uid: user.uid,
          name: actorName,
          username: String(body.actorUsername || user.uid.slice(0, 8)),
          avatarUrl: body.actorAvatar || null,
        },
      };
      await firestoreSetDoc(
        `conversations/${matchedConv.id}`,
        {
          participantIds: nextIds,
          roles: nextRoles,
          participantDetails: nextDetails,
          lastMessage: `${actorName} đã tham gia nhóm qua liên kết mời`,
          lastMessageAt: formatNowTime(),
          updatedAtMs: Date.now(),
        },
        bearerToken,
        [
          'participantIds',
          'roles',
          'participantDetails',
          'lastMessage',
          'lastMessageAt',
          'updatedAtMs',
        ]
      );
      await writeAuditLog(
        'group',
        matchedConv.id,
        {
          actorUid: user.uid,
          actorName,
          actorRole: 'member',
          action: 'join_by_invite',
          details: 'Tham gia nhóm qua mã mời',
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, {
        ok: true,
        status: 'joined',
        groupId: matchedConv.id,
        requestId,
      });
    }

    if (!groupId) {
      return createJsonResponse(400, { ok: false, error: 'MISSING_GROUP_ID', requestId });
    }

    const groupSnap = await firestoreGetDoc(`conversations/${groupId}`, bearerToken);
    if (!groupSnap.exists || !groupSnap.data) {
      return createJsonResponse(404, { ok: false, error: 'GROUP_NOT_FOUND', requestId });
    }

    const group = groupSnap.data;
    const participantIds: string[] = Array.isArray(group.participantIds) ? group.participantIds : [];
    const callerRole = getGroupRole(group, user.uid);
    const isCallerParticipant = participantIds.includes(user.uid);

    if (!isCallerParticipant) {
      return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_NOT_PARTICIPANT', requestId });
    }

    if (action === 'update_group_info') {
      if (!isGroupAdminRole(callerRole)) {
        await writeAuditLog(
          'group',
          groupId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: callerRole,
            action,
            details: 'Từ chối cập nhật thông tin nhóm',
            outcome: 'denied',
          },
          bearerToken
        );
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_ADMIN_REQUIRED', requestId });
      }
      const patch: Record<string, unknown> = { updatedAtMs: Date.now() };
      const mask = ['updatedAtMs'];
      if (typeof body.groupName === 'string' && body.groupName.trim()) {
        patch.groupName = body.groupName.trim().slice(0, 100);
        mask.push('groupName');
      }
      if (typeof body.description === 'string') {
        patch.description = body.description.slice(0, 500);
        mask.push('description');
      }
      if (typeof body.rules === 'string') {
        patch.rules = body.rules.slice(0, 2000);
        mask.push('rules');
      }
      if (typeof body.groupAvatar === 'string' || body.groupAvatar === null) {
        patch.groupAvatar = body.groupAvatar;
        mask.push('groupAvatar');
      }
      if (typeof body.groupCover === 'string' || body.groupCover === null) {
        patch.groupCover = body.groupCover;
        mask.push('groupCover');
      }
      if (typeof body.inviteEnabled === 'boolean') {
        patch.inviteEnabled = body.inviteEnabled;
        mask.push('inviteEnabled');
      }
      if (typeof body.requireJoinApproval === 'boolean') {
        patch.requireJoinApproval = body.requireJoinApproval;
        mask.push('requireJoinApproval');
      }
      await firestoreSetDoc(`conversations/${groupId}`, patch, bearerToken, mask);
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action,
          details: 'Cập nhật thông tin & cài đặt nhóm',
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, requestId });
    }

    if (action === 'generate_invite') {
      if (!isGroupAdminRole(callerRole)) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_ADMIN_REQUIRED', requestId });
      }
      const newCode = generateInviteCode();
      await firestoreSetDoc(
        `conversations/${groupId}`,
        { inviteCode: newCode, inviteEnabled: true, updatedAtMs: Date.now() },
        bearerToken,
        ['inviteCode', 'inviteEnabled', 'updatedAtMs']
      );
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action,
          details: 'Tạo lại mã mời nhóm mới',
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, inviteCode: newCode, requestId });
    }

    if (action === 'update_permissions') {
      if (callerRole !== 'owner' && callerRole !== 'deputy') {
        await writeAuditLog(
          'group',
          groupId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: callerRole,
            action,
            details: 'Từ chối chỉnh quyền gửi tin nhóm',
            outcome: 'denied',
          },
          bearerToken
        );
        return createJsonResponse(403, {
          ok: false,
          error: 'FORBIDDEN_OWNER_OR_DEPUTY_REQUIRED',
          requestId,
        });
      }
      const nextPermissions = sanitizePermissions(body.permissions, group.permissions);
      await firestoreSetDoc(
        `conversations/${groupId}`,
        { permissions: nextPermissions, updatedAtMs: Date.now() },
        bearerToken,
        ['permissions', 'updatedAtMs']
      );
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action,
          details: `Cập nhật phân quyền gửi: ${nextPermissions.sendMode}`,
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, permissions: nextPermissions, requestId });
    }

    if (action === 'assign_role') {
      const targetUid = String(body.targetUid || '');
      const newRole = body.role as ServerGroupRole;
      if (!targetUid || !['owner', 'deputy', 'admin', 'member'].includes(newRole)) {
        return createJsonResponse(400, { ok: false, error: 'INVALID_ROLE_PAYLOAD', requestId });
      }
      if (!participantIds.includes(targetUid)) {
        return createJsonResponse(404, { ok: false, error: 'TARGET_NOT_IN_GROUP', requestId });
      }

      const targetRole = getGroupRole(group, targetUid);
      const allowed =
        callerRole === 'owner' ||
        (callerRole === 'deputy' &&
          getRoleRank(targetRole) < getRoleRank('deputy') &&
          (newRole === 'admin' || newRole === 'member'));

      if (!allowed) {
        await writeAuditLog(
          'group',
          groupId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: callerRole,
            action,
            targetUid,
            details: `Từ chối phân quyền ${newRole}`,
            outcome: 'denied',
          },
          bearerToken
        );
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_INSUFFICIENT_RANK', requestId });
      }

      const currentOwner = group.ownerId || user.uid;
      if (targetUid === currentOwner && newRole !== 'owner') {
        return createJsonResponse(400, {
          ok: false,
          error: 'CANNOT_DEMOTE_LAST_OWNER',
          message: 'Không thể hạ cấp trưởng nhóm cuối cùng. Hãy chuyển quyền trưởng nhóm trước.',
          requestId,
        });
      }

      const nextRoles = { ...(group.roles || {}), [targetUid]: newRole };
      const patch: Record<string, unknown> = {
        roles: nextRoles,
        updatedAtMs: Date.now(),
      };
      const mask = ['roles', 'updatedAtMs'];

      if (newRole === 'owner' && targetUid !== currentOwner) {
        nextRoles[currentOwner] = 'deputy';
        patch.ownerId = targetUid;
        mask.push('ownerId');
      }

      await firestoreSetDoc(`conversations/${groupId}`, patch, bearerToken, mask);
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action,
          targetUid,
          targetName: group.participantDetails?.[targetUid]?.name || '',
          details: `Đổi vai trò thành: ${newRole}`,
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, roles: nextRoles, requestId });
    }

    if (action === 'invite_members') {
      if (!isGroupAdminRole(callerRole)) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_ADMIN_REQUIRED', requestId });
      }
      const candidates: Array<{ uid: string; name?: string; username?: string; avatarUrl?: string }> =
        Array.isArray(body.members) ? body.members : [];
      const banned: string[] = Array.isArray(group.bannedUsers) ? group.bannedUsers : [];
      const nextIds = [...participantIds];
      const nextRoles = { ...(group.roles || {}) };
      const nextDetails = { ...(group.participantDetails || {}) };
      let addedCount = 0;

      for (const m of candidates) {
        if (!m?.uid || banned.includes(m.uid) || nextIds.includes(m.uid)) continue;
        nextIds.push(m.uid);
        nextRoles[m.uid] = 'member';
        nextDetails[m.uid] = {
          uid: m.uid,
          name: String(m.name || 'Thành viên').slice(0, 100),
          username: String(m.username || m.uid.slice(0, 8)).slice(0, 50),
          avatarUrl: m.avatarUrl || null,
        };
        addedCount++;
      }

      if (addedCount > 0) {
        await firestoreSetDoc(
          `conversations/${groupId}`,
          {
            participantIds: nextIds,
            roles: nextRoles,
            participantDetails: nextDetails,
            lastMessage: `${actorName} đã thêm ${addedCount} thành viên vào nhóm`,
            lastMessageAt: formatNowTime(),
            updatedAtMs: Date.now(),
          },
          bearerToken,
          [
            'participantIds',
            'roles',
            'participantDetails',
            'lastMessage',
            'lastMessageAt',
            'updatedAtMs',
          ]
        );
        await writeAuditLog(
          'group',
          groupId,
          {
            actorUid: user.uid,
            actorName,
            actorRole: callerRole,
            action,
            details: `Thêm ${addedCount} thành viên vào nhóm`,
            outcome: 'success',
          },
          bearerToken
        );
      }
      return createJsonResponse(200, { ok: true, addedCount, requestId });
    }

    if (action === 'review_join_request') {
      if (!isGroupAdminRole(callerRole)) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_ADMIN_REQUIRED', requestId });
      }
      const reqId = String(body.requestId || '');
      const requesterId = String(body.requesterId || '');
      const decision = body.decision === 'approve' ? 'approved' : 'rejected';
      if (!reqId || !requesterId) {
        return createJsonResponse(400, { ok: false, error: 'MISSING_REQUEST_PARAMS', requestId });
      }
      await firestoreSetDoc(
        `conversations/${groupId}/join_requests/${reqId}`,
        {
          status: decision,
          reviewedBy: user.uid,
          reviewedAtMs: Date.now(),
        },
        bearerToken,
        ['status', 'reviewedBy', 'reviewedAtMs']
      );
      if (decision === 'approved') {
        const nextIds = Array.from(new Set([...participantIds, requesterId]));
        const nextRoles = { ...(group.roles || {}), [requesterId]: 'member' };
        const nextDetails = {
          ...(group.participantDetails || {}),
          [requesterId]: {
            uid: requesterId,
            name: String(body.requesterName || 'Thành viên').slice(0, 100),
            username: String(body.requesterUsername || requesterId.slice(0, 8)),
            avatarUrl: body.requesterAvatar || null,
          },
        };
        await firestoreSetDoc(
          `conversations/${groupId}`,
          {
            participantIds: nextIds,
            roles: nextRoles,
            participantDetails: nextDetails,
            updatedAtMs: Date.now(),
          },
          bearerToken,
          ['participantIds', 'roles', 'participantDetails', 'updatedAtMs']
        );
      }
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action: decision === 'approved' ? 'approve_join_request' : 'reject_join_request',
          targetUid: requesterId,
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, decision, requestId });
    }

    if (action === 'mute_member' || action === 'unmute_member') {
      if (!isGroupAdminRole(callerRole)) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_ADMIN_REQUIRED', requestId });
      }
      const targetUid = String(body.targetUid || '');
      const targetRole = getGroupRole(group, targetUid);
      if (!targetUid || targetUid === user.uid || getRoleRank(targetRole) >= getRoleRank(callerRole)) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_HIERARCHY', requestId });
      }
      const nextMuted = { ...(group.mutedUsers || {}) };
      if (action === 'mute_member') {
        const minutes = Number(body.durationMinutes || 0);
        nextMuted[targetUid] = {
          mutedUntilMs: minutes > 0 ? Date.now() + minutes * 60_000 : null,
          reason: String(body.reason || '').slice(0, 200),
          mutedBy: user.uid,
          mutedAtMs: Date.now(),
        };
      } else {
        delete nextMuted[targetUid];
      }
      await firestoreSetDoc(
        `conversations/${groupId}`,
        { mutedUsers: nextMuted, updatedAtMs: Date.now() },
        bearerToken,
        ['mutedUsers', 'updatedAtMs']
      );
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action,
          targetUid,
          targetName: group.participantDetails?.[targetUid]?.name || '',
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, mutedUsers: nextMuted, requestId });
    }

    if (action === 'kick_member' || action === 'ban_member' || action === 'unban_member') {
      if (!isGroupAdminRole(callerRole)) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_ADMIN_REQUIRED', requestId });
      }
      const targetUid = String(body.targetUid || '');
      if (!targetUid || targetUid === group.ownerId) {
        return createJsonResponse(403, { ok: false, error: 'CANNOT_MOD_OWNER', requestId });
      }
      if (action !== 'unban_member') {
        const targetRole = getGroupRole(group, targetUid);
        if (getRoleRank(targetRole) >= getRoleRank(callerRole)) {
          return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_HIERARCHY', requestId });
        }
      }
      const nextIds =
        action === 'unban_member'
          ? participantIds
          : participantIds.filter((id) => id !== targetUid);
      const nextRoles = { ...(group.roles || {}) };
      if (action !== 'unban_member') delete nextRoles[targetUid];
      const nextDetails = { ...(group.participantDetails || {}) };
      if (action !== 'unban_member') delete nextDetails[targetUid];
      const currentBanned: string[] = Array.isArray(group.bannedUsers) ? group.bannedUsers : [];
      const nextBanned =
        action === 'ban_member'
          ? Array.from(new Set([...currentBanned, targetUid]))
          : action === 'unban_member'
            ? currentBanned.filter((id) => id !== targetUid)
            : currentBanned;

      await firestoreSetDoc(
        `conversations/${groupId}`,
        {
          participantIds: nextIds,
          roles: nextRoles,
          participantDetails: nextDetails,
          bannedUsers: nextBanned,
          updatedAtMs: Date.now(),
        },
        bearerToken,
        ['participantIds', 'roles', 'participantDetails', 'bannedUsers', 'updatedAtMs']
      );
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action,
          targetUid,
          targetName: group.participantDetails?.[targetUid]?.name || '',
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, bannedUsers: nextBanned, requestId });
    }

    if (action === 'leave_group') {
      if (group.ownerId === user.uid) {
        return createJsonResponse(400, {
          ok: false,
          error: 'OWNER_MUST_TRANSFER',
          message: 'Trưởng nhóm cần chuyển quyền Trưởng nhóm cho thành viên khác trước khi rời.',
          requestId,
        });
      }
      const nextIds = participantIds.filter((id) => id !== user.uid);
      const nextRoles = { ...(group.roles || {}) };
      delete nextRoles[user.uid];
      const nextDetails = { ...(group.participantDetails || {}) };
      delete nextDetails[user.uid];
      await firestoreSetDoc(
        `conversations/${groupId}`,
        {
          participantIds: nextIds,
          roles: nextRoles,
          participantDetails: nextDetails,
          lastMessage: `${actorName} đã rời khỏi nhóm`,
          lastMessageAt: formatNowTime(),
          updatedAtMs: Date.now(),
        },
        bearerToken,
        ['participantIds', 'roles', 'participantDetails', 'lastMessage', 'lastMessageAt', 'updatedAtMs']
      );
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action,
          details: 'Tự nguyện rời khỏi nhóm',
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, requestId });
    }

    if (action === 'pin_message' || action === 'unpin_message') {
      const msgId = String(body.messageId || '');
      const perms = sanitizePermissions(group.permissions);
      if (group.isGroup && !isGroupAdminRole(callerRole) && !perms.allowPin) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_PIN_PERMISSION', requestId });
      }
      if (!msgId) {
        return createJsonResponse(400, { ok: false, error: 'MISSING_MESSAGE_ID', requestId });
      }
      const isPin = action === 'pin_message';
      await firestoreSetDoc(
        `conversations/${groupId}/messages/${msgId}`,
        {
          isPinned: isPin,
          pinnedBy: isPin ? user.uid : null,
          pinnedAtMs: isPin ? Date.now() : null,
        },
        bearerToken,
        ['isPinned', 'pinnedBy', 'pinnedAtMs']
      );
      const currentPinned: string[] = Array.isArray(group.pinnedMessageIds)
        ? group.pinnedMessageIds
        : [];
      const nextPinned = isPin
        ? Array.from(new Set([...currentPinned, msgId])).slice(-10)
        : currentPinned.filter((id) => id !== msgId);
      await firestoreSetDoc(
        `conversations/${groupId}`,
        { pinnedMessageIds: nextPinned, updatedAtMs: Date.now() },
        bearerToken,
        ['pinnedMessageIds', 'updatedAtMs']
      );
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action,
          details: `Tin nhắn ${msgId}`,
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, pinnedMessageIds: nextPinned, requestId });
    }

    if (action === 'delete_message') {
      const msgId = String(body.messageId || '');
      if (!msgId) {
        return createJsonResponse(400, { ok: false, error: 'MISSING_MESSAGE_ID', requestId });
      }
      const msgSnap = await firestoreGetDoc(
        `conversations/${groupId}/messages/${msgId}`,
        bearerToken
      );
      if (!msgSnap.exists || !msgSnap.data) {
        return createJsonResponse(404, { ok: false, error: 'MESSAGE_NOT_FOUND', requestId });
      }
      const isSender = msgSnap.data.senderId === user.uid;
      if (!isSender && !isGroupAdminRole(callerRole)) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_DELETE_MESSAGE', requestId });
      }
      await firestoreSetDoc(
        `conversations/${groupId}/messages/${msgId}`,
        {
          isDeleted: true,
          deletedBy: user.uid,
          deletedByRole: callerRole,
          deletedAtMs: Date.now(),
          content: `${actorName || 'Thành viên'} đã thu hồi tin nhắn`,
        },
        bearerToken,
        ['isDeleted', 'deletedBy', 'deletedByRole', 'deletedAtMs', 'content']
      );
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action,
          targetUid: msgSnap.data.senderId || null,
          details: `Xóa/thu hồi tin nhắn ${msgId}`,
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, requestId });
    }

    if (action === 'create_poll') {
      const perms = sanitizePermissions(group.permissions);
      if (group.isGroup && !isGroupAdminRole(callerRole) && !perms.allowPolls) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_POLL_PERMISSION', requestId });
      }
      if (group.mutedUsers?.[user.uid]) {
        return createJsonResponse(403, { ok: false, error: 'USER_MUTED', requestId });
      }
      const question = String(body.question || '').trim().slice(0, 240);
      const rawOptions: string[] = Array.isArray(body.options) ? body.options : [];
      const cleanOptions = rawOptions
        .map((o) => String(o || '').trim().slice(0, 120))
        .filter(Boolean)
        .slice(0, 8);
      if (!question || cleanOptions.length < 2) {
        return createJsonResponse(400, { ok: false, error: 'INVALID_POLL_DATA', requestId });
      }
      const now = Date.now();
      const pollId = `poll_${now}`;
      const poll = {
        id: pollId,
        question,
        options: cleanOptions.map((text, idx) => ({
          id: `opt_${idx + 1}`,
          text,
          voterIds: [],
        })),
        allowMultiple: Boolean(body.allowMultiple),
        isClosed: false,
        createdBy: user.uid,
        createdAtMs: now,
      };
      const created = await firestoreCreateDoc(
        `conversations/${groupId}/messages`,
        {
          senderId: user.uid,
          senderName: actorName,
          senderAvatar: body.actorAvatar || null,
          content: `📊 Bình chọn: ${question}`,
          createdAtMs: now,
          status: 'sent',
          deliveredTo: [user.uid],
          readBy: [user.uid],
          isDisappearing: false,
          expiresAtMs: null,
          isSystemNotice: false,
          poll,
        },
        bearerToken
      );
      await firestoreSetDoc(
        `conversations/${groupId}`,
        {
          lastMessage: `📊 ${actorName}: ${question}`,
          lastMessageAt: formatNowTime(),
          updatedAtMs: now,
        },
        bearerToken,
        ['lastMessage', 'lastMessageAt', 'updatedAtMs']
      );
      return createJsonResponse(201, { ok: true, messageId: created.id, poll, requestId });
    }

    if (action === 'vote_poll') {
      const msgId = String(body.messageId || '');
      const optionId = String(body.optionId || '');
      if (!msgId || !optionId) {
        return createJsonResponse(400, { ok: false, error: 'MISSING_VOTE_PARAMS', requestId });
      }
      const msgSnap = await firestoreGetDoc(
        `conversations/${groupId}/messages/${msgId}`,
        bearerToken
      );
      if (!msgSnap.exists || !msgSnap.data?.poll) {
        return createJsonResponse(404, { ok: false, error: 'POLL_NOT_FOUND', requestId });
      }
      const poll = msgSnap.data.poll;
      if (poll.isClosed) {
        return createJsonResponse(400, { ok: false, error: 'POLL_CLOSED', requestId });
      }
      const nextOptions = (poll.options || []).map((opt: any) => {
        const currentVoters: string[] = Array.isArray(opt.voterIds) ? opt.voterIds : [];
        const hasVoted = currentVoters.includes(user.uid);
        if (opt.id === optionId) {
          return {
            ...opt,
            voterIds: hasVoted
              ? currentVoters.filter((id) => id !== user.uid)
              : [...currentVoters, user.uid],
          };
        }
        return poll.allowMultiple
          ? opt
          : { ...opt, voterIds: currentVoters.filter((id) => id !== user.uid) };
      });
      const nextPoll = { ...poll, options: nextOptions };
      await firestoreSetDoc(
        `conversations/${groupId}/messages/${msgId}`,
        { poll: nextPoll },
        bearerToken,
        ['poll']
      );
      return createJsonResponse(200, { ok: true, poll: nextPoll, requestId });
    }

    if (action === 'report_content') {
      if (!checkRateLimit(user.uid, 'report', 5, 60_000)) {
        return createJsonResponse(429, { ok: false, error: 'RATE_LIMITED', requestId });
      }
      const reason = String(body.reason || '').trim().slice(0, 500);
      if (!reason) {
        return createJsonResponse(400, { ok: false, error: 'MISSING_REASON', requestId });
      }
      const created = await firestoreCreateDoc(
        `conversations/${groupId}/reports`,
        {
          targetId: groupId,
          targetType: group.isGroup ? 'group' : 'direct',
          messageId: typeof body.messageId === 'string' ? body.messageId : null,
          reporterId: user.uid,
          reporterName: actorName,
          reportedUid: typeof body.reportedUid === 'string' ? body.reportedUid : null,
          reason,
          status: 'pending',
          createdAtMs: Date.now(),
        },
        bearerToken
      );
      return createJsonResponse(201, { ok: true, reportId: created.id, requestId });
    }

    if (action === 'resolve_report') {
      if (!isGroupAdminRole(callerRole)) {
        return createJsonResponse(403, { ok: false, error: 'FORBIDDEN_ADMIN_REQUIRED', requestId });
      }
      const reportId = String(body.reportId || '');
      const status = body.status === 'dismissed' ? 'dismissed' : 'resolved';
      if (!reportId) {
        return createJsonResponse(400, { ok: false, error: 'MISSING_REPORT_ID', requestId });
      }
      await firestoreSetDoc(
        `conversations/${groupId}/reports/${reportId}`,
        { status, resolvedBy: user.uid, resolvedAtMs: Date.now() },
        bearerToken,
        ['status', 'resolvedBy', 'resolvedAtMs']
      );
      await writeAuditLog(
        'group',
        groupId,
        {
          actorUid: user.uid,
          actorName,
          actorRole: callerRole,
          action: 'resolve_report',
          details: `Báo cáo ${reportId} -> ${status}`,
          outcome: 'success',
        },
        bearerToken
      );
      return createJsonResponse(200, { ok: true, status, requestId });
    }

    return createJsonResponse(400, { ok: false, error: 'UNSUPPORTED_GROUP_ACTION', requestId });
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, { ok: false, error: err.message, requestId });
    }
    logServerError('GROUPS_HANDLER_ERROR', err, { requestId });
    return createJsonResponse(500, {
      ok: false,
      error: err?.message || 'INTERNAL_SERVER_ERROR',
      requestId,
    });
  }
}
