import { TAMI_CLOUD_LOGO_DATA_URI } from '@/src/lib/cloud/tamiCloudLogoBase64';

export type RouteId =
  | 'chat'
  | 'location'
  | 'calls'
  | 'settings'
  | 'login'
  | 'register'
  | 'feed'
  | 'community'
  | 'notifications'
  | 'profile';

export type DeviceStatus = 'active' | 'locked' | 'lost' | 'logged_out';

export interface DeviceLocationPoint {
  lat: number;
  lng: number;
  accuracy?: number;
  address?: string;
  city?: string;
  country?: string;
  source?: 'gps' | 'ip' | 'manual' | 'sw';
  updatedAtMs: number;
}

export interface DeviceRemoteAlarmState {
  alarmId: string;
  soundType: 'call_waiting';
  audioUrl: string;
  volume: number;
  durationMs: number;
  startedAtMs: number;
  endsAtMs: number;
  triggeredByDeviceId?: string | null;
  triggeredByDeviceName?: string | null;
}

export interface DeviceNetworkInfo {
  type: 'wifi' | 'cellular' | 'ethernet' | 'offline';
  wifiSsid?: string;
  cellularType?: '4G' | '5G' | 'LTE' | '3G';
  simSlot?: 'SIM 1' | 'SIM 2';
  carrier?: string;
  signalStrength?: number; // 1 to 4
  isOnline: boolean;
}

export interface DeviceBatteryInfo {
  levelPercent: number; // 0 to 100
  isCharging: boolean;
  chargingTime?: number;
  dischargingTime?: number;
  updatedAtMs?: number;
}

