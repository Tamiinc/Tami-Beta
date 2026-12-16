import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Calendar,
  Image as ImageIcon,
  Layers,
  MessageSquareText,
  PenSquare,
  Search,
  UserX,
} from 'lucide-react';
import { motion } from 'motion/react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { Avatar } from '@/src/components/ui/Avatar';
import { Modal } from '@/src/components/ui/Modal';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { PostCard } from '@/src/components/feed/PostCard';
import { ImageCropModal } from '@/src/components/media/ImageCropModal';
import { AccountVerificationSection } from '@/src/components/settings/AccountVerificationSection';
import { ProfileStickyHeader } from '@/src/components/profile/ProfileStickyHeader';
import { ProfileHeaderHero } from '@/src/components/profile/ProfileHeaderHero';
import { ProfileActionButtons } from '@/src/components/profile/ProfileActionButtons';
import { ProfileFeaturedSection } from '@/src/components/profile/ProfileFeaturedSection';
import { ProfileLinksSection } from '@/src/components/profile/ProfileLinksSection';
import { ProfileComposerModal } from '@/src/components/profile/ProfileComposerModal';
import { JournalComposerModal } from '@/src/components/profile/JournalComposerModal';
import { JournalFeedSection } from '@/src/components/profile/JournalFeedSection';
import { JournalDetailModal } from '@/src/components/profile/JournalDetailModal';
import { ProfileMediaTab } from '@/src/components/profile/ProfileMediaTab';
import { ProfileEventsTab } from '@/src/components/profile/ProfileEventsTab';
import { ProfileEditModal } from '@/src/components/profile/ProfileEditModal';
import { ProfileShareModal } from '@/src/components/profile/ProfileShareModal';
import { ProfileProtectedMediaModal } from '@/src/components/profile/ProfileProtectedMediaModal';
import { TAMI_ICON_STROKE, VerifiedGradientBadge } from '@/src/components/ui/TamiIcons';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';
import { auth } from '@/src/lib/firebase/config';
import { getUserProfile } from '@/src/lib/firebase/authService';
import {
  fetchUserVisiblePosts,
  subscribeUserFollowLists,
} from '@/src/lib/firebase/socialService';
import {
  deleteJournalEntry,
  fetchProfileJournals,
  updateJournalEntry,
} from '@/src/lib/firebase/journalService';
import { fetchProfileEvents } from '@/src/lib/firebase/eventService';
import { deleteStorageObjectByPath } from '@/src/lib/firebase/storageService';
import { uploadImageToCloudinary } from '@/src/lib/firebase/mediaService';
import {
  subscribeUserPresence,
  type UserPresenceState,
} from '@/src/lib/firebase/presenceService';
import type {
  JournalItem,
  PostItem,
  ProfileEventItem,
  UserProfile,
} from '@/src/types/tami';

type ProfileTab = 'all' | 'photos' | 'events';
const PROFILE_TABS: ProfileTab[] = ['all', 'photos', 'events'];

