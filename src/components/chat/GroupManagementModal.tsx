import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Flag,
  History,
  Info,
  Link2,
  LogOut,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { Avatar } from '@/src/components/ui/Avatar';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { IOSToggleSwitch } from '@/src/components/ui/IOSToggleSwitch';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { ImageCropModal } from '@/src/components/media/ImageCropModal';
import { useAppState } from '@/src/context/AppStateContext';
import {
  callGroupsApi,
  DEFAULT_GROUP_PERMISSIONS,
  formatGroupRoleLabel,
  getClientGroupRole,
  getGroupRoleRank,
  isClientGroupAdmin,
  subscribeGroupAuditLogs,
  subscribeGroupJoinRequests,
  subscribeGroupReports,
} from '@/src/lib/firebase/groupCommunityService';
import { searchRegisteredUsersDetailed } from '@/src/lib/firebase/authService';
import { uploadImageToCloudinary } from '@/src/lib/firebase/mediaService';
import type {
  ChatConversation,
  ContentReport,
  GroupAuditLogEntry,
  GroupJoinRequest,
  GroupPermissions,
  GroupRole,
  UserProfile,
} from '@/src/types/tami';

interface GroupManagementModalProps {
  open: boolean;
  onClose: () => void;
  conversation: ChatConversation;
}

type GroupTabId = 'info' | 'members' | 'requests' | 'permissions' | 'logs';

interface PaginatedMemberItem {
  uid: string;
  name: string;
  username: string;
  avatarUrl?: string | null;
  role: GroupRole;
  muted?: any;
}

