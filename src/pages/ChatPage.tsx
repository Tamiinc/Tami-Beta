import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { ImageStagingModal, StagingImageItem } from '@/src/components/chat/ImageStagingModal';
import { processImageByQuality } from '@/src/lib/media/imageQualityProcessor';
import { ImageUploadQuality } from '@/src/types/tami';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  BarChart3,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Film,
  Forward,
  Heart,
  History,
  Image as ImageIcon,
  KeyRound,
  Lock,
  MapPin,
  Maximize2,
  MessageCircle,
  MessageSquare,
  Mic,
  Monitor,
  Paperclip,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Pencil,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Smile,
  Sparkles,
  Square,
  Star,
  Sticker,
  Timer,
  Trash2,
  Undo2,
  Unlock,
  UserCheck,
  UserMinus,
  UserX,
  Users,
  Volume2,
  VolumeX,
  Wallpaper,
} from 'lucide-react';
import { motion } from 'motion/react';
import { Avatar } from '@/src/components/ui/Avatar';
import { TamiLogo } from '@/src/components/ui/TamiLogo';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { E2EEModal } from '@/src/components/chat/E2EEModal';
import { ChatLockModal, type ChatLockModalMode } from '@/src/components/chat/ChatLockModal';
import { NewConversationModal } from '@/src/components/chat/NewConversationModal';
import { GroupManagementModal } from '@/src/components/chat/GroupManagementModal';
import { CreatePollModal } from '@/src/components/chat/CreatePollModal';
import { LiquidPlusButton } from '@/src/components/chat/LiquidPlusButton';
import { MyDocumentsModal, type DocTab } from '@/src/components/chat/MyDocumentsModal';
import { ContactInfoDrawer } from '@/src/components/chat/ContactInfoDrawer';
import { MessageSearchDrawer } from '@/src/components/chat/MessageSearchDrawer';
import { WallpaperPickerModal } from '@/src/components/chat/WallpaperPickerModal';
import { FileFormatSvgIcon } from '@/src/components/chat/FileFormatSvgIcon';
import { HiddenChatPinModal, type HiddenChatPinMode } from '@/src/components/chat/HiddenChatPinModal';
import { TamiPcWelcomeScreen } from '@/src/components/chat/TamiPcWelcomeScreen';
import { useIsDesktop } from '@/src/lib/platform/platformDetection';
import { TamiAudioPlayer } from '@/src/components/chat/TamiAudioPlayer';
import { TamiVideoPlayer } from '@/src/components/chat/TamiVideoPlayer';
import { TamiStickerArtwork } from '@/src/components/chat/TamiStickerArt';
import { ImageCropModal } from '@/src/components/media/ImageCropModal';
import { ChatUtilityModal, type UtilityModalType } from '@/src/components/chat/ChatUtilityModal';
import { OsmMapView } from '@/src/components/map/OsmMapView';
import { TamiCloudWorkspace } from '@/src/components/cloud/TamiCloudWorkspace';
import {
  loadTamiAiMessages,
  TAMI_AI_THREAD_ID,
  TamiAiLogoImg,
  TamiAiWorkspace,
  type TamiAiMessage,
} from '@/src/components/ai/TamiAiWorkspace';
import {
  analyzeMessageSafety,
  getSafetyCategoryLabel,
  loadMessageFilterSettings,
  subscribeMessageFilterSettings,
  type MessageFilterSettings,
} from '@/src/lib/chat/messageSafetyFilter';
import { chatTtsManager } from '@/src/lib/audio/chatTtsManager';

const InternalFileViewer = lazy(() =>
  import('@/src/components/chat/InternalFileViewer').then((m) => ({
    default: m.InternalFileViewer,
  }))
);
const ChatAiMessengerDrawer = lazy(() =>
  import('@/src/components/ai/ChatAiMessengerDrawer').then((m) => ({
    default: m.ChatAiMessengerDrawer,
  }))
);
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import {
  PresenceSvgBadge,
  SolidPhoneSvgIcon,
  SolidVideoSvgIcon,
  TAMI_ICON_STROKE,
  VerifiedGradientBadge,
} from '@/src/components/ui/TamiIcons';
import {
  extractVideoFileMetadata,
  uploadImageToCloudinary,
} from '@/src/lib/firebase/mediaService';
import {
  EMOJI_CATEGORIES,
  QUICK_REACTION_EMOJIS,
  TAMI_STICKERS,
  getFavoriteStickerIds,
  getRecentStickerIds,
  pushRecentStickerId,
  toggleFavoriteStickerId,
} from '@/src/components/chat/stickerData';
import { auth } from '@/src/lib/firebase/config';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';
import {
  DISAPPEARING_TIMER_OPTIONS,
  formatDisappearingTimerLabel,
} from '@/src/lib/firebase/chatService';
import {
  formatLastSeenLabel,
  subscribeUserPresence,
  type UserPresenceState,
} from '@/src/lib/firebase/presenceService';
import {
  clearTypingSignal,
  sendTypingSignal,
  subscribeConversationTyping,
} from '@/src/lib/firebase/typingService';
import {
  callGroupsApi,
  canUserSendMessageInGroup,
  isClientGroupAdmin,
} from '@/src/lib/firebase/groupCommunityService';
import {
  CHAT_FILE_ACCEPT_ATTR,
  deleteSentChatMessageFile,
  detectMediaType,
  downloadAuthorizedChatFile,
  fetchAuthorizedChatFileBlob,
  fetchAuthorizedChatMediaUrl,
  formatFileSize,
  getFileCategoryMeta,
  replaceSentChatMessageFile,
  startAttachmentUpload,
  validateUploadFile,
  type ManagedUploadHandle,
} from '@/src/lib/firebase/storageService';
import {
  getUserProfile,
  normalizeSearchText,
  searchRegisteredUsersDetailed,
} from '@/src/lib/firebase/authService';
import {
  TAMI_CLOUD_LOGO_URL,
  type ChatConversation,
  type ChatMediaType,
  type ChatMessage,
  type MessageReplyRef,
  type TypingUserState,
  type UserProfile,
} from '@/src/types/tami';

interface PendingAttachment {
  id: string;
  file: File;
  previewUrl?: string;
  thumbnailUrl?: string;
  durationSec?: number;
  mediaType: ChatMediaType;
  progress: number;
  bytesTransferred: number;
  status: 'queued' | 'encrypting' | 'uploading' | 'paused' | 'success' | 'error';
  error?: string;
  uploadHandle?: ManagedUploadHandle;
  cancelFn?: () => void;
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatRemainingCountdown(expiresAtMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
  if (diffSec < 60) return `Còn ${diffSec}s`;
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `Còn ${mins}p ${secs}s`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    return mins > 0 ? `Còn ${hrs}g ${mins}p` : `Còn ${hrs}g`;
  }
  const days = Math.ceil(diffSec / 86400);
  return `Còn ${days} ngày`;
}

function getMessageDayKey(ms?: number): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatMessageDayDivider(ms: number): string {
  const target = new Date(ms);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / 86400000);
  if (diffDays === 0) return 'Hôm nay';
  if (diffDays === 1) return 'Hôm qua';
  return `${String(target.getDate()).padStart(2, '0')}/${String(target.getMonth() + 1).padStart(2, '0')}/${target.getFullYear()}`;
}

function getOwnBubbleStyleClass(style?: string): string {
  switch (style) {
    case 'emerald':
      return 'bg-emerald-600/90 text-white shadow-sm border border-emerald-400/30';
    case 'indigo':
      return 'bg-indigo-600/90 text-white shadow-sm border border-indigo-400/30';
    case 'amber':
      return 'bg-amber-600/90 text-white shadow-sm border border-amber-400/30';
    case 'glass':
      return 'bg-[#1D2231]/82 text-[#F4F6FB] shadow-sm border border-white/15 backdrop-blur-md';
    case 'gradient':
    default:
      return 'bg-gradient-to-br from-[#16A34A]/34 via-[#22C55E]/24 to-[#DC2626]/32 border border-white/[0.16] text-[#F4F6FB] shadow-[0_6px_20px_-6px_rgba(22,163,74,0.32)]';
  }
}

function getCompactBubbleRadiusClass(
  isOwn: boolean,
  isSamePrev: boolean,
  isSameNext: boolean
): string {
  if (isOwn) {
    if (!isSamePrev && !isSameNext) return 'rounded-[22px] rounded-br-[8px]';
    if (!isSamePrev && isSameNext) return 'rounded-[22px] rounded-br-[8px]';
    if (isSamePrev && isSameNext) return 'rounded-[22px] rounded-tr-[8px] rounded-br-[8px]';
    return 'rounded-[22px] rounded-tr-[8px]';
  }
  if (!isSamePrev && !isSameNext) return 'rounded-[22px] rounded-bl-[8px]';
  if (!isSamePrev && isSameNext) return 'rounded-[22px] rounded-bl-[8px]';
  if (isSamePrev && isSameNext) return 'rounded-[22px] rounded-tl-[8px] rounded-bl-[8px]';
  return 'rounded-[22px] rounded-tl-[8px]';
}

