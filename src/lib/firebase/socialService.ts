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
  limit,
  increment,
  onSnapshot,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, OperationType, handleFirestoreError } from './config';
import { getUserProfile } from './authService';
import { getTwoFactorAuthHeaders } from './twoFactorService';
import type {
  NotificationItem,
  PostComment,
  PostItem,
  PostMediaItem,
  PostPrivacy,
  UserProfile,
} from '@/src/types/tami';

const POSTS_COLLECTION = 'posts';
const FOLLOWS_COLLECTION = 'follows';
const NOTIFICATIONS_COLLECTION = 'notifications';
const USERS_COLLECTION = 'users';

async function requireAuthUid(): Promise<string> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('AUTH_REQUIRED');
  }
  return uid;
}

export function isFirestorePermissionDenied(err: unknown): boolean {
  const anyErr = err as { code?: string; message?: string } | null;
  const code = anyErr?.code || '';
  const msg = String(anyErr?.message || '');
  return (
    code === 'permission-denied' ||
    msg.includes('permission-denied') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Missing or insufficient permissions')
  );
}

function sanitizePostMediaList(items: PostMediaItem[]): PostMediaItem[] {
  return items
    .filter((item) => Boolean(item && typeof item.url === 'string' && !item.url.startsWith('blob:')))
    .slice(0, 10)
    .map((item) => ({
      id: item.id,
      url: item.url,
      type: item.type === 'video' ? 'video' : item.type === 'file' ? 'file' : 'image',
      ...(item.mimeType ? { mimeType: item.mimeType.slice(0, 120) } : {}),
      ...(item.storagePath ? { storagePath: item.storagePath } : {}),
      ...(item.assetId ? { assetId: item.assetId } : {}),
      ...(item.publicId ? { publicId: item.publicId } : {}),
      ...(item.provider ? { provider: item.provider } : {}),
      ...(typeof item.width === 'number' ? { width: item.width } : {}),
      ...(typeof item.height === 'number' ? { height: item.height } : {}),
      ...(item.format ? { format: item.format } : {}),
      ...(item.name ? { name: item.name.slice(0, 160) } : {}),
      ...(typeof item.size === 'number' ? { size: item.size } : {}),
    }));
}