export function ProfilePage() {
  const {
    currentUser,
    viewedProfileId,
    openUserProfile,
    followingIds,
    toggleFollowUser,
    startDirectConversation,
    startCall,
    isAuthenticated,
    logoutSession,
    updateProfile,
    verifiedUsersMap,
    isUserBlocked,
    blockedByUserIds,
    blockUserAccount,
    unblockUserAccount,
    contactAliases,
    resolveDisplayName,
    setAliasForContact,
    removeAliasForContact,
    posts,
    togglePinPost,
    navigate,
    pushToast,
  } = useAppState();
  const { language, dict } = useLanguage();

  const isOtherProfile = Boolean(viewedProfileId && viewedProfileId !== currentUser.id);
  const targetUid = isOtherProfile && viewedProfileId ? viewedProfileId : currentUser.id;
  const isFollowingViewed = isOtherProfile && followingIds.includes(targetUid);
  const isBlockedViewed = isOtherProfile && isUserBlocked(targetUid);
  const isBlockedByTarget = isOtherProfile && blockedByUserIds.includes(targetUid);

  const [profilePresence, setProfilePresence] = useState<UserPresenceState>({
    isOnline: !isOtherProfile,
    inCall: false,
    status: !isOtherProfile ? 'online' : 'unknown',
    lastSeen: null,
    showLastSeen: true,
    presencePrivacy: 'everyone',
  });

  useEffect(() => {
    if (!targetUid || isBlockedByTarget) {
      setProfilePresence({
        isOnline: false,
        inCall: false,
        status: 'unknown',
        lastSeen: null,
        showLastSeen: false,
        presencePrivacy: 'nobody',
      });
      return;
    }
    const unsub = subscribeUserPresence(
      targetUid,
      (pres) => {
        setProfilePresence(pres);
      },
      {
        currentUid: currentUser.id,
        isBlocked: isBlockedViewed,
        isFollower: isFollowingViewed,
      }
    );
    return () => unsub();
  }, [targetUid, currentUser.id, isBlockedViewed, isFollowingViewed, isBlockedByTarget]);

  const [viewedUser, setViewedUser] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [otherPosts, setOtherPosts] = useState<PostItem[]>([]);
  const [journals, setJournals] = useState<JournalItem[]>([]);
  const [loadingJournals, setLoadingJournals] = useState(false);
  const [showArchivedJournals, setShowArchivedJournals] = useState(false);
  const [events, setEvents] = useState<ProfileEventItem[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);

  const [followLists, setFollowLists] = useState<{
    followerIds: string[];
    followingIds: string[];
    followers: UserProfile[];
    following: UserProfile[];
  }>({ followerIds: [], followingIds: [], followers: [], following: [] });

  const [tab, setTab] = useState<ProfileTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [optionsTriggerSignal, setOptionsTriggerSignal] = useState(0);

  // Modals
  const [editModalState, setEditModalState] = useState<{
    open: boolean;
    section: 'info' | 'links' | 'business';
  }>({ open: false, section: 'info' });
  const [postComposerOpen, setPostComposerOpen] = useState(false);
  const [journalComposerOpen, setJournalComposerOpen] = useState(false);
  const [editingJournal, setEditingJournal] = useState<JournalItem | null>(null);
  const [detailJournal, setDetailJournal] = useState<JournalItem | null>(null);
  const [createEventSignal, setCreateEventSignal] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [savedPostsOpen, setSavedPostsOpen] = useState(false);
  const [cropMode, setCropMode] = useState<'avatar' | 'cover' | 'background' | null>(null);
  const [mediaViewerMode, setMediaViewerMode] = useState<'avatar' | 'cover' | null>(null);
  const [followModalMode, setFollowModalMode] = useState<'followers' | 'following' | null>(null);
  const [aliasEditOpen, setAliasEditOpen] = useState(false);
  const [isCallingProfile, setIsCallingProfile] = useState(false);
  const [aliasDraft, setAliasDraft] = useState('');

  // Touch horizontal swipe across strictly 3 profile tabs
  const swipeTouchStartRef = useRef<{ x: number; y: number } | null>(null);

  const profileObj = isOtherProfile ? viewedUser || currentUser : currentUser;
  const isOwner = !isOtherProfile;
  const matchedAdminEntry = isAuthenticated
    ? profileObj.businessAdmins?.find((a) => a.uid === currentUser.id)
    : undefined;
  const isBusinessAdmin = Boolean(
    isAuthenticated &&
      isOtherProfile &&
      (matchedAdminEntry ||
        (Array.isArray(profileObj.businessAdminUids) &&
          profileObj.businessAdminUids.includes(currentUser.id)))
  );
  const canPublishToProfile = isAuthenticated && (isOwner || isBusinessAdmin);

  // Load viewed user profile
  useEffect(() => {
    setTab('all');
    setSearchQuery('');
    setShowArchivedJournals(false);
    setAliasEditOpen(false);
    setMediaViewerMode(null);
    if (!isOtherProfile || !viewedProfileId) {
      setViewedUser(null);
      return;
    }
    if (isBlockedByTarget) {
      setViewedUser(null);
      setLoadingProfile(false);
      return;
    }

    let cancelled = false;
    setLoadingProfile(true);
    getUserProfile(viewedProfileId)
      .then((profile) => {
        if (!cancelled) setViewedUser(profile);
      })
      .catch(() => {
        if (!cancelled) setViewedUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingProfile(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOtherProfile, viewedProfileId, isBlockedByTarget]);

  // Real-time followers & following counts + user lists
  useEffect(() => {
    if (!targetUid || isBlockedByTarget || targetUid.startsWith('user-')) return;
    return subscribeUserFollowLists(targetUid, setFollowLists);
  }, [targetUid, isBlockedByTarget]);

  // Fetch posts for viewed profile (including business page sync when global posts update)
  const loadViewedPosts = useCallback(async () => {
    if (!isOtherProfile || !viewedProfileId || isBlockedByTarget) return;
    try {
      const list = await fetchUserVisiblePosts(
        viewedProfileId,
        isAuthenticated ? currentUser.id : null,
        isFollowingViewed || isBusinessAdmin
      );
      setOtherPosts(list);
    } catch {
      // Ignore transient query errors
    }
  }, [
    isOtherProfile,
    viewedProfileId,
    isBlockedByTarget,
    isAuthenticated,
    currentUser.id,
    isFollowingViewed,
    isBusinessAdmin,
  ]);

  useEffect(() => {
    void loadViewedPosts();
  }, [loadViewedPosts, posts.length]);

  // Fetch real Journals from backend API (/api/journals)
  const loadJournals = useCallback(async () => {
    if (!targetUid || isBlockedByTarget || targetUid.startsWith('user-')) {
      setJournals([]);
      return;
    }
    setLoadingJournals(true);
    try {
      const list = await fetchProfileJournals(targetUid, {
        includeArchived: canPublishToProfile && showArchivedJournals,
      });
      setJournals(list);
    } catch {
      // Ignore transient errors
    } finally {
      setLoadingJournals(false);
    }
  }, [targetUid, isBlockedByTarget, canPublishToProfile, showArchivedJournals]);

  useEffect(() => {
    void loadJournals();
  }, [loadJournals]);

  // Fetch real Events from backend API (/api/events)
  const loadEvents = useCallback(async () => {
    if (!targetUid || isBlockedByTarget || targetUid.startsWith('user-')) {
      setEvents([]);
      return;
    }
    setLoadingEvents(true);
    try {
      const list = await fetchProfileEvents(targetUid);
      setEvents(list);
    } catch {
      // Ignore transient errors
    } finally {
      setLoadingEvents(false);
    }
  }, [targetUid, isBlockedByTarget]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const rawProfilePosts = useMemo(() => {
    const base = isOtherProfile
      ? otherPosts
      : posts.filter((p) => p.authorId === currentUser.id);
    // Keep pinned post prioritized at top cleanly
    return [...base].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return (b.createdAtMs || 0) - (a.createdAtMs || 0);
    });
  }, [isOtherProfile, otherPosts, posts, currentUser.id]);

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const filteredPosts = useMemo(() => {
    if (!normalizedSearch) return rawProfilePosts;
    return rawProfilePosts.filter(
      (p) =>
        (p.content || '').toLowerCase().includes(normalizedSearch) ||
        (p.communityName || '').toLowerCase().includes(normalizedSearch)
    );
  }, [rawProfilePosts, normalizedSearch]);

  const filteredJournals = useMemo(() => {
    if (!normalizedSearch) return journals;
    return journals.filter((j) =>
      (j.content || '').toLowerCase().includes(normalizedSearch)
    );
  }, [journals, normalizedSearch]);

  const filteredEvents = useMemo(() => {
    if (!normalizedSearch) return events;
    return events.filter(
      (ev) =>
        ev.title.toLowerCase().includes(normalizedSearch) ||
        ev.description.toLowerCase().includes(normalizedSearch) ||
        (ev.location || '').toLowerCase().includes(normalizedSearch)
    );
  }, [events, normalizedSearch]);

  const savedPosts = useMemo(() => posts.filter((p) => p.isSaved), [posts]);

  const knownConnections = useMemo(() => {
    const map = new Map<string, UserProfile>();
    [...followLists.followers, ...followLists.following].forEach((u) => {
      if (u.id && u.id !== currentUser.id) map.set(u.id, u);
    });
    return Array.from(map.values());
  }, [followLists.followers, followLists.following, currentUser.id]);

  const handleSaveCroppedImage = async (blob: Blob, onProgress: (pct: number) => void) => {
    await auth.authStateReady();
    const uid = auth.currentUser?.uid;
    if (!isAuthenticated || !uid) {
      throw new Error('Vui lòng đăng nhập tài khoản thật để tải ảnh lên.');
    }
    const mode = cropMode;
    if (!mode) return;
    if (blob.size > 20 * 1024 * 1024) {
      throw new Error('Ảnh vượt quá giới hạn 20 MB.');
    }
    const oldStoragePath =
      mode === 'avatar'
        ? currentUser.avatarStoragePath
        : mode === 'cover'
          ? currentUser.coverStoragePath
          : currentUser.customBackgroundStoragePath;
    const targetType = mode === 'avatar' ? 'avatar' : mode === 'cover' ? 'cover' : 'wallpaper';
    const fileName = `${mode}-${Date.now()}.jpg`;
    const res = await uploadImageToCloudinary({
      file: blob,
      fileName,
      targetType,
      onProgress,
    });
    if (mode === 'avatar') {
      await updateProfile({ avatarUrl: res.secure_url, avatarStoragePath: res.storagePath });
      pushToast('Cập nhật ảnh đại diện thành công.', 'success');
    } else if (mode === 'cover') {
      await updateProfile({ coverUrl: res.secure_url, coverStoragePath: res.storagePath });
      pushToast('Cập nhật ảnh bìa thành công.', 'success');
    } else if (mode === 'background') {
      await updateProfile({ customBackgroundUrl: res.secure_url, customBackgroundStoragePath: res.storagePath });
      pushToast('Cập nhật ảnh nền riêng thành công.', 'success');
    }
    if (oldStoragePath && oldStoragePath !== res.storagePath) {
      await deleteStorageObjectByPath(oldStoragePath);
    }
  };

  const handleRemoveProfileImage = async (mode: 'avatar' | 'cover' | 'background') => {
    if (!isOwner || !isAuthenticated) return;
    const oldPath =
      mode === 'avatar'
        ? currentUser.avatarStoragePath
        : mode === 'cover'
          ? currentUser.coverStoragePath
          : currentUser.customBackgroundStoragePath;
    if (mode === 'avatar') {
      await updateProfile({ avatarUrl: '', avatarStoragePath: '' });
      pushToast('Đã gỡ ảnh đại diện.', 'info');
    } else if (mode === 'cover') {
      await updateProfile({ coverUrl: '', coverStoragePath: '' });
      pushToast('Đã gỡ ảnh bìa.', 'info');
    } else if (mode === 'background') {
      await updateProfile({ customBackgroundUrl: '', customBackgroundStoragePath: '' });
      pushToast('Đã gỡ ảnh nền riêng.', 'info');
    }
    if (oldPath) {
      await deleteStorageObjectByPath(oldPath);
    }
  };

  const handleJournalSaved = (saved: JournalItem, isEdit: boolean) => {
    if (isEdit) {
      setJournals((prev) => prev.map((j) => (j.id === saved.id ? saved : j)));
    } else {
      setJournals((prev) => [saved, ...prev]);
    }
    if (detailJournal?.id === saved.id) {
      setDetailJournal(saved);
    }
  };

  const handleToggleJournalFeature = async (journal: JournalItem) => {
    try {
      const updated = await updateJournalEntry({
        journalId: journal.id,
        isFeatured: !journal.is_featured,
      });
      setJournals((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
      if (detailJournal?.id === updated.id) setDetailJournal(updated);
      pushToast(
        updated.is_featured ? 'Đã đánh dấu nhật ký nổi bật.' : 'Đã bỏ nổi bật nhật ký.',
        'info'
      );
    } catch (err: any) {
      pushToast(err?.message || 'Không thể cập nhật nhật ký.', 'error');
    }
  };

  const handleToggleJournalArchive = async (journal: JournalItem) => {
    try {
      const nextStatus = journal.status === 'archived' ? 'active' : 'archived';
      const updated = await updateJournalEntry({
        journalId: journal.id,
        status: nextStatus,
      });
      setJournals((prev) => {
        if (!showArchivedJournals && updated.status === 'archived') {
          return prev.filter((j) => j.id !== updated.id);
        }
        return prev.map((j) => (j.id === updated.id ? updated : j));
      });
      if (detailJournal?.id === updated.id) setDetailJournal(updated);
      pushToast(
        updated.status === 'archived' ? 'Đã lưu trữ nhật ký.' : 'Đã khôi phục hiển thị nhật ký.',
        'info'
      );
    } catch (err: any) {
      pushToast(err?.message || 'Không thể cập nhật trạng thái lưu trữ.', 'error');
    }
  };

  const handleDeleteJournal = async (journal: JournalItem) => {
    try {
      await deleteJournalEntry(journal.id);
      setJournals((prev) => prev.filter((j) => j.id !== journal.id));
      if (detailJournal?.id === journal.id) setDetailJournal(null);
      pushToast('Đã xóa nhật ký.', 'info');
    } catch (err: any) {
      pushToast(err?.message || 'Không thể xóa nhật ký.', 'error');
    }
  };

  const handleTabTouchStart = (e: React.TouchEvent) => {
    const touch = e.targetTouches?.[0];
    if (!touch) return;
    swipeTouchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTabTouchEnd = (e: React.TouchEvent) => {
    const start = swipeTouchStartRef.current;
    swipeTouchStartRef.current = null;
    if (!start) return;
    const touch = e.changedTouches?.[0];
    if (!touch) return;
    const dx = start.x - touch.clientX;
    const dy = start.y - touch.clientY;
    if (Math.abs(dx) < 58 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    const idx = PROFILE_TABS.indexOf(tab);
    if (dx > 0 && idx < PROFILE_TABS.length - 1) {
      setTab(PROFILE_TABS[idx + 1]);
    } else if (dx < 0 && idx > 0) {
      setTab(PROFILE_TABS[idx - 1]);
    }
  };

  if (isOtherProfile && loadingProfile) {
    return (
      <div className="max-w-4xl mx-auto py-20 flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 rounded-full border-2 border-[#22C55E] border-t-transparent animate-spin" />
        <p className="text-xs text-[var(--tami-text-muted)]">Đang tải hồ sơ...</p>
      </div>
    );
  }

  if (isOtherProfile && (isBlockedByTarget || !viewedUser)) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        className="max-w-2xl mx-auto py-8 sm:py-12 space-y-5 px-2"
      >
        <button
          type="button"
          onClick={() => navigate('chat')}
          className="min-h-[38px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 hover:bg-[var(--tami-glass)] transition-colors"
        >
          <ArrowLeft strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
          <span>{dict.common.backToHome}</span>
        </button>

        <GlassCard className="p-8 sm:p-12 text-center flex flex-col items-center justify-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-[var(--tami-glass-subtle)] flex items-center justify-center text-[var(--tami-text-muted)] border border-[var(--tami-glass-border)]">
            <UserX strokeWidth={TAMI_ICON_STROKE} className="w-8 h-8" />
          </div>
          <div className="space-y-1.5 max-w-md">
            <h2 className="text-xl font-bold text-[var(--tami-text-primary)]">
              Không tìm thấy tài khoản
            </h2>
            <p className="text-sm text-[var(--tami-text-secondary)] leading-relaxed">
              Liên kết bạn đang truy cập có thể đã bị hỏng hoặc tài khoản này không còn khả dụng trên hệ thống Tami Chat.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('chat')}
            className="min-h-[40px] px-5 rounded-xl tami-gradient text-white text-xs font-bold shadow-md hover:brightness-110 active:scale-95 transition-all"
          >
            Về Tin nhắn
          </button>
        </GlassCard>
      </motion.div>
    );
  }

  const displayProfileName = isOtherProfile
    ? resolveDisplayName(profileObj.id, profileObj.name)
    : profileObj.name;

  const profileVerInfo =
    profileObj.verificationStatus === 'verified'
      ? {
          verificationStatus: 'verified' as const,
          verificationType: profileObj.verificationType || 'personal',
          businessLegalName: profileObj.businessLegalName,
        }
      : verifiedUsersMap[profileObj.id];

  const followersDisplayCount =
    followLists.followerIds.length > 0 ? followLists.followerIds.length : profileObj.followersCount;
  const followingDisplayCount =
    followLists.followingIds.length > 0
      ? followLists.followingIds.length
      : profileObj.followingCount;

  const activeFollowUsers =
    followModalMode === 'followers' ? followLists.followers : followLists.following;

  const pinnedPost = rawProfilePosts.find((p) => p.isPinned) || null;
  const featuredJournal =
    journals.find(
      (j) =>
        j.status !== 'archived' &&
        (j.id === profileObj.featuredJournalId || j.is_featured)
    ) || null;
  const featuredEvent =
    events.find(
      (ev) =>
        ev.status !== 'cancelled' &&
        (ev.id === profileObj.featuredEventId || ev.isFeatured)
    ) || null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-4xl mx-auto space-y-5 pb-32 sm:pb-36"
    >
      {/* Compact Sticky Header on Scroll (slides below TamiStatusBar cleanly) */}
      <ProfileStickyHeader
        profile={profileObj}
        displayName={displayProfileName}
        verification={profileVerInfo}
        isOnline={profilePresence.status === 'online'}
        showBackButton={isOtherProfile}
        onBack={() => navigate('chat')}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onShare={() => setShareOpen(true)}
        onOpenOptions={() => setOptionsTriggerSignal((s) => s + 1)}
      />

      {/* Top Navigation Return Button */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => navigate(isOtherProfile ? 'chat' : 'settings')}
          className="min-h-[36px] px-3.5 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 hover:bg-[var(--tami-glass)] transition-colors"
        >
          <ArrowLeft strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
          <span>{isOtherProfile ? dict.common.backToHome : dict.common.backToSettings}</span>
        </button>

        {isOtherProfile && isAuthenticated && (
          <button
            type="button"
            onClick={() => openUserProfile(currentUser.id)}
            className="min-h-[34px] px-3 rounded-full tami-glass-subtle text-[11px] font-bold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)]"
          >
            Hồ sơ của tôi
          </button>
        )}
      </div>

      {/* Main Profile Header Hero (Cover, Overlapping Avatar, Name, Badge, Actions, Bio, Stats) */}
      <ProfileHeaderHero
        profile={profileObj}
        displayName={displayProfileName}
        aliasValue={contactAliases[profileObj.id]?.alias}
        verification={profileVerInfo}
        presence={profilePresence}
        language={language}
        isOwner={isOwner}
        isOtherProfile={isOtherProfile}
        isAuthenticated={isAuthenticated}
        postsCount={rawProfilePosts.length}
        journalsCount={journals.filter((j) => j.status !== 'archived').length}
        followersCount={followersDisplayCount}
        followingCount={followingDisplayCount}
        onEditAvatar={() => setCropMode('avatar')}
        onEditCover={() => setCropMode('cover')}
        onEditBackground={() => setCropMode('background')}
        onViewAvatar={() => {
          if (profileObj.avatarUrl) setMediaViewerMode('avatar');
        }}
        onViewCover={() => {
          if (profileObj.coverUrl) setMediaViewerMode('cover');
        }}
        onOpenFollowers={() => setFollowModalMode('followers')}
        onOpenFollowing={() => setFollowModalMode('following')}
        aliasEditOpen={aliasEditOpen}
        aliasDraft={aliasDraft}
        onAliasDraftChange={setAliasDraft}
        onSaveAlias={async () => {
          await setAliasForContact(profileObj.id, aliasDraft);
          setAliasEditOpen(false);
        }}
        onRemoveAlias={async () => {
          await removeAliasForContact(profileObj.id);
          setAliasDraft('');
          setAliasEditOpen(false);
        }}
        actionSlot={
          <ProfileActionButtons
            profile={profileObj}
            isOwner={isOwner}
            isBusinessAdmin={isBusinessAdmin}
            adminRole={matchedAdminEntry?.role || (isOwner ? 'owner' : null)}
            isAuthenticated={isAuthenticated}
            isFollowing={isFollowingViewed}
            isBlocked={isBlockedViewed}
            onCreatePost={() => setPostComposerOpen(true)}
            onCreateJournal={() => {
              setEditingJournal(null);
              setJournalComposerOpen(true);
            }}
            onCreateEvent={() => {
              setTab('events');
              setCreateEventSignal((s) => s + 1);
            }}
            onEditProfile={() => setEditModalState({ open: true, section: 'info' })}
            onOpenVerification={() => setVerificationOpen(true)}
            onOpenBusinessSettings={() => setEditModalState({ open: true, section: 'business' })}
            onOpenSavedPosts={isOwner ? () => setSavedPostsOpen(true) : undefined}
            onRemoveAvatar={() => void handleRemoveProfileImage('avatar')}
            onRemoveCover={() => void handleRemoveProfileImage('cover')}
            onNavigateSettings={() => navigate('settings')}
            onNavigateLogin={() => navigate('login')}
            onLogout={logoutSession}
            onToggleFollow={() => void toggleFollowUser(profileObj.id)}
            onMessage={async () => {
              if (!isAuthenticated) {
                pushToast('Vui lòng đăng nhập để nhắn tin.', 'warning');
                navigate('login');
                return;
              }
              try {
                await startDirectConversation(profileObj);
              } catch (err: any) {
                pushToast(
                  err?.message || 'Không thể mở cuộc trò chuyện với người dùng này.',
                  'error'
                );
              }
            }}
            onVoiceCall={async () => {
              if (isCallingProfile) return;
              setIsCallingProfile(true);
              try {
                await startCall(
                  profileObj.id,
                  displayProfileName,
                  false,
                  undefined,
                  profileObj.avatarUrl
                );
              } finally {
                window.setTimeout(() => setIsCallingProfile(false), 500);
              }
            }}
            onVideoCall={async () => {
              if (isCallingProfile) return;
              setIsCallingProfile(true);
              try {
                await startCall(
                  profileObj.id,
                  displayProfileName,
                  true,
                  undefined,
                  profileObj.avatarUrl
                );
              } finally {
                window.setTimeout(() => setIsCallingProfile(false), 500);
              }
            }}
            onShare={() => setShareOpen(true)}
            onCopyLink={async () => {
              const link = `${window.location.origin}/#/profile?uid=${encodeURIComponent(profileObj.id)}`;
              if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(link).catch(() => {});
              }
              pushToast('Đã sao chép liên kết hồ sơ.', 'success');
            }}
            onEditAlias={() => {
              setAliasDraft(contactAliases[profileObj.id]?.alias || '');
              setAliasEditOpen((v) => !v);
            }}
            onToggleBlock={() => {
              if (isBlockedViewed) {
                void unblockUserAccount(profileObj.id);
              } else {
                void blockUserAccount(profileObj.id);
              }
            }}
            optionsTriggerSignal={optionsTriggerSignal}
          />
        }
      />

      {/* Active Search Filter Indicator */}
      {normalizedSearch && (
        <div className="px-3.5 py-2 rounded-2xl tami-glass-subtle flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-2 text-[var(--tami-text-secondary)]">
            <Search strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#22C55E]" />
            <span>
              Đang lọc nội dung trên hồ sơ theo: <strong className="text-[var(--tami-text-primary)]">&ldquo;{searchQuery.trim()}&rdquo;</strong>
            </span>
          </span>
          <LiquidGlassCloseButton
            size="xs"
            onClick={() => setSearchQuery('')}
            ariaLabel="Xóa lọc"
          />
        </div>
      )}

      {/* Strictly 3 Profile Tabs: Tất cả · Ảnh · Sự kiện (ZERO Reels tab) */}
      <LiquidGlassSegmentedDock<ProfileTab>
        ariaLabel="Điều hướng nội dung trang cá nhân"
        size="sm"
        fullWidth={false}
        className="w-full sm:w-auto"
        value={tab}
        onChange={setTab}
        options={[
          { id: 'all', label: 'Tất cả', icon: <Layers strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" /> },
          { id: 'photos', label: 'Ảnh', icon: <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" /> },
          { id: 'events', label: 'Sự kiện', icon: <Calendar strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" /> },
        ]}
      />

      {/* Swipeable Tab Content Container (isolated from AppShell root tab swipe) */}
      <div
        data-swipe-ignore="true"
        onTouchStart={handleTabTouchStart}
        onTouchEnd={handleTabTouchEnd}
        className="space-y-5"
      >
        {tab === 'all' && (
          <>
            {/* Featured Content (hidden automatically if empty) */}
            <ProfileFeaturedSection
              profile={profileObj}
              pinnedPost={pinnedPost}
              featuredJournal={featuredJournal}
              featuredEvent={featuredEvent}
              canManage={canPublishToProfile}
              onUnpinPost={(post) => void togglePinPost(post)}
              onOpenJournal={(j) => setDetailJournal(j)}
              onJumpToEvents={() => setTab('events')}
            />

            {/* Public Links (hidden automatically if empty) */}
            <ProfileLinksSection profile={profileObj} />

            {/* Dedicated Journal Area (Nhật ký) */}
            <JournalFeedSection
              journals={filteredJournals}
              loading={loadingJournals}
              canManage={canPublishToProfile}
              showArchived={showArchivedJournals}
              onToggleShowArchived={setShowArchivedJournals}
              verification={profileVerInfo}
              onCreateJournal={() => {
                setEditingJournal(null);
                setJournalComposerOpen(true);
              }}
              onOpenDetail={(j) => setDetailJournal(j)}
              onEditJournal={(j) => {
                setEditingJournal(j);
                setJournalComposerOpen(true);
              }}
              onToggleFeature={(j) => void handleToggleJournalFeature(j)}
              onToggleArchive={(j) => void handleToggleJournalArchive(j)}
              onDeleteJournal={handleDeleteJournal}
            />

            {/* Standard Posts Section */}
            <section className="space-y-3" aria-label="Bài viết trên hồ sơ">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <PenSquare strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#22C55E]" />
                  <h2 className="text-base font-bold text-[var(--tami-text-primary)]">
                    Bài viết
                  </h2>
                  <span className="text-xs font-bold text-[var(--tami-text-muted)] tabular-nums">
                    ({filteredPosts.length})
                  </span>
                </div>

                {canPublishToProfile && (
                  <button
                    type="button"
                    onClick={() => setPostComposerOpen(true)}
                    className="min-h-[32px] px-3 rounded-xl tami-glass-btn text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1"
                  >
                    <PenSquare className="w-3.5 h-3.5 text-[#22C55E]" />
                    <span>Đăng bài</span>
                  </button>
                )}
              </div>

              {filteredPosts.length === 0 ? (
                <EmptyState
                  icon={<MessageSquareText strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />}
                  title={normalizedSearch ? 'Không tìm thấy bài viết phù hợp' : dict.profile.emptyPostsTitle}
                  description={
                    normalizedSearch
                      ? 'Thử từ khóa khác hoặc xóa bộ lọc để xem toàn bộ nội dung.'
                      : isOtherProfile
                        ? 'Người dùng này chưa có bài viết công khai hoặc bài viết dành cho người theo dõi.'
                        : dict.profile.emptyPostsDesc
                  }
                  actionLabel={
                    canPublishToProfile && !normalizedSearch ? 'Đăng bài viết đầu tiên' : undefined
                  }
                  onAction={
                    canPublishToProfile && !normalizedSearch
                      ? () => setPostComposerOpen(true)
                      : undefined
                  }
                />
              ) : (
                <div className="space-y-4">
                  {filteredPosts.map((post) => (
                    <PostCard
                      key={post.id}
                      post={post}
                      canManageAsBusinessAdmin={isBusinessAdmin}
                    />
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'photos' && (
          <ProfileMediaTab posts={filteredPosts} journals={filteredJournals} />
        )}

        {tab === 'events' && (
          <ProfileEventsTab
            events={filteredEvents}
            loading={loadingEvents}
            targetProfile={profileObj}
            canManage={canPublishToProfile}
            isBusinessAdmin={isBusinessAdmin}
            openCreateSignal={createEventSignal}
            onEventsChange={setEvents}
          />
        )}
      </div>

      {/* Interactive Image Cropper for Avatar / Cover */}
      <ImageCropModal
        open={cropMode !== null}
        onClose={() => setCropMode(null)}
        title={
          cropMode === 'avatar'
            ? 'Cập nhật ảnh đại diện'
            : cropMode === 'cover'
              ? 'Cập nhật ảnh bìa hồ sơ'
              : 'Cập nhật ảnh nền riêng'
        }
        aspectRatio={cropMode === 'avatar' ? 1 : cropMode === 'cover' ? 16 / 5 : 16 / 10}
        circleMask={cropMode === 'avatar'}
        outputWidth={cropMode === 'avatar' ? 640 : 1440}
        initialImageUrl={
          cropMode === 'avatar'
            ? currentUser.avatarUrl || null
            : cropMode === 'cover'
              ? currentUser.coverUrl || null
              : currentUser.customBackgroundUrl || null
        }
        onSaveCropped={handleSaveCroppedImage}
      />

      {/* Standard Post Composer Modal (Đăng bài) */}
      <ProfileComposerModal
        open={postComposerOpen}
        onClose={() => setPostComposerOpen(false)}
        targetProfile={profileObj}
        targetVerification={profileVerInfo}
        isBusinessAdmin={isBusinessAdmin}
      />

      {/* Dedicated Journal Composer Modal (Đăng nhật ký) */}
      <JournalComposerModal
        open={journalComposerOpen}
        onClose={() => {
          setJournalComposerOpen(false);
          setEditingJournal(null);
        }}
        targetProfile={profileObj}
        targetVerification={profileVerInfo}
        isBusinessAdmin={isBusinessAdmin}
        knownConnections={knownConnections}
        journalToEdit={editingJournal}
        onSaved={handleJournalSaved}
      />

      {/* Full Journal Reader Modal */}
      <JournalDetailModal
        journal={detailJournal}
        onClose={() => setDetailJournal(null)}
        verification={profileVerInfo}
        canManage={canPublishToProfile}
        onEdit={(j) => {
          setEditingJournal(j);
          setJournalComposerOpen(true);
        }}
        onToggleFeature={(j) => void handleToggleJournalFeature(j)}
        onToggleArchive={(j) => void handleToggleJournalArchive(j)}
        onDelete={(j) => void handleDeleteJournal(j)}
      />

      {/* Edit Profile & Business Management Modal */}
      <ProfileEditModal
        open={editModalState.open}
        initialSection={editModalState.section}
        onClose={() => setEditModalState((s) => ({ ...s, open: false }))}
        profile={currentUser}
        onSave={async (patch) => {
          await updateProfile(patch);
        }}
      />

      {/* Share Profile Modal */}
      <ProfileShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        profile={profileObj}
        displayName={displayProfileName}
        verification={profileVerInfo}
      />

      {/* Followers / Following Users Modal */}
      <Modal
        open={followModalMode !== null}
        onClose={() => setFollowModalMode(null)}
        title={followModalMode === 'followers' ? 'Người theo dõi' : 'Đang theo dõi'}
        maxWidthClass="max-w-md"
      >
        {activeFollowUsers.length === 0 ? (
          <p className="text-sm text-[var(--tami-text-muted)] text-center py-8">
            {followModalMode === 'followers'
              ? 'Chưa có người theo dõi nào.'
              : 'Chưa theo dõi tài khoản nào.'}
          </p>
        ) : (
          <div className="divide-y divide-[var(--tami-divider)] max-h-80 overflow-y-auto">
            {activeFollowUsers.map((person) => {
              const isSelf = person.id === currentUser.id;
              const isFol = followingIds.includes(person.id);
              const personVer =
                person.verificationStatus === 'verified'
                  ? {
                      verificationStatus: 'verified' as const,
                      verificationType: person.verificationType || 'personal',
                      businessLegalName: person.businessLegalName,
                    }
                  : verifiedUsersMap[person.id];

              return (
                <div
                  key={person.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setFollowModalMode(null);
                      openUserProfile(person.id);
                    }}
                    className="flex items-center gap-3 min-w-0 text-left group"
                  >
                    <Avatar
                      src={person.avatarUrl}
                      name={resolveDisplayName(person.id, person.name)}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[var(--tami-text-primary)] group-hover:text-[var(--tami-accent-text)] truncate flex items-center gap-1">
                        <span className="truncate">
                          {resolveDisplayName(person.id, person.name)}
                        </span>
                        {personVer?.verificationStatus === 'verified' && (
                          <VerifiedGradientBadge
                            type={personVer.verificationType || 'personal'}
                            size={13}
                            businessName={personVer.businessLegalName}
                          />
                        )}
                      </p>
                      <p className="text-xs text-[var(--tami-text-muted)] truncate">
                        @{person.username}
                      </p>
                    </div>
                  </button>
                  {!isSelf && isAuthenticated && (
                    <button
                      type="button"
                      onClick={() => void toggleFollowUser(person.id)}
                      className={`min-h-[32px] px-3 rounded-xl text-xs font-bold shrink-0 ${
                        isFol
                          ? 'tami-glass-subtle text-[var(--tami-text-secondary)]'
                          : 'tami-gradient text-white'
                      }`}
                    >
                      {isFol ? dict.common.following : dict.common.follow}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      {/* Owner Verification Center Modal */}
      {isOwner && (
        <Modal
          open={verificationOpen}
          onClose={() => setVerificationOpen(false)}
          title="Xác minh tài khoản Tami"
          maxWidthClass="max-w-2xl"
        >
          <div className="max-h-[75vh] overflow-y-auto pr-1">
            <AccountVerificationSection />
          </div>
        </Modal>
      )}

      {/* Owner Saved Posts Drawer Modal */}
      {isOwner && (
        <Modal
          open={savedPostsOpen}
          onClose={() => setSavedPostsOpen(false)}
          title="Bài viết đã lưu"
          maxWidthClass="max-w-2xl"
        >
          <div className="max-h-[75vh] overflow-y-auto pr-1 space-y-4">
            {savedPosts.length === 0 ? (
              <EmptyState
                icon={<Bookmark strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />}
                title={dict.profile.emptySavedTitle}
                description={dict.profile.emptySavedDesc}
              />
            ) : (
              savedPosts.map((post) => <PostCard key={post.id} post={post} />)
            )}
          </div>
        </Modal>
      )}
      {/* Profile Avatar / Cover Protected Media Viewer Modal */}
      <ProfileProtectedMediaModal
        open={mediaViewerMode !== null}
        onClose={() => setMediaViewerMode(null)}
        imageUrl={mediaViewerMode === 'cover' ? profileObj.coverUrl : profileObj.avatarUrl}
        mediaType={mediaViewerMode || 'avatar'}
        displayName={displayProfileName}
        isProtected={
          isOwner
            ? currentUser.protectProfileMedia ??
              (() => {
                try {
                  return localStorage.getItem('tami_avatar_protection') !== 'false';
                } catch {
                  return true;
                }
              })()
            : profileObj.protectProfileMedia !== false
        }
        onCaptureBlockedNotice={(msg) => pushToast(msg, 'warning')}
      />
    </motion.div>
  );
}
