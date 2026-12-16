import {
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, OperationType, handleFirestoreError } from './config';
import { deleteStorageObjectByPath } from './storageService';
import { parseCloudinaryStoragePath } from './mediaService';
import { deriveSaltedPinHash } from '@/src/lib/security/chatLock';
import type {
  ChatConversation,
  ChatMediaType,
  ChatMessage,
  EncryptedMessagePayload,
  MessageReplyRef,
  ParticipantSummary,
  UserConversationPref,
  UserProfile,
} from '@/src/types/tami';

const CONVERSATIONS_COLLECTION = 'conversations';

export const DISAPPEARING_TIMER_OPTIONS: Array<{ seconds: number; label: string; shortLabel: string }> = [
  { seconds: 0, label: 'Tắt', shortLabel: 'Tắt' },
  { seconds: 30, label: '30 giây', shortLabel: '30s' },
  { seconds: 60, label: '1 phút', shortLabel: '1p' },
  { seconds: 300, label: '5 phút', shortLabel: '5p' },
  { seconds: 3600, label: '1 giờ', shortLabel: '1h' },
  { seconds: 86400, label: '24 giờ', shortLabel: '24h' },
  { seconds: 604800, label: '7 ngày', shortLabel: '7d' },
];

export function formatDisappearingTimerLabel(seconds?: number): string {
  if (!seconds || seconds <= 0) return 'Tắt';
  const preset = DISAPPEARING_TIMER_OPTIONS.find((opt) => opt.seconds === seconds);
  if (preset) return preset.label;
  if (seconds < 60) return `${seconds} giây`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} phút`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} giờ`;
  return `${Math.round(seconds / 86400)} ngày`;
}

/**
 * Subscribes to real-time conversations for a user (sorted client-side by updatedAtMs).
 */
export function subscribeUserConversations(
  userId: string,
  onData: (conversations: ChatConversation[]) => void
): Unsubscribe {
  const q = query(
    collection(db, CONVERSATIONS_COLLECTION),
    where('participantIds', 'array-contains', userId)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: ChatConversation[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const details = (data.participantDetails || {}) as Record<string, ParticipantSummary>;
          const peerEntry = Object.values(details).find((p) => p.uid !== userId);

          const participantName = data.isGroup
            ? data.groupName || data.participantName || 'Nhóm trò chuyện'
            : peerEntry?.name || data.participantName || 'Thành viên';

          const participantUsername = data.isGroup
            ? data.groupSlug || 'group'
            : peerEntry?.username || data.participantUsername || 'member';

          const participantAvatar = data.isGroup
            ? data.groupAvatar || undefined
            : peerEntry?.avatarUrl || data.participantAvatar || undefined;

          const participantRole = data.isGroup
            ? `${(data.participantIds || []).length} thành viên`
            : peerEntry?.roleLabel || data.participantRole || 'Thành viên';

          return {
            id: d.id,
            participantIds: data.participantIds || [],
            participantDetails: details,
            participantName,
            participantUsername,
            participantAvatar,
            participantRole,
            lastMessage: data.lastMessage || '',
            lastMessageAt: data.lastMessageAt || '',
            updatedAtMs: data.updatedAtMs || 0,
            unreadCount: data.unreadCounts?.[userId] || 0,
            isGroup: Boolean(data.isGroup),
            ownerId: data.ownerId || undefined,
            roles: data.roles || undefined,
            permissions: data.permissions || undefined,
            mutedUsers: data.mutedUsers || undefined,
            bannedUsers: Array.isArray(data.bannedUsers) ? data.bannedUsers : undefined,
            pinnedMessageIds: Array.isArray(data.pinnedMessageIds) ? data.pinnedMessageIds : undefined,
            inviteCode: data.inviteCode || undefined,
            inviteEnabled: data.inviteEnabled ?? undefined,
            requireJoinApproval: Boolean(data.requireJoinApproval),
            communityId: data.communityId || undefined,
            description: data.description || undefined,
            groupAvatar: data.groupAvatar || undefined,
            groupCover: data.groupCover || undefined,
            rules: data.rules || undefined,
            e2eeEnabled: Boolean(data.e2eeEnabled),
            e2eeKeyVersion: data.e2eeKeyVersion || 1,
            wrappedKeys: data.wrappedKeys || undefined,
            wallpaperUrl: data.wallpaperByUser?.[userId] || data.wallpaperUrl || undefined,
            wallpaperByUser: data.wallpaperByUser || undefined,
            bubbleStyle: data.bubbleStyle || 'gradient',
            disappearingSeconds: typeof data.disappearingSeconds === 'number' ? data.disappearingSeconds : 0,
            disappearingUpdatedAtMs: data.disappearingUpdatedAtMs || undefined,
            disappearingUpdatedBy: data.disappearingUpdatedBy || undefined,
            lockedByUsers: data.lockedByUsers || undefined,
            isSecret: Boolean(data.isSecret || d.id.startsWith('sec_')),
            messages: (data.messages || []).map((m: any, idx: number) => ({
              id: m.id || `msg-${idx}`,
              senderId: m.senderId,
              senderName: m.senderName,
              senderAvatar: m.senderAvatar,
              content: m.content || '',
              createdAt: m.createdAt || '',
              createdAtMs: m.createdAtMs || 0,
              isOwn: m.senderId === userId,
              status: m.status || 'sent',
              deliveredTo: m.deliveredTo || [],
              readBy: m.readBy || [],
              mediaUrl: m.mediaUrl || undefined,
              mediaStoragePath: m.mediaStoragePath || undefined,
              mediaName: m.mediaName || undefined,
              mediaSize: m.mediaSize || undefined,
              mediaMimeType: m.mediaMimeType || undefined,
              mediaType: m.mediaType || undefined,
              mediaIv: m.mediaIv || undefined,
              mediaAssetId: m.mediaAssetId || undefined,
              ...(() => {
                const parsedCloud = parseCloudinaryStoragePath(m.mediaStoragePath);
                if (!parsedCloud) return {};
                return {
                  mediaPublicId: parsedCloud.publicId,
                  mediaResourceType: parsedCloud.resourceType,
                  mediaDeliveryType: parsedCloud.deliveryType,
                };
              })(),
              mediaDuration: typeof m.audioDuration === 'number' ? m.audioDuration : undefined,
              fileVersion: typeof m.fileVersion === 'number' ? m.fileVersion : undefined,
              isFileUpdated: Boolean(m.isFileUpdated),
              fileUpdatedAtMs: typeof m.fileUpdatedAtMs === 'number' ? m.fileUpdatedAtMs : undefined,
              fileUpdatedBy: m.fileUpdatedBy || undefined,
              previousFileVersions: Array.isArray(m.previousFileVersions) ? m.previousFileVersions : undefined,
              audioDuration: m.audioDuration || undefined,
              stickerId: m.stickerId || undefined,
              replyTo: m.replyTo || undefined,
              reactions: m.reactions || undefined,
              isEncrypted: Boolean(m.isEncrypted),
              encryptedPayload: m.encryptedPayload || undefined,
              isDisappearing: Boolean(m.isDisappearing),
              disappearingDurationSec: m.disappearingDurationSec || undefined,
              expiresAtMs: typeof m.expiresAtMs === 'number' ? m.expiresAtMs : undefined,
              isSystemNotice: Boolean(m.isSystemNotice),
              poll: m.poll || undefined,
              isPinned: Boolean(m.isPinned),
              pinnedBy: m.pinnedBy || undefined,
              pinnedAtMs: typeof m.pinnedAtMs === 'number' ? m.pinnedAtMs : undefined,
              isDeleted: Boolean(m.isDeleted),
              deletedBy: m.deletedBy || undefined,
              deletedByRole: m.deletedByRole || undefined,
              deletedAtMs: typeof m.deletedAtMs === 'number' ? m.deletedAtMs : undefined,
              editedAtMs: typeof m.editedAtMs === 'number' ? m.editedAtMs : undefined,
              mentionsEveryone: Boolean(m.mentionsEveryone),
              callEvent: m.callEvent || undefined,
              location: m.location || undefined,
            })),
          };
        })
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));

      onData(list);
    },
    (error) => {
      console.warn('[Conversations Snapshot Warning]:', error.message);
    }
  );
}

