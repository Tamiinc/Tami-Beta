import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Film,
  ImagePlus,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { Avatar } from '@/src/components/ui/Avatar';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { PostCard } from '@/src/components/feed/PostCard';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { PostSkeletonList } from '@/src/components/ui/Skeleton';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import {
  PrivacySvgIcon,
  TAMI_ICON_STROKE,
  VerifiedGradientBadge,
} from '@/src/components/ui/TamiIcons';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';
import { auth } from '@/src/lib/firebase/config';
import { searchRegisteredUsersDetailed } from '@/src/lib/firebase/authService';
import {
  formatFileSize,
  generateUploadIdempotencyKey,
  startResumablePathUpload,
} from '@/src/lib/firebase/storageService';
import {
  deleteCloudinaryMediaAsset,
  registerMediaAssetMetadata,
  startCloudinaryImageUpload,
  validateStrictMediaFile,
} from '@/src/lib/firebase/mediaService';
import {
  formatUnifiedUploadStatusLabel,
  isMediaBlockingSubmit,
  type UnifiedMediaProgressItem,
} from '@/src/lib/uploads/uploadStateMachine';
import type { PostMediaItem, PostPrivacy, UserProfile } from '@/src/types/tami';

type FeedFilter = 'for_you' | 'following' | 'explore';

