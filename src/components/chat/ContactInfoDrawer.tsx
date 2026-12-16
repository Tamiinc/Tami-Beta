import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Bell,
  BellOff,
  Check,
  ChevronRight,
  Clock,
  Copy,
  EyeOff,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  MessageCircle,
  Pencil,
  Pin,
  PinOff,
  Search,
  Shield,
  Smartphone,
  Star,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { Avatar } from '@/src/components/ui/Avatar';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import {
  SolidPhoneSvgIcon,
  SolidVideoSvgIcon,
  TAMI_ICON_STROKE,
  VerifiedGradientBadge,
} from '@/src/components/ui/TamiIcons';
import { getUserProfile } from '@/src/lib/firebase/authService';
import type { UserPresenceState } from '@/src/lib/firebase/presenceService';
import type { ChatConversation, UserProfile, UserVerificationSummary } from '@/src/types/tami';

interface ContactInfoDrawerProps {
  open: boolean;
  onClose: () => void;
  conversation: ChatConversation;
  currentUid: string;
  peerUid: string | null;
  displayName: string;
  peerPresence: UserPresenceState;
  peerPresenceLabel: string;
  peerVerification?: UserVerificationSummary;
  isBlocked: boolean;
  followingIds: string[];
  allConversations: ChatConversation[];
  notificationPermission: 'default' | 'granted' | 'denied' | 'unsupported';
  onRequestBrowserNotifications: () => Promise<'default' | 'granted' | 'denied' | 'unsupported'>;
  onStartVoiceCall: () => void;
  onStartVideoCall: () => void;
  onOpenSearchMessages: () => void;
  onOpenMediaLibrary: () => void;
  onOpenWallpaperPicker: () => void;
  onOpenGroupManagement: () => void;
  onCreateGroupWithPeer: (peer: UserProfile) => void;
  onSelectConversation: (convId: string) => void;
  onSetAlias: (uid: string, alias: string, originalName?: string) => Promise<void>;
  onRemoveAlias: (uid: string) => Promise<void>;
  onTogglePin: () => Promise<void>;
  onToggleMute: () => Promise<void>;
  onToggleFavorite: () => Promise<void>;
  onToggleHide: () => Promise<void>;
  onStartSecretChat: (peer: UserProfile) => Promise<void>;
  onSetDisappearingTimer: (seconds: number) => Promise<void>;
  onToggleBlock: () => Promise<void>;
  onDeleteForMe: () => Promise<void>;
  onDeleteForEveryone: () => Promise<void>;
}

const DISAPPEARING_OPTIONS = [
  { seconds: 0, label: 'Tắt tin nhắn tự hủy' },
  { seconds: 30, label: '30 giây' },
  { seconds: 300, label: '5 phút' },
  { seconds: 3600, label: '1 giờ' },
  { seconds: 86400, label: '24 giờ' },
  { seconds: 604800, label: '7 ngày' },
];