/**
 * Subscribes to the messages subcollection of the active conversation in real time.
 */
export function subscribeConversationMessages(
  conversationId: string,
  userId: string,
  onMessages: (messages: ChatMessage[]) => void
): Unsubscribe {
  if (!conversationId || conversationId.startsWith('conv-')) {
    return () => {};
  }

  const q = query(
    collection(db, CONVERSATIONS_COLLECTION, conversationId, 'messages'),
    orderBy('createdAtMs', 'asc')
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const msgs: ChatMessage[] = snapshot.docs.map((d) => {
        const m = d.data();
        const deliveredTo: string[] = m.deliveredTo || [];
        const readBy: string[] = m.readBy || [];

        let computedStatus = m.status || 'sent';
        if (m.senderId === userId) {
          const othersRead = readBy.some((uid) => uid !== userId);
          const othersDelivered = deliveredTo.some((uid) => uid !== userId);
          if (othersRead) computedStatus = 'read';
          else if (othersDelivered) computedStatus = 'delivered';
        }

        return {
          id: d.id,
          senderId: m.senderId,
          senderName: m.senderName,
          senderAvatar: m.senderAvatar,
          content: m.content || '',
          createdAt: m.createdAt || '',
          createdAtMs: m.createdAtMs || 0,
          isOwn: m.senderId === userId,
          status: computedStatus,
          deliveredTo,
          readBy,
          mediaUrl: m.mediaUrl || undefined,
          mediaStoragePath: m.mediaStoragePath || undefined,
          mediaName: m.mediaName || undefined,
          mediaSize: m.mediaSize || undefined,
          mediaMimeType: m.mediaMimeType || undefined,
          mediaType: m.mediaType || undefined,
          mediaIv: m.mediaIv || undefined,
          mediaAssetId: m.mediaAssetId || undefined,
          ...(() => {
            const parsedCloud = parseCloudinaryStoragePath(m.mediaStoragePath);
            if (!parsedCloud) return {};
            return {
              mediaPublicId: parsedCloud.publicId,
              mediaResourceType: parsedCloud.resourceType,
              mediaDeliveryType: parsedCloud.deliveryType,
            };
          })(),
          mediaDuration: typeof m.audioDuration === 'number' ? m.audioDuration : undefined,
          fileVersion: typeof m.fileVersion === 'number' ? m.fileVersion : undefined,
          isFileUpdated: Boolean(m.isFileUpdated),
          fileUpdatedAtMs: typeof m.fileUpdatedAtMs === 'number' ? m.fileUpdatedAtMs : undefined,
          fileUpdatedBy: m.fileUpdatedBy || undefined,
          previousFileVersions: Array.isArray(m.previousFileVersions) ? m.previousFileVersions : undefined,
          audioDuration: m.audioDuration || undefined,
          stickerId: m.stickerId || undefined,
          replyTo: m.replyTo || undefined,
          reactions: m.reactions || undefined,
          isEncrypted: Boolean(m.isEncrypted),
          encryptedPayload: m.encryptedPayload || undefined,
          isDisappearing: Boolean(m.isDisappearing),
          disappearingDurationSec: m.disappearingDurationSec || undefined,
          expiresAtMs: typeof m.expiresAtMs === 'number' ? m.expiresAtMs : undefined,
          isSystemNotice: Boolean(m.isSystemNotice),
          poll: m.poll || undefined,
          isPinned: Boolean(m.isPinned),
          pinnedBy: m.pinnedBy || undefined,
          pinnedAtMs: typeof m.pinnedAtMs === 'number' ? m.pinnedAtMs : undefined,
          isDeleted: Boolean(m.isDeleted),
          deletedBy: m.deletedBy || undefined,
          deletedByRole: m.deletedByRole || undefined,
          deletedAtMs: typeof m.deletedAtMs === 'number' ? m.deletedAtMs : undefined,
          editedAtMs: typeof m.editedAtMs === 'number' ? m.editedAtMs : undefined,
          mentionsEveryone: Boolean(m.mentionsEveryone),
          callEvent: m.callEvent || undefined,
          location: m.location || undefined,
        };
      });
      onMessages(msgs);
    },
    (error) => {
      console.warn('[Messages Subcollection Warning]:', error.message);
    }
  );
}