export interface TrackedDevice {
  deviceId: string;
  uid: string;
  deviceName: string;
  platform: string;
  browser: string;
  os: string;
  isOnline: boolean;
  pushSubscribed?: boolean;
  ipAddress?: string;
  city?: string;
  country?: string;
  status: DeviceStatus;
  lostMessage?: string;
  lockedByUid?: string | null;
  lockedByDeviceId?: string | null;
  lockedByDeviceName?: string | null;
  lockedAtMs?: number | null;
  activeAlarm?: DeviceRemoteAlarmState | null;
  location?: DeviceLocationPoint | null;
  networkInfo?: DeviceNetworkInfo | null;
  batteryInfo?: DeviceBatteryInfo | null;
  lastSyncedAtMs?: number;
  lastSeenAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ShortVideoItem {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar?: string;
  videoUrl: string;
  storagePath?: string;
  caption: string;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  createdAtMs: number;
  isLiked?: boolean;
}

export type ThemeMode = 'dark' | 'light' | 'night';
export type LanguageCode = 'vi' | 'en' | 'ja' | 'ko' | 'zh' | 'fr' | 'es' | 'de' | 'th';

export type FutureCapabilityKey =
  | 'e2ee'
  | 'cloudflare_r2'
  | 'voice_call'
  | 'video_call'
  | 'multi_device_sync';

export type VerificationStatus = 'unverified' | 'pending' | 'verified' | 'rejected';
export type VerificationType = 'personal' | 'business';

export interface UserVerificationSummary {
  verificationStatus?: VerificationStatus;
  verificationType?: VerificationType;
  verifiedAtMs?: number;
  businessLegalName?: string;
}

export type AccountLifecycleStatus =
  | 'active'
  | 'deactivated'
  | 'deactivated_by_admin'
  | 'deletion_pending'
  | 'deletion_processing'
  | 'deleted';

export interface AccountLifecycleState {
  account_id: string;
  account_status: AccountLifecycleStatus;
  emailVerified: boolean;
  maskedEmail?: string | null;
  deactivated_at?: string | null;
  deletion_requested_at?: string | null;
  deletion_scheduled_at?: string | null;
  deletion_completed_at?: string | null;
  recovery_deadline?: string | null;
  recoveryEligible?: boolean;
  sessionRevoked?: boolean;
  updated_at?: string | null;
}

export type PresencePrivacy = 'everyone' | 'followers' | 'nobody';

export interface TypingUserState {
  uid: string;
  name: string;
  updatedAtMs: number;
}

export interface ContactAlias {
  contactUid: string;
  alias: string;
  originalName?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type GroupRole = 'owner' | 'leader' | 'deputy' | 'admin' | 'member';
export type CommunityRole = 'community_leader' | 'community_deputy' | 'community_admin' | 'member';

export interface GroupPermissions {
  sendMode: 'all' | 'admins_only' | 'custom';
  allowImages: boolean;
  allowVideos: boolean;
  allowFiles: boolean;
  allowLinks: boolean;
  allowVoice: boolean;
  allowStickers: boolean;
  allowPolls: boolean;
  allowPin: boolean;
  allowDelete: boolean;
  allowMentionEveryone: boolean;
  allowCallRoles: 'all' | 'admins_only';
}

export interface GroupMuteRecord {
  mutedUntilMs: number | null; // null => indefinite mute until unmuted
  reason?: string;
  mutedBy: string;
  mutedAtMs: number;
}

export interface GroupJoinRequest {
  id: string;
  targetId: string;
  targetType: 'group' | 'community';
  requesterId: string;
  requesterName: string;
  requesterUsername?: string;
  requesterAvatar?: string;
  note?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string;
  reviewedAtMs?: number;
  createdAtMs: number;
}

export interface GroupPollOption {
  id: string;
  text: string;
  voterIds: string[];
}

export interface GroupPoll {
  id: string;
  question: string;
  options: GroupPollOption[];
  allowMultiple: boolean;
  isClosed?: boolean;
  createdBy: string;
  createdAtMs: number;
}

export interface GroupAuditLogEntry {
  id: string;
  targetId: string;
  targetType: 'group' | 'community';
  actorUid: string;
  actorName?: string;
  actorRole: string;
  action: string;
  targetUid?: string | null;
  targetName?: string | null;
  details?: string;
  outcome: 'success' | 'denied';
  createdAtMs: number;
}

export interface ContentReport {
  id: string;
  targetId: string;
  targetType: 'group' | 'community' | 'direct';
  messageId?: string;
  reporterId: string;
  reporterName?: string;
  reportedUid?: string;
  reason: string;
  status: 'pending' | 'resolved' | 'dismissed';
  resolvedBy?: string;
  resolvedAtMs?: number;
  createdAtMs: number;
}

export interface CommunityAnnouncement {
  id: string;
  communityId: string;
  authorId: string;
  authorName: string;
  authorRole: CommunityRole;
  title: string;
  content: string;
  pinned?: boolean;
  createdAtMs: number;
}

export type ProfileLinkKind = 'website' | 'social' | 'business' | 'other';

export interface ProfileLinkItem {
  id: string;
  label: string;
  url: string;
  kind: ProfileLinkKind;
}

export type BusinessAdminRole = 'owner' | 'admin' | 'editor';

export interface BusinessAdminMember {
  uid: string;
  role: BusinessAdminRole;
  name?: string;
  username?: string;
  avatarUrl?: string;
  addedAtMs: number;
  addedBy: string;
}

export interface UserProfile {
  id: string;
  name: string;
  displayName?: string;
  username: string;
  email: string;
  bio: string;
  location: string;
  roleLabel: string;
  accountKind?: 'personal' | 'business';
  category?: string;
  website?: string;
  publicContact?: string;
  links?: ProfileLinkItem[];
  pinnedPostId?: string | null;
  featuredJournalId?: string | null;
  featuredEventId?: string | null;
  featuredLink?: ProfileLinkItem | null;
  importantNotice?: string;
  businessAdmins?: BusinessAdminMember[];
  businessAdminUids?: string[];
  avatarUrl?: string;
  coverUrl?: string;
  customBackgroundUrl?: string;
  avatarStoragePath?: string;
  coverStoragePath?: string;
  customBackgroundStoragePath?: string;
  verificationStatus?: VerificationStatus;
  verificationType?: VerificationType;
  verifiedAtMs?: number;
  businessLegalName?: string;
  verificationTokenJti?: string;
  verificationRequestId?: string;
  joinedAt: string;
  postsCount: number;
  followersCount: number;
  followingCount: number;
  isOnline?: boolean;
  lastSeen?: number;
  showLastSeen?: boolean;
  presencePrivacy?: PresencePrivacy;
  phone?: string;
  publicPhone?: string;
  showPhoneTo?: 'everyone' | 'followers' | 'nobody';
  allowEmailSearch?: boolean;
  protectProfileMedia?: boolean;
  publicKeyJwk?: JsonWebKey;
  account_id?: string;
  account_status?: AccountLifecycleStatus;
  deactivated_at?: string | null;
  deletion_requested_at?: string | null;
  deletion_scheduled_at?: string | null;
  deletion_scheduled_atMs?: number | null;
  deletion_completed_at?: string | null;
  recovery_deadline?: string | null;
  recovery_deadlineMs?: number | null;
  email_verified?: boolean;
  sessionRevokedAtMs?: number | null;
  updated_at?: string | null;
}

export type PostPrivacy = 'public' | 'followers' | 'private';

export interface PostMediaItem {
  id: string;
  url: string;
  type: 'image' | 'video' | 'file';
  name?: string;
  size?: number;
  mimeType?: string;
  storagePath?: string;
  assetId?: string;
  publicId?: string;
  provider?: 'cloudinary' | 'firebase';
  width?: number;
  height?: number;
  format?: string;
}

export interface MediaAssetRecord {
  id: string;
  ownerId: string;
  name: string;
  mimeType: string;
  size: number;
  storagePath: string;
  url: string;
  targetType: 'post' | 'video' | 'avatar' | 'cover' | 'wallpaper' | 'chat' | 'verification_doc';
  createdAtMs: number;
  publicId?: string;
  provider?: 'cloudinary' | 'firebase';
  resourceType?: 'image' | 'video' | 'raw';
  deliveryType?: 'upload' | 'authenticated';
  thumbnailUrl?: string;
  duration?: number;
  width?: number;
  height?: number;
  format?: string;
}

export interface AiToolExecutionTrace {
  id: string;
  name: string;
  ok: boolean;
  summary: string;
  executedAtMs: number;
  durationMs: number;
  error?: string;
}

export interface AiScheduleItem {
  id: string;
  uid: string;
  title: string;
  dueAtIso?: string | null;
  notes?: string;
  status: 'pending' | 'completed';
  createdAtMs: number;
  updatedAtMs?: number;
}

export type VerificationRequestStatus =
  | 'pending_activation'
  | 'pending_approval'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'revoked'
  | 'expired';

export type ActivationLifecycleStatus =
  | 'PENDING'
  | 'ACTIVE'
  | 'EXPIRED'
  | 'REVOKED'
  | 'FAILED';

export interface VerificationAuditEntry {
  status: VerificationRequestStatus;
  actorUid: string;
  actorEmail?: string;
  actorRole: string;
  note: string;
  atMs: number;
}

export interface VerificationEvidenceFile {
  name: string;
  mimeType: string;
  size: number;
  storagePath: string;
  url: string;
  assetId?: string;
  publicId?: string;
}

export interface VerificationRequestRecord {
  id: string;
  activationId?: string;
  verification_id: string;
  account_id: string | null;
  uid: string | null;
  activation_code_hash: string;
  activationCodeMasked?: string | null;
  activationStatus?: ActivationLifecycleStatus;
  activationType?: VerificationType;
  applicantName: string;
  applicantUsername: string;
  applicantEmail?: string;
  verification_type: VerificationType;
  verificationType: VerificationType;
  status: VerificationRequestStatus;
  effectiveStatus?: VerificationRequestStatus;
  qrJti?: string;
  proofHash?: string | null;
  businessLegalName?: string | null;
  registrationNumber?: string | null;
  suffixDisclaimer?: string | null;
  evidenceFiles?: VerificationEvidenceFile[];
  createdBy?: string | null;
  createdByEmail?: string | null;
  activatedBy?: string | null;
  activatedByEmail?: string | null;
  reviewerUid?: string | null;
  reviewerEmail?: string | null;
  reviewedAtMs?: number | null;
  rejectionReason?: string | null;
  revokedByUid?: string | null;
  revocationReason?: string | null;
  failedAttempts?: number;
  lastFailureReason?: string | null;
  lastFailedAtMs?: number | null;
  history: VerificationAuditEntry[];
  created_at: string;
  expires_at: string;
  activated_at: string | null;
  revoked_at?: string | null;
  createdAt?: string;
  expiresAt?: string;
  activatedAt?: string | null;
  createdAtMs: number;
  expiresAtMs: number;
  activatedAtMs?: number | null;
  revokedAtMs?: number | null;
  updatedAtMs: number;
}

export interface PostComment {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar?: string;
  content: string;
  parentId?: string;
  replyToName?: string;
  createdAt: string;
  createdAtMs?: number;
}

export interface PostItem {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar?: string;
  communityId?: string;
  communityName?: string;
  privacy: PostPrivacy;
  content: string;
  imageUrl?: string;
  media?: PostMediaItem[];
  createdAt: string;
  createdAtMs?: number;
  updatedAtMs?: number;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  viewsCount?: number;
  isLiked: boolean;
  isSaved: boolean;
  isFollowingAuthor: boolean;
  isFeatured?: boolean;
  isPinned?: boolean;
  pinnedAtMs?: number | null;
  postedByUid?: string;
  postedByName?: string;
  comments: PostComment[];
}

export type JournalVisibility = 'public' | 'followers' | 'friends' | 'private' | 'custom';
export type JournalStatus = 'active' | 'archived' | 'deleted';

export interface JournalItem {
  id: string;
  journal_id: string;
  author_id: string;
  authorName: string;
  authorUsername: string;
  authorAvatar?: string;
  postedByUid?: string;
  postedByName?: string;
  content: string;
  media_assets: PostMediaItem[];
  visibility: JournalVisibility;
  allowed_viewer_ids?: string[];
  created_at: string;
  updated_at: string;
  expires_at?: string | null;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs?: number | null;
  status: JournalStatus;
  is_featured?: boolean;
  notify_audience?: boolean;
}

export interface ProfileEventItem {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar?: string;
  title: string;
  description: string;
  startAtMs: number;
  endAtMs?: number | null;
  location?: string;
  onlineUrl?: string;
  coverUrl?: string;
  visibility: 'public' | 'followers';
  attendeeIds: string[];
  interestedIds: string[];
  isFeatured?: boolean;
  status: 'active' | 'cancelled';
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CommunityGroup {
  id: string;
  name: string;
  slug: string;
  category: 'design' | 'tech' | 'lifestyle' | 'music';
  descriptionVi: string;
  descriptionEn: string;
  membersCount: number;
  activeTopicsCount: number;
  coverUrl?: string;
  isJoined: boolean;
  ownerId?: string;
  roles?: Record<string, CommunityRole>;
  memberIds?: string[];
  pendingMemberIds?: string[];
  memberDetails?: Record<string, ParticipantSummary>;
  requireApproval?: boolean;
  rules?: string;
  subGroupIds?: string[];
  createdAtMs?: number;
  updatedAtMs?: number;
}

export type MessageDeliveryStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export type ChatMediaType = 'image' | 'video' | 'file' | 'audio' | 'sticker';

export type ImageUploadQuality = 'standard' | 'hd' | 'original';

export interface EncryptedMessagePayload {
  ciphertext: string;
  iv: string;
  keyId: string;
}

export interface MessageReplyRef {
  id: string;
  senderName: string;
  content: string;
  mediaType?: ChatMediaType;
  mediaName?: string;
}

export interface ChatFileVersion {
  version: number;
  mediaUrl: string;
  mediaStoragePath?: string | null;
  mediaName: string;
  mediaSize?: number;
  mediaMimeType?: string;
  mediaType?: ChatMediaType;
  mediaIv?: string | null;
  replacedAtMs: number;
  replacedBy: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName?: string;
  senderAvatar?: string;
  content: string;
  createdAt: string;
  createdAtMs?: number;
  isOwn: boolean;
  status?: MessageDeliveryStatus;
  deliveredTo?: string[];
  readBy?: string[];
  mediaUrl?: string;
  mediaStoragePath?: string;
  mediaName?: string;
  mediaSize?: number;
  mediaMimeType?: string;
  mediaType?: ChatMediaType;
  mediaIv?: string;
  mediaAssetId?: string;
  mediaPublicId?: string;
  mediaResourceType?: 'image' | 'video' | 'raw';
  mediaDeliveryType?: 'upload' | 'authenticated';
  mediaDuration?: number;
  fileVersion?: number;
  isFileUpdated?: boolean;
  fileUpdatedAtMs?: number;
  fileUpdatedBy?: string;
  previousFileVersions?: ChatFileVersion[];
  audioDuration?: number;
  stickerId?: string;
  replyTo?: MessageReplyRef;
  reactions?: Record<string, string[]>;
  isEncrypted?: boolean;
  encryptedPayload?: EncryptedMessagePayload;
  isDisappearing?: boolean;
  disappearingDurationSec?: number;
  expiresAtMs?: number;
  isSystemNotice?: boolean;
  poll?: GroupPoll;
  isPinned?: boolean;
  pinnedBy?: string;
  pinnedAtMs?: number;
  isDeleted?: boolean;
  deletedBy?: string;
  deletedByRole?: GroupRole;
  deletedAtMs?: number;
  editedAtMs?: number;
  mentionsEveryone?: boolean;
  location?: {
    lat: number;
    lng: number;
    address: string;
    title?: string;
    accuracy?: number;
    updatedAtMs?: number;
    deviceId?: string;
    isLive?: boolean;
  };
  reminder?: { title: string; remindAtMs: number; repeatMode: string };
  fontStyle?: string;
  contactCard?: { name: string; username: string; email?: string; avatarUrl?: string };
  productCard?: { title: string; price: string; imageUrl?: string; description?: string };
  callEvent?: {
    callId: string;
    isVideo: boolean;
    status: string;
    durationSeconds?: number;
  };
}

export interface ParticipantSummary {
  uid: string;
  name: string;
  username: string;
  avatarUrl?: string;
  roleLabel?: string;
}

export interface UserConversationPref {
  hidden?: boolean;
  muted?: boolean;
  pinned?: boolean;
  pinnedAtMs?: number;
  favorite?: boolean;
  favoriteAtMs?: number;
  clearedAtMs?: number;
  deletedAtMs?: number;
  markedReadAtMs?: number;
  updatedAtMs?: number;
}

export interface ChatConversation {
  id: string;
  participantIds?: string[];
  participantDetails?: Record<string, ParticipantSummary>;
  participantName: string;
  participantUsername: string;
  participantAvatar?: string;
  participantRole: string;
  lastMessage: string;
  lastMessageAt: string;
  updatedAtMs?: number;
  unreadCount: number;
  isGroup?: boolean;
  ownerId?: string;
  roles?: Record<string, GroupRole>;
  permissions?: GroupPermissions;
  mutedUsers?: Record<string, GroupMuteRecord>;
  bannedUsers?: string[];
  pinnedMessageIds?: string[];
  inviteCode?: string;
  inviteEnabled?: boolean;
  requireJoinApproval?: boolean;
  communityId?: string;
  description?: string;
  groupAvatar?: string;
  groupCover?: string;
  rules?: string;
  e2eeEnabled?: boolean;
  e2eeKeyVersion?: number;
  wrappedKeys?: Record<string, EncryptedMessagePayload>;
  wallpaperUrl?: string;
  wallpaperByUser?: Record<string, string>;
  disappearingSeconds?: number;
  disappearingUpdatedAtMs?: number;
  disappearingUpdatedBy?: string;
  lockedByUsers?: Record<string, boolean>;
  isHidden?: boolean;
  isMuted?: boolean;
  isPinned?: boolean;
  pinnedAtMs?: number;
  isFavorite?: boolean;
  favoriteAtMs?: number;
  isSecret?: boolean;
  clearedAtMs?: number;
  isDeletedForMe?: boolean;
  bubbleStyle?: 'gradient' | 'emerald' | 'indigo' | 'amber' | 'glass';
  messages: ChatMessage[];
}

export type CallStatus =
  | 'initiating'
  | 'ringing'
  | 'accepted'
  | 'unavailable'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'rejected'
  | 'missed'
  | 'busy'
  | 'ended'
  | 'failed';

export type CallSignalingTransport = 'webrtc' | 'livekit';

export interface CallSession {
  id: string;
  roomName: string;
  conversationId?: string;
  callerId: string;
  callerName: string;
  callerAvatar?: string;
  calleeId: string;
  calleeName: string;
  calleeAvatar?: string;
  participantIds?: string[];
  isGroup?: boolean;
  isVideo: boolean;
  status: CallStatus;
  signalingMode?: CallSignalingTransport;
  createdAt?: any;
  createdAtMs?: number;
  deliveredAtMs?: number;
  ringingAtMs?: number;
  acceptedAtMs?: number;
  connectedAtMs?: number;
  endedAtMs?: number;
  durationSeconds?: number;
  failureReason?: string;
}

export type CallRingtonePresetId = 'rooftop' | 'classic' | 'chime' | 'amber' | 'custom';

export interface CallRingtoneSettings {
  selectedRingtoneId: CallRingtonePresetId;
  customRingtoneName?: string | null;
  volume: number; // 0.0 - 1.0
  vibrationEnabled: boolean;
  incomingSoundEnabled: boolean;
}

export interface CallHistoryItem {
  id: string;
  callId: string;
  conversationId?: string;
  callerId: string;
  callerName: string;
  callerAvatar?: string;
  calleeId: string;
  calleeName: string;
  calleeAvatar?: string;
  participantIds: string[];
  isVideo: boolean;
  isGroup?: boolean;
  status: CallStatus;
  startedAtMs: number;
  endedAtMs?: number;
  durationSeconds: number;
}

export interface NotificationItem {
  id: string;
  type: 'like' | 'comment' | 'reply' | 'follow' | 'community' | 'journal' | 'system' | 'security';
  recipientId?: string;
  actorId?: string;
  actorName: string;
  actorAvatar?: string;
  postId?: string;
  journalId?: string;
  titleVi: string;
  titleEn: string;
  bodyVi: string;
  bodyEn: string;
  createdAt: string;
  createdAtMs?: number;
  isRead: boolean;
  targetRoute: RouteId;
}

export interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

// ---------- Tami Cloud Types & Constants ----------

export const TAMI_CLOUD_QUOTA_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB = 5,368,709,120 bytes
export const TAMI_CLOUD_LOGO_URL = TAMI_CLOUD_LOGO_DATA_URI;
export const TAMI_CLOUD_CONVERSATION_PREFIX = 'cloud_';

export type TamiCloudKind = 'image' | 'video' | 'file' | 'audio' | 'link' | 'text';
export type TamiCloudCategoryTab = 'all' | 'image' | 'video' | 'file' | 'audio' | 'link' | 'text';
export type TamiCloudProcessingMode = 'normal' | 'tcloud_plus';
export type TamiCloudWarningLevel = 'none' | 'warning_80' | 'critical_95' | 'full_100';

export interface TamiCloudLinkPreview {
  url: string;
  domain: string;
  title: string;
  description: string;
  imageUrl: string | null;
  faviconUrl: string | null;
}

export interface TamiCloudItem {
  id: string;
  account_id: string;
  kind: TamiCloudKind;
  name: string;
  extension?: string;
  mimeType: string;
  size: number;
  totalSizeBytes: number;
  url?: string;
  storagePath?: string;
  publicId?: string;
  resourceType?: 'image' | 'video' | 'raw';
  deliveryType?: 'upload' | 'authenticated';
  status: 'uploading' | 'synced' | 'failed';
  processingMode?: TamiCloudProcessingMode;
  activeVersion?: 'enhanced' | 'original';
  originalUrl?: string | null;
  originalStoragePath?: string | null;
  originalPublicId?: string | null;
  originalSize?: number;
  originalMimeType?: string;
  originalWidth?: number;
  originalHeight?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  thumbnailUrl?: string;
  content?: string;
  linkPreview?: TamiCloudLinkPreview;
  savedToLinks?: boolean;
  batchId?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface TamiCloudQuota {
  account_id: string;
  quotaBytes: number;
  usedBytes: number;
  freeBytes: number;
  percentUsed: number;
  warningLevel: TamiCloudWarningLevel;
  itemCount: number;
  breakdown?: {
    image: number;
    video: number;
    file: number;
    audio: number;
    link: number;
    text: number;
  };
  updatedAtMs: number;
}

export interface TamiCloudSettings {
  account_id: string;
  defaultProcessingMode: TamiCloudProcessingMode;
  keepOriginalOnPlus: boolean;
  autoSaveLinks: boolean;
  updatedAtMs: number;
}

export interface TamiCloudLimitsInfo {
  quotaBytes: number;
  maxImageBytes: number;
  maxVideoAudioBytes: number;
  maxDocumentBytes: number;
  provider: string;
}

export interface TwoFactorDeviceSession {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  browser: string;
  os: string;
  ipAddress: string | null;
  city: string | null;
  country: string | null;
  isOnline: boolean;
  isCurrentDevice: boolean;
  twoFactorVerified: boolean;
  authMethod: 'totp' | 'recovery' | 'setup' | 'password';
  loginAtMs: number;
  lastSeenAtMs: number;
  status: string;
}

export interface TwoFactorSetupPayload {
  mode: 'enable' | 'relink';
  otpauthUri: string;
  qrDataUrl: string;
  manualEntryKey: string;
  maskedSecret?: string;
  issuer: string;
  accountLabel: string;
  periodSeconds: number;
  digits: number;
  algorithm: string;
  expiresAtMs: number;
}

export interface TwoFactorStatus {
  enabled: boolean;
  twoFactorRequired: boolean;
  sessionVerified: boolean;
  sessionReason?: string | null;
  pendingSetup: boolean;
  pendingMode?: 'enable' | 'relink' | null;
  pendingExpiresAtMs?: number | null;
  enabledAtMs?: number | null;
  authenticatorLinkedAtMs?: number | null;
  updatedAtMs?: number | null;
  recoveryCodesRemaining: number;
  maskedSecret?: string | null;
  lockoutUntilMs?: number | null;
  failedAttempts?: number;
  activeSessionsCount: number;
  currentDeviceId: string;
  requiresReauthForChanges: boolean;
}

export interface PendingTwoFactorChallenge {
  uid: string;
  email: string | null;
  displayName: string;
  photoURL: string | null;
  lockoutUntilMs?: number | null;
  failedAttempts?: number;
}