export function ContactInfoDrawer({
  open,
  onClose,
  conversation,
  currentUid,
  peerUid,
  displayName,
  peerPresence,
  peerPresenceLabel,
  peerVerification,
  isBlocked,
  followingIds,
  allConversations,
  notificationPermission,
  onRequestBrowserNotifications,
  onStartVoiceCall,
  onStartVideoCall,
  onOpenSearchMessages,
  onOpenMediaLibrary,
  onOpenWallpaperPicker,
  onOpenGroupManagement,
  onCreateGroupWithPeer,
  onSelectConversation,
  onSetAlias,
  onRemoveAlias,
  onTogglePin,
  onToggleMute,
  onToggleFavorite,
  onToggleHide,
  onStartSecretChat,
  onSetDisappearingTimer,
  onToggleBlock,
  onDeleteForMe,
  onDeleteForEveryone,
}: ContactInfoDrawerProps) {
  const [peerProfile, setPeerProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  // Inline states
  const [editingAlias, setEditingAlias] = useState(false);
  const [aliasInput, setAliasInput] = useState('');
  const [aliasBusy, setAliasBusy] = useState(false);
  const [copiedContact, setCopiedContact] = useState(false);

  const [showMutualGroups, setShowMutualGroups] = useState(false);
  const [showDisappearingPicker, setShowDisappearingPicker] = useState(false);
  const [confirmPanel, setConfirmPanel] = useState<
    null | 'secret' | 'block' | 'delete'
  >(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || conversation.isGroup || !peerUid) {
      setPeerProfile(null);
      return;
    }
    let active = true;
    setLoadingProfile(true);
    getUserProfile(peerUid)
      .then((prof) => {
        if (active) setPeerProfile(prof);
      })
      .catch(() => {
        if (active) setPeerProfile(null);
      })
      .finally(() => {
        if (active) setLoadingProfile(false);
      });
    return () => {
      active = false;
    };
  }, [open, conversation.isGroup, peerUid]);

  useEffect(() => {
    setConfirmPanel(null);
    setActionError(null);
    setEditingAlias(false);
    setShowDisappearingPicker(false);
    setShowMutualGroups(false);
  }, [conversation.id, open]);

  const mutualGroups = useMemo(() => {
    if (!peerUid || conversation.isGroup) return [];
    return allConversations.filter(
      (c) =>
        c.isGroup &&
        c.id !== conversation.id &&
        (c.participantIds || []).includes(peerUid) &&
        (c.participantIds || []).includes(currentUid)
    );
  }, [allConversations, conversation.id, conversation.isGroup, currentUid, peerUid]);

  const permittedPhone = useMemo(() => {
    if (!peerProfile || conversation.isGroup || isBlocked) return null;
    const raw = (peerProfile.publicPhone || peerProfile.phone || '').trim();
    if (!raw) return null;
    const policy = peerProfile.showPhoneTo || 'nobody';
    if (policy === 'everyone') return raw;
    if (policy === 'followers' && peerUid && followingIds.includes(peerUid)) return raw;
    return null;
  }, [peerProfile, conversation.isGroup, isBlocked, peerUid, followingIds]);

  const contactCopyValue =
    permittedPhone ||
    peerProfile?.publicContact ||
    (peerProfile?.username ? `@${peerProfile.username}` : '') ||
    displayName;

  const fallbackPeerProfile: UserProfile | null = peerUid
    ? peerProfile || {
        id: peerUid,
        name: conversation.participantName || displayName,
        username: conversation.participantName.toLowerCase().replace(/\s+/g, '_'),
        email: '',
        bio: '',
        location: '',
        roleLabel: '',
        avatarUrl: conversation.participantAvatar,
        joinedAt: '',
        postsCount: 0,
        followersCount: 0,
        followingCount: 0,
      }
    : null;

  const disappearingActive = (conversation.disappearingSeconds || 0) > 0;
  const disappearingLabel =
    DISAPPEARING_OPTIONS.find((o) => o.seconds === (conversation.disappearingSeconds || 0))
      ?.label || `${conversation.disappearingSeconds}s`;

  const handleCopyContact = async () => {
    if (!contactCopyValue) return;
    try {
      await navigator.clipboard.writeText(contactCopyValue);
      setCopiedContact(true);
      window.setTimeout(() => setCopiedContact(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveAlias = async () => {
    if (!peerUid || aliasBusy) return;
    setAliasBusy(true);
    setActionError(null);
    try {
      const clean = aliasInput.trim();
      if (!clean) {
        await onRemoveAlias(peerUid);
      } else {
        await onSetAlias(peerUid, clean, peerProfile?.name || conversation.participantName);
      }
      setEditingAlias(false);
    } catch (err: any) {
      setActionError(err?.message || 'Không thể lưu biệt danh riêng.');
    } finally {
      setAliasBusy(false);
    }
  };

  const runAction = async (fn: () => Promise<void>) => {
    if (actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await fn();
    } catch (err: any) {
      setActionError(err?.message || 'Thao tác không thành công. Vui lòng thử lại.');
    } finally {
      setActionBusy(false);
    }
  };

  if (!open) return null;

  return (
    <aside
      aria-label="Thông tin liên hệ và cài đặt hội thoại"
      className="dark [color-scheme:dark] w-full sm:w-[370px] lg:w-[390px] h-full shrink-0 bg-[#12151E]/98 backdrop-blur-2xl border-l border-white/[0.08] text-[#F4F6FB] flex flex-col overflow-hidden z-30 absolute inset-0 sm:static"
    >
      {/* Top Bar */}
      <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0 bg-[#151824]/90">
        <h3 className="text-sm font-bold text-white truncate">
          {conversation.isGroup ? 'Thông tin nhóm' : 'Thông tin người liên hệ'}
        </h3>
        <LiquidGlassCloseButton
          size="sm"
          tone="dark"
          onClick={onClose}
          ariaLabel="Đóng thông tin liên hệ"
        />
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-5 space-y-5">
        {/* Header Identity Card */}
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="relative">
            <Avatar
              src={conversation.participantAvatar}
              name={displayName}
              size="lg"
              className={
                peerPresence.isOnline && peerPresence.showLastSeen && !isBlocked
                  ? 'ring-2 ring-emerald-400/75'
                  : 'ring-1 ring-white/10'
              }
            />
          </div>

          <div className="space-y-1 max-w-full">
            <div className="flex items-center justify-center gap-1.5">
              <h2 className="text-base font-bold text-white truncate max-w-[260px]">
                {displayName}
              </h2>
              {peerVerification?.verificationStatus === 'verified' && (
                <VerifiedGradientBadge
                  type={peerVerification.verificationType || 'personal'}
                  size={15}
                  businessName={peerVerification.businessLegalName}
                />
              )}
              {!conversation.isGroup && peerUid && (
                <button
                  type="button"
                  onClick={() => {
                    setAliasInput(displayName);
                    setEditingAlias((prev) => !prev);
                  }}
                  title="Chỉnh sửa biệt danh riêng"
                  aria-label="Chỉnh sửa biệt danh riêng"
                  className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-white/[0.08] transition-colors"
                >
                  <Pencil strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {conversation.isSecret && (
              <p className="text-[11px] font-semibold text-amber-400 inline-flex items-center gap-1">
                <Shield className="w-3.5 h-3.5" />
                <span>Hội thoại bí mật</span>
              </p>
            )}

            {!conversation.isGroup &&
              peerPresence.showLastSeen &&
              peerPresence.status !== 'unknown' &&
              !isBlocked && (
                <p className="text-xs text-[#9CA3AF]">{peerPresenceLabel}</p>
              )}

            {!conversation.isGroup && (
              <div className="flex items-center justify-center gap-2 pt-0.5 text-xs text-[#B8BFD0]">
                <span className="truncate max-w-[220px]">
                  {loadingProfile
                    ? 'Đang tải liên hệ...'
                    : permittedPhone ||
                      peerProfile?.publicContact ||
                      (peerProfile?.username ? `@${peerProfile.username}` : 'Tami Chat')}
                </span>
                {contactCopyValue && (
                  <button
                    type="button"
                    onClick={() => void handleCopyContact()}
                    title="Sao chép thông tin liên hệ"
                    aria-label="Sao chép thông tin liên hệ"
                    className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#B8BFD0] hover:text-white transition-colors"
                  >
                    {copiedContact ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Inline Private Nickname Editor */}
          {editingAlias && peerUid && (
            <div className="w-full p-3 rounded-2xl bg-[#191D2A] border border-white/[0.08] space-y-2 text-left">
              <p className="text-[11px] font-semibold text-[#B8BFD0]">
                Biệt danh riêng (chỉ hiển thị với bạn)
              </p>
              <input
                type="text"
                maxLength={60}
                value={aliasInput}
                onChange={(e) => setAliasInput(e.target.value)}
                placeholder="Để trống để khôi phục tên gốc..."
                className="w-full min-h-[36px] px-3 rounded-xl bg-[#11141E] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-[#22C55E]"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={aliasBusy}
                  onClick={() => setEditingAlias(false)}
                  className="px-3 py-1.5 rounded-lg bg-white/[0.06] text-[11px] font-semibold text-[#B8BFD0]"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={aliasBusy}
                  onClick={() => void handleSaveAlias()}
                  className="px-3 py-1.5 rounded-lg tami-gradient text-[11px] font-bold text-white disabled:opacity-50"
                >
                  {aliasBusy ? 'Đang lưu...' : 'Lưu biệt danh'}
                </button>
              </div>
            </div>
          )}

          {/* 4 Quick Actions */}
          <div className="grid grid-cols-4 gap-2 w-full pt-2">
            <button
              type="button"
              onClick={onClose}
              className="p-2.5 rounded-2xl bg-[#191D2A] hover:bg-[#23283A] active:scale-95 border border-white/[0.07] flex flex-col items-center gap-1.5 transition-all"
            >
              <MessageCircle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#F4F6FB]" />
              <span className="text-[11px] font-semibold text-[#B8BFD0] whitespace-nowrap">
                Nhắn tin
              </span>
            </button>

            <button
              type="button"
              disabled={isBlocked}
              onClick={onStartVoiceCall}
              className="p-2.5 rounded-2xl bg-[#191D2A] hover:bg-[#23283A] active:scale-95 border border-white/[0.07] flex flex-col items-center gap-1.5 transition-all disabled:opacity-40"
            >
              <SolidPhoneSvgIcon size={17} className="text-[#F4F6FB]" />
              <span className="text-[11px] font-semibold text-[#B8BFD0] whitespace-nowrap">
                Gọi điện
              </span>
            </button>

            <button
              type="button"
              disabled={isBlocked}
              onClick={onStartVideoCall}
              className="p-2.5 rounded-2xl bg-[#191D2A] hover:bg-[#23283A] active:scale-95 border border-white/[0.07] flex flex-col items-center gap-1.5 transition-all disabled:opacity-40"
            >
              <SolidVideoSvgIcon size={18} className="text-[#F4F6FB]" />
              <span className="text-[11px] font-semibold text-[#B8BFD0] whitespace-nowrap">
                Gọi video
              </span>
            </button>

            {permittedPhone ? (
              <a
                href={`tel:${permittedPhone.replace(/\s+/g, '')}`}
                className="p-2.5 rounded-2xl bg-[#191D2A] hover:bg-[#23283A] active:scale-95 border border-white/[0.07] flex flex-col items-center gap-1.5 transition-all"
              >
                <SolidPhoneSvgIcon size={16} className="w-4 h-4 text-emerald-400" />
                <span className="text-[11px] font-semibold text-[#B8BFD0] whitespace-nowrap">
                  Di động
                </span>
              </a>
            ) : (
              <button
                type="button"
                disabled
                title="Người dùng chưa chia sẻ số điện thoại"
                className="p-2.5 rounded-2xl bg-[#191D2A]/60 border border-white/[0.05] flex flex-col items-center gap-1.5 opacity-40 cursor-not-allowed"
              >
                <Smartphone strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#8A93A6]" />
                <span className="text-[11px] font-semibold text-[#8A93A6] whitespace-nowrap">
                  Di động
                </span>
              </button>
            )}
          </div>
        </div>

        {actionError && (
          <p className="text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-3 py-2">
            {actionError}
          </p>
        )}

        {/* Group A: Quản lý tin nhắn */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold text-[#8A93A6] px-1">Quản lý tin nhắn</p>
          <div className="rounded-2xl bg-[#181C28] border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
            <button
              type="button"
              onClick={onOpenSearchMessages}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors"
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                <Search strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#9CA3AF]" />
                <span>Tìm tin nhắn</span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#8A93A6]" />
            </button>

            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void runAction(onTogglePin)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors disabled:opacity-50"
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                {conversation.isPinned ? (
                  <PinOff strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
                ) : (
                  <Pin strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#9CA3AF]" />
                )}
                <span>{conversation.isPinned ? 'Bỏ ghim trò chuyện' : 'Ghim trò chuyện'}</span>
              </span>
              <span className="text-[11px] font-semibold text-[#8A93A6]">
                {conversation.isPinned ? 'Đã ghim' : 'Tắt'}
              </span>
            </button>

            <div className="px-3.5 py-3 space-y-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void runAction(onToggleMute)}
                className="w-full flex items-center justify-between gap-3 text-left disabled:opacity-50"
              >
                <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                  {conversation.isMuted ? (
                    <BellOff strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#8A93A6]" />
                  ) : (
                    <Bell strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
                  )}
                  <span>Thông báo cuộc trò chuyện</span>
                </span>
                <span className="text-[11px] font-semibold text-[#8A93A6]">
                  {conversation.isMuted ? 'Đang tắt' : 'Đang bật'}
                </span>
              </button>

              {notificationPermission !== 'granted' && notificationPermission !== 'unsupported' && (
                <div className="flex items-center justify-between gap-2 pl-6 text-[11px] text-[#8A93A6]">
                  <span>
                    {notificationPermission === 'denied'
                      ? 'Trình duyệt đang chặn quyền thông báo'
                      : 'Chưa cấp quyền thông báo hệ thống'}
                  </span>
                  {notificationPermission === 'default' && (
                    <button
                      type="button"
                      onClick={() => void onRequestBrowserNotifications()}
                      className="text-[#4ADE80] font-semibold hover:underline shrink-0"
                    >
                      Bật ngay
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenMediaLibrary}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors"
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                <FolderOpen strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#9CA3AF]" />
                <span>Ảnh, video, liên kết & tài liệu</span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#8A93A6]" />
            </button>

            <button
              type="button"
              onClick={onOpenWallpaperPicker}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors"
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#9CA3AF]" />
                <span>Đổi hình nền cuộc trò chuyện</span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#8A93A6]" />
            </button>
          </div>
        </div>

        {/* Group B: Kết nối và quản lý */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold text-[#8A93A6] px-1">Kết nối và quản lý</p>
          <div className="rounded-2xl bg-[#181C28] border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void runAction(onToggleFavorite)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors disabled:opacity-50"
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                <Star
                  strokeWidth={TAMI_ICON_STROKE}
                  className={`w-4 h-4 ${conversation.isFavorite ? 'text-amber-400 fill-amber-400' : 'text-[#9CA3AF]'}`}
                />
                <span>
                  {conversation.isFavorite ? 'Xóa khỏi yêu thích' : 'Thêm vào yêu thích'}
                </span>
              </span>
              <span className="text-[11px] font-semibold text-[#8A93A6]">
                {conversation.isFavorite ? 'Đã thích' : ''}
              </span>
            </button>

            {conversation.isGroup ? (
              <button
                type="button"
                onClick={onOpenGroupManagement}
                className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors"
              >
                <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                  <Users strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#9CA3AF]" />
                  <span>Quản lý thành viên & cài đặt nhóm</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#8A93A6]" />
              </button>
            ) : (
              <>
                {fallbackPeerProfile && (
                  <button
                    type="button"
                    onClick={() => onCreateGroupWithPeer(fallbackPeerProfile)}
                    className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors"
                  >
                    <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                      <UserPlus strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#9CA3AF]" />
                      <span>Tạo nhóm với {displayName}</span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#8A93A6]" />
                  </button>
                )}

                <div>
                  <button
                    type="button"
                    onClick={() => setShowMutualGroups((prev) => !prev)}
                    className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors"
                  >
                    <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                      <Users strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#9CA3AF]" />
                      <span>Xem nhóm chung</span>
                    </span>
                    <span className="text-[11px] font-semibold text-[#8A93A6] tabular-nums">
                      {mutualGroups.length} nhóm
                    </span>
                  </button>

                  {showMutualGroups && (
                    <div className="px-3 pb-3 space-y-1.5 bg-[#131620]">
                      {mutualGroups.length === 0 ? (
                        <p className="text-[11px] text-[#8A93A6] px-2 py-2">
                          Hai bạn chưa tham gia nhóm chung nào.
                        </p>
                      ) : (
                        mutualGroups.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => onSelectConversation(g.id)}
                            className="w-full p-2 rounded-xl bg-[#1A1E2B] hover:bg-[#23283B] flex items-center gap-2.5 text-left transition-colors"
                          >
                            <Avatar src={g.participantAvatar} name={g.participantName} size="sm" />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-[#F4F6FB] truncate">
                                {g.participantName}
                              </p>
                              <p className="text-[10px] text-[#8A93A6] tabular-nums">
                                {(g.participantIds || []).length} thành viên
                              </p>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {!conversation.isSecret && fallbackPeerProfile && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmPanel((prev) => (prev === 'secret' ? null : 'secret'))
                    }
                    className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors"
                  >
                    <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                      <Lock strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-400" />
                      <span>Tạo hội thoại bí mật</span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#8A93A6]" />
                  </button>
                )}

                {confirmPanel === 'secret' && fallbackPeerProfile && (
                  <div className="p-3.5 bg-[#131620] space-y-2.5">
                    <p className="text-xs font-bold text-amber-400">
                      Mở luồng hội thoại bí mật với {displayName}
                    </p>
                    <p className="text-[11px] text-[#B8BFD0] leading-relaxed">
                      Cuộc trò chuyện bí mật tách biệt hoàn toàn lịch sử với đoạn chat thường, chỉ hai tài khoản tham gia mới có quyền truy cập và hỗ trợ khóa PIN hoặc tự hủy tin nhắn. Bạn có thể bật thêm E2EE trong menu bảo mật nếu thiết bị đối phương hỗ trợ.
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmPanel(null)}
                        className="px-3 py-1.5 rounded-xl bg-white/[0.06] text-xs font-semibold text-[#B8BFD0]"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void runAction(async () => {
                            await onStartSecretChat(fallbackPeerProfile);
                            setConfirmPanel(null);
                          })
                        }
                        className="px-3.5 py-1.5 rounded-xl tami-gradient text-xs font-bold text-white disabled:opacity-50"
                      >
                        {actionBusy ? 'Đang mở...' : 'Xác nhận mở'}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Group C: Quyền riêng tư */}
        <div className="space-y-1.5 pb-4">
          <p className="text-[11px] font-bold text-[#8A93A6] px-1">Quyền riêng tư</p>
          <div className="rounded-2xl bg-[#181C28] border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void runAction(onToggleHide)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors disabled:opacity-50"
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                <EyeOff strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#9CA3AF]" />
                <span>{conversation.isHidden ? 'Khôi phục từ mục Đã ẩn' : 'Ẩn hội thoại'}</span>
              </span>
              <span className="text-[11px] font-semibold text-[#8A93A6]">
                {conversation.isHidden ? 'Đang ẩn' : ''}
              </span>
            </button>

            <div>
              <button
                type="button"
                onClick={() => setShowDisappearingPicker((prev) => !prev)}
                className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors"
              >
                <span className="flex items-center gap-2.5 text-xs font-semibold text-[#F4F6FB]">
                  <Clock strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#9CA3AF]" />
                  <span>Tin nhắn tự hủy</span>
                </span>
                <span
                  className={`text-[11px] font-semibold ${
                    disappearingActive ? 'text-[#4ADE80]' : 'text-[#8A93A6]'
                  }`}
                >
                  {disappearingActive ? `Đang bật · ${disappearingLabel}` : 'Đang tắt'}
                </span>
              </button>

              {showDisappearingPicker && (
                <div className="p-2.5 bg-[#131620] space-y-1">
                  {DISAPPEARING_OPTIONS.map((opt) => {
                    const selected = (conversation.disappearingSeconds || 0) === opt.seconds;
                    return (
                      <button
                        key={opt.seconds}
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void runAction(async () => {
                            await onSetDisappearingTimer(opt.seconds);
                            setShowDisappearingPicker(false);
                          })
                        }
                        className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                          selected
                            ? 'bg-[#252A3D] text-[#4ADE80]'
                            : 'text-[#B8BFD0] hover:bg-white/[0.06] hover:text-white'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {selected && <Check className="w-3.5 h-3.5 text-[#4ADE80]" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {!conversation.isGroup && peerUid && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmPanel((prev) => (prev === 'block' ? null : 'block'))
                  }
                  className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.05] text-left transition-colors"
                >
                  <span className="flex items-center gap-2.5 text-xs font-semibold text-amber-400">
                    <Ban strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                    <span>{isBlocked ? 'Bỏ chặn người dùng' : 'Chặn người dùng'}</span>
                  </span>
                </button>

                {confirmPanel === 'block' && (
                  <div className="p-3.5 bg-[#131620] space-y-2.5">
                    <p className="text-[11px] text-[#B8BFD0] leading-relaxed">
                      {isBlocked
                        ? 'Sau khi bỏ chặn, hai bạn có thể nhắn tin và gọi điện lại bình thường.'
                        : 'Người bị chặn sẽ không thể gửi tin nhắn mới hoặc gọi cho bạn.'}
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmPanel(null)}
                        className="px-3 py-1.5 rounded-xl bg-white/[0.06] text-xs font-semibold text-[#B8BFD0]"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void runAction(async () => {
                            await onToggleBlock();
                            setConfirmPanel(null);
                          })
                        }
                        className="px-3.5 py-1.5 rounded-xl bg-amber-500/90 hover:bg-amber-500 text-xs font-bold text-black disabled:opacity-50"
                      >
                        {actionBusy ? 'Đang xử lý...' : isBlocked ? 'Xác nhận bỏ chặn' : 'Xác nhận chặn'}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() =>
                setConfirmPanel((prev) => (prev === 'delete' ? null : 'delete'))
              }
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-red-500/10 text-left transition-colors"
            >
              <span className="flex items-center gap-2.5 text-xs font-semibold text-red-400">
                <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                <span>Xóa cuộc trò chuyện</span>
              </span>
            </button>

            {confirmPanel === 'delete' && (
              <div className="p-3.5 bg-[#131620] space-y-2.5">
                <p className="text-xs font-bold text-red-400">Chọn cách xóa cuộc trò chuyện</p>
                <p className="text-[11px] text-[#B8BFD0] leading-relaxed">
                  Xóa ở phía tôi chỉ xóa lịch sử hiển thị trên tài khoản của bạn. Thu hồi phía mọi người chỉ thu hồi các tin nhắn do chính bạn đã gửi theo đúng quyền.
                </p>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      void runAction(async () => {
                        await onDeleteForMe();
                        setConfirmPanel(null);
                      })
                    }
                    className="w-full py-2 px-3 rounded-xl bg-red-500/85 hover:bg-red-500 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {actionBusy ? 'Đang xử lý...' : 'Xóa ở phía tôi'}
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      void runAction(async () => {
                        await onDeleteForEveryone();
                        setConfirmPanel(null);
                      })
                    }
                    className="w-full py-2 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-bold text-[#F4F6FB] disabled:opacity-50"
                  >
                    Thu hồi toàn bộ tin nhắn của tôi
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmPanel(null)}
                    className="w-full py-1.5 text-[11px] font-semibold text-[#8A93A6] hover:text-white"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