/**
 * Finds or creates a 1-1 direct conversation between two real Firebase accounts.
 */
export async function createOrOpenDirectConversation(
  currentUser: UserProfile,
  peerUser: UserProfile
): Promise<string> {
  if (currentUser.account_status && currentUser.account_status !== 'active') {
    throw new Error('Tài khoản của bạn hiện đang tạm ngưng hoặc chờ xóa, không thể nhắn tin.');
  }
  if (peerUser.account_status && peerUser.account_status !== 'active') {
    throw new Error('Tài khoản này đang bị vô hiệu hóa hoặc không còn hoạt động, không thể nhắn tin.');
  }

  await auth.authStateReady();
  const selfUid = auth.currentUser?.uid || currentUser.id;

  const peerPubSnap = await getDoc(doc(db, 'public_profiles', peerUser.id)).catch(() => null);
  if (peerPubSnap && !peerPubSnap.exists()) {
    throw new Error('Tài khoản người nhận đã bị vô hiệu hóa hoặc không tồn tại.');
  }
  const peerPubStatus = peerPubSnap?.data()?.account_status;
  if (peerPubStatus && peerPubStatus !== 'active') {
    throw new Error('Tài khoản này đang bị vô hiệu hóa hoặc không còn hoạt động, không thể nhắn tin.');
  }

  const sortedIds = [selfUid, peerUser.id].sort();
  const deterministicId = `dm_${sortedIds[0]}_${sortedIds[1]}`;
  const docRef = doc(db, CONVERSATIONS_COLLECTION, deterministicId);

  try {
    let snapExists = false;
    try {
      const snap = await getDoc(docRef);
      snapExists = snap.exists();
    } catch (readErr: any) {
      if (readErr?.code === 'permission-denied') {
        // Conversation document does not exist yet; proceed to initialize
        snapExists = false;
      } else {
        throw readErr;
      }
    }

    if (snapExists) {
      return deterministicId;
    }

    const nowMs = Date.now();
    await setDoc(docRef, {
      participantIds: sortedIds,
      participantDetails: {
        [selfUid]: {
          uid: selfUid,
          name: currentUser.name,
          username: currentUser.username,
          avatarUrl: currentUser.avatarUrl || null,
          roleLabel: currentUser.roleLabel || 'Thành viên',
        },
        [peerUser.id]: {
          uid: peerUser.id,
          name: peerUser.name,
          username: peerUser.username,
          avatarUrl: peerUser.avatarUrl || null,
          roleLabel: peerUser.roleLabel || 'Thành viên',
        },
      },
      isGroup: false,
      e2eeEnabled: false,
      disappearingSeconds: 0,
      lockedByUsers: {},
      lastMessage: 'Bắt đầu cuộc trò chuyện mới trên Tami Chat',
      lastMessageAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      updatedAtMs: nowMs,
      unreadCounts: {
        [selfUid]: 0,
        [peerUser.id]: 0,
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return deterministicId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${CONVERSATIONS_COLLECTION}/${deterministicId}`);
  }
}

/**
 * Creates or opens a dedicated Secret Conversation (`sec_{uidA}_{uidB}`) with per-participant access control,
 * session lock support, and default disappearing timer (honestly labelled without claiming unverified E2EE).
 */
export async function createOrOpenSecretConversation(
  currentUser: UserProfile,
  peerUser: UserProfile
): Promise<string> {
  if (currentUser.account_status && currentUser.account_status !== 'active') {
    throw new Error('Tài khoản của bạn hiện đang tạm ngưng hoặc chờ xóa.');
  }
  if (peerUser.account_status && peerUser.account_status !== 'active') {
    throw new Error('Không thể khởi tạo hội thoại bí mật với tài khoản không khả dụng.');
  }

  await auth.authStateReady();
  const selfUid = auth.currentUser?.uid || currentUser.id;
  const sortedIds = [selfUid, peerUser.id].sort();
  const deterministicId = `sec_${sortedIds[0]}_${sortedIds[1]}`;
  const docRef = doc(db, CONVERSATIONS_COLLECTION, deterministicId);

  try {
    let snapExists = false;
    try {
      const snap = await getDoc(docRef);
      snapExists = snap.exists();
    } catch (readErr: any) {
      if (readErr?.code === 'permission-denied') {
        snapExists = false;
      } else {
        throw readErr;
      }
    }

    if (snapExists) {
      return deterministicId;
    }

    const nowMs = Date.now();
    await setDoc(docRef, {
      participantIds: sortedIds,
      participantDetails: {
        [selfUid]: {
          uid: selfUid,
          name: currentUser.name,
          username: currentUser.username,
          avatarUrl: currentUser.avatarUrl || null,
          roleLabel: currentUser.roleLabel || 'Thành viên',
        },
        [peerUser.id]: {
          uid: peerUser.id,
          name: peerUser.name,
          username: peerUser.username,
          avatarUrl: peerUser.avatarUrl || null,
          roleLabel: peerUser.roleLabel || 'Thành viên',
        },
      },
      isGroup: false,
      isSecret: true,
      e2eeEnabled: false,
      disappearingSeconds: 3600,
      lockedByUsers: {},
      lastMessage: 'Hội thoại bí mật (tự hủy 1 giờ)',
      lastMessageAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      updatedAtMs: nowMs,
      unreadCounts: {
        [selfUid]: 0,
        [peerUser.id]: 0,
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return deterministicId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${CONVERSATIONS_COLLECTION}/${deterministicId}`);
  }
}

/**
 * Creates a group conversation with multiple real Firebase accounts.
 */
export async function createGroupConversation(
  currentUser: UserProfile,
  groupName: string,
  members: UserProfile[]
): Promise<string> {
  const participantIds = Array.from(new Set([currentUser.id, ...members.map((m) => m.id)]));
  const participantDetails: Record<string, any> = {
    [currentUser.id]: {
      uid: currentUser.id,
      name: currentUser.name,
      username: currentUser.username,
      avatarUrl: currentUser.avatarUrl || null,
      roleLabel: currentUser.roleLabel || 'Thành viên',
    },
  };
  const unreadCounts: Record<string, number> = { [currentUser.id]: 0 };

  for (const m of members) {
    participantDetails[m.id] = {
      uid: m.id,
      name: m.name,
      username: m.username,
      avatarUrl: m.avatarUrl || null,
      roleLabel: m.roleLabel || 'Thành viên',
    };
    unreadCounts[m.id] = 0;
  }

  const nowMs = Date.now();
  const ref = await addDoc(collection(db, CONVERSATIONS_COLLECTION), {
    participantIds,
    participantDetails,
    isGroup: true,
    groupName: groupName.trim(),
    e2eeEnabled: false,
    disappearingSeconds: 0,
    lockedByUsers: {},
    lastMessage: `${currentUser.name} đã tạo nhóm`,
    lastMessageAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    updatedAtMs: nowMs,
    unreadCounts,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return ref.id;
}

export interface SendMessagePayload {
  conversationId: string;
  sender: UserProfile;
  content: string;
  mediaUrl?: string;
  mediaStoragePath?: string;
  mediaAssetId?: string;
  mediaName?: string;
  mediaSize?: number;
  mediaMimeType?: string;
  mediaType?: ChatMediaType;
  mediaIv?: string;
  audioDuration?: number;
  stickerId?: string;
  replyTo?: MessageReplyRef;
  isEncrypted?: boolean;
  encryptedPayload?: EncryptedMessagePayload;
  disappearingSeconds?: number;
  isSystemNotice?: boolean;
  mentionsEveryone?: boolean;
  callEvent?: ChatMessage['callEvent'];
  location?: ChatMessage['location'];
}

/**
 * Sends a message into `conversations/{conversationId}/messages` and updates parent metadata.
 * When disappearingSeconds > 0 (and not a system notice), sets `isDisappearing` + `expiresAtMs`.
 */
export async function sendFirestoreMessage(payload: SendMessagePayload): Promise<string> {
  const {
    conversationId,
    sender,
    content,
    mediaUrl,
    mediaStoragePath,
    mediaAssetId,
    mediaName,
    mediaSize,
    mediaMimeType,
    mediaType,
    mediaIv,
    audioDuration,
    stickerId,
    replyTo,
    isEncrypted = false,
    encryptedPayload,
    disappearingSeconds = 0,
    isSystemNotice = false,
    mentionsEveryone = false,
    callEvent,
    location,
  } = payload;

  await auth.authStateReady();
  if (!isSystemNotice && sender.account_status && sender.account_status !== 'active') {
    throw new Error('Tài khoản của bạn đang bị vô hiệu hóa hoặc chờ xóa, không thể gửi tin nhắn.');
  }
  const senderUid = auth.currentUser?.uid || sender.id;
  const convRef = doc(db, CONVERSATIONS_COLLECTION, conversationId);
  if (!isSystemNotice && (conversationId.startsWith('dm_') || conversationId.startsWith('sec_'))) {
    const convPreSnap = await getDoc(convRef).catch(() => null);
    const pIds: string[] = Array.isArray(convPreSnap?.data()?.participantIds)
      ? convPreSnap!.data()!.participantIds
      : [];
    const peerUid = pIds.find((id) => id !== senderUid);
    if (peerUid) {
      const peerPub = await getDoc(doc(db, 'public_profiles', peerUid)).catch(() => null);
      if (peerPub && (!peerPub.exists() || (peerPub.data()?.account_status && peerPub.data()?.account_status !== 'active'))) {
        throw new Error('Tài khoản người nhận đang bị vô hiệu hóa hoặc không còn hoạt động.');
      }
    }
  }
  const msgsRef = collection(db, CONVERSATIONS_COLLECTION, conversationId, 'messages');
  const nowMs = Date.now();
  const timeLabel = new Date(nowMs).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const isDisappearing = Boolean(!isSystemNotice && disappearingSeconds && disappearingSeconds > 0);
  const expiresAtMs = isDisappearing ? nowMs + disappearingSeconds * 1000 : null;

  const sanitizedReplyTo = replyTo
    ? {
        id: String(replyTo.id || ''),
        senderName: String(replyTo.senderName || 'Người dùng'),
        content: String(replyTo.content || ''),
        ...(replyTo.mediaType ? { mediaType: replyTo.mediaType } : {}),
        ...(replyTo.mediaName ? { mediaName: replyTo.mediaName } : {}),
      }
    : null;

  const messageDoc = {
    senderId: senderUid,
    senderName: sender.name,
    senderAvatar: sender.avatarUrl || null,
    content: isEncrypted ? '' : content.trim(),
    createdAt: timeLabel,
    createdAtMs: nowMs,
    status: 'sent',
    deliveredTo: [senderUid],
    readBy: [senderUid],
    mediaUrl: mediaUrl || null,
    mediaStoragePath: mediaStoragePath || null,
    mediaAssetId: mediaAssetId || null,
    mediaName: mediaName || null,
    mediaSize: mediaSize || null,
    mediaMimeType: mediaMimeType || null,
    mediaType: mediaType || null,
    mediaIv: mediaIv || null,
    fileVersion: mediaUrl ? 1 : null,
    isFileUpdated: false,
    audioDuration: audioDuration || null,
    stickerId: stickerId || null,
    replyTo: sanitizedReplyTo,
    reactions: {},
    isEncrypted,
    encryptedPayload: encryptedPayload || null,
    isDisappearing,
    disappearingDurationSec: isDisappearing ? disappearingSeconds : null,
    expiresAtMs,
    isSystemNotice,
    mentionsEveryone,
    callEvent: callEvent || null,
    location: location
      ? {
          lat: Number(location.lat),
          lng: Number(location.lng),
          address: String(location.address || `${location.lat}, ${location.lng}`).slice(0, 240),
          ...(location.title ? { title: String(location.title).slice(0, 100) } : {}),
          ...(typeof location.accuracy === 'number' ? { accuracy: Math.round(location.accuracy) } : {}),
          updatedAtMs: typeof location.updatedAtMs === 'number' ? location.updatedAtMs : nowMs,
          ...(location.deviceId ? { deviceId: String(location.deviceId).slice(0, 120) } : {}),
          ...(typeof location.isLive === 'boolean' ? { isLive: location.isLive } : {}),
        }
      : null,
  };

  try {
    const added = await addDoc(msgsRef, messageDoc);

    const convSnap = await getDoc(convRef);
    const convData = convSnap.exists() ? convSnap.data() : {};
    const participantIds: string[] = convData.participantIds || [];
    const unreadCounts: Record<string, number> = { ...(convData.unreadCounts || {}) };

    for (const pid of participantIds) {
      if (pid === senderUid || isSystemNotice) {
        if (pid === senderUid) unreadCounts[pid] = 0;
      } else {
        unreadCounts[pid] = (unreadCounts[pid] || 0) + 1;
      }
    }

    let previewText = content.trim();
    if (isEncrypted) previewText = 'Tin nhắn được mã hóa đầu cuối';
    else if (callEvent) previewText = callEvent.isVideo ? 'Cuộc gọi video' : 'Cuộc gọi thoại';
    else if (location) previewText = previewText || `Vị trí: ${location.title || location.address}`;
    else if (mediaType === 'sticker') previewText = 'Nhãn dán Tami';
    else if (mediaType === 'audio') previewText = 'Tin nhắn thoại';
    else if (mediaType === 'image') previewText = previewText || 'Hình ảnh';
    else if (mediaType === 'video') previewText = previewText || 'Video';
    else if (mediaType === 'file') previewText = previewText || (mediaName || 'Tệp đính kèm');

    await updateDoc(convRef, {
      lastMessage: previewText,
      lastMessageAt: timeLabel,
      updatedAtMs: nowMs,
      unreadCounts,
      updatedAt: serverTimestamp(),
    });

    return added.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${CONVERSATIONS_COLLECTION}/${conversationId}/messages`);
    throw error;
  }
}

/**
 * Deletes ONLY expired disappearing messages (`isDisappearing === true && expiresAtMs <= now`)
 * along with any associated Storage attachment owned by `currentUserId`.
 * Never removes regular non-disappearing messages.
 */
export async function purgeExpiredMessagesInConversation(
  conversationId: string,
  currentUserId: string,
  messages: ChatMessage[]
): Promise<number> {
  if (!conversationId || conversationId.startsWith('conv-')) return 0;
  const now = Date.now();
  const expired = messages.filter(
    (m) =>
      m.isDisappearing === true &&
      typeof m.expiresAtMs === 'number' &&
      m.expiresAtMs <= now &&
      !m.id.startsWith('temp-')
  );
  if (expired.length === 0) return 0;

  let deletedCount = 0;
  for (const msg of expired) {
    try {
      await deleteDoc(doc(db, CONVERSATIONS_COLLECTION, conversationId, 'messages', msg.id));
      deletedCount++;
      if (msg.mediaStoragePath && msg.senderId === currentUserId) {
        void deleteStorageObjectByPath(msg.mediaStoragePath);
      }
    } catch {
      // Ignore concurrent deletion by the other participant or missing rule
    }
  }

  if (deletedCount > 0) {
    try {
      const expiredIds = new Set(expired.map((m) => m.id));
      const remaining = messages.filter((m) => !expiredIds.has(m.id));
      const latest = remaining[remaining.length - 1];
      const nextLastMessage = latest
        ? latest.isEncrypted
          ? 'Tin nhắn được mã hóa đầu cuối'
          : latest.content ||
            (latest.mediaType === 'sticker'
              ? 'Nhãn dán Tami'
              : latest.mediaType === 'audio'
                ? 'Tin nhắn thoại'
                : latest.mediaType === 'image'
                  ? 'Hình ảnh'
                  : latest.mediaType === 'video'
                    ? 'Video'
                    : latest.mediaName || 'Tệp đính kèm')
        : 'Tin nhắn tự xóa đã hết hạn';
      await updateDoc(doc(db, CONVERSATIONS_COLLECTION, conversationId), {
        lastMessage: nextLastMessage,
        lastMessageAt: latest?.createdAt || '',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal
    }
  }

  return deletedCount;
}

/**
 * Sets disappearing timer for a conversation and posts a synced notice visible to both participants.
 */
export async function setConversationDisappearingTimer(
  conversationId: string,
  sender: UserProfile,
  seconds: number
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-')) return;
  const nowMs = Date.now();
  await updateDoc(doc(db, CONVERSATIONS_COLLECTION, conversationId), {
    disappearingSeconds: seconds,
    disappearingUpdatedAtMs: nowMs,
    disappearingUpdatedBy: sender.id,
    updatedAt: serverTimestamp(),
  });

  const label = formatDisappearingTimerLabel(seconds);
  const noticeText =
    seconds > 0
      ? `${sender.name} đã bật tin nhắn tự xóa (${label} sau khi gửi).`
      : `${sender.name} đã tắt chế độ tin nhắn tự xóa.`;

  await sendFirestoreMessage({
    conversationId,
    sender,
    content: noticeText,
    disappearingSeconds: 0,
    isSystemNotice: true,
  });
}

/**
 * Persists per-user private chat lock state in Firestore `lockedByUsers.{uid}`.
 */
export async function setConversationLockedForUser(
  conversationId: string,
  userId: string,
  locked: boolean
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-')) return;
  await updateDoc(doc(db, CONVERSATIONS_COLLECTION, conversationId), {
    [`lockedByUsers.${userId}`]: locked,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Marks messages as delivered when the recipient client receives the conversation update.
 */
export async function markConversationMessagesDelivered(
  conversationId: string,
  userId: string
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-')) return;
  try {
    const snap = await getDocs(collection(db, CONVERSATIONS_COLLECTION, conversationId, 'messages'));
    const updates: Promise<void>[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      const deliveredTo: string[] = data.deliveredTo || [];
      if (data.senderId !== userId && !deliveredTo.includes(userId)) {
        updates.push(
          updateDoc(d.ref, {
            deliveredTo: [...deliveredTo, userId],
            status: data.status === 'read' ? 'read' : 'delivered',
          })
        );
      }
    }
    if (updates.length > 0) await Promise.all(updates);
  } catch {
    // Non-fatal
  }
}

export async function clearConversationUnreadCount(
  conversationId: string,
  userId: string
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-') || !userId) return;
  try {
    const convRef = doc(db, CONVERSATIONS_COLLECTION, conversationId);
    const convSnap = await getDoc(convRef);
    if (convSnap.exists()) {
      const unreadCounts = { ...(convSnap.data().unreadCounts || {}), [userId]: 0 };
      await updateDoc(convRef, { unreadCounts });
    }
  } catch {
    // Non-fatal
  }
}

/**
 * Marks messages as READ when the recipient opens the conversation (or explicitly triggers Mark as Read).
 */
export async function markConversationMessagesRead(
  conversationId: string,
  userId: string,
  options?: { force?: boolean }
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-')) return;
  if (!options?.force && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    return;
  }

  try {
    await clearConversationUnreadCount(conversationId, userId);

    const snap = await getDocs(collection(db, CONVERSATIONS_COLLECTION, conversationId, 'messages'));
    const updates: Promise<void>[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      const readBy: string[] = data.readBy || [];
      const deliveredTo: string[] = data.deliveredTo || [];
      if (data.senderId !== userId && !readBy.includes(userId)) {
        updates.push(
          updateDoc(d.ref, {
            deliveredTo: deliveredTo.includes(userId) ? deliveredTo : [...deliveredTo, userId],
            readBy: [...readBy, userId],
            status: 'read',
          })
        );
      }
    }
    if (updates.length > 0) await Promise.all(updates);
  } catch {
    // Non-fatal
  }
}

export async function toggleMessageReaction(
  conversationId: string,
  messageId: string,
  userId: string,
  emoji: string
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-')) return;
  try {
    const msgRef = doc(db, CONVERSATIONS_COLLECTION, conversationId, 'messages', messageId);
    const snap = await getDoc(msgRef);
    if (!snap.exists()) return;
    const reactions: Record<string, string[]> = { ...(snap.data().reactions || {}) };
    const currentList = reactions[emoji] || [];
    if (currentList.includes(userId)) {
      const next = currentList.filter((u) => u !== userId);
      if (next.length === 0) delete reactions[emoji];
      else reactions[emoji] = next;
    } else {
      reactions[emoji] = [...currentList, userId];
    }
    await updateDoc(msgRef, { reactions });
  } catch {
    // Non-fatal
  }
}

export async function setConversationE2EEState(
  conversationId: string,
  enabled: boolean
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-')) return;
  await updateDoc(doc(db, CONVERSATIONS_COLLECTION, conversationId), {
    e2eeEnabled: enabled,
    updatedAt: serverTimestamp(),
  });
}

export async function setConversationWallpaper(
  conversationId: string,
  userId: string,
  wallpaperUrl: string | null
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-')) return;
  await updateDoc(doc(db, CONVERSATIONS_COLLECTION, conversationId), {
    [`wallpaperByUser.${userId}`]: wallpaperUrl,
    updatedAt: serverTimestamp(),
  });
}

export async function setConversationBubbleStyle(
  conversationId: string,
  style: 'gradient' | 'emerald' | 'indigo' | 'amber' | 'glass'
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-')) return;
  await updateDoc(doc(db, CONVERSATIONS_COLLECTION, conversationId), {
    bubbleStyle: style,
    updatedAt: serverTimestamp(),
  });
}

const CONVERSATION_PREFS_DOC_ID = 'conversation_prefs';

export function subscribeUserConversationPrefs(
  userId: string,
  onPrefs: (prefs: Record<string, UserConversationPref>) => void
): Unsubscribe {
  if (!userId || userId.startsWith('user-')) {
    onPrefs({});
    return () => {};
  }
  const ref = doc(db, 'users', userId, 'private_settings', CONVERSATION_PREFS_DOC_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onPrefs({});
        return;
      }
      const data = snap.data();
      const raw = (data?.prefs && typeof data.prefs === 'object' ? data.prefs : {}) as Record<
        string,
        UserConversationPref
      >;
      onPrefs(raw);
    },
    (err) => {
      console.warn('[Conversation Prefs Warning]:', err.message);
    }
  );
}

export async function updateUserConversationPref(
  userId: string,
  conversationId: string,
  patch: Partial<UserConversationPref>
): Promise<void> {
  await auth.authStateReady();
  const effectiveUid = auth.currentUser?.uid || userId;
  if (!effectiveUid || effectiveUid.startsWith('user-') || !conversationId) return;

  const sanitizedPatch: Record<string, boolean | number> = {
    updatedAtMs: Date.now(),
  };
  if (typeof patch.hidden === 'boolean') sanitizedPatch.hidden = patch.hidden;
  if (typeof patch.muted === 'boolean') sanitizedPatch.muted = patch.muted;
  if (typeof patch.pinned === 'boolean') sanitizedPatch.pinned = patch.pinned;
  if (typeof patch.pinnedAtMs === 'number') sanitizedPatch.pinnedAtMs = patch.pinnedAtMs;
  if (typeof patch.favorite === 'boolean') sanitizedPatch.favorite = patch.favorite;
  if (typeof patch.favoriteAtMs === 'number') sanitizedPatch.favoriteAtMs = patch.favoriteAtMs;
  if (typeof patch.clearedAtMs === 'number') sanitizedPatch.clearedAtMs = patch.clearedAtMs;
  if (typeof patch.deletedAtMs === 'number') sanitizedPatch.deletedAtMs = patch.deletedAtMs;
  if (typeof patch.markedReadAtMs === 'number') sanitizedPatch.markedReadAtMs = patch.markedReadAtMs;

  const ref = doc(db, 'users', effectiveUid, 'private_settings', CONVERSATION_PREFS_DOC_ID);
  await setDoc(
    ref,
    {
      prefs: {
        [conversationId]: sanitizedPatch,
      },
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

/**
 * Edits an existing non-deleted, non-encrypted message authored by the current user.
 */
export async function editFirestoreMessage(
  conversationId: string,
  messageId: string,
  newContent: string
): Promise<void> {
  const clean = newContent.trim();
  if (!clean || !conversationId || conversationId.startsWith('conv-') || !messageId) {
    throw new Error('Nội dung chỉnh sửa không hợp lệ.');
  }
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('AUTH_REQUIRED');

  const msgRef = doc(db, CONVERSATIONS_COLLECTION, conversationId, 'messages', messageId);
  const msgSnap = await getDoc(msgRef);
  if (!msgSnap.exists()) {
    throw new Error('Tin nhắn không tồn tại.');
  }
  const msgData = msgSnap.data();
  if (msgData.senderId !== uid) {
    throw new Error('Bạn chỉ có thể chỉnh sửa tin nhắn của chính mình.');
  }
  if (msgData.isDeleted || msgData.isSystemNotice || msgData.isEncrypted) {
    throw new Error('Tin nhắn này không thể chỉnh sửa.');
  }

  const nowMs = Date.now();
  await updateDoc(msgRef, {
    content: clean.slice(0, 10000),
    editedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Recalls (soft-deletes for everyone) ONLY messages where the current user is the sender
 * or an authorized group moderator (`owner`/`deputy`/`admin`). Never touches unauthorized peer messages.
 */
export async function recallAuthorizedMessagesInConversation(params: {
  conversationId: string;
  currentUserId: string;
  actorName?: string;
  isGroup: boolean;
  isModerator: boolean;
  messages: ChatMessage[];
}): Promise<{ recalledCount: number; skippedCount: number }> {
  const { conversationId, currentUserId, actorName, isGroup, isModerator, messages } = params;
  if (!conversationId || conversationId.startsWith('conv-')) {
    return { recalledCount: 0, skippedCount: 0 };
  }
  await auth.authStateReady();
  const uid = auth.currentUser?.uid || currentUserId;
  const resolvedActorName =
    actorName?.trim() || auth.currentUser?.displayName?.trim() || 'Thành viên';
  const recallNotice = `${resolvedActorName} đã thu hồi tin nhắn`;
  const targets = messages.filter(
    (m) =>
      !m.isDeleted &&
      !m.isSystemNotice &&
      !m.id.startsWith('temp-') &&
      (m.senderId === uid || (isGroup && isModerator))
  );
  const skippedCount = messages.filter((m) => !m.isDeleted && !m.isSystemNotice).length - targets.length;
  let recalledCount = 0;
  const nowMs = Date.now();
  for (const m of targets) {
    try {
      await updateDoc(doc(db, CONVERSATIONS_COLLECTION, conversationId, 'messages', m.id), {
        isDeleted: true,
        deletedBy: uid,
        deletedAtMs: nowMs,
        content: recallNotice,
        mediaUrl: null,
        mediaStoragePath: null,
      });
      recalledCount += 1;
    } catch {
      // Ignore unauthorized or concurrently updated doc
    }
  }
  if (recalledCount > 0) {
    try {
      await updateDoc(doc(db, CONVERSATIONS_COLLECTION, conversationId), {
        lastMessage: recallNotice,
        updatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });
    } catch {}
  }
  return { recalledCount, skippedCount };
}

export interface HiddenChatPinConfig {
  hasPin: boolean;
  pinHash?: string;
  pinSalt?: string;
}

const GUEST_HIDDEN_PIN_PREFIX = 'tami_hidden_pin_guest_';

function loadGuestHiddenPin(userId: string): HiddenChatPinConfig {
  try {
    const raw = localStorage.getItem(`${GUEST_HIDDEN_PIN_PREFIX}${userId}`);
    if (!raw) return { hasPin: false };
    const parsed = JSON.parse(raw) as Partial<HiddenChatPinConfig>;
    return {
      hasPin: Boolean(parsed.pinHash && parsed.pinSalt),
      pinHash: parsed.pinHash,
      pinSalt: parsed.pinSalt,
    };
  } catch {
    return { hasPin: false };
  }
}

export function subscribeHiddenChatPinConfig(
  userId: string,
  onConfig: (config: HiddenChatPinConfig) => void
): Unsubscribe {
  if (!userId || userId.startsWith('user-')) {
    onConfig(userId ? loadGuestHiddenPin(userId) : { hasPin: false });
    return () => {};
  }
  const ref = doc(db, 'users', userId, 'private_settings', CONVERSATION_PREFS_DOC_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onConfig({ hasPin: false });
        return;
      }
      const data = snap.data();
      onConfig({
        hasPin: Boolean(data?.hiddenPinHash && data?.hiddenPinSalt),
        pinHash: typeof data?.hiddenPinHash === 'string' ? data.hiddenPinHash : undefined,
        pinSalt: typeof data?.hiddenPinSalt === 'string' ? data.hiddenPinSalt : undefined,
      });
    },
    () => {
      onConfig({ hasPin: false });
    }
  );
}

export async function saveHiddenChatPin(
  userId: string,
  pin: string
): Promise<HiddenChatPinConfig> {
  if (!/^\d{6}$/.test(pin.trim())) {
    throw new Error('Mã PIN phải gồm đúng 6 chữ số.');
  }
  const { pinHash, pinSalt } = await deriveSaltedPinHash(pin.trim());
  const next: HiddenChatPinConfig = {
    hasPin: true,
    pinHash,
    pinSalt,
  };

  if (!userId || userId.startsWith('user-')) {
    try {
      localStorage.setItem(`${GUEST_HIDDEN_PIN_PREFIX}${userId || 'guest'}`, JSON.stringify(next));
    } catch {}
    return next;
  }

  await auth.authStateReady();
  const effectiveUid = auth.currentUser?.uid || userId;
  const ref = doc(db, 'users', effectiveUid, 'private_settings', CONVERSATION_PREFS_DOC_ID);
  await setDoc(
    ref,
    {
      hiddenPinHash: pinHash,
      hiddenPinSalt: pinSalt,
      hiddenPinAlgorithm: 'PBKDF2-SHA256',
      hiddenPinUpdatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  return next;
}

export async function verifyHiddenChatPin(
  pin: string,
  config: HiddenChatPinConfig | null | undefined
): Promise<boolean> {
  if (!/^\d{6}$/.test(pin.trim())) return false;
  if (!config?.hasPin || !config.pinHash || !config.pinSalt) return false;
  const { pinHash } = await deriveSaltedPinHash(pin.trim(), config.pinSalt);
  if (pinHash.length !== config.pinHash.length) return false;
  let diff = 0;
  for (let i = 0; i < pinHash.length; i++) {
    diff |= pinHash.charCodeAt(i) ^ config.pinHash.charCodeAt(i);
  }
  return diff === 0;
}