function ConversationPresenceRow({
  conv,
  currentUid,
  isSelected,
  isLocked,
  isBlocked,
  onSelect,
  onLongPress,
}: {
  conv: ChatConversation;
  currentUid: string;
  isSelected: boolean;
  isLocked?: boolean;
  isBlocked?: boolean;
  onSelect: () => void;
  onLongPress?: (
    conv: ChatConversation,
    displayName: string,
    peerUid: string,
    clientX: number,
    clientY: number
  ) => void;
}) {
  const { verifiedUsersMap, followingIds, isUserBlocked, resolveDisplayName } = useAppState();
  const peerUid = !conv.isGroup
    ? conv.participantIds?.find((id) => id !== currentUid) || ''
    : '';
  const peerVerification = peerUid ? verifiedUsersMap[peerUid] : undefined;
  const displayName = !conv.isGroup && peerUid
    ? resolveDisplayName(peerUid, conv.participantName)
    : conv.participantName;
  const isPeerBlocked = Boolean(peerUid && isUserBlocked(peerUid));
  const isFollower = Boolean(peerUid && followingIds.includes(peerUid));

  const [presence, setPresence] = useState<UserPresenceState>({
    isOnline: false,
    inCall: false,
    status: 'unknown',
    lastSeen: null,
    showLastSeen: true,
    presencePrivacy: 'everyone',
  });

  const holdTimerRef = useRef<number | null>(null);
  const holdOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  const clearRowHold = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdOriginRef.current = null;
  };

  useEffect(() => clearRowHold, []);

  useEffect(() => {
    if (!peerUid) return;
    return subscribeUserPresence(peerUid, setPresence, {
      currentUid,
      isBlocked: isPeerBlocked,
      isFollower,
    });
  }, [peerUid, currentUid, isPeerBlocked, isFollower]);

  return (
    <button
      type="button"
      onClick={() => {
        if (longPressFiredRef.current) {
          longPressFiredRef.current = false;
          return;
        }
        onSelect();
      }}
      onContextMenu={(e) => {
        if (!onLongPress) return;
        e.preventDefault();
        e.stopPropagation();
        onLongPress(conv, displayName, peerUid, e.clientX, e.clientY);
      }}
      onTouchStart={(e) => {
        if (!onLongPress || e.touches.length !== 1) return;
        const touch = e.touches[0];
        holdOriginRef.current = { x: touch.clientX, y: touch.clientY };
        longPressFiredRef.current = false;
        clearRowHold();
        holdOriginRef.current = { x: touch.clientX, y: touch.clientY };
        const cx = touch.clientX;
        const cy = touch.clientY;
        holdTimerRef.current = window.setTimeout(() => {
          holdTimerRef.current = null;
          longPressFiredRef.current = true;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(12);
          }
          onLongPress(conv, displayName, peerUid, cx, cy);
        }, 420);
      }}
      onTouchMove={(e) => {
        if (!holdOriginRef.current || e.touches.length !== 1) return;
        const dx = Math.abs(e.touches[0].clientX - holdOriginRef.current.x);
        const dy = Math.abs(e.touches[0].clientY - holdOriginRef.current.y);
        if (dx > 10 || dy > 10) {
          clearRowHold();
        }
      }}
      onTouchEnd={() => {
        clearRowHold();
      }}
      onTouchCancel={() => {
        clearRowHold();
        longPressFiredRef.current = false;
      }}
      className={`w-full p-3 rounded-2xl flex items-center gap-3 text-left transition-all duration-150 active:scale-[0.985] min-h-[66px] border select-none touch-manipulation ${
        isSelected
          ? 'bg-gradient-to-r from-[#16A34A]/18 via-[#22C55E]/10 to-[#DC2626]/16 border-[#22C55E]/45 shadow-[0_4px_14px_rgba(22,163,74,0.16)]'
          : 'bg-[#151822]/76 hover:bg-[#1B1F2D]/90 border-white/[0.06] hover:border-white/[0.14]'
      }`}
    >
      <div className="relative shrink-0">
        <Avatar src={conv.participantAvatar} name={displayName} size="md" className="ring-1 ring-white/10" />
        {!conv.isGroup && !isPeerBlocked && presence.showLastSeen && presence.status !== 'unknown' && (
          <span className="absolute -bottom-0.5 -right-0.5">
            <PresenceSvgBadge isOnline={presence.isOnline} status={presence.status} size={13} />
          </span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-[#F4F6FB] truncate flex items-center gap-1.5">
            <span className="truncate">{displayName}</span>
            {peerVerification?.verificationStatus === 'verified' && (
              <VerifiedGradientBadge
                type={peerVerification.verificationType || 'personal'}
                size={14}
                businessName={peerVerification.businessLegalName}
              />
            )}
            {conv.isPinned && (
              <Pin strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 text-[#4ADE80] shrink-0" />
            )}
            {conv.isFavorite && (
              <Star strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />
            )}
            {conv.isSecret && (
              <Shield strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 text-emerald-400 shrink-0" />
            )}
            {isLocked && (
              <KeyRound strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 text-amber-400 shrink-0" />
            )}
            {conv.e2eeEnabled && !isBlocked && (
              <Lock strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 text-emerald-500 shrink-0" />
            )}
            {Boolean(conv.disappearingSeconds && conv.disappearingSeconds > 0 && !isBlocked) && (
              <Timer strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 text-[#4ADE80] shrink-0" />
            )}
            {conv.isMuted && (
              <BellOff
                strokeWidth={TAMI_ICON_STROKE}
                className="w-3 h-3 text-[#9CA3AF] shrink-0"
                aria-label="Đã tắt thông báo"
              />
            )}
          </span>
          <span className="text-[11px] text-[#8E96A8] tabular-nums shrink-0 font-medium">
            {isBlocked ? '' : conv.lastMessageAt}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 mt-1">
          <p className="text-xs text-[#A3ABB9] truncate">
            {isBlocked ? 'Đoạn chat đã khóa · Nhấn để xác thực' : conv.lastMessage}
          </p>
          {conv.unreadCount > 0 && (
            <span
              className={`min-w-[19px] h-[19px] px-1.5 rounded-full text-[10px] font-bold inline-flex items-center justify-center tabular-nums shrink-0 shadow-sm ${
                conv.isMuted
                  ? 'bg-white/15 text-[#B8BFD0]'
                  : 'bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white'
              }`}
            >
              {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function MessageMediaRenderer({
  msg,
  conversation,
  onPreviewDocument,
  onForward,
  senderLabel,
  replacingProgress,
}: {
  msg: ChatMessage;
  conversation: ChatConversation;
  onPreviewDocument: (msg: ChatMessage, resolvedUrl?: string) => void;
  onForward?: (msg: ChatMessage) => void;
  senderLabel?: string;
  replacingProgress?: { phase: string; progress: number } | null;
}) {
  const { getConversationE2EEKey, pushToast } = useAppState();
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!msg.mediaUrl) return null;
    if (msg.isEncrypted && msg.mediaIv) return null;
    if (
      !conversation.id.startsWith('conv-') &&
      (msg.mediaDeliveryType === 'authenticated' || msg.mediaUrl.includes('/authenticated/'))
    ) {
      return null;
    }
    return msg.mediaUrl;
  });
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [decryptError, setDecryptError] = useState(false);
  const [decryptAttempt, setDecryptAttempt] = useState(0);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadError, setDownloadError] = useState('');
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [imageBroken, setImageBroken] = useState(false);
  const [inlineVideoPlaying, setInlineVideoPlaying] = useState(false);

  useEffect(() => {
    let revokedUrl: string | null = null;
    let cancelled = false;

    setImageBroken(false);
    setInlineVideoPlaying(false);
    setPosterUrl(null);

    async function resolveMedia() {
      if (!msg.mediaUrl || msg.isDeleted || msg.mediaType === 'sticker') {
        if (!cancelled) setResolvedUrl(null);
        return;
      }

      if (conversation.id.startsWith('conv-')) {
        if (!cancelled) setResolvedUrl(msg.mediaUrl);
        return;
      }

      if (msg.isEncrypted && msg.mediaIv) {
        setDecryptError(false);
        try {
          const key = await getConversationE2EEKey(conversation);
          if (!key) {
            if (!cancelled) setDecryptError(true);
            return;
          }
          const { blob } = await fetchAuthorizedChatFileBlob({
            conversationId: conversation.id,
            messageId: msg.id,
            fileName: msg.mediaName,
            mimeType: msg.mediaMimeType,
            isEncrypted: true,
            mediaIv: msg.mediaIv,
            decryptKey: key,
          });
          const objUrl = URL.createObjectURL(blob);
          revokedUrl = objUrl;
          if (!cancelled) setResolvedUrl(objUrl);
        } catch {
          if (!cancelled) setDecryptError(true);
        }
        return;
      }

      const isAuthenticatedAsset =
        msg.mediaDeliveryType === 'authenticated' ||
        msg.mediaUrl.includes('/authenticated/');

      if (isAuthenticatedAsset || msg.mediaType === 'video' || msg.mediaType === 'audio') {
        setDecryptError(false);
        try {
          const signed = await fetchAuthorizedChatMediaUrl({
            conversationId: conversation.id,
            messageId: msg.id,
          });
          if (!cancelled) {
            setResolvedUrl(signed.url);
            if (signed.thumbnailUrl) setPosterUrl(signed.thumbnailUrl);
          }
        } catch {
          if (isAuthenticatedAsset) {
            if (!cancelled) setDecryptError(true);
          } else if (!cancelled) {
            setResolvedUrl(msg.mediaUrl);
          }
        }
        return;
      }

      if (!cancelled) setResolvedUrl(msg.mediaUrl);
    }

    void resolveMedia();
    return () => {
      cancelled = true;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [
    msg.id,
    msg.mediaUrl,
    msg.mediaDeliveryType,
    msg.mediaType,
    msg.isDeleted,
    msg.isEncrypted,
    msg.mediaIv,
    msg.mediaMimeType,
    msg.mediaName,
    conversation.id,
    decryptAttempt,
  ]);

  const handleAuthorizedDownload = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (isDownloading) return;
    setDownloadError('');

    if (conversation.id.startsWith('conv-') && resolvedUrl) {
      const a = document.createElement('a');
      a.href = resolvedUrl;
      a.download = msg.mediaName || 'tami-attachment';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }

    setIsDownloading(true);
    setDownloadProgress(5);
    try {
      const key =
        msg.isEncrypted && msg.mediaIv ? await getConversationE2EEKey(conversation) : null;
      await downloadAuthorizedChatFile({
        conversationId: conversation.id,
        messageId: msg.id,
        fileName: msg.mediaName,
        mimeType: msg.mediaMimeType,
        isEncrypted: msg.isEncrypted,
        mediaIv: msg.mediaIv,
        decryptKey: key,
        onProgress: (pct) => setDownloadProgress(pct),
      });
    } catch (err: any) {
      const message = err?.message || 'Không thể tải tệp xuống.';
      setDownloadError(message);
      pushToast(message, 'error');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(null);
    }
  };

  if (msg.mediaType === 'sticker' && msg.stickerId) {
    const stk = TAMI_STICKERS.find((s) => s.id === msg.stickerId);
    return (
      <div
        className={`inline-flex flex-col items-center justify-center px-5 py-3 rounded-2xl bg-gradient-to-br border border-white/15 backdrop-blur-md ${
          stk?.accent || 'from-amber-400/20 to-orange-500/20'
        }`}
      >
        <TamiStickerArtwork stickerId={msg.stickerId} size={64} />
        {stk?.label && (
          <span className="text-[11px] font-bold text-[var(--tami-text-secondary)] mt-1.5">
            {stk.label}
          </span>
        )}
      </div>
    );
  }

  if (!msg.mediaUrl) return null;

  if (replacingProgress) {
    return (
      <div className="px-3 py-2.5 rounded-2xl bg-black/25 border border-[#22C55E]/35 min-w-[210px] space-y-1.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#4ADE80]">
          <TamiGradientSpinner size={14} />
          <span className="truncate">
            {replacingProgress.phase === 'encrypting'
              ? 'Đang mã hóa tệp thay thế...'
              : replacingProgress.phase === 'updating'
                ? 'Đang lưu phiên bản mới...'
                : `Đang tải tệp thay thế ${replacingProgress.progress}%`}
          </span>
        </div>
        <div className="w-full h-1 rounded-full bg-black/30 overflow-hidden">
          <div
            className="h-full tami-gradient transition-[width] duration-150"
            style={{ width: `${replacingProgress.progress}%` }}
          />
        </div>
      </div>
    );
  }

  if (decryptError) {
    return (
      <div className="px-3 py-2 rounded-2xl bg-black/20 text-xs text-[var(--tami-text-muted)] inline-flex items-center gap-2">
        <Lock strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0" />
        <span>Không thể tải hoặc giải mã tệp đính kèm.</span>
        <button
          type="button"
          onClick={() => setDecryptAttempt((n) => n + 1)}
          className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-[var(--tami-accent-text)] inline-flex items-center gap-1 shrink-0"
        >
          <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
          <span>Thử lại</span>
        </button>
      </div>
    );
  }

  if (!resolvedUrl) {
    return (
      <div className="px-3 py-2 rounded-2xl bg-black/20 text-xs text-[var(--tami-text-muted)] inline-flex items-center gap-2">
        <TamiGradientSpinner size={14} />
        <span>
          {msg.isEncrypted
            ? 'Đang giải mã nội dung đa phương tiện...'
            : 'Đang xác thực liên kết an toàn...'}
        </span>
      </div>
    );
  }

  const versionCount = msg.fileVersion || 1;
  const previousVersions = Array.isArray(msg.previousFileVersions) ? msg.previousFileVersions : [];
  const hasUpdatedBadge = Boolean(msg.isFileUpdated || versionCount > 1);
  const fileMeta = getFileCategoryMeta(msg.mediaName, msg.mediaMimeType);
  const canForwardMsg = Boolean(onForward && !msg.id.startsWith('temp-') && !msg.isDeleted);
  const resolvedDuration =
    typeof msg.audioDuration === 'number' && msg.audioDuration > 0
      ? msg.audioDuration
      : typeof msg.mediaDuration === 'number' && msg.mediaDuration > 0
        ? msg.mediaDuration
        : 0;

  const versionFooter = hasUpdatedBadge ? (
    <div className="pt-1 space-y-1">
      <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--tami-text-muted)]">
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#16A34A]/15 text-[#15803D] dark:text-[#4ADE80] font-bold border border-[#22C55E]/30">
          <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-2.5 h-2.5" />
          <span>Đã cập nhật · v{versionCount}</span>
        </span>
        {previousVersions.length > 0 && (
          <button
            type="button"
            onClick={() => setShowVersionHistory((v) => !v)}
            className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--tami-text-secondary)] hover:text-[var(--tami-accent-text)]"
          >
            <History strokeWidth={TAMI_ICON_STROKE} className="w-2.5 h-2.5" />
            <span>{showVersionHistory ? 'Ẩn lịch sử' : `Lịch sử (${previousVersions.length})`}</span>
          </button>
        )}
      </div>
      {showVersionHistory && previousVersions.length > 0 && (
        <div className="rounded-lg bg-black/20 border border-white/10 p-2 space-y-1 text-[10px]">
          {previousVersions
            .slice()
            .reverse()
            .map((ver) => (
              <div key={`${ver.version}-${ver.replacedAtMs}`} className="flex items-center justify-between gap-2">
                <span className="truncate text-[var(--tami-text-secondary)]">
                  v{ver.version}: {ver.mediaName}
                </span>
                <span className="tabular-nums text-[var(--tami-text-muted)] shrink-0">
                  {formatFileSize(ver.mediaSize)}
                </span>
              </div>
            ))}
        </div>
      )}
    </div>
  ) : null;

  if (msg.mediaType === 'image') {
    return (
      <div className="space-y-1 max-w-[280px] sm:max-w-[360px]">
        {imageBroken ? (
          <div className="w-full px-4 py-6 rounded-[18px] bg-black/20 border border-white/10 flex flex-col items-center justify-center gap-1.5 text-center text-xs text-[var(--tami-text-muted)]">
            <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5 opacity-70" />
            <span>Ảnh không còn tồn tại hoặc không thể tải</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onPreviewDocument(msg, resolvedUrl)}
            className="block rounded-[18px] overflow-hidden focus:outline-none group/img w-fit"
          >
            <img
              src={resolvedUrl}
              alt={msg.mediaName || 'Ảnh đính kèm'}
              referrerPolicy="no-referrer"
              onError={() => setImageBroken(true)}
              className="w-auto h-auto max-w-[72vw] sm:max-w-[340px] max-h-[360px] object-contain rounded-[18px] transition-transform duration-200 group-hover/img:scale-[1.01]"
            />
          </button>
        )}
        {versionFooter}
      </div>
    );
  }

  if (msg.mediaType === 'video') {
    return (
      <div className="space-y-1.5 w-[250px] sm:w-[320px] max-w-full">
        {inlineVideoPlaying ? (
          <div className="space-y-1.5">
            <TamiVideoPlayer
              src={resolvedUrl}
              poster={posterUrl}
              title={msg.mediaName || 'Video'}
              initialDurationSec={resolvedDuration}
              autoPlay
              maxHeightClass="max-h-[320px]"
              onRetrySource={() => setDecryptAttempt((n) => n + 1)}
            />
            <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-[var(--tami-text-muted)]">
              <button
                type="button"
                onClick={() => onPreviewDocument(msg, resolvedUrl)}
                className="inline-flex items-center gap-1 font-semibold hover:text-[var(--tami-accent-text)]"
              >
                <Maximize2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>Mở trình xem</span>
              </button>
              <button
                type="button"
                disabled={isDownloading}
                onClick={(e) => void handleAuthorizedDownload(e)}
                className="inline-flex items-center gap-1 font-semibold hover:text-[var(--tami-text-primary)] disabled:opacity-50"
              >
                {isDownloading ? (
                  <TamiGradientSpinner size={12} />
                ) : (
                  <Download strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                )}
                <span>Tải về</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="relative w-full aspect-video rounded-2xl overflow-hidden bg-[#0D0F16] border border-white/12 shadow-lg group/vid">
            {posterUrl ? (
              <img
                src={posterUrl}
                alt={msg.mediaName || 'Video'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <video
                src={`${resolvedUrl}#t=0.4`}
                preload="metadata"
                muted
                playsInline
                className="w-full h-full object-cover pointer-events-none"
              />
            )}

            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/20" />

            <button
              type="button"
              onClick={() => setInlineVideoPlaying(true)}
              aria-label="Phát video"
              className="absolute inset-0 m-auto w-13 h-13 rounded-full tami-accent-gradient text-white shadow-[0_8px_28px_rgba(22,163,74,0.45)] flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
            >
              <Play strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5 fill-white ml-0.5" />
            </button>

            <div className="absolute top-2 right-2 flex items-center gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreviewDocument(msg, resolvedUrl);
                }}
                title="Mở toàn trình xem video"
                aria-label="Mở toàn trình xem video"
                className="w-7 h-7 rounded-lg bg-black/55 hover:bg-black/75 backdrop-blur-md text-white flex items-center justify-center border border-white/15"
              >
                <Maximize2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={isDownloading}
                onClick={(e) => void handleAuthorizedDownload(e)}
                title="Tải video về máy"
                aria-label="Tải video về máy"
                className="w-7 h-7 rounded-lg bg-black/55 hover:bg-black/75 backdrop-blur-md text-white flex items-center justify-center border border-white/15 disabled:opacity-50"
              >
                {isDownloading ? (
                  <TamiGradientSpinner size={12} />
                ) : (
                  <Download strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <div className="absolute inset-x-0 bottom-0 px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-white/90 pointer-events-none">
              <div className="min-w-0 flex items-center gap-1.5 truncate">
                <Film strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" />
                <span className="truncate font-semibold">{msg.mediaName || 'Video'}</span>
              </div>
              <span className="tabular-nums text-[10px] font-bold text-white/80 shrink-0">
                {resolvedDuration > 0 ? formatSec(resolvedDuration) : ''}
                {resolvedDuration > 0 && msg.mediaSize ? ' · ' : ''}
                {msg.mediaSize ? formatFileSize(msg.mediaSize) : ''}
              </span>
            </div>
          </div>
        )}
        {downloadError && (
          <p className="text-[10px] font-semibold text-red-400 px-1">{downloadError}</p>
        )}
        {versionFooter}
      </div>
    );
  }

  if (msg.mediaType === 'audio') {
    const isVoiceClip = Boolean(
      (msg.mediaName && (msg.mediaName.startsWith('voice-') || msg.mediaName.startsWith('voice-note-'))) ||
        msg.mediaMimeType?.includes('webm') ||
        msg.mediaMimeType?.includes('ogg')
    );
    return (
      <div className="space-y-1.5 max-w-full">
        <TamiAudioPlayer
          variant="bubble"
          isVoiceMessage={isVoiceClip}
          src={resolvedUrl}
          title={msg.mediaName}
          artist={senderLabel}
          mimeType={msg.mediaMimeType || 'audio/mpeg'}
          fileSize={msg.mediaSize}
          initialDurationSec={resolvedDuration}
          onDownload={() => void handleAuthorizedDownload()}
          isDownloading={isDownloading}
          onForward={canForwardMsg ? () => onForward?.(msg) : undefined}
          onOpenViewer={() => onPreviewDocument(msg, resolvedUrl)}
          onRetrySource={() => setDecryptAttempt((n) => n + 1)}
        />
        {isDownloading && downloadProgress !== null && (
          <div className="w-full h-1 rounded-full bg-black/25 overflow-hidden">
            <div
              className="h-full tami-gradient transition-[width] duration-150"
              style={{ width: `${downloadProgress}%` }}
            />
          </div>
        )}
        {downloadError && (
          <p className="text-[10px] font-semibold text-red-400 px-1">{downloadError}</p>
        )}
        {versionFooter}
      </div>
    );
  }

  // Standalone Square Rounded File Card (no outer list container)
  return (
    <div className="space-y-1.5">
      <div
        role="button"
        tabIndex={0}
        onClick={() => onPreviewDocument(msg, resolvedUrl)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPreviewDocument(msg, resolvedUrl);
          }
        }}
        className="w-[176px] sm:w-[196px] aspect-square rounded-2xl p-3.5 bg-[#181C28]/88 hover:bg-[#202536]/95 border border-white/12 flex flex-col justify-between text-left transition-all shadow-md cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#22C55E]/60"
      >
        <div className="flex items-start justify-between gap-2">
          <FileFormatSvgIcon
            fileName={msg.mediaName}
            mimeType={msg.mediaMimeType}
            size={44}
          />
          <button
            type="button"
            onClick={(e) => void handleAuthorizedDownload(e)}
            disabled={isDownloading}
            title="Tải tệp xuống"
            aria-label="Tải tệp xuống"
            className="w-8 h-8 rounded-xl bg-white/[0.08] hover:bg-white/[0.16] flex items-center justify-center text-white/80 hover:text-white transition-colors disabled:opacity-50 shrink-0"
          >
            {isDownloading ? (
              <TamiGradientSpinner size={14} />
            ) : (
              <Download strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        <div className="min-w-0 space-y-1">
          <p
            className="text-xs font-bold text-white line-clamp-2 break-words [overflow-wrap:anywhere] leading-snug"
            title={msg.mediaName || 'Tệp đính kèm'}
          >
            {msg.mediaName || 'Tệp đính kèm'}
          </p>
          <p className="text-[11px] text-white/65 tabular-nums truncate">
            <span className="font-bold text-white/85">{fileMeta.label}</span>
            {' · '}
            {formatFileSize(msg.mediaSize)}
          </p>
          {isDownloading && downloadProgress !== null ? (
            <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full tami-gradient transition-[width] duration-150"
                style={{ width: `${downloadProgress}%` }}
              />
            </div>
          ) : (
            <p className="text-[10px] font-semibold text-[#4ADE80]/90">
              Nhấn để xem trước
            </p>
          )}
        </div>
      </div>

      {downloadError && (
        <p className="text-[10px] font-semibold text-red-400 px-1 max-w-[196px]">
          {downloadError}
        </p>
      )}
      {versionFooter}
    </div>
  );
}

function formatChatCallDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${rem}s`;
  }
  return `${rem}s`;
}

export function ChatPage() {
  const {
    isAuthenticated,
    conversations,
    activeConversationId,
    setActiveConversationId,
    startDirectConversation,
    startSecretConversation,
    startGroupConversation,
    sendChatMessage,
    editChatMessage,
    forwardChatMessage,
    setIsChatThreadOpen,
    setIsChatSidebarCollapsed,
    toggleReaction,
    toggleConversationE2EE,
    setChatWallpaper,
    setChatBubbleStyle,
    getConversationE2EEKey,
    chatSecurityConfig,
    isConversationLocked,
    isConversationAccessBlocked,
    setupChatLockSecurity,
    unlockConversationInSession,
    relockConversation,
    lockConversationForMe,
    removeConversationLockForMe,
    setDisappearingTimer,
    toggleHideConversation,
    togglePinConversation,
    toggleFavoriteConversation,
    hasHiddenChatPin,
    isHiddenFolderUnlocked,
    setupHiddenChatPin,
    unlockHiddenFolderWithPin,
    lockHiddenFolder,
    notificationPermission,
    requestBrowserNotifications,
    deleteConversationForMe,
    deleteConversationForEveryone,
    removeFriendFromConversation,
    markConversationAsRead,
    toggleMuteConversation,
    openUserProfile,
    currentUser,
    verifiedUsersMap,
    followingIds,
    blockedUserIds,
    isUserBlocked,
    blockUserAccount,
    unblockUserAccount,
    resolveDisplayName,
    setAliasForContact,
    removeAliasForContact,
    startCall,
    pushToast,
    navigate,
    isTamiCloudConversation,
  } = useAppState();
  const { language, dict } = useLanguage();
  const isDesktop = useIsDesktop();

  const [sidebarFilter, setSidebarFilter] = useState<'all' | 'favorites' | 'unread'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showLockedSection, setShowLockedSection] = useState(false);
  const [showHiddenSection, setShowHiddenSection] = useState(false);
  const [blockedListModalOpen, setBlockedListModalOpen] = useState(false);
  const [blockedProfilesMap, setBlockedProfilesMap] = useState<Record<string, UserProfile | null>>({});
  const [unblockingUid, setUnblockingUid] = useState<string | null>(null);
  const [hiddenPinModalState, setHiddenPinModalState] = useState<{
    open: boolean;
    mode: HiddenChatPinMode;
    pendingConvId?: string;
  }>({ open: false, mode: 'unlock' });
  const [notifBannerDismissed, setNotifBannerDismissed] = useState(false);
  const [messageInput, setMessageInput] = useState('');
  const [editingMessageTarget, setEditingMessageTarget] = useState<ChatMessage | null>(null);
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [replyTo, setReplyTo] = useState<MessageReplyRef | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [stagingImages, setStagingImages] = useState<StagingImageItem[]>([]);
  const [isStagingOpen, setIsStagingOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [countdownNowMs, setCountdownNowMs] = useState<number>(() => Date.now());
  const [keyboardOffsetPx, setKeyboardOffsetPx] = useState(0);
  const [tamiAiMessages, setTamiAiMessages] = useState<TamiAiMessage[]>(() =>
    loadTamiAiMessages(currentUser.id)
  );

  useEffect(() => {
    setTamiAiMessages(loadTamiAiMessages(currentUser.id));
  }, [currentUser.id]);

  // Resizable & collapsible left sidebar on desktop (lg+)
  // Defaults to original 1/3 width (33.333333%) unless manually adjusted by user
  const SIDEBAR_MIN_WIDTH = 220;
  const SIDEBAR_COLLAPSE_SNAP_WIDTH = 140;
  const SIDEBAR_MAX_WIDTH = 640;
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const leftSidebarRef = useRef<HTMLDivElement | null>(null);
  const [isLgSplit, setIsLgSplit] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [customSidebarWidth, setCustomSidebarWidth] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem('tami_chat_sidebar_width_v2');
      if (!raw) return null;
      const saved = Number(raw);
      if (Number.isFinite(saved) && saved >= SIDEBAR_MIN_WIDTH && saved <= SIDEBAR_MAX_WIDTH) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  });
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('tami_chat_sidebar_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    setIsLgSplit(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsLgSplit(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const clampSidebarWidth = (nextWidth: number): number => {
    const containerW =
      splitContainerRef.current?.clientWidth ||
      (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const maxAllowed = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, containerW - 360));
    return Math.round(Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxAllowed, nextWidth)));
  };

  useEffect(() => {
    if (!isLgSplit || customSidebarWidth === null) return;
    const handleWindowResize = () => {
      setCustomSidebarWidth((prev) => (prev === null ? null : clampSidebarWidth(prev)));
    };
    window.addEventListener('resize', handleWindowResize, { passive: true });
    return () => window.removeEventListener('resize', handleWindowResize);
  }, [isLgSplit, customSidebarWidth]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isLgSplit && !isSidebarCollapsed) {
      document.documentElement.style.setProperty(
        '--tami-chat-sidebar-width',
        customSidebarWidth !== null ? `${customSidebarWidth}px` : '33.333333%'
      );
    } else {
      document.documentElement.style.removeProperty('--tami-chat-sidebar-width');
    }
  }, [isLgSplit, isSidebarCollapsed, customSidebarWidth]);

  useEffect(() => {
    setIsChatSidebarCollapsed(isLgSplit && isSidebarCollapsed);
  }, [isLgSplit, isSidebarCollapsed, setIsChatSidebarCollapsed]);

  useEffect(() => {
    return () => {
      setIsChatSidebarCollapsed(false);
      if (typeof document !== 'undefined') {
        document.documentElement.style.removeProperty('--tami-chat-sidebar-width');
      }
    };
  }, [setIsChatSidebarCollapsed]);

  const persistSidebarWidth = (width: number | null) => {
    try {
      if (width === null) {
        window.localStorage.removeItem('tami_chat_sidebar_width_v2');
      } else {
        window.localStorage.setItem('tami_chat_sidebar_width_v2', String(width));
      }
    } catch {
      // ignore storage errors
    }
  };

  const toggleSidebarCollapsed = (next?: boolean) => {
    setIsSidebarCollapsed((prev) => {
      const value = typeof next === 'boolean' ? next : !prev;
      try {
        window.localStorage.setItem('tami_chat_sidebar_collapsed_v1', value ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return value;
    });
  };

  const resetSidebarWidth = () => {
    setCustomSidebarWidth(null);
    persistSidebarWidth(null);
    if (isSidebarCollapsed) toggleSidebarCollapsed(false);
  };

  const handleSidebarResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isLgSplit || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const renderedWidth =
      leftSidebarRef.current?.getBoundingClientRect().width ||
      customSidebarWidth ||
      Math.round(
        ((splitContainerRef.current?.clientWidth || window.innerWidth) * 1) / 3
      );
    const startWidth = isSidebarCollapsed ? 0 : renderedWidth;

    setIsResizingSidebar(true);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    let latestWidth: number | null = customSidebarWidth;
    let collapsedDuringDrag = isSidebarCollapsed;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const rawNext = startWidth + (moveEvent.clientX - startX);
      if (rawNext < SIDEBAR_COLLAPSE_SNAP_WIDTH) {
        if (!collapsedDuringDrag) {
          collapsedDuringDrag = true;
          toggleSidebarCollapsed(true);
        }
        return;
      }
      if (collapsedDuringDrag) {
        collapsedDuringDrag = false;
        toggleSidebarCollapsed(false);
      }
      latestWidth = clampSidebarWidth(rawNext);
      setCustomSidebarWidth(latestWidth);
    };

    const cleanup = () => {
      setIsResizingSidebar(false);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      if (!collapsedDuringDrag && latestWidth !== null) {
        persistSidebarWidth(latestWidth);
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const typingTimeoutRef = useRef<number | null>(null);

  const handleMessageInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setMessageInput(val);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(120, e.target.scrollHeight)}px`;

    if (!activeConversation) return;

    if (val.trim()) {
      void sendTypingSignal(
        activeConversation.id,
        currentUser.id,
        currentUser.name,
        true
      );
      if (typingTimeoutRef.current !== null) {
        window.clearTimeout(typingTimeoutRef.current);
      }
      typingTimeoutRef.current = window.setTimeout(() => {
        void clearTypingSignal(activeConversation.id, currentUser.id);
        typingTimeoutRef.current = null;
      }, 3200);
    } else {
      if (typingTimeoutRef.current !== null) {
        window.clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }
      void clearTypingSignal(activeConversation.id, currentUser.id);
    }
  };

  // Modals, Popovers & Pickers
  const [e2eeModalOpen, setE2eeModalOpen] = useState(false);
  const [newChatModalOpen, setNewChatModalOpen] = useState(false);
  const [newConvPreset, setNewConvPreset] = useState<{
    mode: 'direct' | 'group' | 'invite';
    members: UserProfile[];
  }>({ mode: 'direct', members: [] });
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [utilityModalType, setUtilityModalType] = useState<UtilityModalType>(null);
  const [documentsModalOpen, setDocumentsModalOpen] = useState(false);
  const [documentsInitialTab, setDocumentsInitialTab] = useState<DocTab>('all');
  const [contactInfoOpen, setContactInfoOpen] = useState(false);
  const [messageSearchOpen, setMessageSearchOpen] = useState(false);
  const [pinnedExpanded, setPinnedExpanded] = useState(false);
  const [typingUsers, setTypingUsers] = useState<TypingUserState[]>([]);
  const [disappearingModalOpen, setDisappearingModalOpen] = useState(false);
  const [bubbleStyleModalOpen, setBubbleStyleModalOpen] = useState(false);
  const [lockModalState, setLockModalState] = useState<{
    open: boolean;
    mode: ChatLockModalMode;
    targetConvId: string;
    targetConvName: string;
  }>({ open: false, mode: 'unlock', targetConvId: '', targetConvName: '' });
  const [wallpaperMenuOpen, setWallpaperMenuOpen] = useState(false);
  const [wallpaperCropOpen, setWallpaperCropOpen] = useState(false);
  const [chatSettingsModalOpen, setChatSettingsModalOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<'emoji' | 'sticker' | 'fav' | 'recent'>('sticker');
  const [favoriteStickers, setFavoriteStickers] = useState<string[]>(() => getFavoriteStickerIds());
  const [recentStickers, setRecentStickers] = useState<string[]>(() => getRecentStickerIds());
  const [openReactionMsgId, setOpenReactionMsgId] = useState<string | null>(null);
  const [reactionDetailMsgId, setReactionDetailMsgId] = useState<string | null>(null);
  const [contextMenuTarget, setContextMenuTarget] = useState<{
    msg: ChatMessage;
    senderResolvedName: string;
    x: number;
    y: number;
  } | null>(null);
  const [convContextMenu, setConvContextMenu] = useState<{
    conv: ChatConversation;
    displayName: string;
    peerUid: string;
    x: number;
    y: number;
  } | null>(null);
  const [convConfirmAction, setConvConfirmAction] = useState<{
    type:
      | 'delete_conversation'
      | 'delete_conversation_everyone'
      | 'remove_friend'
      | 'block_user';
    conv: ChatConversation;
    displayName: string;
    peerUid: string;
  } | null>(null);
  const [convActionBusy, setConvActionBusy] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [replacingSentState, setReplacingSentState] = useState<{
    messageId: string;
    phase: string;
    progress: number;
  } | null>(null);
  const [recallingMessageIds, setRecallingMessageIds] = useState<Set<string>>(new Set());
  const [msgFilterSettings, setMsgFilterSettings] = useState<MessageFilterSettings>(() =>
    loadMessageFilterSettings()
  );
  const [revealedUnsafeIds, setRevealedUnsafeIds] = useState<Set<string>>(new Set());
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(() =>
    chatTtsManager.getActiveMessageId()
  );

  // Forward Modal State
  const [forwardingMessage, setForwardingMessage] = useState<ChatMessage | null>(null);
  const [forwardSelectedConvIds, setForwardSelectedConvIds] = useState<string[]>([]);
  const [forwardSearch, setForwardSearch] = useState('');
  const [isForwarding, setIsForwarding] = useState(false);

  // Internal Full File Viewer State
  const [viewerFile, setViewerFile] = useState<{
    msg: ChatMessage;
    preResolvedUrl?: string;
    senderLabel?: string;
  } | null>(null);

  // Voice Recorder state
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'preview'>('idle');
  const [isRecordingPaused, setIsRecordingPaused] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [liveVoiceWaveform, setLiveVoiceWaveform] = useState<number[]>([]);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordAudioCtxRef = useRef<AudioContext | null>(null);
  const recordSampleTimerRef = useRef<number | null>(null);
  const recordSecondsRef = useRef(0);
  const isRecordingPausedRef = useRef(false);
  const sendOnStopRef = useRef<{
    conversationId: string;
    durationSec: number;
    replyTo: MessageReplyRef | null;
  } | null>(null);

  // Active thread peer presence
  const [peerPresence, setPeerPresence] = useState<UserPresenceState>({
    isOnline: false,
    inCall: false,
    status: 'unknown',
    lastSeen: null,
    showLastSeen: true,
    presencePrivacy: 'everyone',
  });

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messageScrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const prevConvIdRef = useRef<string | null>(null);
  const prevMsgCountRef = useRef<number>(0);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [unreadWhileScrolledUp, setUnreadWhileScrolledUp] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceDraftInputRef = useRef<HTMLInputElement | null>(null);
  const replacingDraftIdRef = useRef<string | null>(null);
  const replaceSentInputRef = useRef<HTMLInputElement | null>(null);
  const replacingSentMsgRef = useRef<ChatMessage | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!attachMenuOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (attachMenuRef.current && target && !attachMenuRef.current.contains(target)) {
        setAttachMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAttachMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [attachMenuOpen]);

  const [directoryMatches, setDirectoryMatches] = useState<UserProfile[]>([]);
  const [directoryMatchedSelf, setDirectoryMatchedSelf] = useState(false);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const directorySeqRef = useRef(0);

  const filteredConversations = useMemo(() => {
    const q = normalizeSearchText(searchQuery).replace(/^@+/, '');
    if (!q) return conversations;
    return conversations.filter((c) => {
      const blocked = isConversationAccessBlocked(c);
      const peerUid = !c.isGroup
        ? c.participantIds?.find((id) => id !== currentUser.id) || ''
        : '';
      const resolved = peerUid ? resolveDisplayName(peerUid, c.participantName) : c.participantName;
      return (
        normalizeSearchText(resolved).includes(q) ||
        normalizeSearchText(c.participantName).includes(q) ||
        normalizeSearchText(c.participantUsername).includes(q) ||
        (!blocked && normalizeSearchText(c.lastMessage).includes(q))
      );
    });
  }, [conversations, searchQuery, isConversationAccessBlocked, currentUser.id, resolveDisplayName]);

  // Also search registered public_profiles when typing >= 2 chars in Chat sidebar search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!isAuthenticated || trimmed.length < 2) {
      setDirectoryMatches([]);
      setDirectoryMatchedSelf(false);
      setDirectoryLoading(false);
      return;
    }

    const seq = ++directorySeqRef.current;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setDirectoryLoading(true);
      try {
        const res = await searchRegisteredUsersDetailed(trimmed, currentUser.id, {
          maxResults: 15,
        });
        if (cancelled || seq !== directorySeqRef.current) return;
        const existingPeerUids = new Set(
          conversations.flatMap((c) => (!c.isGroup ? c.participantIds || [] : []))
        );
        setDirectoryMatches(res.users.filter((u) => !existingPeerUids.has(u.id)));
        setDirectoryMatchedSelf(res.matchedSelf);
      } catch {
        if (!cancelled && seq === directorySeqRef.current) {
          setDirectoryMatches([]);
        }
      } finally {
        if (!cancelled && seq === directorySeqRef.current) {
          setDirectoryLoading(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, isAuthenticated, currentUser.id, conversations]);

  const tabFilteredConversations = useMemo(() => {
    if (sidebarFilter === 'favorites') {
      return filteredConversations.filter((c) => Boolean(c.isFavorite));
    }
    if (sidebarFilter === 'unread') {
      return filteredConversations.filter((c) => c.unreadCount > 0);
    }
    return filteredConversations;
  }, [filteredConversations, sidebarFilter]);

  const visibleFilteredConversations = useMemo(
    () => tabFilteredConversations.filter((c) => !c.isHidden),
    [tabFilteredConversations]
  );

  const tamiCloudConversation = useMemo(
    () => visibleFilteredConversations.find((c) => isTamiCloudConversation(c.id)) || null,
    [visibleFilteredConversations, isTamiCloudConversation]
  );

  const hiddenConversations = useMemo(
    () =>
      tabFilteredConversations.filter(
        (c) => !isTamiCloudConversation(c.id) && Boolean(c.isHidden)
      ),
    [tabFilteredConversations, isTamiCloudConversation]
  );

  const lockedConversations = useMemo(
    () =>
      visibleFilteredConversations.filter(
        (c) => !isTamiCloudConversation(c.id) && isConversationLocked(c)
      ),
    [visibleFilteredConversations, isTamiCloudConversation, isConversationLocked]
  );

  const regularConversations = useMemo(
    () =>
      visibleFilteredConversations.filter(
        (c) => !isTamiCloudConversation(c.id) && !isConversationLocked(c)
      ),
    [visibleFilteredConversations, isTamiCloudConversation, isConversationLocked]
  );

  const pinnedConversations = useMemo(
    () => regularConversations.filter((c) => Boolean(c.isPinned)),
    [regularConversations]
  );

  const unpinnedRegularConversations = useMemo(
    () => regularConversations.filter((c) => !c.isPinned),
    [regularConversations]
  );

  const isTamiAiActive = activeConversationId === TAMI_AI_THREAD_ID;

  const activeConversation = useMemo(() => {
    if (!activeConversationId || activeConversationId === TAMI_AI_THREAD_ID) return null;
    return conversations.find((c) => c.id === activeConversationId) ?? null;
  }, [conversations, activeConversationId]);

  const showTamiAiSidebarEntry = useMemo(() => {
    if (sidebarFilter === 'unread') return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return /tami|chat|trợ lý|tro ly|ai/.test(q);
  }, [sidebarFilter, searchQuery]);

  const tamiAiLastPreview = useMemo(() => {
    const last = tamiAiMessages[tamiAiMessages.length - 1];
    if (!last) {
      return {
        text: 'Xin chào, tôi là Tami Chat, tôi có thể giúp gì cho bạn?',
        time: '',
      };
    }
    const clean = last.text
      .replace(/```[\s\S]*?```/g, '[Mã nguồn]')
      .replace(/\$\$[\s\S]*?\$\$/g, '[Công thức]')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    const prefix = last.role === 'user' ? 'Bạn: ' : '';
    let time = '';
    try {
      time = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' }).format(
        new Date(last.createdAtMs)
      );
    } catch {
      time = '';
    }
    return { text: `${prefix}${clean}`, time };
  }, [tamiAiMessages]);

  const isActiveLocked = isConversationLocked(activeConversation);
  const isActiveBlocked = isConversationAccessBlocked(activeConversation);

  const activePeerUid = useMemo(() => {
    if (!activeConversation || activeConversation.isGroup) return '';
    return activeConversation.participantIds?.find((id) => id !== currentUser.id) || '';
  }, [activeConversation, currentUser.id]);

  const activeDisplayName = useMemo(() => {
    if (!activeConversation) return '';
    if (activeConversation.isGroup) return activeConversation.participantName;
    if (activePeerUid) return resolveDisplayName(activePeerUid, activeConversation.participantName);
    return activeConversation.participantName;
  }, [activeConversation, activePeerUid, resolveDisplayName]);

  // Dynamic window/tab title for Tami PC on desktop and laptop computers
  useEffect(() => {
    if (isDesktop) {
      if (isTamiAiActive) {
        document.title = 'Tami Chat · Tami PC';
      } else if (activeConversation && activeDisplayName) {
        document.title = `${activeDisplayName} · Tami PC`;
      } else {
        document.title = `${dict.tamiPc.welcomeTitle} — Tami PC`;
      }
    } else {
      document.title = 'Tami Chat™';
    }
  }, [isDesktop, isTamiAiActive, activeConversation, activeDisplayName, dict.tamiPc.welcomeTitle]);

  const isPeerBlocked = Boolean(activePeerUid && isUserBlocked(activePeerUid));
  const isPeerFollower = Boolean(activePeerUid && followingIds.includes(activePeerUid));

  const sendPermission = useMemo(() => {
    if (!activeConversation) return { allowed: false, reason: '' };
    if (!activeConversation.isGroup && activePeerUid && isUserBlocked(activePeerUid)) {
      return {
        allowed: false,
        reason: 'Không thể gửi tin nhắn vì đang có trạng thái chặn giữa hai tài khoản.',
      };
    }
    if (activeConversation.isGroup) {
      return canUserSendMessageInGroup(activeConversation, currentUser.id);
    }
    return { allowed: true };
  }, [activeConversation, activePeerUid, isUserBlocked, currentUser.id]);

  const isGroupAdmin = Boolean(
    activeConversation?.isGroup && isClientGroupAdmin(activeConversation, currentUser.id)
  );
  const canPinInActive = Boolean(
    activeConversation?.isGroup &&
      (isGroupAdmin || activeConversation.permissions?.allowPin)
  );
  const pinnedMessages = useMemo(
    () => (activeConversation?.messages || []).filter((m) => m.isPinned && !m.isDeleted),
    [activeConversation?.messages]
  );

  // Live 1s countdown ticker when active chat contains disappearing messages
  useEffect(() => {
    const hasDisappearing = activeConversation?.messages.some(
      (m) => m.isDisappearing && typeof m.expiresAtMs === 'number'
    );
    if (!hasDisappearing) return;
    const t = window.setInterval(() => setCountdownNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [activeConversation?.id, activeConversation?.messages]);

  useEffect(() => {
    if (!activePeerUid) {
      setPeerPresence({
        isOnline: false,
        inCall: false,
        status: 'unknown',
        lastSeen: null,
        showLastSeen: false,
        presencePrivacy: 'nobody',
      });
      return;
    }
    return subscribeUserPresence(activePeerUid, setPeerPresence, {
      currentUid: currentUser.id,
      isBlocked: isPeerBlocked,
      isFollower: isPeerFollower,
    });
  }, [activePeerUid, currentUser.id, isPeerBlocked, isPeerFollower]);

  // Load blocked user display info when Blocked Users modal opens
  useEffect(() => {
    if (!blockedListModalOpen || blockedUserIds.length === 0) return;
    let cancelled = false;
    void Promise.all(
      blockedUserIds.map(async (uid) => {
        if (blockedProfilesMap[uid] !== undefined) return;
        try {
          const profile = await getUserProfile(uid);
          if (!cancelled) {
            setBlockedProfilesMap((prev) => ({ ...prev, [uid]: profile }));
          }
        } catch {
          if (!cancelled) {
            setBlockedProfilesMap((prev) => ({ ...prev, [uid]: null }));
          }
        }
      })
    );
    return () => {
      cancelled = true;
    };
  }, [blockedListModalOpen, blockedUserIds, blockedProfilesMap]);

  // Subscribe ephemeral typing signals & clear own signal on thread switch/unmount
  useEffect(() => {
    const convId = activeConversation?.id;
    setPinnedExpanded(false);
    setEditingMessageTarget(null);
    if (!convId || isActiveBlocked) {
      setTypingUsers([]);
      return;
    }
    const unsub = subscribeConversationTyping(convId, currentUser.id, setTypingUsers);
    return () => {
      unsub();
      void clearTypingSignal(convId, currentUser.id);
    };
  }, [activeConversation?.id, currentUser.id, isActiveBlocked]);

  useEffect(() => {
    if (typingUsers.length > 0 && isNearBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [typingUsers]);

  const handleMessageListScroll = () => {
    const el = messageScrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distFromBottom < 100;
    isNearBottomRef.current = nearBottom;
    setShowScrollToBottom(!nearBottom);
    if (nearBottom) {
      setUnreadWhileScrolledUp(0);
    }
  };

  const scrollToLatestMessage = (behavior: ScrollBehavior = 'smooth') => {
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    setUnreadWhileScrolledUp(0);
    const el = messageScrollRef.current;
    if (el && behavior === 'auto') {
      el.scrollTop = el.scrollHeight;
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
    }
  };

  useEffect(() => {
    if (isActiveBlocked) return;
    const convId = activeConversation?.id ?? null;
    const msgs = activeConversation?.messages ?? [];
    const msgCount = msgs.length;
    const prevConvId = prevConvIdRef.current;
    const prevCount = prevMsgCountRef.current;

    prevConvIdRef.current = convId;
    prevMsgCountRef.current = msgCount;

    if (!convId) return;

    if (convId !== prevConvId) {
      isNearBottomRef.current = true;
      setShowScrollToBottom(false);
      setUnreadWhileScrolledUp(0);
      requestAnimationFrame(() => {
        const el = messageScrollRef.current;
        if (el) {
          el.scrollTop = el.scrollHeight;
        } else {
          messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
        }
      });
      return;
    }

    if (msgCount > prevCount) {
      const lastMsg = msgs[msgCount - 1];
      if (isNearBottomRef.current || lastMsg?.isOwn) {
        requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
        });
      } else {
        setShowScrollToBottom(true);
        setUnreadWhileScrolledUp((n) => n + (msgCount - prevCount));
      }
    }
  }, [activeConversation?.id, activeConversation?.messages, isActiveBlocked]);

  useEffect(() => {
    recordSecondsRef.current = recordSeconds;
  }, [recordSeconds]);

  useEffect(() => {
    isRecordingPausedRef.current = isRecordingPaused;
  }, [isRecordingPaused]);

  useEffect(() => {
    if (!viewerFile || !activeConversation) return;
    const latest = activeConversation.messages.find((m) => m.id === viewerFile.msg.id);
    if (latest?.isDeleted) {
      setViewerFile(null);
    }
  }, [activeConversation, viewerFile]);

  useEffect(() => {
    if (recordingState !== 'recording' || isRecordingPaused) return;
    const timer = window.setInterval(() => {
      setRecordSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recordingState, isRecordingPaused]);

  const pendingAttachmentsRef = useRef<PendingAttachment[]>([]);
  pendingAttachmentsRef.current = pendingAttachments;

  useEffect(() => {
    return () => {
      if (recordSampleTimerRef.current !== null) {
        window.clearInterval(recordSampleTimerRef.current);
        recordSampleTimerRef.current = null;
      }
      if (recordAudioCtxRef.current) {
        void recordAudioCtxRef.current.close().catch(() => {});
        recordAudioCtxRef.current = null;
      }
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    };
  }, [recordedUrl]);

  useEffect(() => {
    return () => {
      pendingAttachmentsRef.current.forEach((att) => {
        att.uploadHandle?.cancel();
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      });
    };
  }, []);

  const resolveParticipantName = (uid: string): { name: string; avatar?: string } => {
    if (uid === currentUser.id) {
      return { name: currentUser.name, avatar: currentUser.avatarUrl };
    }
    const detail = activeConversation?.participantDetails?.[uid];
    if (detail) {
      return { name: resolveDisplayName(uid, detail.name), avatar: detail.avatarUrl };
    }
    if (!activeConversation?.isGroup && activeConversation?.participantName) {
      return {
        name: resolveDisplayName(uid, activeConversation.participantName),
        avatar: activeConversation.participantAvatar,
      };
    }
    return { name: resolveDisplayName(uid, 'Thành viên') };
  };

  const handleSelectTamiAi = () => {
    if (isDesktop && activeConversationId === TAMI_AI_THREAD_ID) {
      setActiveConversationId('');
      setContactInfoOpen(false);
      setMessageSearchOpen(false);
      return;
    }
    if (activeConversation?.id) {
      void clearTypingSignal(activeConversation.id, currentUser.id);
    }
    setActiveConversationId(TAMI_AI_THREAD_ID);
    setMobileShowThread(true);
    setContactInfoOpen(false);
    setReplyTo(null);
    setEditingMessageTarget(null);
    setMessageInput('');
    setMessageSearchOpen(false);
    setReactionDetailMsgId(null);
    setOpenReactionMsgId(null);
    setContextMenuTarget(null);
    setViewerFile(null);
  };

  const handleSelectThread = (conv: ChatConversation) => {
    // On desktop, clicking active thread toggles it back to Tami PC Welcome Screen
    if (isDesktop && activeConversationId === conv.id) {
      void clearTypingSignal(conv.id, currentUser.id);
      setActiveConversationId('');
      setContactInfoOpen(false);
      setMessageSearchOpen(false);
      return;
    }
    if (activeConversation?.id && activeConversation.id !== conv.id) {
      void clearTypingSignal(activeConversation.id, currentUser.id);
    }
    setActiveConversationId(conv.id);
    setMobileShowThread(true);
    setReplyTo(null);
    setEditingMessageTarget(null);
    setMessageInput('');
    setMessageSearchOpen(false);
    setReactionDetailMsgId(null);
    setOpenReactionMsgId(null);
    setContextMenuTarget(null);
    setViewerFile(null);
    if (isConversationAccessBlocked(conv)) {
      setContactInfoOpen(false);
      setLockModalState({
        open: true,
        mode: 'unlock',
        targetConvId: conv.id,
        targetConvName: conv.participantName,
      });
    }
  };

  useEffect(() => {
    setIsChatThreadOpen(mobileShowThread);
    if (mobileShowThread) {
      requestAnimationFrame(() => {
        const el = messageScrollRef.current;
        if (el) {
          el.scrollTop = el.scrollHeight;
        } else {
          messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
        }
      });
    }
  }, [mobileShowThread, setIsChatThreadOpen]);

  useEffect(() => {
    return () => {
      setIsChatThreadOpen(false);
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };
  }, [setIsChatThreadOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const vk = (navigator as Navigator & {
      virtualKeyboard?: {
        boundingRect?: DOMRect;
        addEventListener?: (type: string, fn: () => void) => void;
        removeEventListener?: (type: string, fn: () => void) => void;
      };
    }).virtualKeyboard;

    const updateKeyboardInset = () => {
      if (window.innerWidth >= 1024) {
        setKeyboardOffsetPx(0);
        return;
      }
      const vvDiff = vv
        ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
        : 0;
      const vkHeight = vk?.boundingRect ? Math.round(vk.boundingRect.height) : 0;
      const rawInset = Math.max(vvDiff, vkHeight);
      const nextOffset = rawInset > 60 ? rawInset : 0;
      setKeyboardOffsetPx(nextOffset);

      if (nextOffset > 0 && isNearBottomRef.current) {
        requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
        });
      }
    };

    updateKeyboardInset();
    vv?.addEventListener('resize', updateKeyboardInset);
    vv?.addEventListener('scroll', updateKeyboardInset);
    vk?.addEventListener?.('geometrychange', updateKeyboardInset);
    window.addEventListener('resize', updateKeyboardInset);

    return () => {
      vv?.removeEventListener('resize', updateKeyboardInset);
      vv?.removeEventListener('scroll', updateKeyboardInset);
      vk?.removeEventListener?.('geometrychange', updateKeyboardInset);
      window.removeEventListener('resize', updateKeyboardInset);
    };
  }, []);

  const closeDocumentPreview = () => {
    setViewerFile(null);
  };

  useEffect(() => {
    const unsubFilter = subscribeMessageFilterSettings((next) => {
      setMsgFilterSettings(next);
    });
    const unsubTts = chatTtsManager.subscribe((activeId) => {
      setSpeakingMsgId(activeId);
    });
    return () => {
      unsubFilter();
      unsubTts();
      chatTtsManager.stop();
    };
  }, []);

  useEffect(() => {
    chatTtsManager.stop();
  }, [activeConversation?.id]);

  useEffect(() => {
    if (!contextMenuTarget && !convContextMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenuTarget(null);
        setConvContextMenu(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [contextMenuTarget, convContextMenu]);

  const openConvContextMenu = (
    conv: ChatConversation,
    displayName: string,
    peerUid: string,
    clientX: number,
    clientY: number
  ) => {
    if (isTamiCloudConversation(conv.id)) return;
    const menuWidth = 248;
    const menuHeight = conv.isGroup ? 320 : 410;
    const clampedX = Math.min(
      window.innerWidth - menuWidth - 12,
      Math.max(12, clientX - menuWidth / 2)
    );
    const clampedY = Math.min(
      window.innerHeight - menuHeight - 16,
      Math.max(16, clientY - 28)
    );
    setConvContextMenu({ conv, displayName, peerUid, x: clampedX, y: clampedY });
  };

  const handleConfirmConvAction = async () => {
    if (!convConfirmAction || convActionBusy) return;
    setConvActionBusy(true);
    try {
      const { type, conv, displayName, peerUid } = convConfirmAction;
      if (type === 'delete_conversation') {
        await deleteConversationForMe(conv.id);
        if (activeConversation?.id === conv.id) {
          setMobileShowThread(false);
          setContactInfoOpen(false);
          setMessageSearchOpen(false);
        }
      } else if (type === 'delete_conversation_everyone') {
        await deleteConversationForEveryone(conv.id);
        if (activeConversation?.id === conv.id) {
          setMobileShowThread(false);
          setContactInfoOpen(false);
          setMessageSearchOpen(false);
        }
      } else if (type === 'remove_friend' && peerUid) {
        await removeFriendFromConversation(peerUid, displayName);
      } else if (type === 'block_user' && peerUid) {
        await blockUserAccount(peerUid, displayName);
      }
      setConvConfirmAction(null);
    } finally {
      setConvActionBusy(false);
    }
  };

  const openDocumentPreview = (msg: ChatMessage, preResolvedUrl?: string, senderLabel?: string) => {
    if (!activeConversation || !msg.mediaUrl) return;
    setViewerFile({ msg, preResolvedUrl, senderLabel });
  };

  const buildReplyRef = (msg: ChatMessage, senderResolvedName: string): MessageReplyRef => {
    const mediaLabel =
      msg.mediaName
        ? `Tệp: ${msg.mediaName}`
        : msg.mediaType === 'image'
          ? '[Hình ảnh]'
          : msg.mediaType === 'video'
            ? '[Video]'
            : msg.mediaType === 'audio'
              ? '[Âm thanh]'
              : msg.mediaType === 'sticker'
                ? '[Nhãn dán]'
                : '[Tin nhắn]';
    return {
      id: msg.id,
      senderName: senderResolvedName,
      content: msg.content?.trim() || mediaLabel,
      ...(msg.mediaType ? { mediaType: msg.mediaType } : {}),
      ...(msg.mediaName ? { mediaName: msg.mediaName } : {}),
    };
  };

  const scrollToMessageId = (targetId: string) => {
    if (!targetId) return;
    const el = document.getElementById(`msg-${targetId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(targetId);
      window.setTimeout(() => {
        setHighlightedMsgId((prev) => (prev === targetId ? null : prev));
      }, 1700);
    } else {
      pushToast('Không tìm thấy tin nhắn gốc trong lịch sử đã tải.', 'info');
    }
  };

  const openLongPressMenu = (
    msg: ChatMessage,
    senderResolvedName: string,
    clientX: number,
    clientY: number
  ) => {
    if (msg.isDeleted || msg.isSystemNotice) return;
    const menuWidth = 236;
    const menuHeight = 330;
    const clampedX = Math.min(window.innerWidth - menuWidth - 12, Math.max(12, clientX - menuWidth / 2));
    const clampedY = Math.min(window.innerHeight - menuHeight - 16, Math.max(16, clientY - 36));
    setOpenReactionMsgId(null);
    setContextMenuTarget({ msg, senderResolvedName, x: clampedX, y: clampedY });
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  const openForwardModal = (msg: ChatMessage) => {
    setForwardingMessage(msg);
    setForwardSelectedConvIds([]);
    setForwardSearch('');
  };

  const confirmForward = async () => {
    if (!activeConversation || !forwardingMessage || forwardSelectedConvIds.length === 0 || isForwarding) {
      return;
    }
    setIsForwarding(true);
    try {
      const count = await forwardChatMessage({
        sourceConversationId: activeConversation.id,
        targetConversationIds: forwardSelectedConvIds,
        message: forwardingMessage,
      });
      pushToast(`Đã chuyển tiếp tới ${count} cuộc trò chuyện.`, 'success');
      setForwardingMessage(null);
      setForwardSelectedConvIds([]);
    } catch (err: any) {
      pushToast(err?.message || 'Không thể chuyển tiếp tin nhắn/tệp này.', 'error');
    } finally {
      setIsForwarding(false);
    }
  };

  const enqueueFiles = (files: FileList | File[]) => {
    const list = Array.from(files);
    const imageFiles: File[] = [];
    const otherFiles: File[] = [];

    for (const file of list) {
      const check = validateUploadFile(file, {
        e2eeActive: Boolean(activeConversation?.e2eeEnabled),
        scope: 'chat',
      });
      if (!check.ok) {
        pushToast(check.reason, 'error');
        continue;
      }

      const mediaType = detectMediaType(file);
      if (activeConversation?.isGroup) {
        const mediaPerm = canUserSendMessageInGroup(activeConversation, currentUser.id, {
          mediaType,
        });
        if (!mediaPerm.allowed) {
          pushToast(mediaPerm.reason || 'Nhóm hiện đang hạn chế gửi loại tệp này.', 'warning');
          continue;
        }
      }

      if (mediaType === 'image') {
        imageFiles.push(file);
      } else {
        otherFiles.push(file);
      }
    }

    if (imageFiles.length > 0) {
      const stagedItems: StagingImageItem[] = imageFiles.map((file) => ({
        id: `stage-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        originalSize: file.size,
      }));
      setStagingImages((prev) => [...prev, ...stagedItems]);
      setIsStagingOpen(true);
    }

    if (otherFiles.length > 0) {
      const additions: PendingAttachment[] = [];
      const videoJobs: Array<{ id: string; file: File }> = [];

      for (const file of otherFiles) {
        const mediaType = detectMediaType(file);
        const attId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        additions.push({
          id: attId,
          file,
          previewUrl: mediaType === 'video' ? URL.createObjectURL(file) : undefined,
          mediaType,
          progress: 0,
          bytesTransferred: 0,
          status: 'queued',
        });
        if (mediaType === 'video') {
          videoJobs.push({ id: attId, file });
        }
      }

      setPendingAttachments((prev) => [...prev, ...additions]);
      for (const job of videoJobs) {
        void extractVideoFileMetadata(job.file).then((meta) => {
          setPendingAttachments((prev) =>
            prev.map((p) =>
              p.id === job.id
                ? {
                    ...p,
                    durationSec: meta.durationSec || p.durationSec,
                    thumbnailUrl: meta.thumbnailDataUrl || p.thumbnailUrl,
                  }
                : p
            )
          );
        });
      }
    }
  };

  const handleConfirmStagedImages = async (quality: ImageUploadQuality, captionText: string) => {
    setIsStagingOpen(false);
    if (captionText.trim()) {
      setMessageInput(captionText);
    }

    const itemsToProcess = [...stagingImages];
    setStagingImages([]);

    const additions: PendingAttachment[] = [];
    for (const item of itemsToProcess) {
      const processed = await processImageByQuality(item.file, quality);
      const attId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      additions.push({
        id: attId,
        file: processed.file,
        previewUrl: item.previewUrl,
        mediaType: 'image',
        progress: 0,
        bytesTransferred: 0,
        status: 'queued',
      });
    }

    if (additions.length > 0) {
      setPendingAttachments((prev) => [...prev, ...additions]);
      setTimeout(() => {
        void handleSend();
      }, 50);
    }
  };

  const replaceAttachment = (targetId: string, newFile: File) => {
    const check = validateUploadFile(newFile, {
      e2eeActive: Boolean(activeConversation?.e2eeEnabled),
      scope: 'chat',
    });
    if (!check.ok) {
      pushToast(check.reason, 'error');
      return;
    }

    const mediaType = detectMediaType(newFile);
    if (activeConversation?.isGroup) {
      const mediaPerm = canUserSendMessageInGroup(activeConversation, currentUser.id, {
        mediaType,
      });
      if (!mediaPerm.allowed) {
        pushToast(mediaPerm.reason || 'Nhóm hiện đang hạn chế gửi loại tệp này.', 'warning');
        return;
      }
    }

    const nextPreview =
      mediaType === 'image' || mediaType === 'video' ? URL.createObjectURL(newFile) : undefined;

    setPendingAttachments((prev) =>
      prev.map((item) => {
        if (item.id !== targetId) return item;
        (item.uploadHandle?.cancel ?? item.cancelFn)?.();
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        return {
          id: item.id,
          file: newFile,
          previewUrl: nextPreview,
          mediaType,
          progress: 0,
          bytesTransferred: 0,
          status: 'queued',
          error: undefined,
        };
      })
    );
    pushToast(`Đã thay thế bằng tệp "${newFile.name}".`, 'info');
  };

  const removeAttachment = (id: string) => {
    setPendingAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      (target?.uploadHandle?.cancel ?? target?.cancelFn)?.();
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  };

  const togglePauseAttachment = (item: PendingAttachment) => {
    if (!item.uploadHandle) return;
    if (item.status === 'paused') {
      item.uploadHandle.resume();
      setPendingAttachments((prev) =>
        prev.map((p) => (p.id === item.id ? { ...p, status: 'uploading' } : p))
      );
    } else if (item.status === 'uploading') {
      item.uploadHandle.pause();
      setPendingAttachments((prev) =>
        prev.map((p) => (p.id === item.id ? { ...p, status: 'paused' } : p))
      );
    }
  };

  const handleDeleteOrRecallMessage = async (msg: ChatMessage) => {
    if (!activeConversation) return;
    if (activeConversation.id.startsWith('conv-')) {
      pushToast('Chức năng thu hồi tệp yêu cầu hội thoại thực đã đăng nhập.', 'warning');
      return;
    }
    if (recallingMessageIds.has(msg.id)) {
      return;
    }
    setRecallingMessageIds((prev) => new Set(prev).add(msg.id));
    try {
      await deleteSentChatMessageFile({
        conversationId: activeConversation.id,
        messageId: msg.id,
        knownStoragePaths: [
          msg.mediaStoragePath,
          ...(msg.previousFileVersions?.map((v) => v.mediaStoragePath) || []),
        ],
      });
    } catch (err: any) {
      pushToast(err?.message || 'Không thể thu hồi tin nhắn/tệp này.', 'error');
    } finally {
      setRecallingMessageIds((prev) => {
        const next = new Set(prev);
        next.delete(msg.id);
        return next;
      });
    }
  };

  const handleReplaceSentMessageFile = async (msg: ChatMessage, newFile: File) => {
    if (!activeConversation) return;
    if (activeConversation.id.startsWith('conv-')) {
      pushToast('Thay thế tệp đã gửi yêu cầu hội thoại thực đã đăng nhập.', 'warning');
      return;
    }
    const check = validateUploadFile(newFile, {
      e2eeActive: Boolean(activeConversation.e2eeEnabled),
      scope: 'chat',
    });
    if (!check.ok) {
      pushToast(check.reason, 'error');
      return;
    }
    const nextMediaType = detectMediaType(newFile);
    if (activeConversation.isGroup) {
      const mediaPerm = canUserSendMessageInGroup(activeConversation, currentUser.id, {
        mediaType: nextMediaType,
      });
      if (!mediaPerm.allowed) {
        pushToast(mediaPerm.reason || 'Nhóm hiện đang hạn chế gửi loại tệp này.', 'warning');
        return;
      }
    }

    setReplacingSentState({ messageId: msg.id, phase: 'uploading', progress: 0 });
    try {
      const convKey = activeConversation.e2eeEnabled
        ? await getConversationE2EEKey(activeConversation)
        : null;
      const result = await replaceSentChatMessageFile({
        conversationId: activeConversation.id,
        messageId: msg.id,
        senderId: currentUser.id,
        actorName: currentUser.name,
        file: newFile,
        e2eeKey: convKey,
        onPhaseChange: (phase) => {
          setReplacingSentState((prev) =>
            prev && prev.messageId === msg.id ? { ...prev, phase } : prev
          );
        },
        onProgress: (progress) => {
          setReplacingSentState((prev) =>
            prev && prev.messageId === msg.id ? { ...prev, progress } : prev
          );
        },
      });
      pushToast(`Đã cập nhật tệp mới (${newFile.name}) · phiên bản v${result.fileVersion}.`, 'success');
    } catch (err: any) {
      pushToast(err?.message || 'Không thể thay thế tệp đã gửi.', 'error');
    } finally {
      setReplacingSentState(null);
    }
  };

  const uploadOneAttachment = async (
    item: PendingAttachment,
    conv: ChatConversation,
    convKey: CryptoKey | null,
    replySnapshot?: MessageReplyRef
  ): Promise<boolean> => {
    try {
      await auth.authStateReady();
      const senderUid = auth.currentUser?.uid || currentUser.id;

      const handle = startAttachmentUpload({
        conversationId: conv.id,
        senderId: senderUid,
        file: item.file,
        e2eeKey: convKey,
        onPhaseChange: (phase) => {
          setPendingAttachments((prev) =>
            prev.map((p) =>
              p.id === item.id
                ? {
                    ...p,
                    status:
                      phase === 'encrypting'
                        ? 'encrypting'
                        : typeof navigator !== 'undefined' && !navigator.onLine
                          ? 'paused'
                          : 'uploading',
                  }
                : p
            )
          );
        },
        onProgress: (pct, bytesTransferred) => {
          setPendingAttachments((prev) =>
            prev.map((p) =>
              p.id === item.id
                ? {
                    ...p,
                    status: p.status === 'paused' ? 'paused' : 'uploading',
                    progress: pct,
                    bytesTransferred,
                  }
                : p
            )
          );
        },
        onStateChange: (state) => {
          setPendingAttachments((prev) =>
            prev.map((p) =>
              p.id === item.id
                ? { ...p, status: state === 'paused' ? 'paused' : 'uploading' }
                : p
            )
          );
        },
      });

      setPendingAttachments((prev) =>
        prev.map((p) =>
          p.id === item.id
            ? {
                ...p,
                uploadHandle: handle,
                cancelFn: handle.cancel,
                status:
                  p.status === 'success' || p.status === 'error'
                    ? p.status
                    : convKey
                      ? 'encrypting'
                      : typeof navigator !== 'undefined' && !navigator.onLine
                        ? 'paused'
                        : 'uploading',
                progress: p.progress || 0,
                bytesTransferred: p.bytesTransferred || 0,
                error: undefined,
              }
            : p
        )
      );

      const uploaded = await handle.promise;
      if (!uploaded.url || !uploaded.url.startsWith('https://')) {
        throw new Error('Không nhận được liên kết tệp hợp lệ từ máy chủ lưu trữ.');
      }

      setPendingAttachments((prev) =>
        prev.map((p) =>
          p.id === item.id
            ? {
                ...p,
                status: 'success',
                progress: 100,
                bytesTransferred: item.file.size,
                error: undefined,
              }
            : p
        )
      );

      const resolvedDuration =
        item.durationSec && item.durationSec > 0
          ? item.durationSec
          : uploaded.duration && uploaded.duration > 0
            ? Math.round(uploaded.duration)
            : undefined;

      await sendChatMessage(conv.id, '', {
        mediaUrl: uploaded.url,
        mediaStoragePath: uploaded.storagePath,
        mediaAssetId: uploaded.assetId || undefined,
        mediaName: uploaded.name,
        mediaSize: uploaded.size,
        mediaMimeType: uploaded.mimeType,
        mediaType: uploaded.mediaType,
        mediaIv: uploaded.mediaIv,
        audioDuration: resolvedDuration,
        isEncrypted: Boolean(uploaded.mediaIv),
        replyTo: replySnapshot,
      });

      pushToast(`Đã tải lên và gửi "${item.file.name}" thành công.`, 'success');

      window.setTimeout(() => {
        setPendingAttachments((prev) => {
          const target = prev.find((p) => p.id === item.id);
          if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
          return prev.filter((p) => p.id !== item.id);
        });
      }, 650);
      return true;
    } catch (err: any) {
      if (err?.message === 'UPLOAD_CANCELLED') {
        setPendingAttachments((prev) => {
          const target = prev.find((p) => p.id === item.id);
          if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
          return prev.filter((p) => p.id !== item.id);
        });
      } else {
        const msg = err?.message || 'Lỗi tải lên';
        setPendingAttachments((prev) =>
          prev.map((p) => (p.id === item.id ? { ...p, status: 'error', error: msg } : p))
        );
        pushToast(`Không thể tải lên "${item.file.name}": ${msg}`, 'error');
      }
      return false;
    }
  };

  const retrySingleAttachment = async (item: PendingAttachment) => {
    if (!activeConversation) return;
    const convKey = activeConversation.e2eeEnabled
      ? await getConversationE2EEKey(activeConversation)
      : null;
    await uploadOneAttachment(item, activeConversation, convKey, replyTo || undefined);
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeConversation || isSending) return;
    if (!sendPermission.allowed) {
      pushToast(sendPermission.reason || 'Bạn không có quyền gửi tin nhắn tại đây.', 'warning');
      return;
    }

    if (editingMessageTarget) {
      const nextText = messageInput.trim();
      if (!nextText) {
        pushToast('Nội dung tin nhắn chỉnh sửa không được để trống.', 'warning');
        return;
      }
      setIsSending(true);
      try {
        await editChatMessage(activeConversation.id, editingMessageTarget.id, nextText);
        setEditingMessageTarget(null);
        setMessageInput('');
        if (textareaRef.current) textareaRef.current.style.height = 'auto';
      } catch (err: any) {
        pushToast(err?.message || 'Không thể chỉnh sửa tin nhắn.', 'error');
      } finally {
        setIsSending(false);
      }
      return;
    }

    if (!messageInput.trim() && pendingAttachments.length === 0) return;

    if (typingTimeoutRef.current !== null) {
      window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    void clearTypingSignal(activeConversation.id, currentUser.id);
    setIsSending(true);
    const textToSend = messageInput;
    const replySnapshot = replyTo || undefined;

    try {
      let anyAttachmentSucceeded = false;
      if (pendingAttachments.length > 0) {
        if (!isAuthenticated || activeConversation.id.startsWith('conv-')) {
          pushToast('Vui lòng đăng nhập tài khoản thật để gửi tệp đính kèm.', 'warning');
          setIsSending(false);
          return;
        }

        const convKey = activeConversation.e2eeEnabled
          ? await getConversationE2EEKey(activeConversation)
          : null;

        const queue = pendingAttachments.filter((a) => a.status !== 'success');
        const results = await Promise.all(
          queue.map((item) => uploadOneAttachment(item, activeConversation, convKey, replySnapshot))
        );
        anyAttachmentSucceeded = results.some(Boolean);
      }

      if (textToSend.trim()) {
        setMessageInput('');
        if (textareaRef.current) textareaRef.current.style.height = 'auto';
        setReplyTo(null);
        await sendChatMessage(activeConversation.id, textToSend, {
          replyTo: replySnapshot,
        });
      } else if (anyAttachmentSucceeded) {
        setReplyTo(null);
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    let enterToSend = true;
    try {
      enterToSend = localStorage.getItem('tami_enter_to_send') !== 'false';
    } catch {
      enterToSend = true;
    }
    if (e.key === 'Enter') {
      if ((enterToSend && !e.shiftKey) || (!enterToSend && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        void handleSend();
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].kind === 'file') {
        const f = items[i].getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      enqueueFiles(files);
    }
  };

  const cleanupVoiceAnalyzer = () => {
    if (recordSampleTimerRef.current !== null) {
      window.clearInterval(recordSampleTimerRef.current);
      recordSampleTimerRef.current = null;
    }
    if (recordAudioCtxRef.current) {
      void recordAudioCtxRef.current.close().catch(() => {});
      recordAudioCtxRef.current = null;
    }
  };

  const uploadAndSendVoiceBlob = async (
    blob: Blob,
    targetConversationId: string,
    durationSec: number,
    replyTarget: MessageReplyRef | null
  ) => {
    const targetConv = conversations.find((c) => c.id === targetConversationId) || activeConversation;
    if (!targetConv || !isAuthenticated || targetConv.id.startsWith('conv-')) {
      pushToast('Vui lòng đăng nhập tài khoản thật để gửi tin nhắn thoại.', 'warning');
      return;
    }

    setIsSending(true);
    try {
      const ext = blob.type.includes('mp4') ? 'm4a' : 'webm';
      const voiceFile = new File([blob], `voice-${Date.now()}.${ext}`, {
        type: blob.type || 'audio/webm',
      });
      const convKey = targetConv.e2eeEnabled
        ? await getConversationE2EEKey(targetConv)
        : null;

      await auth.authStateReady();
      const senderUid = auth.currentUser?.uid || currentUser.id;
      const handle = startAttachmentUpload({
        conversationId: targetConv.id,
        senderId: senderUid,
        file: voiceFile,
        e2eeKey: convKey,
      });
      const uploaded = await handle.promise;
      await sendChatMessage(targetConv.id, '', {
        mediaUrl: uploaded.url,
        mediaStoragePath: uploaded.storagePath,
        mediaAssetId: uploaded.assetId || undefined,
        mediaName: uploaded.name,
        mediaSize: uploaded.size,
        mediaMimeType: uploaded.mimeType,
        mediaType: 'audio',
        mediaIv: uploaded.mediaIv,
        audioDuration: Math.max(1, durationSec),
        isEncrypted: Boolean(uploaded.mediaIv),
        replyTo: replyTarget || undefined,
      });
      setReplyTo(null);
    } catch (err: any) {
      pushToast(err?.message || 'Không thể gửi tin nhắn thoại.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const startVoiceRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      pushToast('Trình duyệt không hỗ trợ ghi âm giọng nói.', 'error');
      return;
    }
    if (
      activeConversation?.isGroup &&
      !isGroupAdmin &&
      activeConversation.permissions?.allowVoice === false
    ) {
      pushToast('Nhóm đã tắt quyền gửi tin nhắn thoại.', 'warning');
      return;
    }

    try {
      cleanupVoiceAnalyzer();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recordChunksRef.current = [];
      mediaRecorderRef.current = recorder;
      sendOnStopRef.current = null;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        try {
          const ctx = new AudioCtx();
          recordAudioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          analyser.smoothingTimeConstant = 0.65;
          source.connect(analyser);
          const dataArr = new Uint8Array(analyser.frequencyBinCount);
          recordSampleTimerRef.current = window.setInterval(() => {
            if (isRecordingPausedRef.current) return;
            analyser.getByteTimeDomainData(dataArr);
            let sumSq = 0;
            for (let i = 0; i < dataArr.length; i++) {
              const norm = (dataArr[i] - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / Math.max(1, dataArr.length));
            const scaled = Math.max(0.16, Math.min(1, rms * 4.2));
            setLiveVoiceWaveform((prev) => [...prev.slice(-43), Number(scaled.toFixed(2))]);
          }, 75);
        } catch {
          // Fallback animated baseline if AudioContext initialization is blocked
        }
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        cleanupVoiceAnalyzer();
        const blob = new Blob(recordChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        stream.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;

        const immediateSend = sendOnStopRef.current;
        sendOnStopRef.current = null;
        if (immediateSend) {
          setRecordedBlob(null);
          if (recordedUrl) URL.revokeObjectURL(recordedUrl);
          setRecordedUrl(null);
          setRecordSeconds(0);
          recordSecondsRef.current = 0;
          setIsRecordingPaused(false);
          setLiveVoiceWaveform([]);
          setRecordingState('idle');
          void uploadAndSendVoiceBlob(
            blob,
            immediateSend.conversationId,
            immediateSend.durationSec,
            immediateSend.replyTo
          );
          return;
        }

        setRecordedBlob(blob);
        setRecordedUrl(URL.createObjectURL(blob));
        setIsRecordingPaused(false);
        setRecordingState('preview');
      };

      setRecordSeconds(0);
      recordSecondsRef.current = 0;
      setIsRecordingPaused(false);
      isRecordingPausedRef.current = false;
      setLiveVoiceWaveform([0.22]);
      setRecordedBlob(null);
      if (recordedUrl) {
        URL.revokeObjectURL(recordedUrl);
        setRecordedUrl(null);
      }
      recorder.start(200);
      setRecordingState('recording');
    } catch (err: any) {
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Bạn đã từ chối quyền Micro. Vui lòng cấp quyền trong trình duyệt.'
          : 'Không tìm thấy hoặc không thể truy cập Micro.';
      pushToast(msg, 'error');
    }
  };

  const togglePauseVoiceRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    try {
      if (recorder.state === 'recording' && typeof recorder.pause === 'function') {
        recorder.pause();
        setIsRecordingPaused(true);
      } else if (recorder.state === 'paused' && typeof recorder.resume === 'function') {
        recorder.resume();
        setIsRecordingPaused(false);
      }
    } catch {
      // Ignore unsupported pause/resume browser error
    }
  };

  const cancelVoiceRecording = () => {
    sendOnStopRef.current = null;
    cleanupVoiceAnalyzer();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordStreamRef.current = null;
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedBlob(null);
    setRecordedUrl(null);
    setRecordSeconds(0);
    recordSecondsRef.current = 0;
    setIsRecordingPaused(false);
    setLiveVoiceWaveform([]);
    setRecordingState('idle');
  };

  const sendVoiceMessage = async () => {
    if (!activeConversation) return;
    if (!isAuthenticated || activeConversation.id.startsWith('conv-')) {
      pushToast('Vui lòng đăng nhập tài khoản thật để gửi tin nhắn thoại.', 'warning');
      return;
    }

    const durationSec = Math.max(1, recordSecondsRef.current);
    if (
      recordingState === 'recording' &&
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      sendOnStopRef.current = {
        conversationId: activeConversation.id,
        durationSec,
        replyTo,
      };
      mediaRecorderRef.current.stop();
      return;
    }

    if (!recordedBlob) return;
    const blobToSend = recordedBlob;
    cancelVoiceRecording();
    await uploadAndSendVoiceBlob(blobToSend, activeConversation.id, durationSec, replyTo);
  };

  const handleSendSticker = async (stickerId: string) => {
    if (!activeConversation) return;
    setRecentStickers(pushRecentStickerId(stickerId));
    setPickerOpen(false);
    await sendChatMessage(activeConversation.id, '', {
      mediaType: 'sticker',
      stickerId,
    });
  };

  const handleSaveWallpaper = async (blob: Blob, onProgress: (pct: number) => void) => {
    await auth.authStateReady();
    const uid = auth.currentUser?.uid;
    if (!activeConversation || !isAuthenticated || !uid || activeConversation.id.startsWith('conv-')) {
      throw new Error('Vui lòng đăng nhập tài khoản thật để lưu ảnh nền.');
    }
    const res = await uploadImageToCloudinary({
      file: blob,
      fileName: `wp-${Date.now()}.jpg`,
      targetType: 'wallpaper',
      onProgress,
    });
    await setChatWallpaper(activeConversation.id, res.secure_url);
  };

  const isCallingChatRef = useRef(false);
  const triggerCall = (isVideo: boolean) => {
    if (!activeConversation) return;
    if (isCallingChatRef.current) return;
    const otherId =
      activeConversation.participantIds?.find((id) => id !== currentUser.id) ||
      activeConversation.id;

    if (!otherId || otherId.startsWith('conv-') || otherId.startsWith('user-')) {
      pushToast(
        'Cuộc trò chuyện mẫu chưa liên kết tài khoản Firebase. Vui lòng kết nối với thành viên thực để gọi.',
        'warning'
      );
      return;
    }

    isCallingChatRef.current = true;
    void startCall(
      otherId,
      activeDisplayName || activeConversation.participantName,
      isVideo,
      activeConversation.id,
      activeConversation.participantAvatar
    ).finally(() => {
      window.setTimeout(() => {
        isCallingChatRef.current = false;
      }, 500);
    });
  };

  const visibleStickers = useMemo(() => {
    if (pickerTab === 'fav') {
      return TAMI_STICKERS.filter((s) => favoriteStickers.includes(s.id));
    }
    if (pickerTab === 'recent') {
      return recentStickers
        .map((id) => TAMI_STICKERS.find((s) => s.id === id))
        .filter((s): s is (typeof TAMI_STICKERS)[number] => Boolean(s));
    }
    return TAMI_STICKERS;
  }, [pickerTab, favoriteStickers, recentStickers]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
      className="dark [color-scheme:dark] w-full h-full flex-1 min-h-0 flex flex-col overflow-hidden bg-[#0D0F14] text-[#F4F6FB]"
    >
      <div
        ref={splitContainerRef}
        className="w-full h-full flex-1 min-h-0 overflow-hidden flex flex-col lg:flex-row bg-[#0D0F14] text-[#F4F6FB]"
      >
        {/* Left Sidebar: Conversations (Strict Dark Mode, Original 1/3 Width by Default, Resizable on Desktop) */}
        <div
          ref={leftSidebarRef}
          data-swipe-ignore="true"
          style={
            isLgSplit
              ? {
                  width: isSidebarCollapsed
                    ? '0px'
                    : customSidebarWidth !== null
                      ? `${customSidebarWidth}px`
                      : '33.333333%',
                }
              : undefined
          }
          className={`w-full lg:shrink-0 border-b lg:border-b-0 ${
            isLgSplit && isSidebarCollapsed
              ? 'lg:border-r-0 lg:overflow-hidden lg:opacity-0 lg:pointer-events-none'
              : 'lg:border-r'
          } border-white/[0.07] flex flex-col h-full min-h-0 bg-[#12151E]/95 ${
            isResizingSidebar ? '' : 'lg:transition-[width,opacity] lg:duration-150'
          } ${mobileShowThread ? 'hidden lg:flex' : 'flex'}`}
        >
          <div className="p-3.5 border-b border-white/[0.07] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <TamiLogo compact size="sm" />
                <h1 className="text-lg font-bold tracking-tight tami-gradient-text truncate">
                  {dict.chat.title}
                </h1>
                {isDesktop && (!isLgSplit || customSidebarWidth === null || customSidebarWidth >= 310) && (
                  <button
                    type="button"
                    onClick={() => setActiveConversationId('')}
                    title={dict.tamiPc.openWelcomeBtn}
                    className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.06] hover:bg-[#16A34A]/15 border border-white/[0.08] text-[11px] font-bold text-[#B8BFD0] hover:text-[#4ADE80] transition-colors shrink-0 shadow-sm"
                  >
                    <Monitor strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 text-[#22C55E]" />
                    <span>Tami PC</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {isAuthenticated && (
                  <button
                    type="button"
                    onClick={() => setBlockedListModalOpen(true)}
                    title="Danh sách người dùng đã chặn"
                    aria-label="Danh sách người dùng đã chặn"
                    className="min-h-[34px] px-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[#B8BFD0] hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <UserX strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-rose-400" />
                    {blockedUserIds.length > 0 && (
                      <span className="text-[11px] font-bold tabular-nums text-rose-400">
                        {blockedUserIds.length}
                      </span>
                    )}
                  </button>
                )}
                {!isAuthenticated && (
                  <button
                    type="button"
                    onClick={() => navigate('login')}
                    className="min-h-[34px] px-4 rounded-full bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white text-xs font-bold shadow-[0_2px_8px_rgba(22,163,74,0.32)] hover:brightness-110 active:scale-95 transition-all"
                  >
                    Đăng nhập
                  </button>
                )}
                <LiquidPlusButton
                  onClick={() => {
                    if (!isAuthenticated) {
                      pushToast('Đăng nhập để tìm và nhắn tin với thành viên khác.', 'warning');
                      navigate('login');
                      return;
                    }
                    setNewConvPreset({ mode: 'direct', members: [] });
                    setNewChatModalOpen(true);
                  }}
                  title="Tạo cuộc trò chuyện mới"
                  ariaLabel="Tạo cuộc trò chuyện mới"
                />
              </div>
            </div>

            {/* Search Bar */}
            <div className="relative">
              <Search
                strokeWidth={TAMI_ICON_STROKE}
                className="w-4 h-4 text-[#8E96A8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={dict.chat.searchPlaceholder}
                className="w-full min-h-[40px] pl-10 pr-10 rounded-full bg-white/[0.06] hover:bg-white/[0.09] focus:bg-[#1B1F2D] border border-white/[0.10] focus:border-[#22C55E]/70 focus:ring-2 focus:ring-[#22C55E]/25 backdrop-blur-md text-sm text-[#F4F6FB] placeholder:text-[#7D8596] focus:outline-none transition-all shadow-sm"
              />
              {searchQuery && (
                <LiquidGlassCloseButton
                  size="xs"
                  tone="dark"
                  onClick={() => setSearchQuery('')}
                  ariaLabel="Xóa tìm kiếm"
                  className="!absolute right-1.5 top-1/2 -translate-y-1/2"
                />
              )}
            </div>

            {/* Conversation Filter Bar (Tất cả / Yêu thích / Chưa đọc) */}
            <LiquidGlassSegmentedDock<'all' | 'favorites' | 'unread'>
              ariaLabel="Lọc danh sách cuộc trò chuyện"
              tone="dark"
              size="xs"
              fullWidth
              value={sidebarFilter}
              onChange={setSidebarFilter}
              options={[
                { id: 'all', label: 'Tất cả' },
                { id: 'favorites', label: 'Yêu thích' },
                { id: 'unread', label: 'Chưa đọc' },
              ]}
            />

            {/* Opt-in Browser Notification Permission Banner (if default) */}
            {isAuthenticated && notificationPermission === 'default' && !notifBannerDismissed && (
              <div className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-2xl bg-[#16A34A]/12 border border-[#22C55E]/25 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Bell strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80] shrink-0" />
                  <span className="font-semibold text-[var(--tami-text-primary)] truncate">
                    {dict.notifications.permissionPromptTitle}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void requestBrowserNotifications()}
                    className="px-2.5 py-1 rounded-full tami-gradient text-white text-[11px] font-bold hover:brightness-110 transition-all"
                  >
                    {dict.notifications.permissionEnableBtn}
                  </button>
                  <LiquidGlassCloseButton
                    size="xs"
                    tone="dark"
                    onClick={() => setNotifBannerDismissed(true)}
                    ariaLabel={dict.notifications.permissionLaterBtn}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2 pb-24">
            {/* Fixed System Tami Chat Entry (Always Pinned at Top) */}
            {showTamiAiSidebarEntry && (
              <button
                type="button"
                onClick={handleSelectTamiAi}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                className={`w-full p-3 rounded-2xl flex items-center gap-3 text-left transition-all duration-150 active:scale-[0.985] min-h-[68px] border select-none touch-manipulation ${
                  isTamiAiActive
                    ? 'bg-black/90 border-[#22C55E]/60 shadow-[0_6px_20px_rgba(34,197,94,0.20)] ring-1 ring-white/10'
                    : 'bg-[#090B0F]/88 hover:bg-black/95 border-white/[0.10] hover:border-white/22'
                }`}
              >
                <div className="relative shrink-0 w-11 h-11 rounded-full overflow-hidden bg-[#0F1118] border border-white/20 shadow-md flex items-center justify-center">
                  <TamiAiLogoImg className="w-full h-full" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-white truncate flex items-center gap-1.5">
                      <span className="truncate">Tami Chat</span>
                      <Pin
                        strokeWidth={TAMI_ICON_STROKE}
                        className="w-3.5 h-3.5 text-[#4ADE80] shrink-0"
                        aria-label="Ghim cố định"
                      />
                    </span>
                    <span className="text-[11px] text-[#9BA3B4] tabular-nums shrink-0 font-medium">
                      {tamiAiLastPreview.time}
                    </span>
                  </div>
                  <p className="text-xs text-[#B8BFD0] truncate mt-1">
                    {tamiAiLastPreview.text}
                  </p>
                </div>
              </button>
            )}

            {filteredConversations.length === 0 &&
            !directoryLoading &&
            directoryMatches.length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    icon={<MessageSquare strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />}
                    title={
                      directoryMatchedSelf
                        ? 'Đây là tài khoản của bạn'
                        : dict.chat.emptyConversationsTitle
                    }
                    description={
                      directoryMatchedSelf
                        ? `Từ khóa khớp với chính bạn (@${currentUser.username}). Hãy nhập tên hoặc @username của người khác.`
                        : isAuthenticated
                          ? searchQuery.trim()
                            ? `Không tìm thấy hội thoại hoặc tài khoản khớp với "${searchQuery.trim()}".`
                            : 'Nhấn nút + ở trên để tìm thành viên và bắt đầu trò chuyện.'
                          : dict.chat.emptyConversationsDesc
                    }
                  />
                </div>
              ) : (
                <>
                  {/* Fixed System Tami Cloud Entry (Always Pinned at Top, Cannot Unpin/Hide/Delete) */}
                  {tamiCloudConversation && (
                    <button
                      type="button"
                      onClick={() => {
                        setContactInfoOpen(false);
                        handleSelectThread(tamiCloudConversation);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      className={`w-full p-3 rounded-2xl flex items-center gap-3 text-left transition-all duration-150 active:scale-[0.985] min-h-[68px] border select-none touch-manipulation ${
                        activeConversation?.id === tamiCloudConversation.id
                          ? 'bg-black/90 border-[#FF6A00]/55 shadow-[0_6px_20px_rgba(255,106,0,0.20)] ring-1 ring-white/10'
                          : 'bg-[#090B0F]/88 hover:bg-black/95 border-white/[0.10] hover:border-white/22'
                      }`}
                    >
                      <div className="relative shrink-0 w-11 h-11 rounded-full overflow-hidden bg-gradient-to-tr from-[#1E2330] to-[#121622] border border-white/15 shadow-md flex items-center justify-center">
                        <img
                          src={TAMI_CLOUD_LOGO_URL}
                          alt="Tami Cloud"
                          className="w-full h-full object-cover select-none scale-105"
                          draggable={false}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-white truncate flex items-center gap-1.5">
                            <span className="truncate">Tami Cloud</span>
                            <Pin
                              strokeWidth={TAMI_ICON_STROKE}
                              className="w-3.5 h-3.5 text-[#FF8A00] shrink-0"
                              aria-label="Ghim cố định"
                            />
                          </span>
                          <span className="text-[11px] text-[#9BA3B4] tabular-nums shrink-0 font-medium">
                            {tamiCloudConversation.lastMessageAt}
                          </span>
                        </div>
                        <p className="text-xs text-[#B8BFD0] truncate mt-1">
                          {tamiCloudConversation.lastMessage}
                        </p>
                      </div>
                    </button>
                  )}

                  {/* Dedicated Locked Chats Folder */}
                  {lockedConversations.length > 0 && (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setShowLockedSection((v) => !v)}
                        className="w-full p-3 rounded-2xl flex items-center justify-between gap-2 text-left bg-white/[0.04] hover:bg-white/[0.07] border border-amber-500/20 transition-colors"
                      >
                        <span className="inline-flex items-center gap-2 text-xs font-bold text-amber-400">
                          <KeyRound strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
                          <span>Đoạn chat đã khóa ({lockedConversations.length})</span>
                        </span>
                        {showLockedSection ? (
                          <ChevronDown strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#8E96A8]" />
                        ) : (
                          <ChevronRight strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#8E96A8]" />
                        )}
                      </button>

                      {showLockedSection && (
                        <div className="space-y-2 pl-2">
                          {lockedConversations.map((conv) => (
                            <ConversationPresenceRow
                              key={conv.id}
                              conv={conv}
                              currentUid={currentUser.id}
                              isSelected={activeConversation?.id === conv.id}
                              isLocked={true}
                              isBlocked={isConversationAccessBlocked(conv)}
                              onSelect={() => handleSelectThread(conv)}
                              onLongPress={openConvContextMenu}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Pinned Conversations Section (No Duplicate Rows) */}
                  {pinnedConversations.length > 0 && (
                    <div className="space-y-1.5 pb-1">
                      <div className="px-2 pt-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#4ADE80]">
                        <Pin strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                        <span>Đã ghim ({pinnedConversations.length})</span>
                      </div>
                      <div className="space-y-2">
                        {pinnedConversations.map((conv) => (
                          <ConversationPresenceRow
                            key={conv.id}
                            conv={conv}
                            currentUid={currentUser.id}
                            isSelected={activeConversation?.id === conv.id}
                            isLocked={false}
                            isBlocked={false}
                            onSelect={() => handleSelectThread(conv)}
                            onLongPress={openConvContextMenu}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Standard Unlocked Unpinned Conversations */}
                  {unpinnedRegularConversations.length > 0 && (
                    <div className="space-y-2">
                      {pinnedConversations.length > 0 && (
                        <div className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-[#7D8596]">
                          Cuộc trò chuyện
                        </div>
                      )}
                      {unpinnedRegularConversations.map((conv) => (
                        <ConversationPresenceRow
                          key={conv.id}
                          conv={conv}
                          currentUid={currentUser.id}
                          isSelected={activeConversation?.id === conv.id}
                          isLocked={false}
                          isBlocked={false}
                          onSelect={() => handleSelectThread(conv)}
                          onLongPress={openConvContextMenu}
                        />
                      ))}
                    </div>
                  )}

                  {!tamiCloudConversation &&
                    lockedConversations.length === 0 &&
                    pinnedConversations.length === 0 &&
                    unpinnedRegularConversations.length === 0 &&
                    hiddenConversations.length === 0 && (
                      <div className="px-4 py-8 text-center text-xs text-[#8E96A8]">
                        {sidebarFilter === 'favorites'
                          ? 'Chưa có cuộc trò chuyện yêu thích nào.'
                          : sidebarFilter === 'unread'
                            ? 'Không có cuộc trò chuyện nào chưa đọc.'
                            : 'Chưa có cuộc trò chuyện phù hợp.'}
                      </div>
                    )}

                  {/* Hidden Conversations Folder (Protected by 6-digit PIN) */}
                  {hiddenConversations.length > 0 && (
                    <div className="pt-1 space-y-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (showHiddenSection) {
                            setShowHiddenSection(false);
                            return;
                          }
                          if (!hasHiddenChatPin) {
                            setHiddenPinModalState({ open: true, mode: 'create' });
                            return;
                          }
                          if (!isHiddenFolderUnlocked) {
                            setHiddenPinModalState({ open: true, mode: 'unlock' });
                            return;
                          }
                          setShowHiddenSection(true);
                        }}
                        className="w-full p-2.5 rounded-2xl flex items-center justify-between gap-2 text-left bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.07] transition-colors"
                      >
                        <span className="inline-flex items-center gap-2 text-xs font-bold text-[#B8BFD0]">
                          <EyeOff strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {dict.chat.hiddenFolderLabel} ({hiddenConversations.length})
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[#8E96A8]">
                          {hasHiddenChatPin && !isHiddenFolderUnlocked && (
                            <Lock strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          {isHiddenFolderUnlocked && showHiddenSection ? (
                            <ChevronDown strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                          ) : (
                            <ChevronRight strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                          )}
                        </span>
                      </button>

                      {isHiddenFolderUnlocked && (showHiddenSection || searchQuery.trim().length > 0) && (
                        <div className="space-y-2 pl-2">
                          <div className="flex items-center justify-end gap-1.5 px-1">
                            <button
                              type="button"
                              onClick={() => setHiddenPinModalState({ open: true, mode: 'change' })}
                              className="px-2.5 py-1 rounded-full tami-glass-subtle hover:bg-white/10 text-[11px] font-semibold text-[#B8BFD0] hover:text-white inline-flex items-center gap-1 transition-colors"
                            >
                              <KeyRound strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                              <span>{dict.hiddenPin.changePinBtn}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                lockHiddenFolder();
                                setShowHiddenSection(false);
                              }}
                              className="px-2.5 py-1 rounded-full tami-glass-subtle hover:bg-white/10 text-[11px] font-semibold text-amber-400 inline-flex items-center gap-1 transition-colors"
                            >
                              <Lock strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                              <span>{dict.hiddenPin.lockNowBtn}</span>
                            </button>
                          </div>
                          {hiddenConversations.map((conv) => (
                            <ConversationPresenceRow
                              key={conv.id}
                              conv={conv}
                              currentUid={currentUser.id}
                              isSelected={activeConversation?.id === conv.id}
                              isLocked={isConversationLocked(conv)}
                              isBlocked={isConversationAccessBlocked(conv)}
                              onSelect={() => handleSelectThread(conv)}
                              onLongPress={openConvContextMenu}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Remote Public Directory Matches from Chat Search Input */}
                  {isAuthenticated &&
                    searchQuery.trim().length >= 2 &&
                    (directoryLoading || directoryMatches.length > 0) && (
                    <div className="bg-white/[0.02] rounded-2xl border border-white/[0.06] overflow-hidden">
                      <div className="px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-[var(--tami-text-muted)] flex items-center justify-between">
                        <span>Tài khoản trên Tami Chat</span>
                        {directoryLoading && (
                          <TamiGradientSpinner size={15} />
                        )}
                      </div>
                      {directoryMatches.map((peer) => {
                        const peerDisplayName = resolveDisplayName(peer.id, peer.name);
                        return (
                        <div
                          key={peer.id}
                          className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-[var(--tami-glass-subtle)] transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => openUserProfile(peer.id)}
                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                          >
                            <Avatar src={peer.avatarUrl} name={peerDisplayName} size="sm" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[var(--tami-text-primary)] truncate">
                                {peerDisplayName}
                              </p>
                              <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                                @{peer.username}
                              </p>
                            </div>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                void startCall(peer.id, peerDisplayName, false, undefined, peer.avatarUrl)
                              }
                              aria-label={`Gọi thoại cho ${peerDisplayName}`}
                              className="p-1.5 bg-transparent border-0 rounded-none flex items-center justify-center text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] transition-transform active:scale-90"
                            >
                              <SolidPhoneSvgIcon size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                setSearchQuery('');
                                setMobileShowThread(true);
                                try {
                                  await startDirectConversation(peer);
                                } catch (err: any) {
                                  pushToast(
                                    err?.message || 'Không thể tạo cuộc trò chuyện. Vui lòng thử lại.',
                                    'error'
                                  );
                                }
                              }}
                              className="min-h-[30px] px-3 rounded-full tami-gradient text-white text-[11px] font-bold inline-flex items-center gap-1"
                            >
                              <MessageCircle strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                              <span>Nhắn</span>
                            </button>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
          </div>
        </div>

        {/* Desktop Resizable Sidebar Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Điều chỉnh độ rộng thanh danh sách tin nhắn"
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          aria-valuenow={
            isSidebarCollapsed
              ? 0
              : customSidebarWidth ??
                Math.round(
                  ((splitContainerRef.current?.clientWidth ||
                    (typeof window !== 'undefined' ? window.innerWidth : 1280)) *
                    1) /
                    3
                )
          }
          tabIndex={0}
          title="Kéo để chỉnh độ rộng (kéo sát trái để ẩn) · Nhấp đúp để đặt lại mặc định"
          onPointerDown={handleSidebarResizePointerDown}
          onDoubleClick={resetSidebarWidth}
          onKeyDown={(e) => {
            const baseWidth =
              leftSidebarRef.current?.getBoundingClientRect().width ||
              customSidebarWidth ||
              Math.round(
                ((splitContainerRef.current?.clientWidth || window.innerWidth) * 1) / 3
              );
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              if (isSidebarCollapsed) return;
              const raw = baseWidth - 20;
              if (raw < SIDEBAR_COLLAPSE_SNAP_WIDTH) {
                toggleSidebarCollapsed(true);
              } else {
                const next = clampSidebarWidth(raw);
                setCustomSidebarWidth(next);
                persistSidebarWidth(next);
              }
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              if (isSidebarCollapsed) toggleSidebarCollapsed(false);
              const next = clampSidebarWidth((isSidebarCollapsed ? SIDEBAR_MIN_WIDTH : baseWidth) + 20);
              setCustomSidebarWidth(next);
              persistSidebarWidth(next);
            }
          }}
          className={`hidden lg:flex w-2.5 -mx-[5px] z-30 shrink-0 relative items-center justify-center group/resizer select-none touch-none focus:outline-none ${
            isSidebarCollapsed ? 'cursor-pointer' : 'cursor-col-resize'
          }`}
        >
          <div
            className={`w-[2px] h-full transition-colors ${
              isResizingSidebar
                ? 'bg-gradient-to-b from-[#22C55E] via-[#4ADE80] to-[#DC2626]'
                : 'bg-transparent group-hover/resizer:bg-gradient-to-b group-hover/resizer:from-[#22C55E]/85 group-hover/resizer:to-[#DC2626]/85'
            }`}
          />
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              toggleSidebarCollapsed();
            }}
            title={isSidebarCollapsed ? 'Mở thanh tin nhắn' : 'Thu gọn thanh tin nhắn'}
            aria-label={isSidebarCollapsed ? 'Mở thanh tin nhắn' : 'Thu gọn thanh tin nhắn'}
            className={`absolute top-1/2 -translate-y-1/2 w-5 h-10 rounded-full bg-[#181C28]/95 border border-white/15 shadow-lg flex items-center justify-center text-[#B8BFD0] hover:text-[#4ADE80] hover:border-[#22C55E]/50 transition-all ${
              isSidebarCollapsed
                ? 'left-1.5 opacity-100'
                : 'opacity-0 group-hover/resizer:opacity-100 focus:opacity-100'
            }`}
          >
            {isSidebarCollapsed ? (
              <PanelLeftOpen strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            ) : (
              <PanelLeftClose strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Right Column: Active Chat Thread + Slide-over Drawers */}
        <div
          className={`w-full flex-1 min-w-0 flex flex-row h-full min-h-0 relative overflow-hidden bg-[#0D0F14] ${
            mobileShowThread ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex-1 min-w-0 h-full min-h-0 flex flex-col relative">
          {isLgSplit && isSidebarCollapsed && !activeConversation && !isTamiAiActive && (
            <button
              type="button"
              onClick={() => toggleSidebarCollapsed(false)}
              title="Mở danh sách tin nhắn"
              aria-label="Mở danh sách tin nhắn"
              className="hidden lg:inline-flex items-center gap-1.5 absolute top-3.5 left-3.5 z-20 px-3 py-1.5 rounded-full bg-[#181C28]/90 hover:bg-[#1E2434] border border-white/15 text-xs font-semibold text-[#F4F6FB] hover:text-[#4ADE80] shadow-md transition-colors"
            >
              <PanelLeftOpen strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#22C55E]" />
              <span>Danh sách tin nhắn</span>
            </button>
          )}
          {isTamiAiActive ? (
            <TamiAiWorkspace
              userId={currentUser.id}
              isSidebarCollapsed={isLgSplit && isSidebarCollapsed}
              onExpandSidebar={() => toggleSidebarCollapsed(false)}
              onBackMobile={() => setMobileShowThread(false)}
              onMessagesChange={setTamiAiMessages}
              onToast={pushToast}
            />
          ) : activeConversation ? (
            isTamiCloudConversation(activeConversation.id) ? (
              <TamiCloudWorkspace
                isSidebarCollapsed={isLgSplit && isSidebarCollapsed}
                onExpandSidebar={() => toggleSidebarCollapsed(false)}
                onBackMobile={() => setMobileShowThread(false)}
              />
            ) : (
            <>
              {/* Thread Header - Redesigned Pure Dark Mode Liquid Glass Top Bar */}
              <div className="shrink-0 px-3 sm:px-4 py-2.5 bg-[#141722]/78 backdrop-blur-md border-b border-white/[0.08] flex items-center justify-between gap-2.5 relative z-20">
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileShowThread(false);
                      setContactInfoOpen(false);
                      setMessageSearchOpen(false);
                    }}
                    aria-label={dict.chat.backToList}
                    className="lg:hidden p-2 bg-transparent border-0 rounded-none flex items-center justify-center text-[#F4F6FB] hover:text-white shrink-0 transition-transform active:scale-90"
                  >
                    <ArrowLeft strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
                  </button>
                  {isLgSplit && isSidebarCollapsed && (
                    <button
                      type="button"
                      onClick={() => toggleSidebarCollapsed(false)}
                      title="Mở danh sách tin nhắn"
                      aria-label="Mở danh sách tin nhắn"
                      className="hidden lg:inline-flex p-2 rounded-full bg-white/[0.06] hover:bg-[#16A34A]/20 border border-white/[0.08] text-[#B8BFD0] hover:text-[#4ADE80] shrink-0 transition-colors"
                    >
                      <PanelLeftOpen strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!isActiveBlocked) {
                        setMessageSearchOpen(false);
                        setContactInfoOpen((v) => !v);
                      }
                    }}
                    disabled={isActiveBlocked}
                    className="flex items-center gap-2.5 sm:gap-3 min-w-0 text-left group disabled:cursor-default"
                  >
                    <div className="relative shrink-0">
                      <Avatar
                        src={activeConversation.participantAvatar}
                        name={activeDisplayName}
                        size="md"
                      />
                      {!activeConversation.isGroup &&
                        !isPeerBlocked &&
                        peerPresence.showLastSeen &&
                        peerPresence.status !== 'unknown' && (
                          <span className="absolute -bottom-0.5 -right-0.5">
                            <PresenceSvgBadge
                              isOnline={peerPresence.isOnline}
                              status={peerPresence.status}
                              size={13}
                            />
                          </span>
                        )}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-[15px] font-bold text-[#F4F6FB] group-hover:text-[#4ADE80] transition-colors truncate flex items-center gap-1.5">
                        <span className="truncate">{activeDisplayName}</span>
                        {!activeConversation.isGroup &&
                          activePeerUid &&
                          verifiedUsersMap[activePeerUid]?.verificationStatus === 'verified' && (
                            <VerifiedGradientBadge
                              type={verifiedUsersMap[activePeerUid]?.verificationType || 'personal'}
                              size={15}
                              businessName={verifiedUsersMap[activePeerUid]?.businessLegalName}
                            />
                          )}
                        {activeConversation.isSecret && (
                          <Shield strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-400 shrink-0" />
                        )}
                        {activeConversation.e2eeEnabled && (
                          <ShieldCheck strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-500 shrink-0" />
                        )}
                      </h2>
                      <p className="text-xs font-medium text-[#8E96A8] truncate flex items-center gap-1.5">
                        {!activeConversation.isGroup &&
                          !isPeerBlocked &&
                          peerPresence.showLastSeen &&
                          peerPresence.isOnline && (
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                          )}
                        <span className="truncate">
                          {activeConversation.isGroup
                            ? `${dict.chat.groupLabel} · ${activeConversation.participantIds?.length || 0} thành viên`
                            : isPeerBlocked
                              ? 'Đã hạn chế tương tác'
                              : peerPresence.showLastSeen && peerPresence.status !== 'unknown'
                                ? formatLastSeenLabel(peerPresence, language)
                                : activeConversation.isSecret
                                  ? 'Hội thoại riêng tư'
                                  : `@${activeConversation.participantUsername || 'tami'}`}
                        </span>
                      </p>
                    </div>
                  </button>
                </div>

                {/* Right Actions: Bare Voice Call & Video Call Icons */}
                <div className="flex items-center gap-3 sm:gap-4 shrink-0">
                  {!isActiveBlocked && (
                    <>
                      <button
                        type="button"
                        onClick={() => triggerCall(false)}
                        aria-label={dict.chat.voiceCallButton}
                        title={dict.chat.voiceCallButton}
                        className="p-2 bg-transparent border-0 rounded-none text-[#F4F6FB] hover:text-white flex items-center justify-center transition-transform hover:scale-105 active:scale-90"
                      >
                        <SolidPhoneSvgIcon size={20} />
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerCall(true)}
                        aria-label={dict.chat.videoCallButton}
                        title={dict.chat.videoCallButton}
                        className="p-2 bg-transparent border-0 rounded-none text-[#F4F6FB] hover:text-white flex items-center justify-center transition-transform hover:scale-105 active:scale-90"
                      >
                        <SolidVideoSvgIcon size={22} />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Active Disappearing Timer Sub-strip */}
              {!isActiveBlocked &&
                Boolean(
                  activeConversation.disappearingSeconds &&
                    activeConversation.disappearingSeconds > 0
                ) && (
                  <button
                    type="button"
                    onClick={() => setDisappearingModalOpen(true)}
                    className="shrink-0 relative z-10 w-full px-4 py-1.5 bg-amber-500/12 border-b border-amber-500/25 flex items-center justify-center gap-2 text-xs font-semibold text-amber-400 hover:bg-amber-500/18 transition-colors"
                  >
                    <Timer strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Tin nhắn tự xóa đang bật ({formatDisappearingTimerLabel(activeConversation.disappearingSeconds)}) · Nhấn để đổi
                    </span>
                  </button>
                )}

              {/* Pinned Messages Banner */}
              {!isActiveBlocked && pinnedMessages.length > 0 && (
                <div className="shrink-0 relative z-10 border-b border-[var(--tami-divider)] tami-glass-subtle px-4 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const latest = pinnedMessages[pinnedMessages.length - 1];
                        document.getElementById(`msg-${latest.id}`)?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'center',
                        });
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      <Pin strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" />
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-[var(--tami-accent-text)]">
                          Tin nhắn đã ghim ({pinnedMessages.length})
                        </p>
                        <p className="text-xs text-[var(--tami-text-primary)] truncate">
                          {pinnedMessages[pinnedMessages.length - 1]?.poll
                            ? `Bình chọn: ${pinnedMessages[pinnedMessages.length - 1].poll?.question}`
                            : pinnedMessages[pinnedMessages.length - 1]?.content || '[Đa phương tiện]'}
                        </p>
                      </div>
                    </button>
                    {pinnedMessages.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setPinnedExpanded((v) => !v)}
                        className="px-2 py-1 rounded-lg tami-glass text-[11px] font-bold text-[var(--tami-text-secondary)] shrink-0"
                      >
                        {pinnedExpanded ? 'Thu gọn' : 'Xem tất cả'}
                      </button>
                    )}
                  </div>

                  {pinnedExpanded && (
                    <div className="mt-2 pt-2 border-t border-[var(--tami-divider)] space-y-1.5 max-h-36 overflow-y-auto">
                      {pinnedMessages.map((pm) => (
                        <div key={pm.id} className="flex items-center justify-between gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setPinnedExpanded(false);
                              document.getElementById(`msg-${pm.id}`)?.scrollIntoView({
                                behavior: 'smooth',
                                block: 'center',
                              });
                            }}
                            className="truncate text-left text-[var(--tami-text-primary)] hover:text-[var(--tami-accent-text)] flex-1"
                          >
                            • {pm.poll ? `Bình chọn: ${pm.poll.question}` : pm.content || '[Đa phương tiện]'}
                          </button>
                          {canPinInActive && (
                            <button
                              type="button"
                              onClick={() => {
                                void callGroupsApi('POST', {
                                  entity: 'group',
                                  action: 'unpin_message',
                                  groupId: activeConversation.id,
                                  messageId: pm.id,
                                });
                              }}
                              className="text-[10px] font-bold text-red-400 hover:underline shrink-0"
                            >
                              Bỏ ghim
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {isActiveBlocked ? (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
                  <div className="w-16 h-16 rounded-3xl tami-glass-strong border border-amber-500/35 flex items-center justify-center text-amber-400 shadow-lg">
                    <KeyRound strokeWidth={TAMI_ICON_STROKE} className="w-8 h-8" />
                  </div>
                  <div className="space-y-1.5 max-w-sm">
                    <h3 className="text-lg font-bold text-[var(--tami-text-primary)]">
                      Đoạn chat đã khóa
                    </h3>
                    <p className="text-xs text-[var(--tami-text-secondary)] leading-relaxed">
                      Cuộc trò chuyện với <strong>{activeDisplayName}</strong> đang được bảo vệ. Xác thực mã PIN hoặc sinh trắc học để mở khóa và xem nội dung.
                    </p>
                  </div>
                  <GradientButton
                    size="md"
                    onClick={() =>
                      setLockModalState({
                        open: true,
                        mode: 'unlock',
                        targetConvId: activeConversation.id,
                        targetConvName: activeConversation.participantName,
                      })
                    }
                  >
                    <Unlock strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                    <span>Mở khóa đoạn chat</span>
                  </GradientButton>
                </div>
              ) : (
                <>
              {/* Message Area with Optional Chat Wallpaper Background */}
              <div className="relative flex-1 min-h-0 flex flex-col">
                {activeConversation.wallpaperUrl && (
                  <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
                    <img
                      src={activeConversation.wallpaperUrl}
                      alt="Ảnh nền hội thoại"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-black/58 backdrop-blur-[1px]" />
                  </div>
                )}

                <div
                  ref={messageScrollRef}
                  onScroll={handleMessageListScroll}
                  className="relative z-10 flex-1 overflow-y-auto overscroll-contain px-2.5 sm:px-4 pt-4 pb-5 scroll-pb-4 space-y-0.5"
                >
                  {activeConversation.messages.map((msg, msgIndex) => {
                    const prevMsg = msgIndex > 0 ? activeConversation.messages[msgIndex - 1] : null;
                    const nextMsg =
                      msgIndex < activeConversation.messages.length - 1
                        ? activeConversation.messages[msgIndex + 1]
                        : null;

                    const currDayKey = getMessageDayKey(msg.createdAtMs);
                    const prevDayKey = getMessageDayKey(prevMsg?.createdAtMs);
                    const showDateDivider = Boolean(currDayKey && currDayKey !== prevDayKey);
                    const dateDividerNode = showDateDivider && msg.createdAtMs ? (
                      <div className="flex justify-center py-2.5">
                        <span className="px-3.5 py-1 rounded-full bg-[#1C202E]/92 backdrop-blur-md border border-white/[0.10] text-[11px] font-bold text-[#B8BFD0] shadow-sm">
                          {formatMessageDayDivider(msg.createdAtMs)}
                        </span>
                      </div>
                    ) : null;

                    if (msg.isSystemNotice) {
                      return (
                        <React.Fragment key={msg.id}>
                          {dateDividerNode}
                          <div id={`msg-${msg.id}`} className="flex justify-center py-2">
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full tami-glass-subtle text-[11px] font-medium text-[#B8BFD0] text-center">
                              <Timer strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 text-[#4ADE80] shrink-0" />
                              <span>{msg.content}</span>
                            </span>
                          </div>
                        </React.Fragment>
                      );
                    }

                    if (msg.isDeleted) {
                      const recallActorUid = msg.deletedBy || msg.senderId;
                      const resolvedActor = resolveParticipantName(recallActorUid);
                      const recallActorName =
                        recallActorUid === currentUser.id
                          ? currentUser.name || 'Bạn'
                          : resolvedActor.name !== 'Thành viên'
                            ? resolvedActor.name
                            : recallActorUid === msg.senderId && msg.senderName
                              ? resolveDisplayName(recallActorUid, msg.senderName)
                              : resolvedActor.name;

                      return (
                        <React.Fragment key={msg.id}>
                          {dateDividerNode}
                          <div
                            id={`msg-${msg.id}`}
                            data-recalled-message="true"
                            className="flex justify-center py-1.5 px-4 select-none"
                          >
                            <span className="text-[12px] text-[#8E96A8] text-center leading-snug">
                              {`${recallActorName} đã thu hồi tin nhắn`}
                            </span>
                          </div>
                        </React.Fragment>
                      );
                    }

                    const isSameSenderAsPrev = Boolean(
                      prevMsg &&
                        !prevMsg.isSystemNotice &&
                        !prevMsg.isDeleted &&
                        prevMsg.senderId === msg.senderId &&
                        !showDateDivider
                    );
                    const isSameSenderAsNext = Boolean(
                      nextMsg &&
                        !nextMsg.isSystemNotice &&
                        !nextMsg.isDeleted &&
                        nextMsg.senderId === msg.senderId
                    );
                    const hasTimeGapAfter = Boolean(
                      nextMsg &&
                        typeof msg.createdAtMs === 'number' &&
                        typeof nextMsg.createdAtMs === 'number' &&
                        nextMsg.createdAtMs - msg.createdAtMs > 180000
                    );

                    const senderResolvedName = resolveDisplayName(
                      msg.senderId,
                      msg.senderName || activeConversation.participantName
                    );
                    const isSticker = msg.mediaType === 'sticker' && !msg.isDeleted;
                    const reactionEntries = Object.entries(msg.reactions || {}).filter(
                      ([, users]) => users.length > 0
                    );
                    const totalReactions = reactionEntries.reduce((acc, [, u]) => acc + u.length, 0);
                    const showMetaRow =
                      !isSameSenderAsNext ||
                      hasTimeGapAfter ||
                      msg.isPinned ||
                      msg.isDisappearing ||
                      Boolean(msg.editedAtMs) ||
                      msg.status === 'sending' ||
                      msg.status === 'failed';
                    const bubbleRadiusClass = getCompactBubbleRadiusClass(
                      msg.isOwn,
                      isSameSenderAsPrev,
                      isSameSenderAsNext && !hasTimeGapAfter
                    );

                    const totalPollVotes = msg.poll
                      ? msg.poll.options.reduce((sum, opt) => sum + (opt.voterIds?.length || 0), 0)
                      : 0;
                    const safetyInfo =
                      !msg.isDeleted &&
                      !msg.poll &&
                      !msg.location &&
                      !msg.callEvent &&
                      msgFilterSettings.enabled &&
                      Boolean(msg.content?.trim())
                        ? analyzeMessageSafety(msg.content || '')
                        : null;
                    const isUnsafeFlagged = Boolean(safetyInfo?.isUnsafe);
                    const isUnsafeRevealed = revealedUnsafeIds.has(msg.id);
                    const isHiddenByFilter =
                      isUnsafeFlagged && msgFilterSettings.mode === 'hide' && !isUnsafeRevealed;
                    const isMaskedByFilter =
                      isUnsafeFlagged && msgFilterSettings.mode === 'mask' && !isUnsafeRevealed;
                    const displayedMessageText = isMaskedByFilter
                      ? safetyInfo!.maskedText
                      : msg.content;
                    const canSpeakText = Boolean(
                      !msg.isDeleted &&
                        !msg.poll &&
                        !msg.location &&
                        !msg.callEvent &&
                        msg.content?.trim() &&
                        !isHiddenByFilter
                    );
                    const isCurrentlySpeaking = speakingMsgId === msg.id;

                    return (
                      <React.Fragment key={msg.id}>
                        {dateDividerNode}
                        <motion.div
                          id={`msg-${msg.id}`}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                          className={`group flex gap-2 ${msg.isOwn ? 'justify-end' : 'justify-start'} ${
                            !isSameSenderAsPrev ? 'mt-3' : 'mt-1'
                          }`}
                        >
                        {!msg.isOwn &&
                          (!isSameSenderAsPrev ? (
                            <Avatar
                              src={msg.senderAvatar || activeConversation.participantAvatar}
                              name={senderResolvedName}
                              size="sm"
                              className="mt-1 shrink-0"
                            />
                          ) : (
                            <div className="w-8 shrink-0" aria-hidden="true" />
                          ))}

                        <div
                          className={`flex flex-col w-fit min-w-[52px] max-w-[88%] sm:max-w-[82%] lg:max-w-[78%] ${
                            msg.isOwn ? 'items-end' : 'items-start'
                          }`}
                        >
                          {!msg.isOwn && activeConversation.isGroup && !isSameSenderAsPrev && (
                            <span className="text-[11px] font-bold text-[var(--tami-text-muted)] mb-0.5 px-1">
                              {senderResolvedName}
                            </span>
                          )}

                          <div
                            className={`relative flex items-center gap-1.5 w-full max-w-full ${
                              msg.isOwn ? 'justify-end' : 'justify-start'
                            }`}
                          >
                            <div
                              onContextMenu={(e) => {
                                if (msg.isDeleted) return;
                                e.preventDefault();
                                openLongPressMenu(msg, senderResolvedName, e.clientX, e.clientY);
                              }}
                              onTouchStart={(e) => {
                                if (msg.isDeleted || e.touches.length !== 1) return;
                                const touch = e.touches[0];
                                clearLongPressTimer();
                                longPressOriginRef.current = { x: touch.clientX, y: touch.clientY };
                                longPressTimerRef.current = window.setTimeout(() => {
                                  suppressNextClickRef.current = true;
                                  openLongPressMenu(msg, senderResolvedName, touch.clientX, touch.clientY);
                                  window.setTimeout(() => {
                                    suppressNextClickRef.current = false;
                                  }, 350);
                                }, 430);
                              }}
                              onTouchMove={(e) => {
                                const origin = longPressOriginRef.current;
                                if (!origin || e.touches.length !== 1) {
                                  clearLongPressTimer();
                                  return;
                                }
                                const dx = Math.abs(e.touches[0].clientX - origin.x);
                                const dy = Math.abs(e.touches[0].clientY - origin.y);
                                if (dx > 10 || dy > 10) {
                                  clearLongPressTimer();
                                }
                              }}
                              onTouchEnd={() => clearLongPressTimer()}
                              onTouchCancel={() => clearLongPressTimer()}
                              onClickCapture={(e) => {
                                if (suppressNextClickRef.current) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                }
                              }}
                              onDoubleClick={() => {
                                if (!msg.isDeleted) {
                                  void toggleReaction(activeConversation.id, msg.id, '❤️');
                                }
                              }}
                              className={`${
                                highlightedMsgId === msg.id
                                  ? 'ring-2 ring-[#22C55E] shadow-[0_0_24px_rgba(34,197,94,0.45)]'
                                  : ''
                              } transition-shadow ${
                                msg.isDeleted
                                  ? `${bubbleRadiusClass} px-3.5 py-2 text-xs italic text-[var(--tami-text-muted)] tami-glass-subtle border border-dashed border-[var(--tami-glass-border)]`
                                  : msg.callEvent || isSticker
                                    ? ''
                                    : msg.mediaUrl && msg.mediaType === 'image' && !msg.content && !msg.replyTo && !msg.poll
                                      ? 'bg-transparent border-0 shadow-none p-0 max-w-full w-fit'
                                      : `${bubbleRadiusClass} ${
                                          msg.mediaUrl && !msg.content && !msg.replyTo && !msg.poll
                                            ? msg.mediaType === 'audio'
                                              ? 'px-3.5 py-2.5'
                                              : 'p-1.5'
                                            : 'px-3.5 py-2'
                                        } text-[14px] leading-snug space-y-1.5 backdrop-blur-md w-fit max-w-full min-w-0 ${
                                          msg.isOwn
                                            ? getOwnBubbleStyleClass(activeConversation?.bubbleStyle)
                                            : 'bg-[#1B1F2D]/94 border border-white/[0.08] text-[#F4F6FB] shadow-[0_4px_16px_-6px_rgba(0,0,0,0.45)]'
                                        }`
                              }`}
                            >
                              {msg.isDeleted ? (
                                <p>{msg.content || '[Tin nhắn đã bị thu hồi]'}</p>
                              ) : msg.callEvent ? (
                                (() => {
                                  const ev = msg.callEvent;
                                  const isCancelled = ev.status === 'cancelled';
                                  const isRejected = ev.status === 'rejected';
                                  const isMissed =
                                    ev.status === 'missed' ||
                                    ev.status === 'failed' ||
                                    ev.status === 'busy';
                                  const isUnanswered = isCancelled || isRejected || isMissed;
                                  const headerTitle = isCancelled
                                    ? msg.isOwn
                                      ? dict.calls.cancelled
                                      : dict.calls.missed
                                    : isRejected
                                      ? dict.calls.rejected
                                      : isMissed
                                        ? dict.calls.missed
                                        : msg.isOwn
                                          ? dict.calls.outgoing
                                          : dict.calls.incoming;
                                  const dur = ev.durationSeconds || 0;
                                  const typeLabel = ev.isVideo
                                    ? dict.calls.videoCall
                                    : dict.calls.voiceCall;
                                  const subLabel =
                                    dur > 0
                                      ? `${typeLabel} · ${formatChatCallDuration(dur)}`
                                      : typeLabel;

                                  return (
                                    <div className="min-w-[220px] max-w-[280px] rounded-[24px] bg-[#1E2332]/95 border border-white/[0.1] text-white shadow-lg overflow-hidden flex items-center justify-between px-3.5 py-3 gap-3">
                                      <div className="flex items-center gap-3 min-w-0">
                                        <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${isUnanswered ? 'bg-red-500/25 text-red-400' : 'bg-emerald-500/25 text-emerald-300'}`}>
                                          {ev.isVideo ? (
                                            <SolidVideoSvgIcon
                                              size={16}
                                              className={isUnanswered ? 'text-red-400' : 'text-emerald-400'}
                                            />
                                          ) : isUnanswered ? (
                                            <PhoneMissed
                                              strokeWidth={TAMI_ICON_STROKE}
                                              className="w-4 h-4 text-red-400"
                                            />
                                          ) : msg.isOwn ? (
                                            <PhoneOutgoing
                                              strokeWidth={TAMI_ICON_STROKE}
                                              className="w-4 h-4 text-emerald-400"
                                            />
                                          ) : (
                                            <PhoneIncoming
                                              strokeWidth={TAMI_ICON_STROKE}
                                              className="w-4 h-4 text-sky-400"
                                            />
                                          )}
                                        </span>
                                        <div className="min-w-0">
                                          <p className="text-[12px] font-bold leading-tight truncate text-white">
                                            {headerTitle}
                                          </p>
                                          <p className="text-[10px] text-[#A0A8B8] truncate mt-0.5">
                                            {subLabel}
                                          </p>
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        disabled={isActiveBlocked}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          triggerCall(Boolean(ev.isVideo));
                                        }}
                                        className="shrink-0 px-3 py-1.5 rounded-full bg-gradient-to-r from-[#16A34A] to-[#DC2626] hover:opacity-90 text-[11px] font-bold text-white shadow-sm transition-all disabled:opacity-45"
                                      >
                                        {dict.calls.callBack}
                                      </button>
                                    </div>
                                  );
                                })()
                              ) : (
                                <>
                                  {msg.replyTo && (
                                    <button
                                      type="button"
                                      onClick={() => scrollToMessageId(msg.replyTo!.id)}
                                      className="w-full text-left px-2.5 py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.10] text-xs transition-colors"
                                    >
                                      <div className="flex items-center gap-1 font-bold text-[#4ADE80] truncate">
                                        <Reply strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 shrink-0" />
                                        <span className="truncate">{msg.replyTo.senderName}</span>
                                      </div>
                                      <p className="text-[#C0C6D4] truncate mt-0.5">
                                        {msg.replyTo.mediaName && !msg.replyTo.content
                                          ? `Tệp: ${msg.replyTo.mediaName}`
                                          : msg.replyTo.content}
                                      </p>
                                    </button>
                                  )}

                                  <MessageMediaRenderer
                                    msg={msg}
                                    conversation={activeConversation}
                                    senderLabel={senderResolvedName}
                                    replacingProgress={
                                      replacingSentState?.messageId === msg.id ? replacingSentState : null
                                    }
                                    onPreviewDocument={(m, rUrl) =>
                                      openDocumentPreview(m, rUrl, senderResolvedName)
                                    }
                                    onForward={(m) => openForwardModal(m)}
                                  />

                                  {msg.poll && (
                                    <div className="min-w-[220px] sm:min-w-[260px] space-y-2 py-0.5">
                                      <div className="flex items-start gap-1.5">
                                        <BarChart3 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
                                        <div>
                                          <p className="text-xs font-bold leading-snug">
                                            {msg.poll.question}
                                          </p>
                                          <p className="text-[10px] opacity-75">
                                            {totalPollVotes} lượt bình chọn
                                            {msg.poll.allowMultiple ? ' · Chọn nhiều đáp án' : ''}
                                          </p>
                                        </div>
                                      </div>

                                      <div className="space-y-1.5">
                                        {msg.poll.options.map((opt) => {
                                          const votes = opt.voterIds?.length || 0;
                                          const votedByMe = opt.voterIds?.includes(currentUser.id) ?? false;
                                          const pct = totalPollVotes > 0 ? Math.round((votes / totalPollVotes) * 100) : 0;
                                          return (
                                            <button
                                              key={opt.id}
                                              type="button"
                                              onClick={() => {
                                                void callGroupsApi('POST', {
                                                  entity: 'group',
                                                  action: 'vote_poll',
                                                  groupId: activeConversation.id,
                                                  messageId: msg.id,
                                                  optionId: opt.id,
                                                }).catch((err: any) =>
                                                  pushToast(err?.message || 'Không thể bình chọn.', 'error')
                                                );
                                              }}
                                              className={`relative w-full text-left px-2.5 py-1.5 rounded-xl overflow-hidden border transition-all ${
                                                votedByMe
                                                  ? 'border-[#22C55E] bg-black/20'
                                                  : 'border-white/15 bg-black/10 hover:bg-black/20'
                                              }`}
                                            >
                                              <div
                                                className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#16A34A]/32 to-[#DC2626]/24 transition-all duration-300"
                                                style={{ width: `${pct}%` }}
                                              />
                                              <div className="relative flex items-center justify-between gap-2 text-xs">
                                                <span className="font-semibold truncate flex items-center gap-1">
                                                  {votedByMe && <Check className="w-3 h-3 text-[#4ADE80] shrink-0" />}
                                                  <span>{opt.text}</span>
                                                </span>
                                                <span className="text-[10px] font-bold tabular-nums shrink-0 opacity-85">
                                                  {votes} ({pct}%)
                                                </span>
                                              </div>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}

                                  {msg.location && (
                                    <div className="min-w-[230px] sm:min-w-[280px] max-w-[340px] rounded-2xl overflow-hidden border border-white/15 bg-black/25 mb-1.5">
                                      <OsmMapView
                                        center={[msg.location.lat, msg.location.lng]}
                                        zoom={15}
                                        markers={[
                                          {
                                            id: `msg-loc-${msg.id}`,
                                            lat: msg.location.lat,
                                            lng: msg.location.lng,
                                            accuracy: msg.location.accuracy,
                                            title: msg.location.title || 'Vị trí đã chia sẻ',
                                            subtitle: msg.location.address,
                                            isCurrentDevice: msg.isOwn,
                                          },
                                        ]}
                                        selectedMarkerId={`msg-loc-${msg.id}`}
                                        interactiveControls={false}
                                        heightClass="h-40 sm:h-44"
                                        className="rounded-none border-0"
                                      />
                                      <div className="p-2.5 space-y-1.5">
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="min-w-0 flex items-start gap-1.5">
                                            <MapPin className="w-3.5 h-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
                                            <div className="min-w-0">
                                              <p className="text-xs font-bold leading-snug truncate">
                                                {msg.location.title || 'Vị trí trực tiếp'}
                                              </p>
                                              {msg.location.address && (
                                                <p className="text-[11px] opacity-80 leading-snug line-clamp-2 mt-0.5">
                                                  {msg.location.address}
                                                </p>
                                              )}
                                            </div>
                                          </div>
                                          {typeof msg.location.accuracy === 'number' && (
                                            <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-[#4ADE80] text-[9px] font-bold tabular-nums">
                                              ±{msg.location.accuracy}m
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10 text-[10px]">
                                          <span className="font-mono opacity-75 truncate">
                                            {msg.location.lat.toFixed(5)}, {msg.location.lng.toFixed(5)}
                                          </span>
                                          <div className="flex items-center gap-1.5 shrink-0">
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                navigate('location');
                                              }}
                                              className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 font-semibold transition-colors"
                                            >
                                              Định vị
                                            </button>
                                            <a
                                              href={`https://www.openstreetmap.org/?mlat=${msg.location.lat}&mlon=${msg.location.lng}#map=17/${msg.location.lat}/${msg.location.lng}`}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              onClick={(e) => e.stopPropagation()}
                                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-gradient-to-r from-[#16A34A] to-[#DC2626] text-white font-bold hover:opacity-90 transition-opacity"
                                            >
                                              <span>Bản đồ</span>
                                              <ExternalLink className="w-2.5 h-2.5" />
                                            </a>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  )}

                                  {msg.content && !msg.poll && !msg.location && (
                                    isHiddenByFilter ? (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setRevealedUnsafeIds((prev) => {
                                            const next = new Set(prev);
                                            next.add(msg.id);
                                            return next;
                                          });
                                        }}
                                        className="flex items-center gap-2 text-left text-xs opacity-90 hover:opacity-100 py-0.5"
                                      >
                                        <EyeOff strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0 opacity-80" />
                                        <span className="leading-snug">
                                          <span className="font-semibold block">
                                            Tin nhắn đã được ẩn để đảm bảo an toàn
                                          </span>
                                          <span className="text-[11px] opacity-75">
                                            {safetyInfo?.categories
                                              .map((c) => getSafetyCategoryLabel(c))
                                              .join(' · ')}{' '}
                                            · Chạm để xem
                                          </span>
                                        </span>
                                      </button>
                                    ) : (
                                      <div className="space-y-1">
                                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                                          {displayedMessageText}
                                        </p>
                                        {isUnsafeFlagged && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setRevealedUnsafeIds((prev) => {
                                                const next = new Set(prev);
                                                if (next.has(msg.id)) {
                                                  next.delete(msg.id);
                                                } else {
                                                  next.add(msg.id);
                                                }
                                                return next;
                                              });
                                            }}
                                            className="inline-flex items-center gap-1 text-[10px] font-semibold opacity-75 hover:opacity-100 underline underline-offset-2"
                                          >
                                            {isUnsafeRevealed ? (
                                              <>
                                                <EyeOff strokeWidth={TAMI_ICON_STROKE} className="w-2.5 h-2.5" />
                                                <span>Ẩn lại nội dung nhạy cảm</span>
                                              </>
                                            ) : (
                                              <>
                                                <Eye strokeWidth={TAMI_ICON_STROKE} className="w-2.5 h-2.5" />
                                                <span>
                                                  Đã che {safetyInfo?.matchedCount || 1} từ nhạy cảm · Xem gốc
                                                </span>
                                              </>
                                            )}
                                          </button>
                                        )}
                                      </div>
                                    )
                                  )}
                                </>
                              )}
                            </div>

                            {/* Floating Quick Emoji Bar */}
                            {openReactionMsgId === msg.id && (
                              <div
                                className={`absolute -top-10 z-30 flex items-center gap-1 px-2 py-1 rounded-full tami-glass-strong border border-[var(--tami-glass-specular)] shadow-xl ${
                                  msg.isOwn ? 'right-0' : 'left-0'
                                }`}
                              >
                                {QUICK_REACTION_EMOJIS.map((em) => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={() => {
                                      setOpenReactionMsgId(null);
                                      void toggleReaction(activeConversation.id, msg.id, em);
                                    }}
                                    className="w-7 h-7 rounded-full hover:bg-[var(--tami-glass-subtle)] hover:scale-125 transition-transform flex items-center justify-center text-sm"
                                  >
                                    {em}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Reactions with Participant Attribution */}
                          {reactionEntries.length > 0 && !msg.isDeleted && (
                            <div className="relative flex flex-wrap items-center gap-1 mt-1 px-1">
                              {reactionEntries.map(([emoji, users]) => {
                                const names = users.map((u) => resolveParticipantName(u).name);
                                return (
                                  <button
                                    key={emoji}
                                    type="button"
                                    title={names.join(', ')}
                                    onClick={() =>
                                      void toggleReaction(activeConversation.id, msg.id, emoji)
                                    }
                                    className={`px-2 py-0.5 rounded-full text-[11px] tami-glass-strong inline-flex items-center gap-1 transition-transform active:scale-95 ${
                                      users.includes(currentUser.id)
                                        ? 'border border-[#22C55E]'
                                        : 'border border-white/15'
                                    }`}
                                  >
                                    <span>{emoji}</span>
                                    <span className="tabular-nums font-semibold">{users.length}</span>
                                    <span className="hidden sm:inline text-[10px] text-[var(--tami-text-muted)] max-w-[90px] truncate">
                                      · {names[0]}
                                      {names.length > 1 ? ` +${names.length - 1}` : ''}
                                    </span>
                                  </button>
                                );
                              })}

                              <button
                                type="button"
                                onClick={() =>
                                  setReactionDetailMsgId((prev) => (prev === msg.id ? null : msg.id))
                                }
                                className="px-1.5 py-0.5 rounded-full text-[10px] text-[var(--tami-text-muted)] hover:text-[var(--tami-text-primary)] tami-glass-subtle"
                                title="Xem người đã thả cảm xúc"
                              >
                                {totalReactions}
                              </button>

                              {reactionDetailMsgId === msg.id && (
                                <div
                                  className={`absolute top-full mt-1 z-30 min-w-[200px] p-2.5 rounded-2xl tami-glass-strong border border-[var(--tami-glass-specular)] shadow-2xl space-y-1.5 ${
                                    msg.isOwn ? 'right-0' : 'left-0'
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-[11px] font-bold text-[var(--tami-text-primary)] pb-1 border-b border-[var(--tami-divider)]">
                                    <span>Cảm xúc ({totalReactions})</span>
                                    <LiquidGlassCloseButton
                                      size="xs"
                                      tone="dark"
                                      onClick={() => setReactionDetailMsgId(null)}
                                      ariaLabel="Đóng chi tiết cảm xúc"
                                    />
                                  </div>
                                  {reactionEntries.flatMap(([emoji, users]) =>
                                    users.map((uid) => {
                                      const info = resolveParticipantName(uid);
                                      return (
                                        <div
                                          key={`${emoji}-${uid}`}
                                          className="flex items-center justify-between gap-2 text-xs"
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            <Avatar src={info.avatar} name={info.name} size="sm" />
                                            <span className="truncate font-semibold text-[var(--tami-text-primary)]">
                                              {info.name}
                                            </span>
                                          </div>
                                          <span className="shrink-0">{emoji}</span>
                                        </div>
                                      );
                                    })
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Time, Pin badge, Disappearing Countdown & Delivery Status */}
                          {showMetaRow && (
                            <div className="flex items-center gap-1.5 text-[10px] text-[var(--tami-text-muted)] tabular-nums mt-0.5 px-1">
                              {msg.isPinned && (
                                <span className="inline-flex items-center gap-0.5 text-[#4ADE80] font-bold">
                                  <Pin strokeWidth={TAMI_ICON_STROKE} className="w-2.5 h-2.5" />
                                  <span>Đã ghim</span>
                                  <span>·</span>
                                </span>
                              )}
                              {msg.isEncrypted && (
                                <Lock strokeWidth={TAMI_ICON_STROKE} className="w-2.5 h-2.5 text-emerald-500" />
                              )}
                              {msg.isDisappearing && typeof msg.expiresAtMs === 'number' && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#F87171]">
                                  <Timer strokeWidth={TAMI_ICON_STROKE} className="w-2.5 h-2.5" />
                                  <span>{formatRemainingCountdown(msg.expiresAtMs, countdownNowMs)}</span>
                                  <span>·</span>
                                </span>
                              )}
                              {msg.editedAtMs && !msg.isDeleted && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-[#9CA3AF]">
                                  <span>Đã chỉnh sửa</span>
                                  <span>·</span>
                                </span>
                              )}
                              <span>{msg.createdAt}</span>
                              {canSpeakText && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    chatTtsManager.speak(
                                      msg.id,
                                      isMaskedByFilter ? safetyInfo!.maskedText : msg.content || '',
                                      {
                                        onError: (reason) => pushToast(reason, 'warning'),
                                      }
                                    );
                                  }}
                                  aria-label={isCurrentlySpeaking ? 'Dừng đọc tin nhắn' : 'Đọc tin nhắn bằng giọng nói'}
                                  title={isCurrentlySpeaking ? 'Dừng đọc' : 'Nghe tin nhắn'}
                                  className={`ml-0.5 inline-flex items-center gap-0.5 rounded px-1 py-0.5 transition-colors ${
                                    isCurrentlySpeaking
                                      ? 'text-[#4ADE80]'
                                      : 'opacity-65 hover:opacity-100 hover:text-white'
                                  }`}
                                >
                                  {isCurrentlySpeaking ? (
                                    <VolumeX strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                                  ) : (
                                    <Volume2 strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                              {msg.isOwn && (
                                <>
                                  {msg.status === 'sending' && (
                                    <TamiGradientSpinner size={12} />
                                  )}
                                  {msg.status === 'sent' && (
                                    <Check strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                                  )}
                                  {msg.status === 'delivered' && (
                                    <CheckCheck strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                                  )}
                                  {msg.status === 'read' && (
                                    <CheckCheck strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#4ADE80]" />
                                  )}
                                  {msg.status === 'failed' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void sendChatMessage(activeConversation.id, msg.content)
                                      }
                                      className="text-red-500 inline-flex items-center gap-0.5 font-semibold hover:underline"
                                    >
                                      <AlertCircle strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                                      <span>Thử lại</span>
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </motion.div>
                      </React.Fragment>
                    );
                  })}
                  {/* Real-time Typing Indicator with Avatar and 3 Staggered Wave Jumping Dots */}
                  {typingUsers.length > 0 && (
                    <div className="flex flex-col gap-2 pt-1 pb-2">
                      {typingUsers.map((tu) => {
                        const isGroup = Boolean(activeConversation?.isGroup);
                        const senderInfo = resolveParticipantName(tu.uid);
                        const displayName = senderInfo.name || resolveDisplayName(tu.uid, tu.name);
                        return (
                          <div key={tu.uid} className="flex items-end gap-2 max-w-[85%] self-start animate-fade-in">
                            <Avatar
                              name={displayName}
                              src={senderInfo.avatar}
                              size="sm"
                              className="shrink-0 mb-0.5 shadow-sm ring-1 ring-white/10"
                            />
                            <div className="flex flex-col gap-1 items-start">
                              {isGroup && (
                                <span className="text-[11px] font-semibold text-[var(--tami-text-secondary)] px-1">
                                  {displayName}
                                </span>
                              )}
                              <div
                                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full bg-[#181B24]/92 backdrop-blur-xl border border-white/15 shadow-[0_4px_16px_rgba(0,0,0,0.35)] text-[#F4F6FB]"
                                aria-label={`${displayName} đang nhập...`}
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A] animate-typing-dot-1" />
                                <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E] animate-typing-dot-2" />
                                <span className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-typing-dot-3" />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Floating Scroll-to-Bottom Button when user reads old messages */}
                {showScrollToBottom && (
                  <button
                    type="button"
                    onClick={() => scrollToLatestMessage('smooth')}
                    aria-label="Cuộn xuống tin nhắn mới nhất"
                    className="absolute bottom-3 right-3 sm:right-5 z-20 min-h-[38px] px-3.5 rounded-full bg-[#1E2230]/94 backdrop-blur-xl border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.45)] inline-flex items-center gap-1.5 text-xs font-bold text-[#F4F6FB] hover:brightness-110 active:scale-95 transition-all"
                  >
                    {unreadWhileScrolledUp > 0 ? (
                      <span className="min-w-[18px] h-[18px] px-1 rounded-full tami-gradient text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                        {unreadWhileScrolledUp}
                      </span>
                    ) : null}
                    <span>{unreadWhileScrolledUp > 0 ? 'Tin nhắn mới' : 'Xuống cuối'}</span>
                    <ChevronDown strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
                  </button>
                )}
              </div>

              {/* Minimalist Floating Composer Area — Zero background slab, clean floating input capsule */}
              <div
                style={keyboardOffsetPx > 0 ? { paddingBottom: `${keyboardOffsetPx + 8}px` } : undefined}
                className="shrink-0 relative z-30 px-2.5 sm:px-4 pb-[max(12px,env(safe-area-inset-bottom,0px))] sm:pb-3.5 pt-1.5 space-y-2 bg-transparent border-0 pointer-events-none [&>*]:pointer-events-auto"
              >
                {/* Emoji & Custom SVG Sticker Popover */}
                {pickerOpen && (
                  <div className="absolute bottom-full left-3 right-3 sm:left-4 sm:right-auto sm:w-80 mb-2 rounded-2xl tami-glass-strong p-3 shadow-2xl border border-[var(--tami-glass-specular)] z-30 space-y-2.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <LiquidGlassSegmentedDock<'sticker' | 'emoji' | 'fav' | 'recent'>
                        ariaLabel="Chọn mục sticker hoặc emoji"
                        tone="dark"
                        size="xs"
                        fullWidth
                        value={pickerTab}
                        onChange={setPickerTab}
                        options={[
                          { id: 'sticker', label: 'Sticker', icon: <Sticker strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" /> },
                          { id: 'emoji', label: 'Emoji', icon: <Smile strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" /> },
                          { id: 'fav', label: 'Thích', icon: <Heart strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" /> },
                          { id: 'recent', label: 'Gần đây', icon: <Clock strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" /> },
                        ]}
                      />
                      <LiquidGlassCloseButton
                        size="xs"
                        tone="dark"
                        onClick={() => setPickerOpen(false)}
                        ariaLabel="Đóng bảng sticker"
                      />
                    </div>

                    {pickerTab === 'emoji' ? (
                      <div className="max-h-52 overflow-y-auto space-y-2.5 pr-1">
                        {EMOJI_CATEGORIES.map((cat) => (
                          <div key={cat.id} className="space-y-1">
                            <p className="text-[10px] font-bold text-[var(--tami-text-muted)]">
                              {cat.label}
                            </p>
                            <div className="grid grid-cols-8 gap-1">
                              {cat.emojis.map((em) => (
                                <button
                                  key={em}
                                  type="button"
                                  onClick={() => setMessageInput((prev) => prev + em)}
                                  className="h-8 rounded-lg hover:bg-[var(--tami-glass-subtle)] text-lg flex items-center justify-center"
                                >
                                  {em}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="max-h-56 overflow-y-auto grid grid-cols-3 gap-2 pr-1">
                        {visibleStickers.length === 0 ? (
                          <p className="col-span-3 py-6 text-center text-xs text-[var(--tami-text-muted)]">
                            Chưa có sticker nào trong mục này.
                          </p>
                        ) : (
                          visibleStickers.map((stk) => {
                            const isFav = favoriteStickers.includes(stk.id);
                            return (
                              <div
                                key={stk.id}
                                className={`relative rounded-xl p-2 bg-gradient-to-br ${stk.accent} flex flex-col items-center justify-center gap-1 border border-white/10`}
                              >
                                <button
                                  type="button"
                                  onClick={() => setFavoriteStickers(toggleFavoriteStickerId(stk.id))}
                                  aria-label="Yêu thích sticker"
                                  className="absolute top-1 right-1 p-0.5 rounded-full bg-black/25"
                                >
                                  <Heart
                                    strokeWidth={TAMI_ICON_STROKE}
                                    className={`w-3 h-3 ${
                                      isFav ? 'fill-rose-500 text-rose-500' : 'text-white/75'
                                    }`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSendSticker(stk.id)}
                                  className="flex flex-col items-center gap-1 w-full pt-1 hover:scale-105 active:scale-95 transition-transform"
                                >
                                  <TamiStickerArtwork stickerId={stk.id} size={42} />
                                  <span className="text-[10px] font-bold text-[var(--tami-text-primary)] truncate max-w-full">
                                    {stk.label}
                                  </span>
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Inline Unified AI Messenger Assistant Drawer */}
                <Suspense fallback={null}>
                  <ChatAiMessengerDrawer
                    open={aiDrawerOpen}
                    onClose={() => setAiDrawerOpen(false)}
                    conversation={activeConversation}
                    draftText={messageInput}
                    onInsertIntoDraft={(inserted) => {
                      setMessageInput(inserted);
                      window.requestAnimationFrame(() => {
                        if (textareaRef.current) {
                          textareaRef.current.focus();
                          textareaRef.current.style.height = 'auto';
                          textareaRef.current.style.height = `${Math.min(120, textareaRef.current.scrollHeight)}px`;
                        }
                      });
                    }}
                    onToast={pushToast}
                  />
                </Suspense>

                {/* Edit Message Banner */}
                {editingMessageTarget && (
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl bg-[#161A25]/82 backdrop-blur-xl border border-white/[0.12] shadow-lg text-xs">
                    <div className="min-w-0 border-l-2 border-[#4ADE80] pl-2.5">
                      <p className="font-bold text-[#4ADE80] truncate inline-flex items-center gap-1.5">
                        <Pencil strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 shrink-0" />
                        <span>Đang chỉnh sửa tin nhắn</span>
                      </p>
                      <p className="text-[#A3ABB9] truncate">{editingMessageTarget.content}</p>
                    </div>
                    <LiquidGlassCloseButton
                      size="xs"
                      tone="dark"
                      onClick={() => {
                        setEditingMessageTarget(null);
                        setMessageInput('');
                        if (textareaRef.current) textareaRef.current.style.height = 'auto';
                      }}
                      ariaLabel="Hủy chỉnh sửa"
                    />
                  </div>
                )}

                {/* Reply Banner */}
                {replyTo && !editingMessageTarget && (
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl bg-[#161A25]/82 backdrop-blur-xl border border-white/[0.12] shadow-lg text-xs">
                    <div className="min-w-0 border-l-2 border-[#22C55E] pl-2.5">
                      <p className="font-bold text-[#4ADE80] truncate">
                        Đang trả lời {replyTo.senderName}
                      </p>
                      <p className="text-[#A3ABB9] truncate">{replyTo.content}</p>
                    </div>
                    <LiquidGlassCloseButton
                      size="xs"
                      tone="dark"
                      onClick={() => setReplyTo(null)}
                      ariaLabel="Hủy trả lời"
                    />
                  </div>
                )}

                {/* Multi-File Pending Queue (Videos up to 100 MB, Docs up to 25 MB, Images up to 20 MB) */}
                {pendingAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-2 max-h-44 overflow-y-auto">
                    {pendingAttachments.map((att) => {
                      const attMeta = getFileCategoryMeta(att.file.name, att.file.type);
                      return (
                        <div
                          key={att.id}
                          className="relative flex items-center gap-2.5 p-2 rounded-xl tami-glass-subtle w-full sm:w-[310px]"
                        >
                          {att.previewUrl && att.mediaType === 'image' ? (
                            <img
                              src={att.previewUrl}
                              alt={att.file.name}
                              className="w-11 h-11 rounded-lg object-cover shrink-0"
                            />
                          ) : att.mediaType === 'video' ? (
                            <div className="relative w-11 h-11 rounded-lg overflow-hidden bg-black/70 flex items-center justify-center shrink-0">
                              {att.thumbnailUrl ? (
                                <img
                                  src={att.thumbnailUrl}
                                  alt={att.file.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <Film strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-white/80" />
                              )}
                              <span className="absolute inset-0 bg-black/25 flex items-center justify-center">
                                <Play className="w-3.5 h-3.5 text-white fill-white" />
                              </span>
                            </div>
                          ) : (
                            <FileFormatSvgIcon
                              fileName={att.file.name}
                              mimeType={att.file.type}
                              size={38}
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <p
                              className="text-[11px] font-bold line-clamp-2 break-words [overflow-wrap:anywhere] leading-snug"
                              title={att.file.name}
                            >
                              {att.file.name}
                            </p>
                            <p
                              className={`text-[10px] tabular-nums truncate flex items-center gap-1 ${
                                att.status === 'error'
                                  ? 'text-red-400 font-semibold'
                                  : att.status === 'success'
                                    ? 'text-emerald-400 font-semibold'
                                    : 'text-[var(--tami-text-muted)]'
                              }`}
                              title={att.error}
                            >
                              {(att.status === 'encrypting' || att.status === 'uploading') && (
                                <TamiGradientSpinner size={13} />
                              )}
                              <span className="truncate">
                                {att.status === 'encrypting'
                                  ? 'Đang mã hóa E2EE...'
                                  : att.status === 'uploading'
                                    ? att.progress > 0
                                      ? `Đang tải ${att.progress}% · ${formatFileSize(att.bytesTransferred)}/${formatFileSize(att.file.size)}`
                                      : `Đang kết nối Cloudinary · 0/${formatFileSize(att.file.size)}`
                                    : att.status === 'paused'
                                      ? `Tạm dừng ${att.progress}% · ${formatFileSize(att.bytesTransferred)}/${formatFileSize(att.file.size)}`
                                      : att.status === 'success'
                                        ? '100% · Đã tải lên hoàn tất'
                                        : att.status === 'error'
                                          ? att.error || 'Lỗi tải lên'
                                          : `${attMeta.label}${att.durationSec ? ` · ${formatSec(att.durationSec)}` : ''} · ${formatFileSize(att.file.size)}`}
                              </span>
                            </p>
                            {(att.status === 'encrypting' ||
                              att.status === 'uploading' ||
                              att.status === 'paused' ||
                              att.status === 'success') && (
                              <div className="w-full h-1 rounded-full bg-black/20 mt-1 overflow-hidden">
                                <div
                                  className={`h-full transition-[width] duration-150 ${
                                    att.status === 'success' ? 'bg-emerald-400' : 'tami-gradient'
                                  }`}
                                  style={{ width: `${att.progress}%` }}
                                />
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {(att.status === 'uploading' || att.status === 'paused') &&
                              Boolean(att.uploadHandle) && (
                              <button
                                type="button"
                                onClick={() => togglePauseAttachment(att)}
                                aria-label={att.status === 'paused' ? 'Tiếp tục tải' : 'Tạm dừng'}
                                title={att.status === 'paused' ? 'Tiếp tục' : 'Tạm dừng'}
                                className="p-1 rounded-lg hover:bg-black/15 text-[var(--tami-accent-text)]"
                              >
                                {att.status === 'paused' ? (
                                  <Play strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                                ) : (
                                  <Pause strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}

                            {att.status === 'error' && (
                              <button
                                type="button"
                                onClick={() => void retrySingleAttachment(att)}
                                aria-label="Thử lại"
                                title="Thử lại tải lên"
                                className="px-2 py-1 rounded-lg bg-red-500/20 text-red-400 hover:bg-red-500/30 text-[10px] font-bold inline-flex items-center gap-1"
                              >
                                <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                                <span>Thử lại</span>
                              </button>
                            )}

                            {att.status !== 'success' && att.status !== 'uploading' && (
                              <button
                                type="button"
                                onClick={() => {
                                  replacingDraftIdRef.current = att.id;
                                  replaceDraftInputRef.current?.click();
                                }}
                                aria-label="Thay thế tệp nháp"
                                title="Thay thế tệp khác"
                                className="p-1 rounded-lg hover:bg-emerald-500/15 text-[var(--tami-text-secondary)] hover:text-[#4ADE80]"
                              >
                                <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                              </button>
                            )}

                            <LiquidGlassCloseButton
                              size="xs"
                              tone="dark"
                              accent="danger"
                              onClick={() => removeAttachment(att.id)}
                              ariaLabel={att.status === 'uploading' ? 'Hủy tải lên' : 'Xóa tệp'}
                              title={att.status === 'uploading' ? 'Hủy tải lên' : 'Xóa tệp khỏi hàng đợi'}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}


                {/* Send Restriction OR Voice Recorder OR Standard Composer */}
                {!sendPermission.allowed ? (
                  <div className="px-4 py-3 rounded-2xl tami-glass-subtle border border-amber-500/30 text-xs font-semibold text-amber-500 flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2">
                      <Ban strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
                      <span>{sendPermission.reason || 'Bạn hiện không thể gửi tin nhắn trong cuộc trò chuyện này.'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setGroupModalOpen(true)}
                      className="px-3 py-1 rounded-xl tami-glass text-[11px] font-bold text-[var(--tami-text-primary)] shrink-0"
                    >
                      Chi tiết
                    </button>
                  </div>
                ) : recordingState !== 'idle' ? (
                  <div className="flex items-center gap-2 sm:gap-2.5">
                    {recordingState === 'recording' ? (
                      <>
                        <button
                          type="button"
                          onClick={cancelVoiceRecording}
                          aria-label="Hủy ghi âm"
                          title="Hủy ghi âm"
                          className="min-w-[44px] min-h-[44px] p-2 bg-transparent border-0 rounded-none shrink-0 flex items-center justify-center text-[#FF3B30] hover:text-[#FF5B52] transition-transform active:scale-90"
                        >
                          <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-[21px] h-[21px]" />
                        </button>

                        <div className="flex-1 min-w-0 h-11 px-1.5 rounded-full bg-white/[0.08] border border-white/[0.12] backdrop-blur-xl flex items-center gap-2.5 shadow-sm">
                          <button
                            type="button"
                            onClick={togglePauseVoiceRecording}
                            aria-label={isRecordingPaused ? 'Tiếp tục ghi âm' : 'Tạm dừng ghi âm'}
                            title={isRecordingPaused ? 'Tiếp tục ghi âm' : 'Tạm dừng ghi âm'}
                            className="w-8 h-8 rounded-full bg-white text-[#0E111A] hover:bg-white/90 flex items-center justify-center shrink-0 shadow-sm transition-transform active:scale-90"
                          >
                            {isRecordingPaused ? (
                              <Play strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 fill-current ml-0.5" />
                            ) : (
                              <Pause strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 fill-current" />
                            )}
                          </button>

                          <div
                            aria-hidden="true"
                            className="flex-1 min-w-0 h-7 flex items-center justify-end gap-[2.5px] overflow-hidden"
                          >
                            {liveVoiceWaveform.map((amp, idx) => (
                              <span
                                key={idx}
                                style={{ height: `${Math.max(4, Math.round(amp * 24))}px` }}
                                className={`w-[2.5px] rounded-full shrink-0 transition-[height] duration-75 ${
                                  isRecordingPaused ? 'bg-white/45' : 'bg-white/95'
                                }`}
                              />
                            ))}
                          </div>

                          <span className="text-[13px] font-semibold tabular-nums text-[#F4F6FB] pr-2.5 shrink-0">
                            {formatSec(recordSeconds)}
                          </span>
                        </div>

                        <button
                          type="button"
                          disabled={isSending}
                          onClick={() => void sendVoiceMessage()}
                          aria-label="Gửi tin nhắn thoại"
                          title="Gửi tin nhắn thoại"
                          className="w-10 h-10 rounded-full bg-[#248BF5] hover:bg-[#389BFF] text-white shrink-0 flex items-center justify-center shadow-[0_4px_14px_rgba(36,139,245,0.4)] transition-transform active:scale-90 disabled:opacity-45"
                        >
                          {isSending ? (
                            <TamiGradientSpinner size={18} />
                          ) : (
                            <svg
                              viewBox="0 0 24 24"
                              width="18"
                              height="18"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="m22 2-7 20-4-9-9-4Z" />
                              <path d="M22 2 11 13" />
                            </svg>
                          )}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={cancelVoiceRecording}
                          aria-label="Xóa bản ghi"
                          title="Xóa bản ghi"
                          className="min-w-[44px] min-h-[44px] p-2 bg-transparent border-0 rounded-none shrink-0 flex items-center justify-center text-[#FF3B30] hover:text-[#FF5B52] transition-transform active:scale-90"
                        >
                          <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-[21px] h-[21px]" />
                        </button>

                        <div className="flex-1 min-w-0 h-11 px-3 rounded-full bg-white/[0.08] border border-white/[0.12] backdrop-blur-xl flex items-center shadow-sm">
                          {recordedUrl && (
                            <div className="w-full">
                              <TamiAudioPlayer
                                variant="bubble"
                                isVoiceMessage
                                src={recordedUrl}
                                title="voice-preview"
                                initialDurationSec={recordSeconds}
                              />
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isSending}
                          onClick={() => void sendVoiceMessage()}
                          aria-label="Gửi tin nhắn thoại"
                          title="Gửi tin nhắn thoại"
                          className="w-10 h-10 rounded-full bg-[#248BF5] hover:bg-[#389BFF] text-white shrink-0 flex items-center justify-center shadow-[0_4px_14px_rgba(36,139,245,0.4)] transition-transform active:scale-90 disabled:opacity-45"
                        >
                          {isSending ? (
                            <TamiGradientSpinner size={18} />
                          ) : (
                            <svg
                              viewBox="0 0 24 24"
                              width="18"
                              height="18"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="m22 2-7 20-4-9-9-4Z" />
                              <path d="M22 2 11 13" />
                            </svg>
                          )}
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <form onSubmit={handleSend} className="flex items-end gap-1.5 sm:gap-2.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept={CHAT_FILE_ACCEPT_ATTR}
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) enqueueFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={imageFileInputRef}
                      type="file"
                      multiple
                      accept="image/jpeg,image/jpg,image/png,image/webp,video/mp4,video/webm,video/quicktime,video/x-m4v"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) enqueueFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={replaceDraftInputRef}
                      type="file"
                      accept={CHAT_FILE_ACCEPT_ATTR}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        const targetId = replacingDraftIdRef.current;
                        if (file && targetId) replaceAttachment(targetId, file);
                        replacingDraftIdRef.current = null;
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={replaceSentInputRef}
                      type="file"
                      accept={CHAT_FILE_ACCEPT_ATTR}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        const targetMsg = replacingSentMsgRef.current;
                        if (file && targetMsg) {
                          void handleReplaceSentMessageFile(targetMsg, file);
                        }
                        replacingSentMsgRef.current = null;
                        e.target.value = '';
                      }}
                    />

                    {/* Unified Attach Menu (Documents, Media, Poll, AI Assistant) */}
                    <div ref={attachMenuRef} className="relative flex-1 min-w-0">
                      {attachMenuOpen && (
                        <div className="absolute bottom-full mb-2.5 left-0 z-40 w-60 rounded-2xl tami-glass-strong border border-[var(--tami-glass-specular)] shadow-2xl p-1.5 space-y-1">
                          <button
                            type="button"
                            onClick={() => {
                              setAttachMenuOpen(false);
                              fileInputRef.current?.click();
                            }}
                            className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] text-left flex items-center gap-2.5 transition-colors"
                          >
                            <span className="w-8 h-8 rounded-lg bg-[#16A34A]/15 text-[#4ADE80] flex items-center justify-center shrink-0">
                              <Paperclip strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-xs font-bold text-[var(--tami-text-primary)]">
                                Tệp & Tài liệu
                              </span>
                              <span className="block text-[10px] text-[var(--tami-text-muted)] truncate">
                                PDF, Word, Excel, ZIP · Tối đa 25 MB
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAttachMenuOpen(false);
                              imageFileInputRef.current?.click();
                            }}
                            className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] text-left flex items-center gap-2.5 transition-colors"
                          >
                            <span className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                              <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-xs font-bold text-[var(--tami-text-primary)]">
                                Ảnh & Video
                              </span>
                              <span className="block text-[10px] text-[var(--tami-text-muted)] truncate">
                                Ảnh đến 20 MB · Video đến 100 MB
                              </span>
                            </span>
                          </button>
                          {activeConversation.isGroup && (
                            <button
                              type="button"
                              onClick={() => {
                                setAttachMenuOpen(false);
                                setPollModalOpen(true);
                              }}
                              className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] text-left flex items-center gap-2.5 transition-colors"
                            >
                              <span className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                                <BarChart3 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                              </span>
                              <span className="min-w-0">
                                <span className="block text-xs font-bold text-[var(--tami-text-primary)]">
                                  Bình chọn nhóm
                                </span>
                                <span className="block text-[10px] text-[var(--tami-text-muted)] truncate">
                                  Tạo khảo sát nhanh
                                </span>
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setAttachMenuOpen(false);
                              setPickerOpen(false);
                              setUtilityModalType('location');
                            }}
                            className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] text-left flex items-center gap-2.5 transition-colors"
                          >
                            <span className="w-8 h-8 rounded-lg bg-emerald-500/15 text-[#4ADE80] flex items-center justify-center shrink-0">
                              <MapPin strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-xs font-bold text-[var(--tami-text-primary)]">
                                Chia sẻ vị trí
                              </span>
                              <span className="block text-[10px] text-[var(--tami-text-muted)] truncate">
                                Bản đồ OpenStreetMap & GPS
                              </span>
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setAttachMenuOpen(false);
                              setPickerOpen(false);
                              setAiDrawerOpen(true);
                            }}
                            className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] text-left flex items-center gap-2.5 transition-colors"
                          >
                            <span className="w-8 h-8 rounded-lg tami-gradient text-white flex items-center justify-center shrink-0">
                              <Sparkles strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-xs font-bold text-[var(--tami-text-primary)]">
                                Trợ lý AI Messenger
                              </span>
                              <span className="block text-[10px] text-[var(--tami-text-muted)] truncate">
                                Gợi ý trả lời, tóm tắt đoạn chat
                              </span>
                            </span>
                          </button>
                        </div>
                      )}

                    {/* Minimalist Floating Single-Capsule Composer */}
                    <div className="relative flex-1 min-w-0 flex items-center gap-0.5 px-1.5 py-1 rounded-[28px] bg-[#161A25]/82 border border-white/[0.14] focus-within:border-[#22C55E]/60 backdrop-blur-xl shadow-[0_8px_28px_-10px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.12)] transition-all duration-150">
                      <button
                        type="button"
                        onClick={() => {
                          setPickerOpen(false);
                          setAttachMenuOpen((o) => !o);
                        }}
                        aria-label="Đính kèm tệp, ảnh hoặc video"
                        title="Đính kèm tệp, ảnh, vị trí, AI..."
                        className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center transition-colors active:scale-90 ${
                          attachMenuOpen
                            ? 'text-[#4ADE80] bg-white/[0.08]'
                            : 'text-[#B8BFD0] hover:text-white hover:bg-white/[0.06]'
                        }`}
                      >
                        <Plus strokeWidth={TAMI_ICON_STROKE} className="w-[19px] h-[19px]" />
                      </button>

                      <textarea
                        ref={textareaRef}
                        rows={1}
                        value={messageInput}
                        onChange={handleMessageInputChange}
                        onBlur={() => {
                          if (typingTimeoutRef.current !== null) {
                            window.clearTimeout(typingTimeoutRef.current);
                            typingTimeoutRef.current = null;
                          }
                          void clearTypingSignal(activeConversation.id, currentUser.id);
                        }}
                        onKeyDown={handleTextareaKeyDown}
                        onPaste={handlePaste}
                        placeholder={editingMessageTarget ? 'Nhập nội dung mới...' : 'Nhắn tin...'}
                        className="flex-1 min-w-0 min-h-[36px] max-h-[128px] py-1.5 px-1.5 bg-transparent border-0 text-[14px] text-[#F4F6FB] placeholder:text-[#8E96A8] resize-none focus:outline-none leading-snug"
                      />

                      <button
                        type="button"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          setPickerOpen((o) => !o);
                        }}
                        aria-label="Emoji và Sticker"
                        title="Emoji & Sticker"
                        className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center transition-colors active:scale-90 ${
                          pickerOpen
                            ? 'text-[#4ADE80] bg-white/[0.08]'
                            : 'text-[#9BA3B4] hover:text-white hover:bg-white/[0.06]'
                        }`}
                      >
                        <Smile strokeWidth={TAMI_ICON_STROKE} className="w-[18px] h-[18px]" />
                      </button>

                      {isSending || Boolean(messageInput.trim()) || pendingAttachments.length > 0 ? (
                        <button
                          type="submit"
                          disabled={
                            isSending || (!messageInput.trim() && pendingAttachments.length === 0)
                          }
                          aria-label={editingMessageTarget ? 'Lưu chỉnh sửa' : dict.chat.sendButton}
                          title={editingMessageTarget ? 'Lưu chỉnh sửa' : dict.chat.sendButton}
                          className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center active:scale-90 bg-[#16A34A] hover:bg-[#22C55E] text-white cursor-pointer transition-all duration-150 disabled:opacity-45"
                        >
                          {isSending ? (
                            <TamiGradientSpinner size={16} />
                          ) : editingMessageTarget ? (
                            <Check strokeWidth={TAMI_ICON_STROKE} className="w-[18px] h-[18px]" />
                          ) : (
                            <svg
                              viewBox="0 0 24 24"
                              width="17"
                              height="17"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="m22 2-7 20-4-9-9-4Z" />
                              <path d="M22 2 11 13" />
                            </svg>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void startVoiceRecording()}
                          aria-label="Ghi âm tin nhắn thoại"
                          title="Ghi âm tin nhắn thoại"
                          className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center active:scale-90 text-[#B8BFD0] hover:text-[#4ADE80] hover:bg-white/[0.06] transition-colors"
                        >
                          <Mic strokeWidth={TAMI_ICON_STROKE} className="w-[18px] h-[18px]" />
                        </button>
                      )}
                    </div>
                    </div>
                  </form>
                )}
              </div>
                </>
              )}
            </>
            )
          ) : isDesktop ? (
            <TamiPcWelcomeScreen
              onSelectFirstChat={() => {
                const first = regularConversations[0] || conversations[0];
                if (first) {
                  handleSelectThread(first);
                }
              }}
            />
          ) : (
            <div className="flex-1 flex items-center justify-center p-6">
              <EmptyState
                icon={<MessageSquare strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />}
                title={dict.chat.title}
                description={dict.chat.selectConversation}
              />
            </div>
          )}
          </div>

          {/* Slide-over Contact Info & Privacy Drawer */}
          {activeConversation &&
            !isTamiCloudConversation(activeConversation.id) &&
            !isActiveBlocked &&
            contactInfoOpen &&
            !messageSearchOpen && (
            <ContactInfoDrawer
              open={true}
              onClose={() => setContactInfoOpen(false)}
              conversation={activeConversation}
              currentUid={currentUser.id}
              peerUid={activePeerUid || null}
              displayName={activeDisplayName}
              peerPresence={peerPresence}
              peerPresenceLabel={
                activeConversation.isGroup
                  ? `${activeConversation.participantIds?.length || 0} thành viên`
                  : isPeerBlocked
                    ? 'Đã hạn chế tương tác'
                    : peerPresence.showLastSeen && peerPresence.status !== 'unknown'
                      ? formatLastSeenLabel(peerPresence, language)
                      : 'Thông tin hoạt động đang ẩn'
              }
              peerVerification={activePeerUid ? verifiedUsersMap[activePeerUid] : undefined}
              isBlocked={isPeerBlocked}
              followingIds={followingIds}
              allConversations={conversations}
              notificationPermission={notificationPermission}
              onRequestBrowserNotifications={requestBrowserNotifications}
              onStartVoiceCall={() => triggerCall(false)}
              onStartVideoCall={() => triggerCall(true)}
              onOpenSearchMessages={() => {
                setContactInfoOpen(false);
                setMessageSearchOpen(true);
              }}
              onOpenMediaLibrary={() => {
                setDocumentsInitialTab('all');
                setDocumentsModalOpen(true);
              }}
              onOpenWallpaperPicker={() => setWallpaperMenuOpen(true)}
              onOpenGroupManagement={() => setGroupModalOpen(true)}
              onCreateGroupWithPeer={(peer) => {
                setNewConvPreset({ mode: 'group', members: [peer] });
                setNewChatModalOpen(true);
              }}
              onSelectConversation={(convId) => {
                const target = conversations.find((c) => c.id === convId);
                if (target) handleSelectThread(target);
              }}
              onSetAlias={setAliasForContact}
              onRemoveAlias={removeAliasForContact}
              onTogglePin={() =>
                togglePinConversation(activeConversation.id, !activeConversation.isPinned)
              }
              onToggleMute={() =>
                toggleMuteConversation(activeConversation.id, !activeConversation.isMuted)
              }
              onToggleFavorite={() =>
                toggleFavoriteConversation(activeConversation.id, !activeConversation.isFavorite)
              }
              onToggleHide={async () => {
                if (!activeConversation.isHidden && !hasHiddenChatPin) {
                  setHiddenPinModalState({
                    open: true,
                    mode: 'create',
                    pendingConvId: activeConversation.id,
                  });
                  return;
                }
                await toggleHideConversation(
                  activeConversation.id,
                  !activeConversation.isHidden
                );
              }}
              onStartSecretChat={async (peer) => {
                const secId = await startSecretConversation(peer);
                setActiveConversationId(secId);
                setMobileShowThread(true);
                setContactInfoOpen(false);
              }}
              onSetDisappearingTimer={(secs) =>
                setDisappearingTimer(activeConversation.id, secs)
              }
              onToggleBlock={async () => {
                if (!activePeerUid) return;
                if (isPeerBlocked) {
                  await unblockUserAccount(activePeerUid);
                } else {
                  await blockUserAccount(activePeerUid, activeDisplayName);
                }
              }}
              onDeleteForMe={async () => {
                await deleteConversationForMe(activeConversation.id);
                setContactInfoOpen(false);
                setMobileShowThread(false);
              }}
              onDeleteForEveryone={async () => {
                await deleteConversationForEveryone(activeConversation.id);
                setContactInfoOpen(false);
              }}
            />
          )}

          {/* Slide-over In-Thread Message Search Drawer */}
          {activeConversation &&
            !isTamiCloudConversation(activeConversation.id) &&
            !isActiveBlocked &&
            messageSearchOpen && (
            <MessageSearchDrawer
              open={true}
              onClose={() => setMessageSearchOpen(false)}
              messages={activeConversation.messages}
              onJumpToMessage={(msgId) => scrollToMessageId(msgId)}
              resolveDisplayName={resolveDisplayName}
            />
          )}
        </div>
      </div>

      {/* Dedicated Chat Settings Modal (Strict Dark Mode) */}
      {activeConversation && !isTamiCloudConversation(activeConversation.id) && (
        <Modal
          open={chatSettingsModalOpen}
          onClose={() => setChatSettingsModalOpen(false)}
          title={`Cài đặt trò chuyện · ${activeDisplayName}`}
          maxWidthClass="max-w-md"
          darkSurface
        >
          <div className="space-y-3 py-1">
            {/* 1. Disappearing Messages */}
            <button
              type="button"
              onClick={() => {
                setChatSettingsModalOpen(false);
                setDisappearingModalOpen(true);
              }}
              className="w-full p-3 rounded-2xl tami-glass-subtle hover:bg-[var(--tami-glass)] transition-colors flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                  <Timer strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--tami-text-primary)]">Tin nhắn tự hủy</p>
                  <p className="text-xs text-[var(--tami-text-secondary)] truncate">
                    {activeConversation.disappearingSeconds && activeConversation.disappearingSeconds > 0
                      ? `Đang bật: ${formatDisappearingTimerLabel(activeConversation.disappearingSeconds)}`
                      : 'Đang tắt · Nhấn để chọn thời gian tự xóa'}
                  </p>
                </div>
              </div>
              <ChevronRight strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
            </button>

            {/* 2. Chat Lock with PIN */}
            <button
              type="button"
              onClick={() => {
                setChatSettingsModalOpen(false);
                if (!isAuthenticated || activeConversation.id.startsWith('conv-')) {
                  pushToast('Đăng nhập tài khoản để khóa đoạn chat.', 'warning');
                  return;
                }
                if (isActiveLocked) {
                  setLockModalState({
                    open: true,
                    mode: 'remove_lock',
                    targetConvId: activeConversation.id,
                    targetConvName: activeConversation.participantName,
                  });
                } else if (!chatSecurityConfig?.hasPin) {
                  setLockModalState({
                    open: true,
                    mode: 'setup_and_lock',
                    targetConvId: activeConversation.id,
                    targetConvName: activeConversation.participantName,
                  });
                } else {
                  void lockConversationForMe(activeConversation.id);
                }
              }}
              className="w-full p-3 rounded-2xl tami-glass-subtle hover:bg-[var(--tami-glass)] transition-colors flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-orange-500/15 text-orange-500 flex items-center justify-center shrink-0">
                  <KeyRound strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--tami-text-primary)]">Khóa đoạn chat bằng mã PIN</p>
                  <p className="text-xs text-[var(--tami-text-secondary)] truncate">
                    {isActiveLocked
                      ? 'Đoạn chat đang được bảo vệ bằng mã PIN'
                      : 'Ẩn tin nhắn xem trước & khóa bằng mã PIN bí mật'}
                  </p>
                </div>
              </div>
              <ChevronRight strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
            </button>

            {/* 3. Chat Wallpaper */}
            <button
              type="button"
              onClick={() => {
                setChatSettingsModalOpen(false);
                setWallpaperMenuOpen(true);
              }}
              className="w-full p-3 rounded-2xl tami-glass-subtle hover:bg-[var(--tami-glass)] transition-colors flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
                  <Wallpaper strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--tami-text-primary)]">Hình nền cuộc trò chuyện</p>
                  <p className="text-xs text-[var(--tami-text-secondary)] truncate">
                    {activeConversation.wallpaperUrl ? 'Đang dùng hình nền riêng' : 'Tùy chỉnh ảnh nền cuộc trò chuyện này'}
                  </p>
                </div>
              </div>
              <ChevronRight strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
            </button>

            {/* 4. End-to-End Encryption */}
            <button
              type="button"
              onClick={() => {
                setChatSettingsModalOpen(false);
                setE2eeModalOpen(true);
              }}
              className="w-full p-3 rounded-2xl tami-glass-subtle hover:bg-[var(--tami-glass)] transition-colors flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                  <ShieldCheck strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--tami-text-primary)]">Mã hóa đầu cuối (E2EE)</p>
                  <p className="text-xs text-[var(--tami-text-secondary)] truncate">
                    {activeConversation.e2eeEnabled ? 'Đang bật · Tin nhắn bảo mật tuyệt đối' : 'Xem thông tin mã hóa và cặp khóa thiết bị'}
                  </p>
                </div>
              </div>
              <ChevronRight strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
            </button>
          </div>
        </Modal>
      )}

      {/* Chat Wallpaper Picker & Custom Upload Modal (Strict Dark Mode) */}
      {activeConversation && (
        <WallpaperPickerModal
          open={wallpaperMenuOpen}
          onClose={() => setWallpaperMenuOpen(false)}
          currentWallpaperUrl={activeConversation.wallpaperUrl}
          onApplyWallpaper={(url) => setChatWallpaper(activeConversation.id, url)}
          onError={(msg) => pushToast(msg, 'error')}
        />
      )}

      {/* Interactive Chat Wallpaper Cropper */}
      <ImageCropModal
        open={wallpaperCropOpen}
        onClose={() => setWallpaperCropOpen(false)}
        title="Căn chỉnh ảnh nền đoạn chat"
        aspectRatio={16 / 10}
        outputWidth={1440}
        darkSurface
        onSaveCropped={handleSaveWallpaper}
      />

      {/* Real E2EE Key & Device Verification Modal */}
      {activeConversation && (
        <E2EEModal
          open={e2eeModalOpen}
          onClose={() => setE2eeModalOpen(false)}
          currentUid={currentUser.id}
          conversation={activeConversation}
          onToggleE2EE={(enabled) => toggleConversationE2EE(activeConversation.id, enabled)}
          onToast={pushToast}
        />
      )}

      {/* Disappearing Messages Timer Modal */}
      {activeConversation && (
        <Modal
          open={disappearingModalOpen}
          onClose={() => setDisappearingModalOpen(false)}
          title="Tin nhắn tự xóa"
          maxWidthClass="max-w-md"
          darkSurface
        >
          <div className="space-y-4">
            <p className="text-xs text-[var(--tami-text-secondary)] leading-relaxed">
              Tin nhắn gửi mới trong cuộc trò chuyện với{' '}
              <strong>{activeConversation.participantName}</strong> sẽ tự động bị xóa vĩnh viễn khỏi cả hai phía khi hết thời gian. Tin nhắn cũ trước khi bật chế độ này vẫn được giữ nguyên.
            </p>
            <div className="space-y-1.5">
              {DISAPPEARING_TIMER_OPTIONS.map((opt) => {
                const selected = (activeConversation.disappearingSeconds || 0) === opt.seconds;
                return (
                  <button
                    key={opt.seconds}
                    type="button"
                    onClick={async () => {
                      await setDisappearingTimer(activeConversation.id, opt.seconds);
                      setDisappearingModalOpen(false);
                    }}
                    className={`w-full min-h-[42px] px-3.5 rounded-xl flex items-center justify-between text-sm font-bold transition-colors ${
                      selected
                        ? 'tami-gradient text-white'
                        : 'tami-glass-subtle text-[var(--tami-text-primary)] hover:bg-[var(--tami-glass)]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Timer strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                      <span>{opt.label}</span>
                    </span>
                    {selected && <Check strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />}
                  </button>
                );
              })}
            </div>
          </div>
        </Modal>
      )}

      {/* Private Chat Lock PIN & Biometric Verification Modal */}
      <ChatLockModal
        open={lockModalState.open}
        mode={lockModalState.mode}
        conversationName={lockModalState.targetConvName}
        securityConfig={chatSecurityConfig}
        onClose={() => setLockModalState((prev) => ({ ...prev, open: false }))}
        onSavePin={async (pin, enableBio) => {
          await setupChatLockSecurity(pin, enableBio);
          if (lockModalState.mode === 'setup_and_lock' && lockModalState.targetConvId) {
            await lockConversationForMe(lockModalState.targetConvId);
          }
        }}
        onVerified={async () => {
          if (lockModalState.mode === 'remove_lock') {
            await removeConversationLockForMe(lockModalState.targetConvId);
          } else {
            unlockConversationInSession(lockModalState.targetConvId);
          }
        }}
      />

      {/* Search Users & Start New 1-1 or Group Chat Modal */}
      <NewConversationModal
        open={newChatModalOpen}
        onClose={() => {
          setNewChatModalOpen(false);
          setNewConvPreset({ mode: 'direct', members: [] });
        }}
        currentUid={currentUser.id}
        initialMode={newConvPreset.mode}
        initialSelectedMembers={newConvPreset.members}
        onStartDirect={async (peer) => {
          const id = await startDirectConversation(peer);
          setActiveConversationId(id);
          setMobileShowThread(true);
        }}
        onViewProfile={(uid) => {
          openUserProfile(uid);
        }}
        onCreateGroup={async (name, members) => {
          const id = await startGroupConversation(name, members);
          setActiveConversationId(id);
          setMobileShowThread(true);
        }}
        onJoinedGroup={(groupId) => {
          setActiveConversationId(groupId);
          setMobileShowThread(true);
        }}
      />

      {/* Group Management / 1-1 Contact Alias & Block Modal */}
      {activeConversation && (
        <GroupManagementModal
          open={groupModalOpen}
          onClose={() => setGroupModalOpen(false)}
          conversation={activeConversation}
        />
      )}

      {/* Group Poll Creator Modal */}
      {activeConversation && activeConversation.isGroup && (
        <CreatePollModal
          open={pollModalOpen}
          onClose={() => setPollModalOpen(false)}
          conversationId={activeConversation.id}
        />
      )}

      {/* Bubble Style Picker Modal */}
      {activeConversation && (
        <Modal
          open={bubbleStyleModalOpen}
          onClose={() => setBubbleStyleModalOpen(false)}
          title="Đổi kiểu bong bóng tin nhắn"
          maxWidthClass="max-w-md"
          darkSurface
        >
          <div className="space-y-4">
            <p className="text-xs text-[var(--tami-text-secondary)]">
              Chọn kiểu màu sắc và phong cách hiển thị cho các tin nhắn bạn gửi trong cuộc trò chuyện với{' '}
              <strong>{activeConversation.participantName}</strong>.
            </p>

            <div className="grid grid-cols-1 gap-2.5">
              {[
                { id: 'gradient', name: 'Xanh Đỏ Giáng Sinh (Tami Liquid Glass)', desc: 'Chuyển sắc đặc trưng Tami', sampleClass: 'bg-gradient-to-br from-[#16A34A]/36 via-[#22C55E]/24 to-[#DC2626]/32 border border-white/20 text-[var(--tami-text-primary)]' },
                { id: 'emerald', name: 'Xanh ngọc (Emerald)', desc: 'Thanh lịch, hiện đại', sampleClass: 'bg-emerald-600 text-white border border-emerald-500/30' },
                { id: 'indigo', name: 'Xanh dương (Indigo)', desc: 'Chuyên nghiệp, sâu lắng', sampleClass: 'bg-indigo-600 text-white border border-indigo-500/30' },
                { id: 'amber', name: 'Vàng hổ phách (Amber)', desc: 'Ấm áp, nổi bật', sampleClass: 'bg-amber-600 text-white border border-amber-500/30' },
                { id: 'glass', name: 'Kính mờ trong suốt (Glass)', desc: 'Hiệu ứng trong suốt tinh tế', sampleClass: 'tami-glass-strong border border-white/30 text-[var(--tami-text-primary)]' },
              ].map((st) => {
                const currentStyle = activeConversation.bubbleStyle || 'gradient';
                const isSelected = currentStyle === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={async () => {
                      await setChatBubbleStyle(activeConversation.id, st.id as any);
                      setBubbleStyleModalOpen(false);
                    }}
                    className={`w-full p-3.5 rounded-2xl text-left transition-all flex items-center justify-between ${
                      isSelected
                        ? 'tami-gradient-soft border border-[#22C55E] shadow-sm'
                        : 'tami-glass-subtle hover:bg-[var(--tami-glass)]'
                    }`}
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-[var(--tami-text-primary)]">{st.name}</p>
                      <p className="text-xs text-[var(--tami-text-secondary)]">{st.desc}</p>
                    </div>
                    <div className={`px-3 py-1.5 rounded-xl text-xs font-bold ${st.sampleClass}`}>
                      Mẫu tin nhắn
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </Modal>
      )}

      {/* Shared Media, Video, Links & Documents Library Modal */}
      {activeConversation && (
        <MyDocumentsModal
          open={documentsModalOpen}
          onClose={() => setDocumentsModalOpen(false)}
          messages={activeConversation.messages}
          conversationId={activeConversation.id}
          initialTab={documentsInitialTab}
          getDecryptKey={() => getConversationE2EEKey(activeConversation)}
          onJumpToMessage={(msgId) => {
            setDocumentsModalOpen(false);
            scrollToMessageId(msgId);
          }}
          onPreviewMessage={(m, url) => {
            setDocumentsModalOpen(false);
            openDocumentPreview(m, url);
          }}
          onForwardMessage={(m) => {
            setDocumentsModalOpen(false);
            openForwardModal(m);
          }}
        />
      )}

      {/* Long-Press Rounded Rectangular Message Action Menu */}
      {contextMenuTarget && activeConversation && (
        <div
          onClick={() => setContextMenuTarget(null)}
          className="fixed inset-0 z-[125] bg-black/40 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ left: `${contextMenuTarget.x}px`, top: `${contextMenuTarget.y}px` }}
            className="fixed w-[236px] rounded-2xl bg-[#181B26]/95 backdrop-blur-2xl border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.68)] p-2 space-y-1.5 text-white"
          >
            {/* Quick Emoji Strip */}
            <div className="flex items-center justify-between gap-1 px-1.5 py-1 rounded-xl bg-white/[0.05] border border-white/10">
              {QUICK_REACTION_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => {
                    const targetMsg = contextMenuTarget.msg;
                    setContextMenuTarget(null);
                    void toggleReaction(activeConversation.id, targetMsg.id, em);
                  }}
                  className="w-8 h-8 rounded-lg hover:bg-white/12 hover:scale-115 transition-transform flex items-center justify-center text-base"
                >
                  {em}
                </button>
              ))}
            </div>

            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  const targetMsg = contextMenuTarget.msg;
                  setContextMenuTarget(null);
                  void toggleReaction(activeConversation.id, targetMsg.id, '❤️');
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
              >
                <Heart
                  strokeWidth={TAMI_ICON_STROKE}
                  className={`w-4 h-4 ${
                    contextMenuTarget.msg.reactions?.['❤️']?.includes(currentUser.id)
                      ? 'text-rose-500 fill-current'
                      : 'text-rose-400'
                  }`}
                />
                <span>Thả tim</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const targetMsgId = contextMenuTarget.msg.id;
                  setContextMenuTarget(null);
                  setOpenReactionMsgId(targetMsgId);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
              >
                <Smile strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-300" />
                <span>Emoji</span>
              </button>

              {!contextMenuTarget.msg.id.startsWith('temp-') && (
                <button
                  type="button"
                  onClick={() => {
                    const targetMsg = contextMenuTarget.msg;
                    setContextMenuTarget(null);
                    openForwardModal(targetMsg);
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
                >
                  <Forward strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-sky-400" />
                  <span>Chuyển tiếp</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const { msg, senderResolvedName } = contextMenuTarget;
                  setContextMenuTarget(null);
                  setEditingMessageTarget(null);
                  setReplyTo(buildReplyRef(msg, senderResolvedName));
                  textareaRef.current?.focus();
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
              >
                <Reply strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
                <span>Trả lời</span>
              </button>

              {!contextMenuTarget.msg.isDeleted &&
                !contextMenuTarget.msg.poll &&
                !contextMenuTarget.msg.location &&
                !contextMenuTarget.msg.callEvent &&
                Boolean(contextMenuTarget.msg.content?.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetMsg = contextMenuTarget.msg;
                      setContextMenuTarget(null);
                      const safety = msgFilterSettings.enabled
                        ? analyzeMessageSafety(targetMsg.content || '')
                        : null;
                      const revealed = revealedUnsafeIds.has(targetMsg.id);
                      const textToRead =
                        safety?.isUnsafe && !revealed
                          ? safety.maskedText
                          : targetMsg.content || '';
                      chatTtsManager.speak(targetMsg.id, textToRead, {
                        onError: (reason) => pushToast(reason, 'warning'),
                      });
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
                  >
                    {speakingMsgId === contextMenuTarget.msg.id ? (
                      <>
                        <VolumeX strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-400" />
                        <span>Dừng đọc giọng nói</span>
                      </>
                    ) : (
                      <>
                        <Volume2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
                        <span>Đọc tin nhắn</span>
                      </>
                    )}
                  </button>
                )}

              {contextMenuTarget.msg.isOwn &&
                !contextMenuTarget.msg.isDeleted &&
                !contextMenuTarget.msg.isEncrypted &&
                !contextMenuTarget.msg.id.startsWith('temp-') &&
                !contextMenuTarget.msg.callEvent &&
                !contextMenuTarget.msg.poll &&
                Boolean(contextMenuTarget.msg.content?.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetMsg = contextMenuTarget.msg;
                      setContextMenuTarget(null);
                      setReplyTo(null);
                      setEditingMessageTarget(targetMsg);
                      setMessageInput(targetMsg.content || '');
                      window.requestAnimationFrame(() => {
                        if (textareaRef.current) {
                          textareaRef.current.focus();
                          textareaRef.current.style.height = 'auto';
                          textareaRef.current.style.height = `${Math.min(120, textareaRef.current.scrollHeight)}px`;
                        }
                      });
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
                  >
                    <Pencil strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-400" />
                    <span>Chỉnh sửa</span>
                  </button>
                )}

              {(contextMenuTarget.msg.isOwn || (activeConversation.isGroup && isGroupAdmin)) &&
                !contextMenuTarget.msg.id.startsWith('temp-') && (
                  <button
                    type="button"
                    disabled={recallingMessageIds.has(contextMenuTarget.msg.id)}
                    onClick={() => {
                      const targetMsg = contextMenuTarget.msg;
                      setContextMenuTarget(null);
                      void handleDeleteOrRecallMessage(targetMsg);
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl hover:bg-red-500/15 flex items-center gap-2.5 text-xs font-semibold text-red-400 transition-colors disabled:opacity-40"
                  >
                    <Undo2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                    <span>Thu hồi</span>
                  </button>
                )}

              {(canPinInActive ||
                (Boolean(contextMenuTarget.msg.mediaUrl) &&
                  contextMenuTarget.msg.mediaType !== 'sticker' &&
                  !contextMenuTarget.msg.id.startsWith('temp-') &&
                  (contextMenuTarget.msg.isOwn || (activeConversation.isGroup && isGroupAdmin)))) && (
                <div className="pt-1 mt-1 border-t border-white/10 space-y-0.5">
                  {canPinInActive && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetMsg = contextMenuTarget.msg;
                        setContextMenuTarget(null);
                        void callGroupsApi('POST', {
                          entity: 'group',
                          action: targetMsg.isPinned ? 'unpin_message' : 'pin_message',
                          groupId: activeConversation.id,
                          messageId: targetMsg.id,
                        }).catch((err: any) =>
                          pushToast(err?.message || 'Không thể ghim tin nhắn.', 'error')
                        );
                      }}
                      className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white/85 transition-colors"
                    >
                      {contextMenuTarget.msg.isPinned ? (
                        <PinOff strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-400" />
                      ) : (
                        <Pin strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-white/75" />
                      )}
                      <span>{contextMenuTarget.msg.isPinned ? 'Bỏ ghim tin nhắn' : 'Ghim tin nhắn'}</span>
                    </button>
                  )}

                  {Boolean(contextMenuTarget.msg.mediaUrl) &&
                    contextMenuTarget.msg.mediaType !== 'sticker' &&
                    !contextMenuTarget.msg.id.startsWith('temp-') &&
                    (contextMenuTarget.msg.isOwn || (activeConversation.isGroup && isGroupAdmin)) && (
                      <button
                        type="button"
                        disabled={replacingSentState?.messageId === contextMenuTarget.msg.id}
                        onClick={() => {
                          replacingSentMsgRef.current = contextMenuTarget.msg;
                          setContextMenuTarget(null);
                          replaceSentInputRef.current?.click();
                        }}
                        className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white/85 transition-colors disabled:opacity-40"
                      >
                        <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
                        <span>Thay thế tệp</span>
                      </button>
                    )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Internal Full-Featured File, Media & Document Viewer */}
      {viewerFile && activeConversation && (
        <Suspense fallback={null}>
          <InternalFileViewer
            msg={viewerFile.msg}
            conversation={activeConversation}
            preResolvedUrl={viewerFile.preResolvedUrl}
            senderLabel={viewerFile.senderLabel}
            getDecryptKey={getConversationE2EEKey}
            onClose={closeDocumentPreview}
            onForward={(targetMsg) => openForwardModal(targetMsg)}
          />
        </Suspense>
      )}

      {/* Forward Message / Media / File Modal */}
      {forwardingMessage && activeConversation && (
        <Modal
          open={true}
          onClose={() => {
            if (!isForwarding) setForwardingMessage(null);
          }}
          title="Chuyển tiếp tới cuộc trò chuyện"
          maxWidthClass="max-w-md"
          darkSurface
        >
          <div className="space-y-3">
            <div className="p-2.5 rounded-2xl tami-glass-subtle text-xs flex items-center gap-2.5">
              <Forward strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80] shrink-0" />
              <p className="truncate font-semibold text-[var(--tami-text-primary)]">
                {forwardingMessage.mediaName || forwardingMessage.content || '[Tin nhắn đa phương tiện]'}
              </p>
            </div>

            <div className="relative">
              <Search
                strokeWidth={TAMI_ICON_STROKE}
                className="w-4 h-4 text-[var(--tami-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
              />
              <input
                type="text"
                value={forwardSearch}
                onChange={(e) => setForwardSearch(e.target.value)}
                placeholder="Tìm người nhận hoặc nhóm..."
                className="w-full pl-9 pr-3 py-2 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
              />
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-[var(--tami-divider)] rounded-2xl border border-[var(--tami-glass-border)]">
              {conversations
                .filter((c) => !isTamiCloudConversation(c.id) && !isConversationAccessBlocked(c))
                .filter((c) => {
                  const q = normalizeSearchText(forwardSearch);
                  if (!q) return true;
                  const peerUid = !c.isGroup
                    ? c.participantIds?.find((id) => id !== currentUser.id) || ''
                    : '';
                  const name = peerUid ? resolveDisplayName(peerUid, c.participantName) : c.participantName;
                  return normalizeSearchText(name).includes(q);
                })
                .map((c) => {
                  const peerUid = !c.isGroup
                    ? c.participantIds?.find((id) => id !== currentUser.id) || ''
                    : '';
                  const displayName = peerUid
                    ? resolveDisplayName(peerUid, c.participantName)
                    : c.participantName;
                  const checked = forwardSelectedConvIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setForwardSelectedConvIds((prev) =>
                          checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                        )
                      }
                      className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--tami-glass-subtle)] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar src={c.participantAvatar} name={displayName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[var(--tami-text-primary)] truncate">
                            {displayName}
                          </p>
                          <p className="text-[10px] text-[var(--tami-text-muted)]">
                            {c.isGroup ? `Nhóm · ${c.participantIds?.length || 0} thành viên` : 'Trò chuyện 1–1'}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          checked
                            ? 'bg-[#16A34A] border-[#16A34A] text-white'
                            : 'border-[var(--tami-glass-border)]'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  );
                })}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isForwarding}
                onClick={() => setForwardingMessage(null)}
                className="min-h-[38px] px-4 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
              >
                Hủy
              </button>
              <GradientButton
                size="sm"
                disabled={isForwarding || forwardSelectedConvIds.length === 0}
                onClick={() => void confirmForward()}
              >
                {isForwarding ? (
                  <TamiGradientSpinner size={14} />
                ) : (
                  <Forward strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                )}
                <span>
                  Gửi chuyển tiếp{forwardSelectedConvIds.length > 0 ? ` (${forwardSelectedConvIds.length})` : ''}
                </span>
              </GradientButton>
            </div>
          </div>
        </Modal>
      )}

      {/* Conversation List Long-Press Liquid Glass Context Menu */}
      {convContextMenu && (
        <div
          onClick={() => setConvContextMenu(null)}
          className="fixed inset-0 z-[126] bg-black/40 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ left: `${convContextMenu.x}px`, top: `${convContextMenu.y}px` }}
            className="fixed w-[248px] rounded-2xl bg-[#181B26]/94 backdrop-blur-2xl border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.68)] p-2 space-y-1 text-white"
          >
            <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-white/[0.045] border border-white/[0.08]">
              <Avatar
                src={convContextMenu.conv.participantAvatar}
                name={convContextMenu.displayName}
                size="sm"
                className="shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-white truncate">
                  {convContextMenu.displayName}
                </p>
                <p className="text-[10px] text-white/60 truncate">
                  {convContextMenu.conv.isGroup ? 'Nhóm trò chuyện' : 'Trò chuyện 1–1'}
                </p>
              </div>
            </div>

            <div className="space-y-0.5 pt-0.5">
              {/* Pin / Unpin */}
              <button
                type="button"
                onClick={() => {
                  const target = convContextMenu.conv;
                  setConvContextMenu(null);
                  void togglePinConversation(target.id, !target.isPinned);
                }}
                className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
              >
                {convContextMenu.conv.isPinned ? (
                  <PinOff strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80] shrink-0" />
                ) : (
                  <Pin strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80] shrink-0" />
                )}
                <span>
                  {convContextMenu.conv.isPinned ? 'Bỏ ghim trò chuyện' : 'Ghim trò chuyện'}
                </span>
              </button>

              {/* Favorite / Unfavorite */}
              <button
                type="button"
                onClick={() => {
                  const target = convContextMenu.conv;
                  setConvContextMenu(null);
                  void toggleFavoriteConversation(target.id, !target.isFavorite);
                }}
                className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
              >
                <Star
                  strokeWidth={TAMI_ICON_STROKE}
                  className={`w-4 h-4 shrink-0 ${
                    convContextMenu.conv.isFavorite
                      ? 'text-amber-400 fill-amber-400'
                      : 'text-amber-300'
                  }`}
                />
                <span>
                  {convContextMenu.conv.isFavorite ? 'Bỏ khỏi yêu thích' : 'Thêm vào yêu thích'}
                </span>
              </button>

              {/* 1. Ẩn / Hiện lại cuộc trò chuyện */}
              <button
                type="button"
                onClick={() => {
                  const target = convContextMenu.conv;
                  setConvContextMenu(null);
                  if (!target.isHidden && !hasHiddenChatPin) {
                    setHiddenPinModalState({
                      open: true,
                      mode: 'create',
                      pendingConvId: target.id,
                    });
                    return;
                  }
                  void toggleHideConversation(target.id, !target.isHidden);
                }}
                className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
              >
                {convContextMenu.conv.isHidden ? (
                  <Eye strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <EyeOff strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-slate-300 shrink-0" />
                )}
                <span>
                  {convContextMenu.conv.isHidden
                    ? dict.chat.menuUnhide
                    : dict.chat.menuHide}
                </span>
              </button>

              {/* Đánh dấu đã đọc */}
              <button
                type="button"
                onClick={() => {
                  const target = convContextMenu.conv;
                  setConvContextMenu(null);
                  void markConversationAsRead(target.id);
                }}
                className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
              >
                <CheckCheck strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Đánh dấu đã đọc</span>
              </button>

              {/* Tắt thông báo / Bật lại thông báo */}
              <button
                type="button"
                onClick={() => {
                  const target = convContextMenu.conv;
                  setConvContextMenu(null);
                  void toggleMuteConversation(target.id, !target.isMuted);
                }}
                className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-white transition-colors"
              >
                {convContextMenu.conv.isMuted ? (
                  <Bell strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-300 shrink-0" />
                ) : (
                  <BellOff strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-300 shrink-0" />
                )}
                <span>
                  {convContextMenu.conv.isMuted ? 'Bật lại thông báo' : 'Tắt thông báo'}
                </span>
              </button>

              {/* Xóa bạn bè & Chặn người dùng (1-1 chats) */}
              {!convContextMenu.conv.isGroup && convContextMenu.peerUid && (
                <div className="pt-1 mt-1 border-t border-white/10 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      const { conv, displayName, peerUid } = convContextMenu;
                      setConvContextMenu(null);
                      setConvConfirmAction({
                        type: 'remove_friend',
                        conv,
                        displayName,
                        peerUid,
                      });
                    }}
                    className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs font-semibold text-orange-300 transition-colors"
                  >
                    <UserMinus strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
                    <span>Xóa bạn bè</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const { conv, displayName, peerUid } = convContextMenu;
                      setConvContextMenu(null);
                      if (blockedUserIds.includes(peerUid)) {
                        void unblockUserAccount(peerUid);
                      } else {
                        setConvConfirmAction({
                          type: 'block_user',
                          conv,
                          displayName,
                          peerUid,
                        });
                      }
                    }}
                    className="w-full min-h-[40px] px-3 rounded-xl hover:bg-red-500/15 flex items-center gap-2.5 text-xs font-semibold text-rose-400 transition-colors"
                  >
                    <Ban strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
                    <span>
                      {blockedUserIds.includes(convContextMenu.peerUid)
                        ? 'Bỏ chặn người dùng'
                        : 'Chặn người dùng'}
                    </span>
                  </button>
                </div>
              )}

              {/* Xóa cuộc trò chuyện (Phía tôi vs Thu hồi phía mọi người) */}
              <div className="pt-1 mt-1 border-t border-white/10 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    const { conv, displayName, peerUid } = convContextMenu;
                    setConvContextMenu(null);
                    setConvConfirmAction({
                      type: 'delete_conversation',
                      conv,
                      displayName,
                      peerUid,
                    });
                  }}
                  className="w-full min-h-[40px] px-3 rounded-xl hover:bg-red-500/15 flex items-center gap-2.5 text-xs font-semibold text-red-400 transition-colors"
                >
                  <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
                  <span>Xóa ở phía tôi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const { conv, displayName, peerUid } = convContextMenu;
                    setConvContextMenu(null);
                    setConvConfirmAction({
                      type: 'delete_conversation_everyone',
                      conv,
                      displayName,
                      peerUid,
                    });
                  }}
                  className="w-full min-h-[40px] px-3 rounded-xl hover:bg-red-500/15 flex items-center gap-2.5 text-xs font-semibold text-red-400 transition-colors"
                >
                  <Undo2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
                  <span>Thu hồi tin nhắn của tôi</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* In-App Liquid Glass Confirmation Modal for Conversation Management */}
      {convConfirmAction && (
        <Modal
          open={true}
          onClose={() => {
            if (!convActionBusy) setConvConfirmAction(null);
          }}
          title={
            convConfirmAction.type === 'delete_conversation'
              ? 'Xóa cuộc trò chuyện phía bạn'
              : convConfirmAction.type === 'delete_conversation_everyone'
                ? 'Thu hồi toàn bộ tin nhắn đã gửi'
                : convConfirmAction.type === 'remove_friend'
                  ? 'Xác nhận xóa bạn bè'
                  : 'Xác nhận chặn người dùng'
          }
          maxWidthClass="max-w-sm"
          darkSurface
        >
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-[#B8BFD0]">
              {convConfirmAction.type === 'delete_conversation' ? (
                <>
                  Bạn có chắc muốn xóa cuộc trò chuyện với{' '}
                  <strong className="text-white">{convConfirmAction.displayName}</strong>?
                  Thao tác này chỉ xóa lịch sử hiển thị ở phía bạn; tin nhắn của người khác không bị xóa.
                </>
              ) : convConfirmAction.type === 'delete_conversation_everyone' ? (
                <>
                  Hệ thống sẽ thu hồi toàn bộ tin nhắn hợp lệ do bạn đã gửi trong cuộc trò chuyện với{' '}
                  <strong className="text-white">{convConfirmAction.displayName}</strong>. Tin nhắn của người khác vẫn giữ nguyên theo phân quyền.
                </>
              ) : convConfirmAction.type === 'remove_friend' ? (
                <>
                  Bạn có chắc muốn xóa{' '}
                  <strong className="text-white">{convConfirmAction.displayName}</strong>{' '}
                  khỏi danh sách bạn bè / đang theo dõi? Tài khoản của người kia sẽ không bị ảnh hưởng.
                </>
              ) : (
                <>
                  Bạn có chắc muốn chặn{' '}
                  <strong className="text-white">{convConfirmAction.displayName}</strong>?
                  Hai tài khoản sẽ không thể nhắn tin, gọi điện mới hoặc xem trạng thái hoạt động của nhau.
                </>
              )}
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={convActionBusy}
                onClick={() => setConvConfirmAction(null)}
                className="min-h-[38px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-[#B8BFD0] hover:text-white disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={convActionBusy}
                onClick={() => void handleConfirmConvAction()}
                className="min-h-[38px] px-4 rounded-xl bg-gradient-to-r from-[#DC2626] to-[#16A34A] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm hover:brightness-110 active:scale-[0.98] transition-all disabled:opacity-50"
              >
                {convActionBusy && <TamiGradientSpinner size={14} />}
                <span>
                  {convConfirmAction.type === 'delete_conversation'
                    ? 'Xóa phía tôi'
                    : convConfirmAction.type === 'delete_conversation_everyone'
                      ? 'Thu hồi tin nhắn của tôi'
                      : convConfirmAction.type === 'remove_friend'
                        ? 'Xác nhận xóa'
                        : 'Chặn người dùng'}
                </span>
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Blocked Users Management Modal (Strict Dark Mode) */}
      <Modal
        open={blockedListModalOpen}
        onClose={() => setBlockedListModalOpen(false)}
        title={`Danh sách người dùng đã chặn (${blockedUserIds.length})`}
        maxWidthClass="max-w-md"
        darkSurface
      >
        <div className="space-y-3">
          <p className="text-xs text-[#9CA3AF] leading-relaxed">
            Những tài khoản bên dưới không thể gửi tin nhắn mới, thực hiện cuộc gọi hoặc xem trạng thái hoạt động của bạn.
          </p>
          {blockedUserIds.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#7D8596] rounded-2xl bg-white/[0.03] border border-white/[0.06]">
              Bạn hiện chưa chặn tài khoản nào.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-white/[0.02]">
              {blockedUserIds.map((uid) => {
                const profile = blockedProfilesMap[uid];
                const label = resolveDisplayName(uid, profile?.name || `Người dùng (${uid.slice(0, 6)})`);
                const busy = unblockingUid === uid;
                return (
                  <div key={uid} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar src={profile?.avatarUrl} name={label} size="sm" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#F4F6FB] truncate">{label}</p>
                        {profile?.username && (
                          <p className="text-[11px] text-[#8E96A8] truncate">@{profile.username}</p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setUnblockingUid(uid);
                        try {
                          await unblockUserAccount(uid);
                        } finally {
                          setUnblockingUid(null);
                        }
                      }}
                      className="min-h-[32px] px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-bold text-emerald-400 shrink-0 disabled:opacity-50"
                    >
                      {busy ? 'Đang mở...' : 'Bỏ chặn'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      <HiddenChatPinModal
        open={hiddenPinModalState.open}
        mode={hiddenPinModalState.mode}
        onClose={() =>
          setHiddenPinModalState((prev) => ({ ...prev, open: false, pendingConvId: undefined }))
        }
        onCreatePin={async (pin) => {
          const pendingId = hiddenPinModalState.pendingConvId;
          await setupHiddenChatPin(pin);
          if (pendingId) {
            await toggleHideConversation(pendingId, true);
          } else {
            setShowHiddenSection(true);
          }
        }}
        onVerifyPin={async (pin) => {
          const ok = await unlockHiddenFolderWithPin(pin);
          if (ok && hiddenPinModalState.mode === 'unlock') {
            setShowHiddenSection(true);
          }
          return ok;
        }}
        onChangePin={async (newPin) => {
          await setupHiddenChatPin(newPin);
        }}
      />
      <ImageStagingModal
        isOpen={isStagingOpen}
        images={stagingImages}
        onClose={() => {
          stagingImages.forEach((img) => URL.revokeObjectURL(img.previewUrl));
          setStagingImages([]);
          setIsStagingOpen(false);
        }}
        onSend={(quality, captionText) => void handleConfirmStagedImages(quality, captionText)}
        onRemoveItem={(id) => {
          setStagingImages((prev) => {
            const target = prev.find((i) => i.id === id);
            if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
            const next = prev.filter((i) => i.id !== id);
            if (next.length === 0) setIsStagingOpen(false);
            return next;
          });
        }}
        onAddMoreFiles={(files) => {
          const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
          const stagedItems: StagingImageItem[] = list.map((file) => ({
            id: `stage-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            file,
            previewUrl: URL.createObjectURL(file),
            originalSize: file.size,
          }));
          setStagingImages((prev) => [...prev, ...stagedItems]);
        }}
      />
      <ChatUtilityModal
        type={utilityModalType}
        onClose={() => setUtilityModalType(null)}
        currentUser={{
          name: currentUser.name,
          username: currentUser.username,
          email: currentUser.email,
        }}
        onSendLocation={(loc) => {
          if (!activeConversation) return;
          void sendChatMessage(
            activeConversation.id,
            loc.title ? `${loc.title} — ${loc.address}` : loc.address,
            {
              location: loc,
              replyTo: replyTo || undefined,
            }
          );
          setReplyTo(null);
        }}
        onSendReminder={(rem) => {
          if (!activeConversation) return;
          const dateLabel = new Date(rem.remindAtMs).toLocaleString('vi-VN');
          void sendChatMessage(
            activeConversation.id,
            `Nhắc hẹn: ${rem.title} (${dateLabel} · ${rem.repeatMode})`
          );
        }}
        onSendFontText={(text) => {
          if (!activeConversation) return;
          void sendChatMessage(activeConversation.id, text);
        }}
        onSendGif={(_url, stickerId) => {
          if (!activeConversation) return;
          void sendChatMessage(activeConversation.id, '', {
            stickerId,
            replyTo: replyTo || undefined,
          });
          setReplyTo(null);
        }}
        onSendDrawing={(blob) => {
          const file = new File([blob], `sketch-${Date.now()}.png`, { type: 'image/png' });
          const previewUrl = URL.createObjectURL(file);
          setPendingAttachments((prev) => [
            ...prev,
            {
              id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              file,
              previewUrl,
              mediaType: 'image',
              progress: 0,
              bytesTransferred: 0,
              status: 'queued',
            },
          ]);
        }}
        onSendContact={(contact) => {
          if (!activeConversation) return;
          void sendChatMessage(
            activeConversation.id,
            `Danh thiếp: ${contact.name} (@${contact.username})${contact.email ? ` · ${contact.email}` : ''}`
          );
        }}
        onSendProduct={(product) => {
          if (!activeConversation) return;
          void sendChatMessage(
            activeConversation.id,
            `${product.title} — ${product.price}${product.description ? `\n${product.description}` : ''}`
          );
        }}
      />
    </motion.div>
  );
}