export function FeedPage() {
  const {
    isAuthenticated,
    posts,
    isLoadingFeed,
    feedPermissionWarning,
    refreshFeed,
    createPost,
    communities,
    followingIds,
    toggleFollowUser,
    openUserProfile,
    currentUser,
    verifiedUsersMap,
    navigate,
    openCommunity,
    pushToast,
    compactFeed,
  } = useAppState();
  const { dict } = useLanguage();

  const [filter, setFilter] = useState<FeedFilter>('for_you');
  const [composerText, setComposerText] = useState('');
  const [privacy, setPrivacy] = useState<PostPrivacy>('public');
  const [selectedCommunityId, setSelectedCommunityId] = useState<string>('');
  const [composerError, setComposerError] = useState('');
  const [pendingMedia, setPendingMedia] = useState<UnifiedMediaProgressItem[]>([]);
  const [isPublishing, setIsPublishing] = useState(false);

  const [suggestedUsers, setSuggestedUsers] = useState<UserProfile[]>([]);
  const [memberSearchQuery, setMemberSearchQuery] = useState('');
  const [memberSearchLoading, setMemberSearchLoading] = useState(false);
  const [memberMatchedSelf, setMemberMatchedSelf] = useState(false);
  const memberSearchSeqRef = useRef(0);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const replaceMediaInputRef = useRef<HTMLInputElement | null>(null);
  const replacingMediaIdRef = useRef<string | null>(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (!isAuthenticated) {
      setSuggestedUsers([]);
      setMemberMatchedSelf(false);
      return;
    }
    const seq = ++memberSearchSeqRef.current;
    let active = true;
    const timer = window.setTimeout(async () => {
      setMemberSearchLoading(true);
      try {
        const res = await searchRegisteredUsersDetailed(memberSearchQuery, currentUser.id, {
          maxResults: 12,
        });
        if (!active || seq !== memberSearchSeqRef.current) return;
        setSuggestedUsers(res.users.slice(0, 6));
        setMemberMatchedSelf(res.matchedSelf);
      } catch {
        if (!active || seq !== memberSearchSeqRef.current) return;
        setSuggestedUsers([]);
      } finally {
        if (active && seq === memberSearchSeqRef.current) {
          setMemberSearchLoading(false);
        }
      }
    }, memberSearchQuery.trim() ? 180 : 0);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [currentUser.id, isAuthenticated, memberSearchQuery]);

  const pendingMediaRef = useRef<UnifiedMediaProgressItem[]>([]);
  pendingMediaRef.current = pendingMedia;

  useEffect(() => {
    return () => {
      pendingMediaRef.current.forEach((item) => {
        item.cancelFn?.();
        URL.revokeObjectURL(item.previewUrl);
      });
    };
  }, []);

  const filteredPosts = useMemo(() => {
    if (filter === 'following') {
      return posts.filter(
        (p) => p.authorId === currentUser.id || followingIds.includes(p.authorId)
      );
    }
    if (filter === 'explore') {
      return [...posts]
        .filter((p) => p.privacy === 'public')
        .sort((a, b) => {
          const scoreA = a.likesCount * 2 + a.commentsCount * 3 + a.sharesCount;
          const scoreB = b.likesCount * 2 + b.commentsCount * 3 + b.sharesCount;
          if (scoreB !== scoreA) return scoreB - scoreA;
          return (b.createdAtMs || 0) - (a.createdAtMs || 0);
        });
    }
    return posts;
  }, [posts, filter, currentUser.id, followingIds]);

  const startUploadForItem = async (item: UnifiedMediaProgressItem): Promise<void> => {
    if (!isAuthenticated) {
      setPendingMedia((prev) =>
        prev.map((m) =>
          m.id === item.id
            ? { ...m, status: 'error', error: 'Vui lòng đăng nhập để tải tệp lên.' }
            : m
        )
      );
      return;
    }

    try {
      await auth.authStateReady();

      if (item.type === 'image') {
        const handle = startCloudinaryImageUpload({
          file: item.file,
          fileName: item.file.name,
          targetType: 'post',
          onProgress: (pct, bytesTransferred) => {
            setPendingMedia((prev) =>
              prev.map((m) =>
                m.id === item.id
                  ? {
                      ...m,
                      status: 'uploading',
                      progress: pct,
                      bytesTransferred,
                    }
                  : m
              )
            );
          },
        });

        setPendingMedia((prev) =>
          prev.map((m) =>
            m.id === item.id
              ? {
                  ...m,
                  status: 'uploading',
                  progress: 0,
                  bytesTransferred: 0,
                  error: undefined,
                  pauseFn: undefined,
                  resumeFn: undefined,
                  cancelFn: handle.cancel,
                }
              : m
          )
        );

        const res = await handle.promise;
        setPendingMedia((prev) =>
          prev.map((m) =>
            m.id === item.id
              ? {
                  ...m,
                  status: 'uploaded',
                  progress: 100,
                  bytesTransferred: res.bytes || item.file.size,
                  uploadedUrl: res.secure_url,
                  storagePath: res.storagePath,
                  assetId: res.asset.id,
                  publicId: res.public_id,
                  provider: 'cloudinary',
                  width: res.width,
                  height: res.height,
                  format: res.format,
                  error: undefined,
                }
              : m
          )
        );
        return;
      }

      const ownerUid = auth.currentUser?.uid || currentUser.id;
      const safeName = item.file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `post_media/${ownerUid}/${Date.now()}-${safeName}`;
      const mimeType = item.file.type || 'video/mp4';

      const handle = startResumablePathUpload({
        storagePath: path,
        file: item.file,
        contentType: mimeType,
        idempotencyKey: item.idempotencyKey,
        onProgress: (pct, bytesTransferred) => {
          setPendingMedia((prev) =>
            prev.map((m) =>
              m.id === item.id
                ? {
                    ...m,
                    status: m.status === 'paused' ? 'paused' : 'uploading',
                    progress: pct,
                    bytesTransferred,
                  }
                : m
            )
          );
        },
        onStateChange: (state) => {
          setPendingMedia((prev) =>
            prev.map((m) =>
              m.id === item.id && m.status !== 'uploaded' && m.status !== 'error' && m.status !== 'cancelled'
                ? { ...m, status: state === 'paused' ? 'paused' : 'uploading' }
                : m
            )
          );
        },
      });

      setPendingMedia((prev) =>
        prev.map((m) =>
          m.id === item.id
            ? {
                ...m,
                status: typeof navigator !== 'undefined' && !navigator.onLine ? 'paused' : 'uploading',
                progress: 0,
                bytesTransferred: 0,
                error: undefined,
                pauseFn: handle.pause,
                resumeFn: handle.resume,
                cancelFn: handle.cancel,
              }
            : m
        )
      );

      const url = await handle.promise;
      if (!url || !url.startsWith('https://')) {
        throw new Error('Không nhận được liên kết HTTPS hợp lệ từ Firebase Storage.');
      }

      const assetRecord = await registerMediaAssetMetadata({
        name: item.file.name,
        mimeType,
        size: item.file.size,
        storagePath: path,
        url,
        targetType: 'post',
        requireConfirmed: true,
      });

      setPendingMedia((prev) =>
        prev.map((m) =>
          m.id === item.id
            ? {
                ...m,
                status: 'uploaded',
                progress: 100,
                bytesTransferred: item.file.size,
                uploadedUrl: url,
                storagePath: path,
                assetId: assetRecord?.id || undefined,
                provider: 'firebase',
                error: undefined,
              }
            : m
        )
      );
    } catch (err: any) {
      if (err?.message === 'UPLOAD_CANCELLED') {
        setPendingMedia((prev) =>
          prev.filter((m) => !(m.id === item.id && m.idempotencyKey === item.idempotencyKey))
        );
        return;
      }
      const msg = err?.message || 'Không thể tải tệp lên máy chủ lưu trữ.';
      setPendingMedia((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, status: 'error', error: msg } : m))
      );
      pushToast(`Tải "${item.file.name}" thất bại: ${msg}`, 'error');
    }
  };

  const handleSelectMediaFiles = (files: FileList | null) => {
    if (!files) return;
    if (!isAuthenticated) {
      pushToast('Vui lòng đăng nhập tài khoản để tải ảnh hoặc video.', 'warning');
      navigate('login');
      return;
    }

    const remainingSlots = Math.max(0, 8 - pendingMediaRef.current.length);
    if (remainingSlots <= 0) {
      pushToast('Tối đa 8 ảnh/video cho mỗi bài viết.', 'warning');
      return;
    }

    const additions: UnifiedMediaProgressItem[] = [];
    for (const file of Array.from(files).slice(0, remainingSlots)) {
      const check = validateStrictMediaFile(file, 'post');
      if (!check.ok) {
        pushToast(check.reason, 'error');
        continue;
      }
      const mediaType: 'image' | 'video' =
        file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name)
          ? 'video'
          : 'image';
      additions.push({
        id: `pmedia-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        type: mediaType,
        status: 'queued',
        progress: 0,
        bytesTransferred: 0,
        idempotencyKey: generateUploadIdempotencyKey('post'),
      });
    }

    if (additions.length > 0) {
      setPendingMedia((prev) => [...prev, ...additions]);
      setComposerError('');
      for (const item of additions) {
        void startUploadForItem(item);
      }
    }
  };

  const removePendingMedia = (id: string) => {
    setPendingMedia((prev) => {
      const target = prev.find((m) => m.id === id);
      target?.cancelFn?.();
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        if (
          target.status === 'uploaded' &&
          (target.provider === 'cloudinary' || target.storagePath?.startsWith('cloudinary:'))
        ) {
          void deleteCloudinaryMediaAsset({
            assetId: target.assetId,
            publicId: target.publicId,
            storagePath: target.storagePath,
          });
        }
      }
      return prev.filter((m) => m.id !== id);
    });
  };

  const togglePausePendingMedia = (item: UnifiedMediaProgressItem) => {
    if (item.status === 'paused' && item.resumeFn) {
      item.resumeFn();
      setPendingMedia((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, status: 'uploading' } : m))
      );
    } else if (item.status === 'uploading' && item.pauseFn) {
      item.pauseFn();
      setPendingMedia((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, status: 'paused' } : m))
      );
    }
  };

  const handleRetryPendingMedia = (item: UnifiedMediaProgressItem) => {
    void startUploadForItem({
      ...item,
      idempotencyKey: generateUploadIdempotencyKey('post-retry'),
      status: 'queued',
      progress: 0,
      bytesTransferred: 0,
      error: undefined,
    });
  };

  const handleReplacePendingMedia = (targetId: string, newFile: File) => {
    const check = validateStrictMediaFile(newFile, 'post');
    if (!check.ok) {
      pushToast(check.reason, 'error');
      return;
    }

    const mediaType: 'image' | 'video' =
      newFile.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(newFile.name)
        ? 'video'
        : 'image';
    const nextItem: UnifiedMediaProgressItem = {
      id: targetId,
      file: newFile,
      previewUrl: URL.createObjectURL(newFile),
      type: mediaType,
      status: 'queued',
      progress: 0,
      bytesTransferred: 0,
      idempotencyKey: generateUploadIdempotencyKey('post-replace'),
    };

    setPendingMedia((prev) =>
      prev.map((m) => {
        if (m.id !== targetId) return m;
        m.cancelFn?.();
        URL.revokeObjectURL(m.previewUrl);
        if (
          m.status === 'uploaded' &&
          (m.provider === 'cloudinary' || m.storagePath?.startsWith('cloudinary:'))
        ) {
          void deleteCloudinaryMediaAsset({
            assetId: m.assetId,
            publicId: m.publicId,
            storagePath: m.storagePath,
          });
        }
        return nextItem;
      })
    );
    void startUploadForItem(nextItem);
  };

  const hasUploadingOrBlockedMedia = useMemo(
    () => pendingMedia.some((m) => isMediaBlockingSubmit(m.status)),
    [pendingMedia]
  );

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || isPublishing) return;

    if (!isAuthenticated) {
      pushToast('Vui lòng đăng nhập tài khoản để đăng bài.', 'warning');
      navigate('login');
      return;
    }
    if (!composerText.trim() && pendingMedia.length === 0) {
      setComposerError(dict.home.postRequiredError);
      return;
    }
    if (hasUploadingOrBlockedMedia) {
      pushToast(
        'Vui lòng đợi ảnh/video tải lên xong hoặc thử lại tệp bị lỗi trước khi đăng bài.',
        'warning'
      );
      return;
    }

    const readyMedia: PostMediaItem[] = pendingMedia
      .filter((m) => m.status === 'uploaded' && Boolean(m.uploadedUrl))
      .map((m) => ({
        id: m.id,
        url: m.uploadedUrl!,
        ...(m.storagePath ? { storagePath: m.storagePath } : {}),
        ...(m.assetId ? { assetId: m.assetId } : {}),
        ...(m.publicId ? { publicId: m.publicId } : {}),
        ...(m.provider ? { provider: m.provider } : {}),
        ...(m.width ? { width: m.width } : {}),
        ...(m.height ? { height: m.height } : {}),
        ...(m.format ? { format: m.format } : {}),
        type: m.type,
        name: m.file.name,
        size: m.file.size,
      }));

    if (pendingMedia.length !== readyMedia.length) {
      pushToast('Tệp đính kèm chưa sẵn sàng để đăng tải.', 'warning');
      return;
    }

    submitLockRef.current = true;
    setComposerError('');
    setIsPublishing(true);
    setPendingMedia((prev) => prev.map((m) => ({ ...m, status: 'submitting' })));

    try {
      await createPost(
        composerText.trim(),
        selectedCommunityId || undefined,
        privacy,
        readyMedia
      );

      pendingMediaRef.current.forEach((m) => URL.revokeObjectURL(m.previewUrl));
      setPendingMedia([]);
      setComposerText('');
      setSelectedCommunityId('');
    } catch {
      setPendingMedia((prev) =>
        prev.map((m) => (m.status === 'submitting' ? { ...m, status: 'uploaded' } : m))
      );
    } finally {
      setIsPublishing(false);
      submitLockRef.current = false;
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
    >
      {/* Main Feed Stream */}
      <div className="lg:col-span-8 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight tami-gradient-text">
              {dict.home.title}
            </h1>
            <p className="text-sm text-[var(--tami-text-secondary)] mt-1">
              {dict.home.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={refreshFeed}
            aria-label={dict.common.refresh}
            className="min-h-[40px] px-3.5 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-all active:scale-95"
          >
            {isLoadingFeed ? (
              <TamiGradientSpinner size={16} />
            ) : (
              <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">{dict.common.refresh}</span>
          </button>
        </div>

        {feedPermissionWarning && (
          <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-300">
            <AlertCircle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Lưu ý phân quyền Cloud Firestore</p>
              <p className="mt-0.5 text-[var(--tami-text-secondary)]">{feedPermissionWarning}</p>
            </div>
          </div>
        )}

        {/* Post Composer */}
        <GlassCard padding="md">
          <form onSubmit={handlePublish} className="space-y-3">
            <div className="flex items-start gap-3">
              <Avatar src={currentUser.avatarUrl} name={currentUser.name} size="md" />
              <div className="flex-1 min-w-0 space-y-2">
                <textarea
                  rows={3}
                  value={composerText}
                  onChange={(e) => {
                    setComposerText(e.target.value);
                    if (composerError) setComposerError('');
                  }}
                  placeholder={dict.home.composerPlaceholder}
                  className="w-full rounded-xl p-3 tami-glass-subtle text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] resize-none focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
                {composerError && (
                  <p className="text-xs font-semibold text-red-600 dark:text-red-400" role="alert">
                    {composerError}
                  </p>
                )}
              </div>
            </div>

            {/* Selected Multi-Media Previews */}
            {pendingMedia.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                {pendingMedia.map((item) => {
                  const statusLabel = formatUnifiedUploadStatusLabel(item);
                  return (
                    <div
                      key={item.id}
                      className="relative rounded-xl overflow-hidden border border-[var(--tami-glass-border)] bg-black/25 group"
                    >
                      {item.type === 'video' ? (
                        <div className="relative h-28 bg-black flex items-center justify-center">
                          <video
                            src={item.previewUrl}
                            className="w-full h-full object-cover opacity-80"
                          />
                          <div className="absolute inset-0 flex flex-col items-center justify-center text-white bg-black/30 px-2 text-center">
                            <Film strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5 mb-1" />
                            <span className="text-[10px] font-semibold truncate max-w-full">
                              {item.file.name}
                            </span>
                            <span className="text-[10px] opacity-75">
                              {formatFileSize(item.file.size)}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <img
                          src={item.previewUrl}
                          alt={item.file.name}
                          className="w-full h-28 object-cover"
                        />
                      )}

                      <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            replacingMediaIdRef.current = item.id;
                            replaceMediaInputRef.current?.click();
                          }}
                          disabled={isPublishing}
                          aria-label="Thay thế tệp đính kèm"
                          title="Thay thế tệp khác"
                          className="w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-[#16A34A] transition-colors disabled:opacity-40"
                        >
                          <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                        </button>
                        <LiquidGlassCloseButton
                          size="xs"
                          tone="dark"
                          accent="danger"
                          onClick={() => removePendingMedia(item.id)}
                          disabled={isPublishing}
                          ariaLabel="Hủy và xóa tệp đính kèm"
                          title="Xóa tệp đính kèm"
                        />
                      </div>

                      {(item.status === 'queued' ||
                        item.status === 'uploading' ||
                        item.status === 'paused' ||
                        item.status === 'submitting') && (
                        <div className="absolute inset-x-0 bottom-0 bg-black/80 backdrop-blur-sm p-1.5 space-y-1">
                          <div className="flex items-center justify-between gap-1 text-[10px] text-white font-semibold tabular-nums">
                            <span className="inline-flex items-center gap-1 min-w-0">
                              {item.status !== 'paused' && <TamiGradientSpinner size={13} />}
                              <span className="truncate">{statusLabel}</span>
                            </span>
                            {(item.status === 'uploading' || item.status === 'paused') &&
                              (item.pauseFn || item.resumeFn) && (
                              <button
                                type="button"
                                onClick={() => togglePausePendingMedia(item)}
                                aria-label={item.status === 'paused' ? 'Tiếp tục tải' : 'Tạm dừng'}
                                className="p-0.5 rounded hover:bg-white/20 text-[#4ADE80] shrink-0"
                              >
                                {item.status === 'paused' ? (
                                  <Play className="w-3 h-3" />
                                ) : (
                                  <Pause className="w-3 h-3" />
                                )}
                              </button>
                            )}
                          </div>
                          <div className="w-full h-1 rounded-full bg-white/20 overflow-hidden">
                            <div
                              className="h-full tami-gradient transition-[width] duration-150"
                              style={{ width: `${item.progress}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {item.status === 'uploaded' && (
                        <div className="absolute inset-x-0 bottom-0 bg-emerald-950/85 backdrop-blur-sm px-2 py-1 flex items-center justify-between text-[10px] font-bold text-emerald-300 tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            <span>Sẵn sàng</span>
                          </span>
                          <span>100%</span>
                        </div>
                      )}

                      {item.status === 'error' && (
                        <div className="absolute inset-x-0 bottom-0 bg-red-950/92 backdrop-blur-sm p-1.5 flex items-center justify-between gap-1 text-[10px] text-red-100">
                          <span className="truncate" title={item.error}>
                            {item.error || 'Lỗi tải lên'}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRetryPendingMedia(item)}
                            className="px-1.5 py-0.5 rounded bg-red-500 hover:bg-red-600 text-white font-bold inline-flex items-center gap-1 shrink-0"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>Thử lại</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--tami-divider)]">
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  ref={mediaInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/jpg,image/png,image/webp,video/mp4,video/webm,video/quicktime,video/x-m4v"
                  className="hidden"
                  onChange={(e) => {
                    handleSelectMediaFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={replaceMediaInputRef}
                  type="file"
                  accept="image/jpeg,image/jpg,image/png,image/webp,video/mp4,video/webm,video/quicktime,video/x-m4v"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    const targetId = replacingMediaIdRef.current;
                    if (f && targetId) handleReplacePendingMedia(targetId, f);
                    replacingMediaIdRef.current = null;
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isPublishing}
                  onClick={() => mediaInputRef.current?.click()}
                  className="min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs font-semibold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-95 disabled:opacity-50"
                >
                  <ImagePlus
                    strokeWidth={TAMI_ICON_STROKE}
                    className="w-4 h-4 text-[var(--tami-accent-text)]"
                  />
                  <span>Ảnh / Video</span>
                </button>

                {/* Privacy Selector */}
                <div className="inline-flex items-center gap-1.5 px-2.5 min-h-[38px] rounded-xl tami-glass-subtle text-xs font-semibold text-[var(--tami-text-secondary)]">
                  <PrivacySvgIcon privacy={privacy} className="w-3.5 h-3.5 text-[var(--tami-accent-text)]" />
                  <select
                    aria-label="Quyền riêng tư bài viết"
                    value={privacy}
                    onChange={(e) => setPrivacy(e.target.value as PostPrivacy)}
                    className="bg-transparent focus:outline-none text-xs font-semibold text-[var(--tami-text-primary)]"
                  >
                    <option
                      value="public"
                      className="bg-[var(--tami-canvas-elevated)] text-[var(--tami-text-primary)]"
                    >
                      {dict.home.privacyPublic}
                    </option>
                    <option
                      value="followers"
                      className="bg-[var(--tami-canvas-elevated)] text-[var(--tami-text-primary)]"
                    >
                      {dict.home.privacyFollowers}
                    </option>
                    <option
                      value="private"
                      className="bg-[var(--tami-canvas-elevated)] text-[var(--tami-text-primary)]"
                    >
                      {dict.home.privacyPrivate}
                    </option>
                  </select>
                </div>

                {/* Community Selector */}
                <select
                  aria-label={dict.home.composerCommunity}
                  value={selectedCommunityId}
                  onChange={(e) => setSelectedCommunityId(e.target.value)}
                  className="min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs font-semibold text-[var(--tami-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                >
                  <option
                    value=""
                    className="bg-[var(--tami-canvas-elevated)] text-[var(--tami-text-primary)]"
                  >
                    {dict.home.composerPersonal}
                  </option>
                  {communities.map((comm) => (
                    <option
                      key={comm.id}
                      value={comm.id}
                      className="bg-[var(--tami-canvas-elevated)] text-[var(--tami-text-primary)]"
                    >
                      {comm.name}
                    </option>
                  ))}
                </select>
              </div>

              <GradientButton
                type="submit"
                size="sm"
                disabled={isPublishing || hasUploadingOrBlockedMedia}
              >
                {isPublishing ? (
                  <>
                    <span className="w-5 h-5 rounded-md bg-black/25 inline-flex items-center justify-center shrink-0">
                      <TamiGradientSpinner size={16} />
                    </span>
                    <span>Đang lưu bài viết...</span>
                  </>
                ) : hasUploadingOrBlockedMedia ? (
                  'Đợi tệp tải xong...'
                ) : (
                  dict.home.publishPost
                )}
              </GradientButton>
            </div>
          </form>
        </GlassCard>

        {/* Feed Tabs: Dành cho bạn / Đang theo dõi / Khám phá */}
        <LiquidGlassSegmentedDock<FeedFilter>
          ariaLabel="Feed filters"
          size="sm"
          fullWidth={false}
          equalWidth={false}
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'for_you', label: dict.home.filterForYou },
            { id: 'following', label: dict.home.filterFollowing },
            { id: 'explore', label: dict.home.filterExplore },
          ]}
        />

        {/* Feed Stream */}
        {isLoadingFeed ? (
          <PostSkeletonList count={2} />
        ) : filteredPosts.length === 0 ? (
          <EmptyState
            icon={<Sparkles strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />}
            title={dict.home.emptyTitle}
            description={
              filter === 'following'
                ? 'Hãy theo dõi thêm thành viên hoặc chuyển sang mục Khám phá.'
                : dict.home.emptyDesc
            }
            actionLabel={filter !== 'for_you' ? dict.home.filterForYou : dict.home.resetFilter}
            onAction={() => setFilter('for_you')}
          />
        ) : (
          <div className="space-y-4">
            {filteredPosts.map((post) => (
              <PostCard key={post.id} post={post} compact={compactFeed} />
            ))}
          </div>
        )}
      </div>

      {/* Right Contextual Panel: Real People Connections + Featured Communities */}
      <aside className="hidden lg:block lg:col-span-4 space-y-5 sticky top-20">
        {isAuthenticated && (
          <GlassCard padding="md" className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[var(--tami-text-primary)]">
                Kết nối thành viên
              </h2>
              <span className="text-[11px] font-semibold text-[var(--tami-text-muted)]">
                {suggestedUsers.length} tài khoản
              </span>
            </div>

            <div className="relative">
              <Search
                strokeWidth={TAMI_ICON_STROKE}
                className="w-3.5 h-3.5 text-[var(--tami-text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
              />
              <input
                type="text"
                value={memberSearchQuery}
                onChange={(e) => setMemberSearchQuery(e.target.value)}
                placeholder="Tìm tên hoặc @username..."
                className="w-full min-h-[34px] pl-8 pr-9 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
              />
              {memberSearchQuery && (
                <LiquidGlassCloseButton
                  size="xs"
                  onClick={() => setMemberSearchQuery('')}
                  ariaLabel="Xóa từ khóa tìm thành viên"
                  className="!absolute right-1.5 top-1/2 -translate-y-1/2"
                />
              )}
            </div>

            {memberSearchLoading ? (
              <div className="py-4 flex items-center justify-center gap-2 text-xs text-[var(--tami-text-muted)]">
                <TamiGradientSpinner size={16} />
                <span>Đang tìm thành viên...</span>
              </div>
            ) : suggestedUsers.length === 0 ? (
              <p className="py-3 text-center text-[11px] text-[var(--tami-text-muted)] leading-relaxed">
                {memberMatchedSelf
                  ? `Khớp với tài khoản của chính bạn (@${currentUser.username}).`
                  : memberSearchQuery.trim()
                    ? `Không tìm thấy tài khoản khớp "${memberSearchQuery.trim()}".`
                    : 'Chưa có thành viên khác đăng ký.'}
              </p>
            ) : (
              <div className="divide-y divide-[var(--tami-divider)]">
                {suggestedUsers.map((person) => {
                  const isFollowing = followingIds.includes(person.id);
                  return (
                    <div
                      key={person.id}
                      className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => openUserProfile(person.id)}
                        className="flex items-center gap-2.5 min-w-0 text-left group"
                      >
                        <Avatar src={person.avatarUrl} name={person.name} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[var(--tami-text-primary)] group-hover:text-[var(--tami-accent-text)] truncate transition-colors flex items-center gap-1">
                            <span className="truncate">{person.name}</span>
                            {verifiedUsersMap[person.id]?.verificationStatus === 'verified' && (
                              <VerifiedGradientBadge
                                type={verifiedUsersMap[person.id]?.verificationType || 'personal'}
                                size={13}
                                businessName={verifiedUsersMap[person.id]?.businessLegalName}
                              />
                            )}
                          </p>
                          <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                            @{person.username}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => void toggleFollowUser(person.id)}
                        className={`min-h-[32px] px-2.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition-all active:scale-95 ${
                          isFollowing
                            ? 'tami-glass-subtle text-[var(--tami-text-secondary)]'
                            : 'tami-gradient text-white'
                        }`}
                      >
                        {isFollowing ? (
                          <>
                            <UserCheck strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                            <span>{dict.common.following}</span>
                          </>
                        ) : (
                          <>
                            <UserPlus strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                            <span>{dict.common.follow}</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>
        )}

        <GlassCard padding="md" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[var(--tami-text-primary)]">
              {dict.home.rightPanelCommunities}
            </h2>
            <button
              type="button"
              onClick={() => navigate('community')}
              className="text-xs font-bold text-[var(--tami-accent-text)] hover:underline whitespace-nowrap"
            >
              {dict.home.rightPanelSeeAll}
            </button>
          </div>

          <div className="divide-y divide-[var(--tami-divider)]">
            {communities.slice(0, 3).map((comm) => (
              <div
                key={comm.id}
                className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => openCommunity(comm.id)}
                    className="text-sm font-bold text-[var(--tami-text-primary)] hover:text-[var(--tami-accent-text)] transition-colors truncate block text-left"
                  >
                    {comm.name}
                  </button>
                  <p className="text-xs text-[var(--tami-text-muted)] tabular-nums mt-0.5">
                    {comm.membersCount.toLocaleString()} {dict.common.members} ·{' '}
                    {comm.activeTopicsCount} {dict.common.topics}
                  </p>
                </div>
                <Users strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
              </div>
            ))}
          </div>
        </GlassCard>
      </aside>
    </motion.div>
  );
}