export function formatRelativeTime(createdAtMs?: number): string {
  if (!createdAtMs) return 'Vừa xong';
  const diffSec = Math.max(0, Math.floor((Date.now() - createdAtMs) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} giờ trước`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} ngày trước`;
  return new Date(createdAtMs).toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function mapPostDoc(
  id: string,
  data: any,
  followingSet: Set<string>,
  likedSet: Set<string>,
  savedSet: Set<string>
): PostItem {
  const createdAtMs = typeof data.createdAtMs === 'number' ? data.createdAtMs : Date.now();
  const media: PostMediaItem[] = Array.isArray(data.media)
    ? data.media.map((m: any) => ({
        id: String(m?.id || 'media'),
        url: String(m?.url || ''),
        type: m?.type === 'video' ? 'video' : m?.type === 'file' ? 'file' : 'image',
        ...(typeof m?.mimeType === 'string' ? { mimeType: m.mimeType } : {}),
        ...(typeof m?.storagePath === 'string' ? { storagePath: m.storagePath } : {}),
        ...(typeof m?.assetId === 'string' ? { assetId: m.assetId } : {}),
        ...(typeof m?.publicId === 'string' ? { publicId: m.publicId } : {}),
        ...(m?.provider === 'cloudinary' || m?.provider === 'firebase'
          ? { provider: m.provider }
          : {}),
        ...(typeof m?.width === 'number' ? { width: m.width } : {}),
        ...(typeof m?.height === 'number' ? { height: m.height } : {}),
        ...(typeof m?.format === 'string' ? { format: m.format } : {}),
        ...(typeof m?.name === 'string' ? { name: m.name } : {}),
        ...(typeof m?.size === 'number' ? { size: m.size } : {}),
      }))
    : data.imageUrl
      ? [{ id: 'legacy-img', url: data.imageUrl, type: 'image' }]
      : [];

  return {
    id,
    authorId: typeof data.authorId === 'string' ? data.authorId : '',
    authorName: typeof data.authorName === 'string' && data.authorName ? data.authorName : 'Thành viên Tami Chat',
    authorUsername: typeof data.authorUsername === 'string' && data.authorUsername ? data.authorUsername : 'member',
    authorAvatar: typeof data.authorAvatar === 'string' ? data.authorAvatar : undefined,
    postedByUid: typeof data.postedByUid === 'string' ? data.postedByUid : undefined,
    postedByName: typeof data.postedByName === 'string' ? data.postedByName : undefined,
    communityId: typeof data.communityId === 'string' ? data.communityId : undefined,
    communityName: typeof data.communityName === 'string' ? data.communityName : undefined,
    privacy: (data.privacy as PostPrivacy) || 'public',
    content: typeof data.content === 'string' ? data.content : '',
    imageUrl: data.imageUrl || media.find((m) => m.type === 'image')?.url || undefined,
    media,
    createdAt: formatRelativeTime(createdAtMs),
    createdAtMs,
    updatedAtMs: data.updatedAtMs || createdAtMs,
    likesCount: Math.max(0, data.likesCount ?? 0),
    commentsCount: Math.max(0, data.commentsCount ?? 0),
    sharesCount: Math.max(0, data.sharesCount ?? 0),
    viewsCount: Math.max(0, data.viewsCount ?? 0),
    isLiked: likedSet.has(id),
    isSaved: savedSet.has(id),
    isFollowingAuthor: followingSet.has(data.authorId),
    isFeatured: Boolean(data.isFeatured) || (data.likesCount ?? 0) >= 3,
    isPinned: Boolean(data.isPinned),
    pinnedAtMs: typeof data.pinnedAtMs === 'number' ? data.pinnedAtMs : null,
    comments: [],
  };
}

/**
 * Subscribes to real-time Firestore feed posts respecting privacy rules:
 * - Public posts
 * - Current user's own posts (public, followers, private)
 * - Followers-only posts from accounts current user follows
 */
export function subscribeFeedPosts(
  currentUid: string | null,
  followingIds: string[],
  onPosts: (posts: PostItem[]) => void,
  onPermissionWarning?: (msg: string) => void
): Unsubscribe {
  const publicMap = new Map<string, any>();
  const ownMap = new Map<string, any>();
  const followerBuckets = new Map<string, Map<string, any>>();
  const likedSet = new Set<string>();
  const savedSet = new Set<string>();
  const followingSet = new Set(followingIds);

  const emitMerged = () => {
    const merged = new Map<string, any>();
    publicMap.forEach((v, k) => merged.set(k, v));
    ownMap.forEach((v, k) => merged.set(k, v));
    followerBuckets.forEach((bucket) => {
      bucket.forEach((v, k) => merged.set(k, v));
    });

    const list = Array.from(merged.entries())
      .map(([id, data]) => mapPostDoc(id, data, followingSet, likedSet, savedSet))
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

    onPosts(list);
  };

  const unsubs: Unsubscribe[] = [];

  // 1. Public posts stream
  const qPublic = query(
    collection(db, POSTS_COLLECTION),
    where('privacy', '==', 'public'),
    limit(60)
  );
  unsubs.push(
    onSnapshot(
      qPublic,
      async (snap) => {
        publicMap.clear();
        snap.docs.forEach((d) => publicMap.set(d.id, d.data()));
        if (currentUid) {
          await Promise.all(
            snap.docs.map(async (d) => {
              try {
                const likeSnap = await getDoc(doc(db, POSTS_COLLECTION, d.id, 'likes', currentUid));
                if (likeSnap.exists()) likedSet.add(d.id);
                else likedSet.delete(d.id);
              } catch {
                // Ignore individual like check error
              }
            })
          );
        }
        emitMerged();
      },
      (err) => {
        console.warn('[Subscribe Public Posts Warning]:', err.message);
        if (err.code === 'permission-denied') {
          onPermissionWarning?.('Chưa cấp quyền đọc collection posts trong Firestore Rules.');
        }
      }
    )
  );

  if (currentUid) {
    // 2. Own posts stream (public + followers + private)
    const qOwn = query(
      collection(db, POSTS_COLLECTION),
      where('authorId', '==', currentUid),
      limit(60)
    );
    unsubs.push(
      onSnapshot(
        qOwn,
        async (snap) => {
          ownMap.clear();
          snap.docs.forEach((d) => ownMap.set(d.id, d.data()));
          await Promise.all(
            snap.docs.map(async (d) => {
              try {
                const likeSnap = await getDoc(doc(db, POSTS_COLLECTION, d.id, 'likes', currentUid));
                if (likeSnap.exists()) likedSet.add(d.id);
                else likedSet.delete(d.id);
              } catch {
                // Ignore
              }
            })
          );
          emitMerged();
        },
        (err) => console.warn('[Subscribe Own Posts Warning]:', err.message)
      )
    );

    // 3. Followers-only posts from followed authors (strict rule compliance per author)
    const uniqueFollowed = Array.from(new Set(followingIds)).filter((id) => id !== currentUid);
    for (const targetUid of uniqueFollowed.slice(0, 20)) {
      const qFollower = query(
        collection(db, POSTS_COLLECTION),
        where('authorId', '==', targetUid),
        where('privacy', '==', 'followers'),
        limit(25)
      );
      unsubs.push(
        onSnapshot(
          qFollower,
          async (snap) => {
            const bucket = new Map<string, any>();
            snap.docs.forEach((d) => bucket.set(d.id, d.data()));
            followerBuckets.set(targetUid, bucket);
            await Promise.all(
              snap.docs.map(async (d) => {
                try {
                  const likeSnap = await getDoc(
                    doc(db, POSTS_COLLECTION, d.id, 'likes', currentUid)
                  );
                  if (likeSnap.exists()) likedSet.add(d.id);
                  else likedSet.delete(d.id);
                } catch {
                  // Ignore
                }
              })
            );
            emitMerged();
          },
          (err) => console.warn(`[Subscribe Follower Posts ${targetUid}]:`, err.message)
        )
      );
    }

    // 4. User bookmarks stream
    unsubs.push(
      onSnapshot(
        collection(db, USERS_COLLECTION, currentUid, 'bookmarks'),
        (snap) => {
          savedSet.clear();
          snap.docs.forEach((d) => savedSet.add(d.id));
          emitMerged();
        },
        () => {}
      )
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

/**
 * Creates a real Firestore post with multi-media attachments and privacy level.
 */
export async function createFirestorePost(params: {
  author: UserProfile;
  content: string;
  privacy: PostPrivacy;
  media?: PostMediaItem[];
  communityId?: string;
  communityName?: string;
  targetAuthorId?: string;
}): Promise<string> {
  const { author, content, privacy, media = [], communityId, communityName, targetAuthorId } = params;
  const uid = await requireAuthUid();
  const cleanMedia = sanitizePostMediaList(media);
  const trimmedContent = content.trim().slice(0, 10000);

  if (!trimmedContent && cleanMedia.length === 0) {
    throw new Error('EMPTY_POST_CONTENT');
  }

  const normalizedPrivacy: PostPrivacy =
    privacy === 'followers' || privacy === 'private' ? privacy : 'public';

  if (targetAuthorId && targetAuthorId !== uid && auth.currentUser) {
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch('/api/posts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...getTwoFactorAuthHeaders(uid),
      },
      body: JSON.stringify({
        targetAuthorId,
        content: trimmedContent,
        privacy: normalizedPrivacy,
        media: cleanMedia,
        communityId: communityId || null,
        communityName: communityName || null,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !json.id) {
      throw new Error(json.message || `Không thể đăng bài lên trang doanh nghiệp (HTTP ${res.status}).`);
    }
    return json.id;
  }

  const authorName = (
    author.name ||
    auth.currentUser?.displayName ||
    auth.currentUser?.email?.split('@')[0] ||
    'Thành viên Tami Chat'
  )
    .trim()
    .slice(0, 100);
  const authorUsername = (
    author.username ||
    auth.currentUser?.email?.split('@')[0] ||
    uid.slice(0, 12)
  )
    .trim()
    .toLowerCase()
    .slice(0, 60);

  const nowMs = Date.now();
  const firstImage = cleanMedia.find((m) => m.type === 'image')?.url || null;

  try {
    const docRef = await addDoc(collection(db, POSTS_COLLECTION), {
      authorId: uid,
      authorName,
      authorUsername,
      authorAvatar: author.avatarUrl || auth.currentUser?.photoURL || null,
      communityId: communityId || null,
      communityName: communityName || null,
      privacy: normalizedPrivacy,
      content: trimmedContent,
      imageUrl: firstImage,
      media: cleanMedia,
      likesCount: 0,
      commentsCount: 0,
      sharesCount: 0,
      viewsCount: 0,
      isFeatured: false,
      isPinned: false,
      pinnedAtMs: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, POSTS_COLLECTION);
  }
}

export async function updateFirestorePost(
  postId: string,
  patch: {
    content: string;
    privacy: PostPrivacy;
    media?: PostMediaItem[];
    isPinned?: boolean;
    isFeatured?: boolean;
  }
): Promise<void> {
  const uid = await requireAuthUid();
  if (!uid) throw new Error('AUTH_REQUIRED');
  const trimmedContent = patch.content.trim().slice(0, 10000);
  const nowMs = Date.now();
  const updatePayload: Record<string, any> = {
    content: trimmedContent,
    privacy: patch.privacy,
    updatedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };
  if (patch.isPinned !== undefined) {
    updatePayload.isPinned = patch.isPinned;
    updatePayload.pinnedAtMs = patch.isPinned ? nowMs : null;
  }
  if (patch.isFeatured !== undefined) {
    updatePayload.isFeatured = patch.isFeatured;
  }
  if (patch.media !== undefined) {
    const cleanMedia = sanitizePostMediaList(patch.media);
    if (!trimmedContent && cleanMedia.length === 0) {
      throw new Error('EMPTY_POST_CONTENT');
    }
    updatePayload.media = cleanMedia;
    updatePayload.imageUrl = cleanMedia.find((m) => m.type === 'image')?.url || null;
  } else if (!trimmedContent) {
    throw new Error('EMPTY_POST_CONTENT');
  }
  try {
    await updateDoc(doc(db, POSTS_COLLECTION, postId), updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${POSTS_COLLECTION}/${postId}`);
  }
}

export async function setFirestorePostPinState(
  postId: string,
  isPinned: boolean
): Promise<void> {
  const uid = await requireAuthUid();
  if (!uid) throw new Error('AUTH_REQUIRED');
  const nowMs = Date.now();
  if (auth.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch('/api/posts', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...getTwoFactorAuthHeaders(uid),
        },
        body: JSON.stringify({
          postId,
          isPinned,
        }),
      });
      if (res.ok) return;
    } catch {
      // Fallback to direct Firestore update below
    }
  }
  await updateDoc(doc(db, POSTS_COLLECTION, postId), {
    isPinned,
    pinnedAtMs: isPinned ? nowMs : null,
    updatedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteFirestorePost(postId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, POSTS_COLLECTION, postId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${POSTS_COLLECTION}/${postId}`);
  }
}

export async function toggleFirestorePostLike(
  post: PostItem,
  actor: UserProfile
): Promise<boolean> {
  const uid = await requireAuthUid();
  const likeRef = doc(db, POSTS_COLLECTION, post.id, 'likes', uid);
  const postRef = doc(db, POSTS_COLLECTION, post.id);
  const snap = await getDoc(likeRef);

  if (snap.exists()) {
    await deleteDoc(likeRef);
    if (post.likesCount > 0) {
      await updateDoc(postRef, {
        likesCount: increment(-1),
        updatedAtMs: Date.now(),
      });
    }
    return false;
  } else {
    await setDoc(likeRef, {
      userId: uid,
      userName: actor.name || 'Thành viên Tami Chat',
      createdAtMs: Date.now(),
    });
    await updateDoc(postRef, {
      likesCount: increment(1),
      updatedAtMs: Date.now(),
    });

    if (post.authorId !== uid) {
      await createSocialNotification({
        recipientId: post.authorId,
        actor: { ...actor, id: uid },
        type: 'like',
        postId: post.id,
        titleVi: `${actor.name} đã thích bài viết của bạn`,
        titleEn: `${actor.name} liked your post`,
        bodyVi: post.content.slice(0, 120) || 'Bài viết có đính kèm đa phương tiện',
        bodyEn: post.content.slice(0, 120) || 'Media post',
        targetRoute: 'feed',
      });
    }
    return true;
  }
}

export async function toggleFirestoreBookmark(postId: string, _userId?: string): Promise<boolean> {
  const uid = await requireAuthUid();
  const refDoc = doc(db, USERS_COLLECTION, uid, 'bookmarks', postId);
  const snap = await getDoc(refDoc);
  if (snap.exists()) {
    await deleteDoc(refDoc);
    return false;
  }
  await setDoc(refDoc, { postId, createdAtMs: Date.now() });
  return true;
}

export async function incrementFirestorePostShare(postId: string): Promise<void> {
  try {
    await updateDoc(doc(db, POSTS_COLLECTION, postId), {
      sharesCount: increment(1),
      updatedAtMs: Date.now(),
    });
  } catch {
    // Non-fatal
  }
}

const recordedViewSessionKeys = new Set<string>();
const inFlightViewSessionKeys = new Set<string>();

export async function recordFirestorePostView(postId: string): Promise<boolean> {
  if (!postId || postId.startsWith('post-')) return false;
  const uid = auth.currentUser?.uid;
  if (!uid) return false;

  const sessionKey = `${uid}:${postId}`;
  if (recordedViewSessionKeys.has(sessionKey) || inFlightViewSessionKeys.has(sessionKey)) {
    return false;
  }

  inFlightViewSessionKeys.add(sessionKey);
  try {
    const viewRef = doc(db, POSTS_COLLECTION, postId, 'views', uid);
    const snap = await getDoc(viewRef);
    if (snap.exists()) {
      recordedViewSessionKeys.add(sessionKey);
      return false;
    }

    const nowMs = Date.now();
    await setDoc(viewRef, {
      viewerId: uid,
      createdAtMs: nowMs,
    });
    await updateDoc(doc(db, POSTS_COLLECTION, postId), {
      viewsCount: increment(1),
      updatedAtMs: nowMs,
    });
    recordedViewSessionKeys.add(sessionKey);
    return true;
  } catch {
    // Non-fatal: do not disrupt feed rendering if offline or rules not yet deployed
    return false;
  } finally {
    inFlightViewSessionKeys.delete(sessionKey);
  }
}

export function subscribePostComments(
  postId: string,
  onComments: (comments: PostComment[]) => void
): Unsubscribe {
  if (!postId || postId.startsWith('post-')) {
    return () => {};
  }
  const q = query(
    collection(db, POSTS_COLLECTION, postId, 'comments'),
    orderBy('createdAtMs', 'asc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: PostComment[] = snap.docs.map((d) => {
        const data = d.data();
        const createdAtMs = typeof data.createdAtMs === 'number' ? data.createdAtMs : Date.now();
        return {
          id: d.id,
          authorId: data.authorId,
          authorName: data.authorName || 'Thành viên',
          authorUsername: data.authorUsername || 'member',
          authorAvatar: data.authorAvatar || undefined,
          content: data.content || '',
          parentId: data.parentId || undefined,
          replyToName: data.replyToName || undefined,
          createdAt: formatRelativeTime(createdAtMs),
          createdAtMs,
        };
      });
      onComments(list);
    },
    (err) => console.warn('[Subscribe Comments Warning]:', err.message)
  );
}

export async function addFirestorePostComment(params: {
  post: PostItem;
  author: UserProfile;
  content: string;
  parentId?: string;
  replyToName?: string;
}): Promise<void> {
  const { post, author, content, parentId, replyToName } = params;
  const uid = await requireAuthUid();
  const nowMs = Date.now();
  await addDoc(collection(db, POSTS_COLLECTION, post.id, 'comments'), {
    authorId: uid,
    authorName: (author.name || 'Thành viên Tami Chat').trim().slice(0, 100),
    authorUsername: (author.username || 'member').trim().slice(0, 60),
    authorAvatar: author.avatarUrl || null,
    content: content.trim().slice(0, 2000),
    parentId: parentId || null,
    replyToName: replyToName || null,
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
  });

  await updateDoc(doc(db, POSTS_COLLECTION, post.id), {
    commentsCount: increment(1),
    updatedAtMs: nowMs,
  });

  if (post.authorId !== uid) {
    await createSocialNotification({
      recipientId: post.authorId,
      actor: { ...author, id: uid },
      type: parentId ? 'reply' : 'comment',
      postId: post.id,
      titleVi: parentId
        ? `${author.name} đã trả lời bình luận trên bài viết của bạn`
        : `${author.name} đã bình luận bài viết của bạn`,
      titleEn: parentId
        ? `${author.name} replied to a comment on your post`
        : `${author.name} commented on your post`,
      bodyVi: content.trim().slice(0, 140),
      bodyEn: content.trim().slice(0, 140),
      targetRoute: 'feed',
    });
  }
}

export async function deleteFirestorePostComment(post: PostItem, commentId: string): Promise<void> {
  await deleteDoc(doc(db, POSTS_COLLECTION, post.id, 'comments', commentId));
  if (post.commentsCount > 0) {
    await updateDoc(doc(db, POSTS_COLLECTION, post.id), {
      commentsCount: increment(-1),
      updatedAtMs: Date.now(),
    });
  }
}

/**
 * Follow / Unfollow system (`follows/{followerId}_{followingId}`)
 */
export async function followUser(actor: UserProfile, targetUid: string): Promise<void> {
  const uid = await requireAuthUid();
  if (!targetUid || uid === targetUid) return;
  const followId = `${uid}_${targetUid}`;
  await setDoc(doc(db, FOLLOWS_COLLECTION, followId), {
    followerId: uid,
    followingId: targetUid,
    createdAtMs: Date.now(),
    createdAt: serverTimestamp(),
  });

  await createSocialNotification({
    recipientId: targetUid,
    actor: { ...actor, id: uid },
    type: 'follow',
    titleVi: `${actor.name} đã bắt đầu theo dõi bạn`,
    titleEn: `${actor.name} started following you`,
    bodyVi: `@${actor.username} hiện đã kết nối với trang cá nhân của bạn trên Tami Chat.`,
    bodyEn: `@${actor.username} is now following your profile on Tami Chat.`,
    targetRoute: 'profile',
  });
}

export async function unfollowUser(_followerId: string, targetUid: string): Promise<void> {
  const uid = await requireAuthUid();
  if (!targetUid || uid === targetUid) return;
  const followId = `${uid}_${targetUid}`;
  await deleteDoc(doc(db, FOLLOWS_COLLECTION, followId));
}

export function subscribeFollowingIds(
  followerId: string,
  onChange: (followingIds: string[]) => void
): Unsubscribe {
  const q = query(collection(db, FOLLOWS_COLLECTION), where('followerId', '==', followerId));
  return onSnapshot(
    q,
    (snap) => {
      const ids = snap.docs
        .map((d) => d.data().followingId as string)
        .filter(Boolean);
      onChange(ids);
    },
    (err) => console.warn('[Subscribe Following Warning]:', err.message)
  );
}

export function subscribeUserFollowLists(
  targetUid: string,
  onUpdate: (data: {
    followerIds: string[];
    followingIds: string[];
    followers: UserProfile[];
    following: UserProfile[];
  }) => void
): Unsubscribe {
  let followerIds: string[] = [];
  let followingIds: string[] = [];

  const hydrateAndEmit = async () => {
    const hydrate = async (ids: string[]) => {
      const results = await Promise.all(
        ids.slice(0, 40).map(async (uid) => {
          try {
            return await getUserProfile(uid);
          } catch {
            return null;
          }
        })
      );
      return results.filter((u): u is UserProfile => Boolean(u));
    };

    const [followers, following] = await Promise.all([
      hydrate(followerIds),
      hydrate(followingIds),
    ]);
    onUpdate({ followerIds, followingIds, followers, following });
  };

  const unsubFollowers = onSnapshot(
    query(collection(db, FOLLOWS_COLLECTION), where('followingId', '==', targetUid)),
    (snap) => {
      followerIds = snap.docs.map((d) => d.data().followerId as string).filter(Boolean);
      void hydrateAndEmit();
    },
    () => {}
  );

  const unsubFollowing = onSnapshot(
    query(collection(db, FOLLOWS_COLLECTION), where('followerId', '==', targetUid)),
    (snap) => {
      followingIds = snap.docs.map((d) => d.data().followingId as string).filter(Boolean);
      void hydrateAndEmit();
    },
    () => {}
  );

  return () => {
    unsubFollowers();
    unsubFollowing();
  };
}

export async function fetchUserVisiblePosts(
  targetUid: string,
  viewerUid: string | null,
  viewerFollowsTarget: boolean
): Promise<PostItem[]> {
  const docsMap = new Map<string, any>();

  try {
    const qPub = query(
      collection(db, POSTS_COLLECTION),
      where('authorId', '==', targetUid),
      where('privacy', '==', 'public'),
      limit(40)
    );
    const pubSnap = await getDocs(qPub);
    pubSnap.docs.forEach((d) => docsMap.set(d.id, d.data()));

    if (viewerUid && viewerUid === targetUid) {
      const qAllOwn = query(
        collection(db, POSTS_COLLECTION),
        where('authorId', '==', targetUid),
        limit(50)
      );
      const ownSnap = await getDocs(qAllOwn);
      ownSnap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else if (viewerUid && viewerFollowsTarget) {
      const qFol = query(
        collection(db, POSTS_COLLECTION),
        where('authorId', '==', targetUid),
        where('privacy', '==', 'followers'),
        limit(40)
      );
      const folSnap = await getDocs(qFol);
      folSnap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    }
  } catch (err) {
    console.warn('[Fetch User Visible Posts Warning]:', err);
  }

  const followingSet = new Set<string>(viewerFollowsTarget ? [targetUid] : []);
  const likedSet = new Set<string>();
  const savedSet = new Set<string>();

  if (viewerUid) {
    await Promise.all(
      Array.from(docsMap.keys()).map(async (pid) => {
        try {
          const [likeSnap, bmSnap] = await Promise.all([
            getDoc(doc(db, POSTS_COLLECTION, pid, 'likes', viewerUid)),
            getDoc(doc(db, USERS_COLLECTION, viewerUid, 'bookmarks', pid)),
          ]);
          if (likeSnap.exists()) likedSet.add(pid);
          if (bmSnap.exists()) savedSet.add(pid);
        } catch {
          // Ignore
        }
      })
    );
  }

  return Array.from(docsMap.entries())
    .map(([id, data]) => mapPostDoc(id, data, followingSet, likedSet, savedSet))
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

/**
 * Real-time social notifications
 */
async function createSocialNotification(params: {
  recipientId: string;
  actor: UserProfile;
  type: 'like' | 'comment' | 'reply' | 'follow';
  postId?: string;
  titleVi: string;
  titleEn: string;
  bodyVi: string;
  bodyEn: string;
  targetRoute: NotificationItem['targetRoute'];
}): Promise<void> {
  const actorUid = auth.currentUser?.uid || params.actor.id;
  if (!params.recipientId || params.recipientId === actorUid) return;
  try {
    await addDoc(collection(db, NOTIFICATIONS_COLLECTION), {
      recipientId: params.recipientId,
      actorId: actorUid,
      actorName: params.actor.name,
      actorAvatar: params.actor.avatarUrl || null,
      type: params.type,
      postId: params.postId || null,
      titleVi: params.titleVi,
      titleEn: params.titleEn,
      bodyVi: params.bodyVi,
      bodyEn: params.bodyEn,
      isRead: false,
      targetRoute: params.targetRoute,
      createdAtMs: Date.now(),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('[Create Notification Warning]:', err);
  }
}

export function subscribeUserNotifications(
  userId: string,
  onNotifications: (items: NotificationItem[]) => void
): Unsubscribe {
  const q = query(
    collection(db, NOTIFICATIONS_COLLECTION),
    where('recipientId', '==', userId),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: NotificationItem[] = snap.docs
        .map((d) => {
          const data = d.data();
          const createdAtMs = typeof data.createdAtMs === 'number' ? data.createdAtMs : Date.now();
          return {
            id: d.id,
            type: data.type || 'system',
            recipientId: data.recipientId,
            actorId: data.actorId,
            actorName: data.actorName || 'Tami Chat',
            actorAvatar: data.actorAvatar || undefined,
            postId: data.postId || undefined,
            titleVi: data.titleVi || '',
            titleEn: data.titleEn || '',
            bodyVi: data.bodyVi || '',
            bodyEn: data.bodyEn || '',
            createdAt: formatRelativeTime(createdAtMs),
            createdAtMs,
            isRead: Boolean(data.isRead),
            targetRoute: data.targetRoute || 'feed',
          } as NotificationItem;
        })
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

      onNotifications(list);
    },
    (err) => console.warn('[Subscribe Notifications Warning]:', err.message)
  );
}

export async function markFirestoreNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, NOTIFICATIONS_COLLECTION, notificationId), { isRead: true });
  } catch {
    // Non-fatal
  }
}

export async function markAllFirestoreNotificationsRead(userId: string): Promise<void> {
  try {
    const q = query(
      collection(db, NOTIFICATIONS_COLLECTION),
      where('recipientId', '==', userId),
      where('isRead', '==', false)
    );
    const snap = await getDocs(q);
    await Promise.all(snap.docs.map((d) => updateDoc(d.ref, { isRead: true })));
  } catch {
    // Non-fatal
  }
}
