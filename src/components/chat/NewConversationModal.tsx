import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  KeyRound,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  UserPlus,
  UserRound,
  Users,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { Avatar } from '@/src/components/ui/Avatar';
import { GradientButton } from '@/src/components/ui/GradientButton';
import {
  PresenceSvgBadge,
  SolidPhoneSvgIcon,
  SolidVideoSvgIcon,
  TAMI_ICON_STROKE,
} from '@/src/components/ui/TamiIcons';
import { searchRegisteredUsersDetailed } from '@/src/lib/firebase/authService';
import {
  formatLastSeenLabel,
  subscribeUserPresence,
  type UserPresenceState,
} from '@/src/lib/firebase/presenceService';
import { callGroupsApi } from '@/src/lib/firebase/groupCommunityService';
import { useAppState } from '@/src/context/AppStateContext';
import type { UserProfile } from '@/src/types/tami';

interface NewConversationModalProps {
  open: boolean;
  onClose: () => void;
  currentUid: string;
  initialMode?: 'direct' | 'group' | 'invite';
  initialSelectedMembers?: UserProfile[];
  onStartDirect: (peer: UserProfile) => Promise<void>;
  onViewProfile: (uid: string) => void;
  onCreateGroup: (groupName: string, members: UserProfile[]) => Promise<void>;
  onJoinedGroup?: (groupId: string) => void;
}

function DiscoveredUserRow({
  user,
  mode,
  selected,
  submitting,
  onStartDirect,
  onStartCall,
  onViewProfile,
  onToggleMember,
}: {
  user: UserProfile;
  mode: 'direct' | 'group';
  selected: boolean;
  submitting: boolean;
  onStartDirect: (peer: UserProfile) => Promise<void>;
  onStartCall: (peer: UserProfile, isVideo: boolean) => Promise<void>;
  onViewProfile: (uid: string) => void;
  onToggleMember: (peer: UserProfile) => void;
}) {
  const { currentUser, followingIds, isUserBlocked, resolveDisplayName } = useAppState();
  const isBlocked = isUserBlocked(user.id);
  const isFollower = followingIds.includes(user.id);
  const displayName = resolveDisplayName(user.id, user.name);

  const [presence, setPresence] = useState<UserPresenceState>({
    isOnline: false,
    inCall: false,
    status: 'unknown',
    lastSeen: null,
    showLastSeen: user.showLastSeen ?? true,
    presencePrivacy: user.presencePrivacy || (user.showLastSeen === false ? 'nobody' : 'everyone'),
  });

  useEffect(() => {
    return subscribeUserPresence(user.id, setPresence, {
      currentUid: currentUser.id,
      isBlocked,
      isFollower,
    });
  }, [user.id, currentUser.id, isBlocked, isFollower]);

  const presenceLabel = formatLastSeenLabel(presence, 'vi');

  return (
    <div className="py-2.5 px-2 flex items-center justify-between gap-2.5 hover:bg-[var(--tami-glass-subtle)] rounded-xl transition-colors">
      <button
        type="button"
        disabled={submitting}
        onClick={() => {
          if (mode === 'direct') {
            onViewProfile(user.id);
          } else {
            onToggleMember(user);
          }
        }}
        className="flex items-center gap-3 min-w-0 flex-1 text-left"
      >
        <div className="relative shrink-0">
          <Avatar src={user.avatarUrl} name={displayName} size="md" />
          <span className="absolute -bottom-0.5 -right-0.5">
            <PresenceSvgBadge isOnline={presence.isOnline} status={presence.status} size={13} />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-[var(--tami-text-primary)] truncate">
            {displayName}
          </p>
          <p className="text-xs text-[var(--tami-text-muted)] truncate">
            @{user.username}
            <span className="mx-1">·</span>
            <span className={presence.status === 'online' ? 'text-emerald-500 font-semibold' : ''}>
              {presenceLabel}
            </span>
          </p>
        </div>
      </button>

      {mode === 'direct' ? (
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void onStartCall(user, false)}
            title="Gọi thoại"
            aria-label={`Gọi thoại cho ${user.name}`}
            className="w-8 h-8 rounded-xl tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] inline-flex items-center justify-center transition-colors"
          >
            <SolidPhoneSvgIcon size={15} className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void onStartCall(user, true)}
            title="Gọi video"
            aria-label={`Gọi video cho ${user.name}`}
            className="w-8 h-8 rounded-xl tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] inline-flex items-center justify-center transition-colors"
          >
            <SolidVideoSvgIcon size={16} className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onViewProfile(user.id)}
            title="Xem hồ sơ"
            aria-label={`Xem hồ sơ của ${user.name}`}
            className="min-h-[32px] px-2.5 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] inline-flex items-center gap-1 transition-colors"
          >
            <UserRound strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Hồ sơ</span>
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void onStartDirect(user)}
            className="min-h-[32px] px-3 rounded-xl tami-gradient text-white text-xs font-bold inline-flex items-center gap-1 shadow-sm hover:brightness-105 active:scale-95 transition-all disabled:opacity-50"
          >
            <MessageCircle strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>Nhắn tin</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onToggleMember(user)}
          aria-label={`Chọn ${user.name}`}
          className={`w-6 h-6 rounded-full flex items-center justify-center border shrink-0 transition-colors ${
            selected
              ? 'tami-gradient border-transparent text-white'
              : 'border-[var(--tami-glass-border)]'
          }`}
        >
          {selected && <Check strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />}
        </button>
      )}
    </div>
  );
}