export function GroupManagementModal({
  open,
  onClose,
  conversation,
}: GroupManagementModalProps) {
  const {
    currentUser,
    isAuthenticated,
    contactAliases,
    resolveDisplayName,
    setAliasForContact,
    removeAliasForContact,
    isUserBlocked,
    blockUserAccount,
    unblockUserAccount,
    openUserProfile,
    pushToast,
  } = useAppState();

  const isGroup = Boolean(conversation.isGroup);
  const myRole = getClientGroupRole(conversation, currentUser.id);
  const isAdmin = isClientGroupAdmin(conversation, currentUser.id);
  const isOwnerOrDeputy = myRole === 'owner' || myRole === 'deputy';

  const [tab, setTab] = useState<GroupTabId>('info');
  const [busyAction, setBusyAction] = useState(false);

  // Direct 1-1 peer info & alias
  const directPeerUid = useMemo(() => {
    if (isGroup) return '';
    return conversation.participantIds?.find((id) => id !== currentUser.id) || '';
  }, [isGroup, conversation.participantIds, currentUser.id]);

  const directPeerOriginalName = useMemo(() => {
    if (!directPeerUid) return conversation.participantName;
    return conversation.participantDetails?.[directPeerUid]?.name || conversation.participantName;
  }, [directPeerUid, conversation]);

  const [aliasInput, setAliasInput] = useState('');
  const [editingMemberAliasUid, setEditingMemberAliasUid] = useState<string | null>(null);
  const [memberAliasValue, setMemberAliasValue] = useState('');

  // Group Info editing state
  const [groupNameInput, setGroupNameInput] = useState(conversation.participantName);
  const [descriptionInput, setDescriptionInput] = useState(conversation.description || '');
  const [rulesInput, setRulesInput] = useState(conversation.rules || '');
  const [inviteEnabledInput, setInviteEnabledInput] = useState(conversation.inviteEnabled !== false);
  const [requireApprovalInput, setRequireApprovalInput] = useState(
    Boolean(conversation.requireJoinApproval)
  );
  const [cropMediaMode, setCropMediaMode] = useState<'avatar' | 'cover' | null>(null);

  // Group Permissions state
  const [permsState, setPermsState] = useState<GroupPermissions>({
    ...DEFAULT_GROUP_PERMISSIONS,
    ...(conversation.permissions || {}),
  });

  // Member directory pagination + search
  const [memberSearch, setMemberSearch] = useState('');
  const [memberPage, setMemberPage] = useState(0);
  const [membersList, setMembersList] = useState<PaginatedMemberItem[]>([]);
  const [membersTotal, setMembersTotal] = useState(0);
  const [membersHasMore, setMembersHasMore] = useState(false);
  const [membersLoading, setMembersLoading] = useState(false);
  const [muteTargetUid, setMuteTargetUid] = useState<string | null>(null);

  // Add members search
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [addSearchText, setAddSearchText] = useState('');
  const [addCandidates, setAddCandidates] = useState<UserProfile[]>([]);

  // Real-time subcollections
  const [joinRequests, setJoinRequests] = useState<GroupJoinRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<GroupAuditLogEntry[]>([]);
  const [reports, setReports] = useState<ContentReport[]>([]);

  // Report box
  const [reportReason, setReportReason] = useState('');
  const [reportOpen, setReportOpen] = useState(false);

  // Sync local form values when conversation changes or modal opens
  useEffect(() => {
    if (!open) return;
    setGroupNameInput(conversation.participantName);
    setDescriptionInput(conversation.description || '');
    setRulesInput(conversation.rules || '');
    setInviteEnabledInput(conversation.inviteEnabled !== false);
    setRequireApprovalInput(Boolean(conversation.requireJoinApproval));
    setPermsState({ ...DEFAULT_GROUP_PERMISSIONS, ...(conversation.permissions || {}) });
    if (directPeerUid) {
      setAliasInput(contactAliases[directPeerUid]?.alias || '');
    }
  }, [open, conversation, directPeerUid, contactAliases]);

  useEffect(() => {
    if (!open || !isGroup || !isAuthenticated || conversation.id.startsWith('conv-')) return;
    const unsubReqs = subscribeGroupJoinRequests(conversation.id, setJoinRequests);
    const unsubLogs = subscribeGroupAuditLogs(conversation.id, setAuditLogs);
    const unsubReps = subscribeGroupReports(conversation.id, setReports);
    return () => {
      unsubReqs();
      unsubLogs();
      unsubReps();
    };
  }, [open, isGroup, isAuthenticated, conversation.id]);

  const loadMembersDirectory = useCallback(async () => {
    if (!isGroup) return;
    if (!isAuthenticated || conversation.id.startsWith('conv-')) {
      const ids = conversation.participantIds || [];
      const fallback = ids.map((uid) => ({
        uid,
        name: conversation.participantDetails?.[uid]?.name || 'Thành viên',
        username: conversation.participantDetails?.[uid]?.username || uid.slice(0, 8),
        avatarUrl: conversation.participantDetails?.[uid]?.avatarUrl || null,
        role: getClientGroupRole(conversation, uid),
        muted: conversation.mutedUsers?.[uid] || null,
      }));
      setMembersList(fallback);
      setMembersTotal(fallback.length);
      setMembersHasMore(false);
      return;
    }
    setMembersLoading(true);
    try {
      const res = await callGroupsApi('GET', {
        entity: 'group',
        action: 'list_members',
        targetId: conversation.id,
        search: memberSearch.trim(),
        page: memberPage,
        limit: 15,
      });
      setMembersList(res.members || []);
      setMembersTotal(Number(res.total || 0));
      setMembersHasMore(Boolean(res.hasMore));
    } catch {
      const ids = conversation.participantIds || [];
      const fallback = ids.map((uid) => ({
        uid,
        name: conversation.participantDetails?.[uid]?.name || 'Thành viên',
        username: conversation.participantDetails?.[uid]?.username || uid.slice(0, 8),
        avatarUrl: conversation.participantDetails?.[uid]?.avatarUrl || null,
        role: getClientGroupRole(conversation, uid),
        muted: conversation.mutedUsers?.[uid] || null,
      }));
      setMembersList(fallback);
      setMembersTotal(fallback.length);
      setMembersHasMore(false);
    } finally {
      setMembersLoading(false);
    }
  }, [isGroup, isAuthenticated, conversation, memberSearch, memberPage]);

  useEffect(() => {
    if (!open || !isGroup || tab !== 'members') return;
    const t = window.setTimeout(() => {
      void loadMembersDirectory();
    }, 150);
    return () => window.clearTimeout(t);
  }, [open, isGroup, tab, loadMembersDirectory]);

  useEffect(() => {
    if (!addMemberOpen || !isAuthenticated) return;
    const t = window.setTimeout(async () => {
      try {
        const res = await searchRegisteredUsersDetailed(addSearchText, currentUser.id, {
          maxResults: 12,
        });
        const existing = new Set(conversation.participantIds || []);
        setAddCandidates(res.users.filter((u) => !existing.has(u.id)));
      } catch {
        setAddCandidates([]);
      }
    }, 180);
    return () => window.clearTimeout(t);
  }, [addMemberOpen, addSearchText, isAuthenticated, currentUser.id, conversation.participantIds]);

  const handleSaveGroupInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setBusyAction(true);
    try {
      await callGroupsApi('POST', {
        entity: 'group',
        action: 'update_group_info',
        groupId: conversation.id,
        groupName: groupNameInput.trim(),
        description: descriptionInput.trim(),
        rules: rulesInput.trim(),
        inviteEnabled: inviteEnabledInput,
        requireJoinApproval: requireApprovalInput,
        actorName: currentUser.name,
      });
      pushToast('Đã cập nhật thông tin & nội quy nhóm.', 'success');
    } catch (err: any) {
      pushToast(err?.message || 'Không thể cập nhật thông tin nhóm.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveGroupMedia = async (blob: Blob, onProgress: (pct: number) => void) => {
    if (!cropMediaMode) return;
    const res = await uploadImageToCloudinary({
      file: blob,
      fileName: `${cropMediaMode}-${Date.now()}.jpg`,
      targetType: cropMediaMode === 'avatar' ? 'group_avatar' : 'group_cover',
      onProgress,
    });
    await callGroupsApi('POST', {
      entity: 'group',
      action: 'update_group_info',
      groupId: conversation.id,
      ...(cropMediaMode === 'avatar'
        ? { groupAvatar: res.secure_url }
        : { groupCover: res.secure_url }),
      actorName: currentUser.name,
    });
    pushToast(
      cropMediaMode === 'avatar' ? 'Đã cập nhật ảnh đại diện nhóm.' : 'Đã cập nhật ảnh bìa nhóm.',
      'success'
    );
  };

  const handleRegenerateInvite = async () => {
    setBusyAction(true);
    try {
      const res = await callGroupsApi('POST', {
        entity: 'group',
        action: 'generate_invite',
        groupId: conversation.id,
        actorName: currentUser.name,
      });
      pushToast(`Đã tạo mã mời mới: ${res.inviteCode}`, 'success');
    } catch (err: any) {
      pushToast(err?.message || 'Không thể tạo lại mã mời.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!conversation.inviteCode) return;
    const shareText = `${conversation.inviteCode}`;
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(shareText).catch(() => {});
    }
    pushToast(`Đã sao chép mã mời nhóm: ${conversation.inviteCode}`, 'success');
  };

  const handleSavePermissions = async () => {
    if (!isOwnerOrDeputy) return;
    setBusyAction(true);
    try {
      await callGroupsApi('POST', {
        entity: 'group',
        action: 'update_permissions',
        groupId: conversation.id,
        permissions: permsState,
        actorName: currentUser.name,
      });
      pushToast('Đã lưu phân quyền nhóm.', 'success');
    } catch (err: any) {
      pushToast(err?.message || 'Không thể lưu phân quyền nhóm.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAssignRole = async (targetUid: string, role: GroupRole) => {
    setBusyAction(true);
    try {
      await callGroupsApi('POST', {
        entity: 'group',
        action: 'assign_role',
        groupId: conversation.id,
        targetUid,
        role,
        actorName: currentUser.name,
      });
      pushToast(`Đã cập nhật vai trò: ${formatGroupRoleLabel(role)}.`, 'success');
      await loadMembersDirectory();
    } catch (err: any) {
      pushToast(err?.message || 'Không thể phân quyền thành viên.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleMuteMember = async (targetUid: string, durationMinutes: number) => {
    setBusyAction(true);
    try {
      await callGroupsApi('POST', {
        entity: 'group',
        action: 'mute_member',
        groupId: conversation.id,
        targetUid,
        durationMinutes,
        actorName: currentUser.name,
      });
      setMuteTargetUid(null);
      pushToast('Đã tạm tắt quyền gửi tin của thành viên.', 'info');
      await loadMembersDirectory();
    } catch (err: any) {
      pushToast(err?.message || 'Không thể mute thành viên.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleUnmuteMember = async (targetUid: string) => {
    setBusyAction(true);
    try {
      await callGroupsApi('POST', {
        entity: 'group',
        action: 'unmute_member',
        groupId: conversation.id,
        targetUid,
        actorName: currentUser.name,
      });
      pushToast('Đã mở lại quyền gửi tin cho thành viên.', 'success');
      await loadMembersDirectory();
    } catch (err: any) {
      pushToast(err?.message || 'Không thể bỏ mute.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleModerationAction = async (
    action: 'kick_member' | 'ban_member' | 'unban_member',
    targetUid: string
  ) => {
    setBusyAction(true);
    try {
      await callGroupsApi('POST', {
        entity: 'group',
        action,
        groupId: conversation.id,
        targetUid,
        actorName: currentUser.name,
      });
      pushToast(
        action === 'kick_member'
          ? 'Đã mời thành viên ra khỏi nhóm.'
          : action === 'ban_member'
            ? 'Đã cấm thành viên khỏi nhóm.'
            : 'Đã gỡ cấm thành viên.',
        'info'
      );
      await loadMembersDirectory();
    } catch (err: any) {
      pushToast(err?.message || 'Thao tác thất bại.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleLeaveGroup = async () => {
    setBusyAction(true);
    try {
      await callGroupsApi('POST', {
        entity: 'group',
        action: 'leave_group',
        groupId: conversation.id,
        actorName: currentUser.name,
      });
      pushToast('Bạn đã rời khỏi nhóm.', 'info');
      onClose();
    } catch (err: any) {
      pushToast(err?.message || 'Không thể rời khỏi nhóm.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportReason.trim()) return;
    setBusyAction(true);
    try {
      await callGroupsApi('POST', {
        entity: 'group',
        action: 'report_content',
        groupId: conversation.id,
        reason: reportReason.trim(),
        reportedUid: !isGroup ? directPeerUid : null,
        actorName: currentUser.name,
      });
      setReportReason('');
      setReportOpen(false);
      pushToast('Đã gửi báo cáo tới quản trị viên.', 'success');
    } catch (err: any) {
      pushToast(err?.message || 'Không thể gửi báo cáo.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  if (!isGroup) {
    const blocked = directPeerUid ? isUserBlocked(directPeerUid) : false;
    const currentAlias = directPeerUid ? contactAliases[directPeerUid] : undefined;
    const shownName = resolveDisplayName(directPeerUid, directPeerOriginalName);

    return (
      <Modal
        open={open}
        onClose={onClose}
        title="Thông tin liên hệ & Quyền riêng tư"
        maxWidthClass="max-w-md"
        darkSurface
      >
        <div className="space-y-4">
          <div className="flex items-center gap-3.5 p-3.5 rounded-2xl tami-glass-subtle">
            <Avatar src={conversation.participantAvatar} name={shownName} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="text-base font-bold text-[var(--tami-text-primary)] truncate">
                {shownName}
              </p>
              {currentAlias && (
                <p className="text-xs text-[var(--tami-accent-text)] truncate">
                  Tên gốc: {directPeerOriginalName}
                </p>
              )}
              <p className="text-xs text-[var(--tami-text-muted)] truncate">
                @{conversation.participantUsername}
              </p>
            </div>
            {directPeerUid && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openUserProfile(directPeerUid);
                }}
                className="min-h-[34px] px-3 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] hover:border-[#22C55E]"
              >
                Hồ sơ
              </button>
            )}
          </div>

          {directPeerUid && (
            <div className="p-3.5 rounded-2xl tami-glass-subtle space-y-2.5">
              <div>
                <p className="text-xs font-bold text-[var(--tami-text-primary)]">
                  Tên gợi nhớ riêng (Chỉ bạn nhìn thấy)
                </p>
                <p className="text-[11px] text-[var(--tami-text-muted)] mt-0.5">
                  Đặt biệt danh riêng để dễ nhận diện; đối phương không nhận thông báo và hồ sơ gốc không thay đổi.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={80}
                  value={aliasInput}
                  onChange={(e) => setAliasInput(e.target.value)}
                  placeholder={`Đặt tên gợi nhớ cho ${directPeerOriginalName}...`}
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-white/10 text-xs text-[#F4F6FB] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
                <GradientButton
                  size="sm"
                  disabled={!aliasInput.trim()}
                  onClick={() =>
                    void setAliasForContact(directPeerUid, aliasInput, directPeerOriginalName)
                  }
                >
                  Lưu
                </GradientButton>
              </div>
              {currentAlias && (
                <button
                  type="button"
                  onClick={() => {
                    setAliasInput('');
                    void removeAliasForContact(directPeerUid);
                  }}
                  className="text-[11px] font-bold text-red-400 hover:underline"
                >
                  Xóa tên gợi nhớ & khôi phục tên gốc
                </button>
              )}
            </div>
          )}

          {directPeerUid && (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  if (blocked) void unblockUserAccount(directPeerUid);
                  else void blockUserAccount(directPeerUid, shownName);
                }}
                className={`w-full min-h-[42px] px-4 rounded-2xl text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                  blocked
                    ? 'tami-glass-subtle text-emerald-400 border border-emerald-500/30'
                    : 'bg-red-500/12 text-red-400 border border-red-500/25 hover:bg-red-500/20'
                }`}
              >
                <Ban strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                <span>{blocked ? 'Bỏ chặn người dùng này' : 'Chặn người dùng (Ẩn trạng thái hai chiều)'}</span>
              </button>

              <button
                type="button"
                onClick={() => setReportOpen((v) => !v)}
                className="w-full min-h-[40px] px-4 rounded-2xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] flex items-center justify-center gap-2"
              >
                <Flag strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-400" />
                <span>Báo cáo nội dung vi phạm</span>
              </button>

              {reportOpen && (
                <form onSubmit={handleSubmitReport} className="space-y-2 p-3 rounded-2xl tami-glass-subtle">
                  <textarea
                    rows={2}
                    required
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    placeholder="Mô tả lý do báo cáo..."
                    className="w-full p-2.5 rounded-xl bg-white/10 text-xs text-[#F4F6FB] resize-none focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <GradientButton type="submit" size="sm" disabled={busyAction}>
                      Gửi báo cáo
                    </GradientButton>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={`Quản lý nhóm · ${conversation.participantName}`}
        maxWidthClass="max-w-2xl"
        darkSurface
      >
        <div className="space-y-4">
          {/* Role indicator & Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--tami-divider)]">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full tami-gradient-soft border border-[#22C55E]/35 text-[11px] font-bold text-[var(--tami-accent-text)]">
              <Shield strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>Vai trò của bạn: {formatGroupRoleLabel(myRole)}</span>
            </span>
            {conversation.communityId && (
              <span className="text-[11px] text-[var(--tami-text-muted)]">
                Nhóm con cộng đồng · Quyền quản trị độc lập
              </span>
            )}
          </div>

          <LiquidGlassSegmentedDock<GroupTabId>
            ariaLabel="Quản lý nhóm"
            size="sm"
            tone="dark"
            fullWidth={false}
            equalWidth={false}
            className="max-w-full overflow-x-auto no-scrollbar"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'info', label: 'Thông tin', icon: <Info strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" /> },
              {
                id: 'members',
                label: `Thành viên (${conversation.participantIds?.length || 0})`,
                icon: <Users strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />,
              },
              ...(isAdmin
                ? [
                    {
                      id: 'requests' as GroupTabId,
                      label: `Duyệt (${joinRequests.length})`,
                      icon: <UserCheck strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />,
                    },
                  ]
                : []),
              {
                id: 'permissions',
                label: 'Phân quyền',
                icon: <ShieldAlert strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />,
              },
              {
                id: 'logs',
                label: 'Nhật ký & Báo cáo',
                icon: <History strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />,
              },
            ]}
          />

          {/* TAB 1: INFO & RULES & INVITE */}
          {tab === 'info' && (
            <div className="space-y-4 max-h-[62vh] overflow-y-auto pr-1">
              <div className="relative h-28 rounded-2xl overflow-hidden tami-glass-subtle">
                {conversation.groupCover ? (
                  <img
                    src={conversation.groupCover}
                    alt={conversation.participantName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full tami-gradient opacity-25" />
                )}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setCropMediaMode('cover')}
                    className="absolute top-2.5 right-2.5 px-3 py-1.5 rounded-full bg-black/55 text-white text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <Camera strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                    <span>Ảnh bìa</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3.5">
                <div className="relative shrink-0">
                  <Avatar
                    src={conversation.groupAvatar || conversation.participantAvatar}
                    name={conversation.participantName}
                    size="lg"
                  />
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setCropMediaMode('avatar')}
                      aria-label="Đổi ảnh đại diện nhóm"
                      className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full tami-gradient text-white flex items-center justify-center shadow"
                    >
                      <Camera strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold text-[var(--tami-text-primary)] truncate">
                    {conversation.participantName}
                  </p>
                  <p className="text-xs text-[var(--tami-text-muted)]">
                    {conversation.participantIds?.length || 0} thành viên
                  </p>
                </div>
              </div>

              {/* Invite Code Box */}
              <div className="p-3.5 rounded-2xl tami-glass-subtle space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                    <Link2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
                    <span>Mã mời tham gia nhóm</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      conversation.inviteEnabled !== false
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-red-500/15 text-red-400'
                    }`}
                  >
                    {conversation.inviteEnabled !== false ? 'Đang mở' : 'Đang tắt'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-3 py-2 rounded-xl bg-white/10 text-xs font-mono font-bold tracking-wider text-[#F4F6FB]">
                    {conversation.inviteCode || 'Chưa có mã mời'}
                  </code>
                  {conversation.inviteCode && (
                    <button
                      type="button"
                      onClick={() => void handleCopyInvite()}
                      className="min-h-[36px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1"
                    >
                      <Copy strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                      <span>Sao chép</span>
                    </button>
                  )}
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleRegenerateInvite()}
                      title="Tạo mã mời mới"
                      className="min-h-[36px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1"
                    >
                      <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                      <span>Đổi mã</span>
                    </button>
                  )}
                </div>
              </div>

              <form onSubmit={handleSaveGroupInfo} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[var(--tami-text-secondary)]">
                    Tên nhóm
                  </label>
                  <input
                    type="text"
                    disabled={!isAdmin}
                    value={groupNameInput}
                    onChange={(e) => setGroupNameInput(e.target.value)}
                    className="w-full min-h-[40px] px-3.5 rounded-xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] disabled:opacity-70 focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[var(--tami-text-secondary)]">
                    Mô tả nhóm
                  </label>
                  <textarea
                    rows={2}
                    disabled={!isAdmin}
                    value={descriptionInput}
                    onChange={(e) => setDescriptionInput(e.target.value)}
                    placeholder="Giới thiệu mục đích nhóm..."
                    className="w-full p-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] resize-none disabled:opacity-70 focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[var(--tami-text-secondary)]">
                    Nội quy nhóm
                  </label>
                  <textarea
                    rows={3}
                    disabled={!isAdmin}
                    value={rulesInput}
                    onChange={(e) => setRulesInput(e.target.value)}
                    placeholder="Quy tắc ứng xử trong nhóm..."
                    className="w-full p-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] resize-none disabled:opacity-70 focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                  />
                </div>

                {isAdmin && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between p-3 rounded-2xl tami-glass-subtle">
                      <span className="text-xs font-bold text-[var(--tami-text-primary)]">
                        Cho phép tham gia bằng mã/liên kết mời
                      </span>
                      <IOSToggleSwitch
                        checked={inviteEnabledInput}
                        onChange={setInviteEnabledInput}
                        ariaLabel="Bật liên kết mời"
                        size="sm"
                      />
                    </div>
                    <div className="flex items-center justify-between p-3 rounded-2xl tami-glass-subtle">
                      <span className="text-xs font-bold text-[var(--tami-text-primary)]">
                        Phê duyệt thành viên mới trước khi vào
                      </span>
                      <IOSToggleSwitch
                        checked={requireApprovalInput}
                        onChange={setRequireApprovalInput}
                        ariaLabel="Phê duyệt tham gia"
                        size="sm"
                      />
                    </div>
                    <div className="flex justify-end">
                      <GradientButton type="submit" size="sm" disabled={busyAction}>
                        Lưu thông tin nhóm
                      </GradientButton>
                    </div>
                  </div>
                )}
              </form>

              <div className="pt-2 border-t border-[var(--tami-divider)] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setReportOpen((v) => !v)}
                  className="min-h-[38px] px-3.5 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] inline-flex items-center gap-1.5"
                >
                  <Flag strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-amber-400" />
                  <span>Báo cáo nhóm / Tin nhắn</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction || myRole === 'owner'}
                  onClick={() => void handleLeaveGroup()}
                  title={
                    myRole === 'owner'
                      ? 'Hãy chuyển quyền Trưởng nhóm cho người khác trước khi rời nhóm'
                      : 'Rời khỏi nhóm'
                  }
                  className="min-h-[38px] px-3.5 rounded-xl bg-red-500/12 border border-red-500/25 text-xs font-bold text-red-400 inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <LogOut strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  <span>{myRole === 'owner' ? 'Chuyển quyền để rời nhóm' : 'Rời khỏi nhóm'}</span>
                </button>
              </div>

              {reportOpen && (
                <form onSubmit={handleSubmitReport} className="space-y-2 p-3 rounded-2xl tami-glass-subtle">
                  <textarea
                    rows={2}
                    required
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    placeholder="Nhập nội dung cần báo cáo tới ban quản trị..."
                    className="w-full p-2.5 rounded-xl bg-white/10 text-xs text-[#F4F6FB] resize-none focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <GradientButton type="submit" size="sm" disabled={busyAction}>
                      Gửi báo cáo
                    </GradientButton>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* TAB 2: PAGINATED MEMBER DIRECTORY + SEARCH + RBAC */}
          {tab === 'members' && (
            <div className="space-y-3 max-h-[62vh] overflow-y-auto pr-1">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search
                    strokeWidth={TAMI_ICON_STROKE}
                    className="w-4 h-4 text-[var(--tami-text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
                  />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => {
                      setMemberSearch(e.target.value);
                      setMemberPage(0);
                    }}
                    placeholder="Tìm thành viên theo tên hoặc @username..."
                    className="w-full min-h-[38px] pl-9 pr-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                  />
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setAddMemberOpen((v) => !v)}
                    className="min-h-[38px] px-3.5 rounded-xl tami-gradient text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <UserPlus strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                    <span>Thêm thành viên</span>
                  </button>
                )}
              </div>

              {addMemberOpen && isAdmin && (
                <div className="p-3 rounded-2xl tami-glass-subtle space-y-2 border border-[#22C55E]/30">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--tami-text-primary)]">
                      Mời thành viên vào nhóm
                    </span>
                    <LiquidGlassCloseButton
                      size="xs"
                      tone="dark"
                      onClick={() => setAddMemberOpen(false)}
                      ariaLabel="Đóng mời thành viên"
                    />
                  </div>
                  <input
                    type="text"
                    value={addSearchText}
                    onChange={(e) => setAddSearchText(e.target.value)}
                    placeholder="Nhập tên hoặc @username..."
                    className="w-full min-h-[36px] px-3 rounded-xl bg-white/10 text-xs text-[#F4F6FB] focus:outline-none"
                  />
                  <div className="max-h-40 overflow-y-auto divide-y divide-[var(--tami-divider)]">
                    {addCandidates.length === 0 ? (
                      <p className="text-[11px] text-[var(--tami-text-muted)] py-3 text-center">
                        Không có tài khoản mới phù hợp.
                      </p>
                    ) : (
                      addCandidates.map((cand) => (
                        <div key={cand.id} className="py-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Avatar src={cand.avatarUrl} name={cand.name} size="sm" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold truncate">
                                {resolveDisplayName(cand.id, cand.name)}
                              </p>
                              <p className="text-[10px] text-[var(--tami-text-muted)] truncate">
                                @{cand.username}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={async () => {
                              setBusyAction(true);
                              try {
                                await callGroupsApi('POST', {
                                  entity: 'group',
                                  action: 'invite_members',
                                  groupId: conversation.id,
                                  members: [
                                    {
                                      uid: cand.id,
                                      name: cand.name,
                                      username: cand.username,
                                      avatarUrl: cand.avatarUrl || null,
                                    },
                                  ],
                                  actorName: currentUser.name,
                                });
                                pushToast(`Đã thêm ${cand.name} vào nhóm.`, 'success');
                                setAddCandidates((prev) => prev.filter((x) => x.id !== cand.id));
                                await loadMembersDirectory();
                              } catch (err: any) {
                                pushToast(err?.message || 'Không thể thêm thành viên.', 'error');
                              } finally {
                                setBusyAction(false);
                              }
                            }}
                            className="min-h-[30px] px-2.5 rounded-lg tami-gradient text-white text-[11px] font-bold"
                          >
                            Thêm
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {membersLoading ? (
                <p className="py-6 text-center text-xs text-[var(--tami-text-muted)]">
                  Đang tải danh sách thành viên...
                </p>
              ) : (
                <div className="divide-y divide-[var(--tami-divider)]">
                  {membersList.map((m) => {
                    const isSelf = m.uid === currentUser.id;
                    const displayName = resolveDisplayName(m.uid, m.name);
                    const hasAlias = Boolean(contactAliases[m.uid]?.alias);
                    const canMod =
                      !isSelf &&
                      isAdmin &&
                      getGroupRoleRank(myRole) > getGroupRoleRank(m.role);
                    const canAssignRole =
                      !isSelf &&
                      (myRole === 'owner' ||
                        (myRole === 'deputy' && getGroupRoleRank(m.role) < getGroupRoleRank('deputy')));

                    return (
                      <div key={m.uid} className="py-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              openUserProfile(m.uid);
                            }}
                            className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                          >
                            <Avatar src={m.avatarUrl || undefined} name={displayName} size="sm" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-[var(--tami-text-primary)] truncate">
                                  {displayName}
                                  {isSelf ? ' (Bạn)' : ''}
                                </span>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold tami-glass-subtle text-[var(--tami-accent-text)]">
                                  {formatGroupRoleLabel(m.role)}
                                </span>
                                {m.muted && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400">
                                    Đang bị tắt tiếng
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                                @{m.username}
                                {hasAlias ? ` · Tên gốc: ${m.name}` : ''}
                              </p>
                            </div>
                          </button>

                          {!isSelf && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMemberAliasUid(editingMemberAliasUid === m.uid ? null : m.uid);
                                  setMemberAliasValue(contactAliases[m.uid]?.alias || '');
                                }}
                                title="Đặt tên gợi nhớ riêng"
                                className="px-2 py-1 rounded-lg tami-glass-subtle text-[10px] font-bold text-[var(--tami-text-secondary)]"
                              >
                                Tên gợi nhớ
                              </button>

                              {canMod && (
                                <>
                                  {m.muted ? (
                                    <button
                                      type="button"
                                      disabled={busyAction}
                                      onClick={() => void handleUnmuteMember(m.uid)}
                                      className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 text-[10px] font-bold"
                                    >
                                      Bỏ mute
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setMuteTargetUid(muteTargetUid === m.uid ? null : m.uid)
                                      }
                                      title="Tắt tiếng"
                                      className="p-1.5 rounded-lg tami-glass-subtle text-amber-400"
                                    >
                                      <VolumeX strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busyAction}
                                    onClick={() => void handleModerationAction('kick_member', m.uid)}
                                    title="Mời ra khỏi nhóm"
                                    className="p-1.5 rounded-lg tami-glass-subtle text-amber-400"
                                  >
                                    <UserMinus strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyAction}
                                    onClick={() => void handleModerationAction('ban_member', m.uid)}
                                    title="Cấm khỏi nhóm"
                                    className="p-1.5 rounded-lg bg-red-500/15 text-red-400"
                                  >
                                    <Ban strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Role selector for Owner / Deputy */}
                        {canAssignRole && (
                          <div className="flex items-center gap-1.5 pl-9 flex-wrap">
                            <span className="text-[10px] text-[var(--tami-text-muted)]">Phân quyền:</span>
                            {(
                              (myRole as string) === 'owner'
                                ? (['owner', 'leader', 'deputy', 'admin', 'member'] as GroupRole[])
                                : (myRole as string) === 'leader'
                                  ? (['leader', 'deputy', 'admin', 'member'] as GroupRole[])
                                  : (['admin', 'member'] as GroupRole[])
                            ).map((r) => (
                              <button
                                key={r}
                                type="button"
                                disabled={busyAction || m.role === r}
                                onClick={() => void handleAssignRole(m.uid, r)}
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors ${
                                  m.role === r
                                    ? 'tami-gradient text-white'
                                    : 'tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)]'
                                }`}
                              >
                                {r === 'owner'
                                  ? 'Chuyển Chủ nhóm'
                                  : r === 'leader'
                                    ? 'Trưởng nhóm'
                                    : formatGroupRoleLabel(r)}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Mute duration presets */}
                        {muteTargetUid === m.uid && (
                          <div className="pl-9 flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] text-amber-400 font-bold">Thời hạn mute:</span>
                            {[
                              { min: 15, label: '15 phút' },
                              { min: 60, label: '1 giờ' },
                              { min: 1440, label: '24 giờ' },
                              { min: 0, label: 'Vô thời hạn' },
                            ].map((opt) => (
                              <button
                                key={opt.min}
                                type="button"
                                disabled={busyAction}
                                onClick={() => void handleMuteMember(m.uid, opt.min)}
                                className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-400 text-[10px] font-bold hover:bg-amber-500/25"
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Inline private alias quick editor */}
                        {editingMemberAliasUid === m.uid && (
                          <div className="pl-9 flex items-center gap-2">
                            <input
                              type="text"
                              value={memberAliasValue}
                              onChange={(e) => setMemberAliasValue(e.target.value)}
                              placeholder={`Tên gợi nhớ riêng cho ${m.name}...`}
                              className="flex-1 min-h-[32px] px-2.5 rounded-lg bg-white/10 text-[11px] text-[#F4F6FB] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                if (!memberAliasValue.trim()) return;
                                await setAliasForContact(m.uid, memberAliasValue, m.name);
                                setEditingMemberAliasUid(null);
                              }}
                              className="px-2.5 min-h-[32px] rounded-lg tami-gradient text-white text-[11px] font-bold"
                            >
                              Lưu
                            </button>
                            {hasAlias && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await removeAliasForContact(m.uid);
                                  setEditingMemberAliasUid(null);
                                }}
                                className="px-2 min-h-[32px] rounded-lg bg-red-500/15 text-red-400 text-[11px] font-bold"
                              >
                                Xóa
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination Footer */}
              <div className="pt-2 border-t border-[var(--tami-divider)] flex items-center justify-between text-xs text-[var(--tami-text-muted)]">
                <span>Tổng: {membersTotal} thành viên</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={memberPage === 0}
                    onClick={() => setMemberPage((p) => Math.max(0, p - 1))}
                    className="w-8 h-8 rounded-xl tami-glass-subtle flex items-center justify-center disabled:opacity-40"
                  >
                    <ChevronLeft strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  </button>
                  <span className="tabular-nums font-bold px-1">Trang {memberPage + 1}</span>
                  <button
                    type="button"
                    disabled={!membersHasMore}
                    onClick={() => setMemberPage((p) => p + 1)}
                    className="w-8 h-8 rounded-xl tami-glass-subtle flex items-center justify-center disabled:opacity-40"
                  >
                    <ChevronRight strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Banned Users Section */}
              {isAdmin && conversation.bannedUsers && conversation.bannedUsers.length > 0 && (
                <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/20 space-y-2">
                  <p className="text-xs font-bold text-red-400">
                    Danh sách đã cấm ({conversation.bannedUsers.length})
                  </p>
                  <div className="space-y-1.5">
                    {conversation.bannedUsers.map((bUid) => (
                      <div key={bUid} className="flex items-center justify-between text-xs">
                        <span className="font-mono text-[11px] text-[var(--tami-text-secondary)]">
                          {resolveDisplayName(bUid, bUid)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleModerationAction('unban_member', bUid)}
                          className="px-2.5 py-1 rounded-lg tami-glass-subtle text-[11px] font-bold text-emerald-400"
                        >
                          Gỡ cấm
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: JOIN REQUEST APPROVAL QUEUE */}
          {tab === 'requests' && isAdmin && (
            <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
              {joinRequests.length === 0 ? (
                <p className="py-10 text-center text-xs text-[var(--tami-text-muted)]">
                  Không có yêu cầu tham gia nào đang chờ phê duyệt.
                </p>
              ) : (
                joinRequests.map((req) => (
                  <div
                    key={req.id}
                    className="p-3 rounded-2xl tami-glass-subtle flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar src={req.requesterAvatar} name={req.requesterName} size="sm" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[var(--tami-text-primary)] truncate">
                          {req.requesterName}
                        </p>
                        <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                          @{req.requesterUsername || req.requesterId.slice(0, 8)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={async () => {
                          setBusyAction(true);
                          try {
                            await callGroupsApi('POST', {
                              entity: 'group',
                              action: 'review_join_request',
                              groupId: conversation.id,
                              requestId: req.id,
                              requesterId: req.requesterId,
                              requesterName: req.requesterName,
                              requesterUsername: req.requesterUsername,
                              requesterAvatar: req.requesterAvatar || null,
                              decision: 'reject',
                              actorName: currentUser.name,
                            });
                            pushToast('Đã từ chối yêu cầu tham gia.', 'info');
                          } finally {
                            setBusyAction(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl tami-glass-subtle text-xs font-bold text-red-400"
                      >
                        Từ chối
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={async () => {
                          setBusyAction(true);
                          try {
                            await callGroupsApi('POST', {
                              entity: 'group',
                              action: 'review_join_request',
                              groupId: conversation.id,
                              requestId: req.id,
                              requesterId: req.requesterId,
                              requesterName: req.requesterName,
                              requesterUsername: req.requesterUsername,
                              requesterAvatar: req.requesterAvatar || null,
                              decision: 'approve',
                              actorName: currentUser.name,
                            });
                            pushToast(`Đã phê duyệt ${req.requesterName} vào nhóm.`, 'success');
                          } finally {
                            setBusyAction(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl tami-gradient text-white text-xs font-bold inline-flex items-center gap-1"
                      >
                        <Check strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                        <span>Duyệt</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 4: GRANULAR GROUP PERMISSIONS */}
          {tab === 'permissions' && (
            <div className="space-y-3.5 max-h-[60vh] overflow-y-auto pr-1">
              {!isOwnerOrDeputy && (
                <p className="px-3 py-2 rounded-xl bg-amber-500/12 text-amber-400 text-xs font-semibold">
                  Chỉ Trưởng nhóm và Phó nhóm có quyền thay đổi cài đặt phân quyền này.
                </p>
              )}

              <div className="space-y-2">
                <p className="text-xs font-bold text-[var(--tami-text-secondary)]">
                  Chế độ gửi tin nhắn trong nhóm
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'all', label: 'Tất cả thành viên' },
                      { id: 'admins_only', label: 'Chỉ Trưởng/Phó & QTV' },
                      { id: 'custom', label: 'Tùy chỉnh chi tiết' },
                    ] as const
                  ).map((modeOpt) => (
                    <button
                      key={modeOpt.id}
                      type="button"
                      disabled={!isOwnerOrDeputy}
                      onClick={() =>
                        setPermsState((prev) => ({ ...prev, sendMode: modeOpt.id }))
                      }
                      className={`min-h-[40px] px-3 rounded-xl text-xs font-bold transition-all disabled:opacity-70 ${
                        permsState.sendMode === modeOpt.id
                          ? 'tami-gradient text-white shadow-sm'
                          : 'tami-glass-subtle text-[var(--tami-text-secondary)]'
                      }`}
                    >
                      {modeOpt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-[var(--tami-divider)] rounded-2xl tami-glass-subtle px-3.5">
                {(
                  [
                    { key: 'allowImages', label: 'Thành viên gửi hình ảnh' },
                    { key: 'allowVideos', label: 'Thành viên gửi video' },
                    { key: 'allowFiles', label: 'Thành viên gửi tệp tin tài liệu' },
                    { key: 'allowLinks', label: 'Thành viên gửi liên kết web (URL)' },
                    { key: 'allowVoice', label: 'Thành viên gửi tin nhắn thoại' },
                    { key: 'allowStickers', label: 'Thành viên gửi nhãn dán' },
                    { key: 'allowPolls', label: 'Thành viên tạo bình chọn' },
                    { key: 'allowPin', label: 'Thành viên thường được ghim tin nhắn' },
                    { key: 'allowMentionEveryone', label: 'Cho phép nhắc @all / @everyone' },
                  ] as Array<{ key: keyof GroupPermissions; label: string }>
                ).map((item) => (
                  <div key={item.key} className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-[var(--tami-text-primary)]">
                      {item.label}
                    </span>
                    <IOSToggleSwitch
                      checked={Boolean(permsState[item.key])}
                      onChange={(val) => {
                        if (!isOwnerOrDeputy) return;
                        setPermsState((prev) => ({ ...prev, [item.key]: val }));
                      }}
                      ariaLabel={item.label}
                      size="sm"
                    />
                  </div>
                ))}
              </div>

              {isOwnerOrDeputy && (
                <div className="flex justify-end pt-1">
                  <GradientButton
                    size="sm"
                    disabled={busyAction}
                    onClick={() => void handleSavePermissions()}
                  >
                    Lưu phân quyền nhóm
                  </GradientButton>
                </div>
              )}
            </div>
          )}

          {/* TAB 5: AUDIT LOGS & CONTENT REPORTS */}
          {tab === 'logs' && (
            <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
              {reports.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-amber-400">
                    Báo cáo vi phạm ({reports.length})
                  </p>
                  <div className="space-y-2">
                    {reports.map((rep) => (
                      <div
                        key={rep.id}
                        className="p-3 rounded-2xl tami-glass-subtle flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[var(--tami-text-primary)]">
                            {rep.reporterName || 'Thành viên'} ·{' '}
                            <span
                              className={
                                rep.status === 'pending' ? 'text-amber-400' : 'text-emerald-400'
                              }
                            >
                              {rep.status === 'pending' ? 'Chờ xử lý' : 'Đã xử lý'}
                            </span>
                          </p>
                          <p className="text-xs text-[var(--tami-text-secondary)] mt-0.5">
                            {rep.reason}
                          </p>
                        </div>
                        {isAdmin && rep.status === 'pending' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await callGroupsApi('POST', {
                                entity: 'group',
                                action: 'resolve_report',
                                groupId: conversation.id,
                                reportId: rep.id,
                                status: 'resolved',
                                actorName: currentUser.name,
                              });
                              pushToast('Đã đánh dấu xử lý báo cáo.', 'success');
                            }}
                            className="px-2.5 py-1 rounded-xl tami-gradient text-white text-[11px] font-bold shrink-0"
                          >
                            Xong
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-bold text-[var(--tami-text-secondary)]">
                  Nhật ký kiểm toán quản trị (Immutable Audit Logs)
                </p>
                {auditLogs.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--tami-text-muted)]">
                    Chưa có nhật ký quản trị nào.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--tami-divider)]">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="py-2 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[var(--tami-text-primary)]">
                            <span>{log.actorName || log.actorUid}</span>{' '}
                            <span className="text-[10px] px-1.5 py-0.5 rounded tami-glass-subtle text-[var(--tami-accent-text)]">
                              {log.actorRole}
                            </span>{' '}
                            · <span className="font-bold">{log.action}</span>
                          </p>
                          {log.details && (
                            <p className="text-[11px] text-[var(--tami-text-muted)] mt-0.5">
                              {log.details}
                            </p>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <span
                            className={`text-[10px] font-bold ${
                              log.outcome === 'denied' ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            {log.outcome === 'denied' ? 'Từ chối' : 'Thành công'}
                          </span>
                          <p className="text-[10px] text-[var(--tami-text-muted)] tabular-nums">
                            {new Date(log.createdAtMs).toLocaleTimeString('vi-VN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </Modal>

      <ImageCropModal
        open={cropMediaMode !== null}
        onClose={() => setCropMediaMode(null)}
        title={cropMediaMode === 'avatar' ? 'Ảnh đại diện nhóm' : 'Ảnh bìa nhóm'}
        aspectRatio={cropMediaMode === 'avatar' ? 1 : 16 / 5}
        circleMask={cropMediaMode === 'avatar'}
        outputWidth={cropMediaMode === 'avatar' ? 512 : 1280}
        darkSurface
        onSaveCropped={handleSaveGroupMedia}
      />
    </>
  );
}