export function NewConversationModal({
  open,
  onClose,
  currentUid,
  initialMode = 'direct',
  initialSelectedMembers = [],
  onStartDirect,
  onViewProfile,
  onCreateGroup,
  onJoinedGroup,
}: NewConversationModalProps) {
  const { currentUser, startCall, pushToast, resolveDisplayName } = useAppState();
  const [mode, setMode] = useState<'direct' | 'group' | 'invite'>(initialMode);
  const [queryText, setQueryText] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [matchedSelf, setMatchedSelf] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<UserProfile[]>(initialSelectedMembers);
  const [submitting, setSubmitting] = useState(false);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setSelectedMembers(initialSelectedMembers);
    }
  }, [open, initialMode, initialSelectedMembers]);

  const runSearch = useCallback(
    async (text: string) => {
      const seq = ++searchSeqRef.current;
      setLoading(true);
      setSearchError(null);
      try {
        const res = await searchRegisteredUsersDetailed(text, currentUid, { throwOnError: true });
        if (seq !== searchSeqRef.current) return;
        setUsers(res.users);
        setMatchedSelf(res.matchedSelf);
      } catch (err: any) {
        if (seq !== searchSeqRef.current) return;
        const msg = err?.message || 'Không thể tìm kiếm tài khoản trên Firestore.';
        setSearchError(msg);
        setUsers([]);
        setMatchedSelf(false);
      } finally {
        if (seq === searchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [currentUid]
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      await runSearch(queryText);
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, queryText, runSearch]);

  const toggleMember = (u: UserProfile) => {
    setSelectedMembers((prev) =>
      prev.some((m) => m.id === u.id) ? prev.filter((m) => m.id !== u.id) : [...prev, u]
    );
  };

  const handleGroupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim() || selectedMembers.length === 0) return;
    setSubmitting(true);
    try {
      await onCreateGroup(groupName.trim(), selectedMembers);
      setGroupName('');
      setSelectedMembers([]);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinByInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteCode.trim()) return;
    setSubmitting(true);
    try {
      const res = await callGroupsApi<{
        groupId: string;
        status: 'joined' | 'already_member' | 'pending_approval';
      }>('POST', {
        entity: 'group',
        action: 'join_by_invite',
        inviteCode: inviteCode.trim(),
        actorName: currentUser.name,
        actorUsername: currentUser.username,
        actorAvatar: currentUser.avatarUrl,
      });
      if (res.status === 'pending_approval') {
        pushToast('Đã gửi yêu cầu tham gia nhóm. Vui lòng chờ quản trị viên phê duyệt.', 'info');
      } else {
        pushToast(
          res.status === 'already_member' ? 'Bạn đã là thành viên nhóm này.' : 'Đã tham gia nhóm thành công!',
          'success'
        );
        onJoinedGroup?.(res.groupId);
      }
      setInviteCode('');
      onClose();
    } catch (err: any) {
      pushToast(err?.message || 'Mã mời không hợp lệ hoặc đã hết hạn.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Tìm tài khoản & Trò chuyện mới" darkSurface>
      <div className="space-y-4">
        {/* Mode tabs */}
        <LiquidGlassSegmentedDock<'direct' | 'group' | 'invite'>
          ariaLabel="Chế độ trò chuyện mới"
          size="sm"
          tone="dark"
          value={mode}
          onChange={setMode}
          options={[
            {
              id: 'direct',
              label: 'Nhắn 1–1',
              icon: <UserPlus strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />,
            },
            {
              id: 'group',
              label: 'Tạo nhóm',
              icon: <Users strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />,
            },
            {
              id: 'invite',
              label: 'Mã mời',
              icon: <KeyRound strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />,
            },
          ]}
        />

        {mode === 'invite' ? (
          <form onSubmit={handleJoinByInvite} className="space-y-3 py-1">
            <p className="text-xs text-[var(--tami-text-secondary)] leading-relaxed">
              Nhập mã mời nhóm (ví dụ: <strong>TAMI-XXXXXX</strong>) để tham gia hoặc gửi yêu cầu phê duyệt vào nhóm.
            </p>
            <input
              type="text"
              required
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Nhập mã mời nhóm..."
              className="w-full min-h-[42px] px-3.5 rounded-2xl tami-glass-subtle text-sm font-mono text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />
            <GradientButton fullWidth size="md" type="submit" disabled={!inviteCode.trim() || submitting}>
              {submitting ? 'Đang tham gia...' : 'Tham gia nhóm bằng mã'}
            </GradientButton>
          </form>
        ) : (
          <>
            {mode === 'group' && (
              <input
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Nhập tên nhóm trò chuyện..."
                className="w-full min-h-[40px] px-3.5 rounded-xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
              />
            )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(queryText);
          }}
          className="relative"
        >
          <Search
            strokeWidth={TAMI_ICON_STROKE}
            className="w-4 h-4 text-[var(--tami-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
          />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Tìm theo tên hiển thị, @username hoặc email công khai..."
            className="w-full min-h-[42px] pl-10 pr-9 rounded-xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
          />
          {queryText && (
            <LiquidGlassCloseButton
              size="xs"
              tone="dark"
              onClick={() => setQueryText('')}
              ariaLabel="Xóa từ khóa"
              className="!absolute right-1.5 top-1/2 -translate-y-1/2"
            />
          )}
        </form>

        <div className="max-h-72 overflow-y-auto divide-y divide-[var(--tami-divider)]">
          {loading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--tami-text-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[#22C55E]" />
              <span>Đang tìm tài khoản trên Tami Chat...</span>
            </div>
          ) : searchError ? (
            <div className="py-5 px-3 rounded-2xl bg-red-500/10 border border-red-500/25 text-center space-y-2.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-red-400">
                <AlertCircle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
                <span>Không thể truy vấn danh sách tài khoản</span>
              </div>
              <p className="text-[11px] text-[var(--tami-text-secondary)] leading-relaxed">
                {searchError}
              </p>
              {searchError.includes('AUTH_REQUIRED') ? (
                <div className="pt-1">
                  <a
                    href="#/login"
                    onClick={onClose}
                    className="min-h-[34px] px-4 rounded-xl tami-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm hover:brightness-105 transition-all"
                  >
                    <span>Đăng nhập ngay</span>
                  </a>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void runSearch(queryText)}
                  className="min-h-[32px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  <span>Thử lại</span>
                </button>
              )}
            </div>
          ) : users.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--tami-text-muted)] leading-relaxed px-4">
              {matchedSelf
                ? `Từ khóa "${queryText.trim()}" khớp với chính tài khoản của bạn (@${currentUser.username}). Hãy nhập tên hoặc @username của người dùng khác.`
                : queryText.trim()
                  ? `Không tìm thấy tài khoản nào khớp với "${queryText.trim()}". Thử tìm theo tên hiển thị (không cần dấu), @username hoặc email đã bật cho phép tìm kiếm.`
                  : 'Chưa tìm thấy thành viên khác đã đăng ký. Khi tài khoản thứ 2 đăng nhập, hồ sơ sẽ tự động hiển thị tại đây.'}
            </p>
          ) : (
            users.map((u) => (
              <DiscoveredUserRow
                key={u.id}
                user={u}
                mode={mode}
                selected={selectedMembers.some((m) => m.id === u.id)}
                submitting={submitting}
                onStartDirect={async (peer) => {
                  setSubmitting(true);
                  try {
                    await onStartDirect(peer);
                    onClose();
                  } finally {
                    setSubmitting(false);
                  }
                }}
                onStartCall={async (peer, isVideo) => {
                  onClose();
                  await startCall(
                    peer.id,
                    resolveDisplayName(peer.id, peer.name),
                    isVideo,
                    undefined,
                    peer.avatarUrl
                  );
                }}
                onViewProfile={(uid) => {
                  onClose();
                  onViewProfile(uid);
                }}
                onToggleMember={toggleMember}
              />
            ))
          )}
        </div>

        {mode === 'group' && (
          <GradientButton
            fullWidth
            size="md"
            disabled={!groupName.trim() || selectedMembers.length === 0 || submitting}
            onClick={handleGroupSubmit}
          >
            Tạo nhóm ({selectedMembers.length} thành viên)
          </GradientButton>
        )}
          </>
        )}
      </div>
    </Modal>
  );
}
