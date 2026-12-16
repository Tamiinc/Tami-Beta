import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Eye,
  FileText,
  Film,
  Image as ImageIcon,
  Paperclip,
  PenSquare,
  Save,
  Trash2,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { Avatar } from '@/src/components/ui/Avatar';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import {
  PrivacySvgIcon,
  TAMI_ICON_STROKE,
  VerifiedGradientBadge,
} from '@/src/components/ui/TamiIcons';
import {
  isSupportedCloudinaryImageFile,
  startCloudinaryImageUpload,
  startCloudinaryMediaUpload,
  type ManagedCloudinaryUploadHandle,
} from '@/src/lib/firebase/mediaService';
import {
  CHAT_FILE_ACCEPT_ATTR,
  formatFileSize,
  getFileCategoryMeta,
  resolveSafeMimeType,
  validateUploadFile,
} from '@/src/lib/firebase/storageService';
import {
  clearPostDraft,
  loadPostDraft,
  savePostDraft,
} from '@/src/lib/firebase/journalService';
import { useAppState } from '@/src/context/AppStateContext';
import type {
  PostMediaItem,
  PostPrivacy,
  UserProfile,
  UserVerificationSummary,
} from '@/src/types/tami';

interface ProfileComposerModalProps {
  open: boolean;
  onClose: () => void;
  targetProfile: UserProfile;
  targetVerification?: UserVerificationSummary;
  isBusinessAdmin: boolean;
}

interface PendingUploadItem {
  id: string;
  name: string;
  progress: number;
  kind: 'image' | 'video' | 'file';
  handle: ManagedCloudinaryUploadHandle;
}

export function ProfileComposerModal({
  open,
  onClose,
  targetProfile,
  targetVerification,
  isBusinessAdmin,
}: ProfileComposerModalProps) {
  const { currentUser, communities, createPost, pushToast } = useAppState();

  const draftScopeUid = `${currentUser.id}_${targetProfile.id}`;
  const [content, setContent] = useState('');
  const [privacy, setPrivacy] = useState<PostPrivacy>('public');
  const [communityId, setCommunityId] = useState('');
  const [media, setMedia] = useState<PostMediaItem[]>([]);
  const [uploads, setUploads] = useState<PendingUploadItem[]>([]);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [hasSavedDraft, setHasSavedDraft] = useState(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const joinedCommunities = useMemo(
    () => communities.filter((c) => c.isJoined && !c.id.startsWith('comm-')),
    [communities]
  );

  useEffect(() => {
    if (!open) return;
    setViewMode('edit');
    setErrorMsg('');
    const existing = loadPostDraft(draftScopeUid);
    if (existing && (existing.content.trim() || existing.media.length > 0)) {
      setHasSavedDraft(true);
    } else {
      setHasSavedDraft(false);
    }
  }, [open, draftScopeUid]);

  const handleRestoreDraft = () => {
    const existing = loadPostDraft(draftScopeUid);
    if (!existing) return;
    setContent(existing.content || '');
    setPrivacy(existing.privacy || 'public');
    setMedia(Array.isArray(existing.media) ? existing.media : []);
    setHasSavedDraft(false);
    pushToast('Đã khôi phục bản nháp bài viết.', 'info');
  };

  const handleSaveDraftExplicit = () => {
    if (!content.trim() && media.length === 0) {
      pushToast('Chưa có nội dung hoặc tệp đính kèm để lưu nháp.', 'warning');
      return;
    }
    savePostDraft(draftScopeUid, {
      content,
      privacy,
      media,
      updatedAtMs: Date.now(),
    });
    setHasSavedDraft(true);
    pushToast('Đã lưu bản nháp bài viết trên thiết bị này.', 'success');
  };

  const cancelPendingUploads = () => {
    uploads.forEach((u) => u.handle.cancel());
    setUploads([]);
  };

  const handleSafeClose = () => {
    if (submitting) return;
    if ((content.trim() || media.length > 0) && !hasSavedDraft) {
      savePostDraft(draftScopeUid, {
        content,
        privacy,
        media,
        updatedAtMs: Date.now(),
      });
    }
    cancelPendingUploads();
    onClose();
  };

  const handleImagePick = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    const picked = Array.from(files).slice(0, Math.max(0, 8 - media.length));
    for (const file of picked) {
      if (!isSupportedCloudinaryImageFile(file)) {
        setErrorMsg(`"${file.name}" không đúng định dạng ảnh JPEG, PNG hoặc WebP.`);
        continue;
      }
      if (file.size > 20 * 1024 * 1024) {
        setErrorMsg(`Ảnh "${file.name}" vượt quá giới hạn 20 MB.`);
        continue;
      }
      const uploadId = `up_img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const handle = startCloudinaryImageUpload({
        file,
        fileName: file.name,
        targetType: 'post',
        onProgress: (pct) => {
          setUploads((prev) =>
            prev.map((u) => (u.id === uploadId ? { ...u, progress: pct } : u))
          );
        },
      });
      setUploads((prev) => [
        ...prev,
        { id: uploadId, name: file.name, progress: 2, kind: 'image', handle },
      ]);
      try {
        const res = await handle.promise;
        setMedia((prev) => [
          ...prev,
          {
            id: uploadId,
            url: res.secure_url,
            type: 'image',
            name: res.name,
            size: res.bytes,
            mimeType: res.mimeType,
            storagePath: res.storagePath,
            assetId: res.asset.id,
            publicId: res.public_id,
            provider: 'cloudinary',
            width: res.width,
            height: res.height,
            format: res.format,
          },
        ]);
      } catch (err: any) {
        if (err?.message !== 'UPLOAD_CANCELLED') {
          setErrorMsg(err?.message || `Không thể tải ảnh "${file.name}".`);
        }
      } finally {
        setUploads((prev) => prev.filter((u) => u.id !== uploadId));
      }
    }
  };

  const handleVideoPick = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    const file = files[0];
    const check = validateUploadFile(file, { scope: 'chat' });
    if (check.ok === false) {
      setErrorMsg(check.reason);
      return;
    }
    const mime = resolveSafeMimeType(file);
    if (!mime.startsWith('video/')) {
      setErrorMsg('Vui lòng chọn tệp video hợp lệ (MP4, WebM, MOV).');
      return;
    }
    const uploadId = `up_vid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const handle = startCloudinaryMediaUpload({
      file,
      fileName: file.name,
      mimeType: mime,
      targetType: 'post',
      onProgress: (pct) => {
        setUploads((prev) =>
          prev.map((u) => (u.id === uploadId ? { ...u, progress: pct } : u))
        );
      },
    });
    setUploads((prev) => [
      ...prev,
      { id: uploadId, name: file.name, progress: 2, kind: 'video', handle },
    ]);
    try {
      const res = await handle.promise;
      setMedia((prev) => [
        ...prev,
        {
          id: uploadId,
          url: res.secure_url,
          type: 'video',
          name: res.name,
          size: res.bytes,
          mimeType: res.mimeType,
          storagePath: res.storagePath,
          assetId: res.asset.id,
          publicId: res.public_id,
          provider: 'cloudinary',
          width: res.width,
          height: res.height,
          format: res.format,
        },
      ]);
    } catch (err: any) {
      if (err?.message !== 'UPLOAD_CANCELLED') {
        setErrorMsg(err?.message || `Không thể tải video "${file.name}".`);
      }
    } finally {
      setUploads((prev) => prev.filter((u) => u.id !== uploadId));
    }
  };

  const handleDocumentPick = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    const file = files[0];
    const check = validateUploadFile(file, { scope: 'chat' });
    if (check.ok === false) {
      setErrorMsg(check.reason);
      return;
    }
    const mime = resolveSafeMimeType(file);
    const mediaKind: 'image' | 'video' | 'file' = mime.startsWith('image/')
      ? 'image'
      : mime.startsWith('video/')
        ? 'video'
        : 'file';
    const uploadId = `up_doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const handle =
      mediaKind === 'image'
        ? startCloudinaryImageUpload({
            file,
            fileName: file.name,
            targetType: 'post',
            onProgress: (pct) => {
              setUploads((prev) =>
                prev.map((u) => (u.id === uploadId ? { ...u, progress: pct } : u))
              );
            },
          })
        : startCloudinaryMediaUpload({
            file,
            fileName: file.name,
            mimeType: mime,
            targetType: 'post',
            onProgress: (pct) => {
              setUploads((prev) =>
                prev.map((u) => (u.id === uploadId ? { ...u, progress: pct } : u))
              );
            },
          });

    setUploads((prev) => [
      ...prev,
      { id: uploadId, name: file.name, progress: 2, kind: mediaKind, handle },
    ]);
    try {
      const res = await handle.promise;
      setMedia((prev) => [
        ...prev,
        {
          id: uploadId,
          url: res.secure_url,
          type: mediaKind,
          name: file.name,
          size: res.bytes || file.size,
          mimeType: res.mimeType || mime,
          storagePath: res.storagePath,
          assetId: res.asset.id,
          publicId: res.public_id,
          provider: 'cloudinary',
          width: res.width,
          height: res.height,
          format: res.format,
        },
      ]);
    } catch (err: any) {
      if (err?.message !== 'UPLOAD_CANCELLED') {
        setErrorMsg(err?.message || `Không thể đính kèm tệp "${file.name}".`);
      }
    } finally {
      setUploads((prev) => prev.filter((u) => u.id !== uploadId));
    }
  };

  const handlePublish = async () => {
    if (uploads.length > 0) {
      setErrorMsg('Vui lòng đợi quá trình tải tệp hoàn tất trước khi đăng bài.');
      return;
    }
    if (!content.trim() && media.length === 0) {
      setErrorMsg('Hãy nhập nội dung bài viết hoặc đính kèm ít nhất một tệp phương tiện.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      await createPost(
        content.trim(),
        communityId || undefined,
        privacy,
        media,
        isBusinessAdmin ? targetProfile.id : undefined
      );
      clearPostDraft(draftScopeUid);
      setContent('');
      setMedia([]);
      setCommunityId('');
      setPrivacy('public');
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể đăng bài viết lúc này.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={handleSafeClose} title="Đăng bài viết mới" maxWidthClass="max-w-xl">
      <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
        {isBusinessAdmin && (
          <div className="p-3 rounded-2xl tami-gradient-soft border border-[#22C55E]/30 flex items-center gap-2 text-xs font-semibold text-[var(--tami-text-primary)]">
            <Building2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80] shrink-0" />
            <span>
              Bạn đang đăng bài với tư cách quản trị viên của trang{' '}
              <strong>{targetProfile.name}</strong>.
            </span>
          </div>
        )}

        {hasSavedDraft && (
          <div className="p-3 rounded-2xl tami-glass-subtle flex items-center justify-between gap-2 text-xs">
            <span className="text-[var(--tami-text-secondary)] font-semibold">
              Có bản nháp bài viết chưa đăng trên thiết bị này.
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleRestoreDraft}
                className="px-2.5 py-1 rounded-lg tami-gradient text-white font-bold"
              >
                Khôi phục
              </button>
              <button
                type="button"
                onClick={() => {
                  clearPostDraft(draftScopeUid);
                  setHasSavedDraft(false);
                }}
                className="px-2.5 py-1 rounded-lg tami-glass text-[var(--tami-text-muted)] font-semibold"
              >
                Bỏ qua
              </button>
            </div>
          </div>
        )}

        {/* Mode Switcher: Edit vs Live Preview */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex p-1 rounded-xl tami-glass-subtle gap-1">
            <button
              type="button"
              onClick={() => setViewMode('edit')}
              className={`min-h-[32px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                viewMode === 'edit'
                  ? 'bg-[var(--tami-canvas-elevated)] text-[var(--tami-text-primary)] shadow-sm'
                  : 'text-[var(--tami-text-muted)]'
              }`}
            >
              <PenSquare strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>Soạn bài</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`min-h-[32px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                viewMode === 'preview'
                  ? 'bg-[var(--tami-canvas-elevated)] text-[var(--tami-text-primary)] shadow-sm'
                  : 'text-[var(--tami-text-muted)]'
              }`}
            >
              <Eye strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>Xem trước</span>
            </button>
          </div>

          <select
            value={privacy}
            onChange={(e) => setPrivacy(e.target.value as PostPrivacy)}
            aria-label="Quyền riêng tư bài viết"
            className="min-h-[34px] px-3 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
          >
            <option value="public">Công khai</option>
            <option value="followers">Người theo dõi</option>
            <option value="private">Chỉ mình tôi</option>
          </select>
        </div>

        {viewMode === 'edit' ? (
          <>
            {joinedCommunities.length > 0 && !isBusinessAdmin && (
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[var(--tami-text-muted)]">
                  Đăng vào cộng đồng (tùy chọn)
                </label>
                <select
                  value={communityId}
                  onChange={(e) => setCommunityId(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                >
                  <option value="">Chỉ đăng lên trang cá nhân</option>
                  {joinedCommunities.map((comm) => (
                    <option key={comm.id} value={comm.id}>
                      {comm.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <textarea
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              maxLength={4000}
              placeholder="Bạn đang nghĩ gì? Chia sẻ cập nhật mới lên trang của bạn..."
              className="w-full p-3.5 rounded-2xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] resize-y focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />

            {/* Hidden File Inputs */}
            <input
              ref={imageInputRef}
              type="file"
              accept="image/jpeg,image/jpg,image/png,image/webp"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleImagePick(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={videoInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/x-m4v"
              className="hidden"
              onChange={(e) => {
                void handleVideoPick(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept={CHAT_FILE_ACCEPT_ATTR}
              className="hidden"
              onChange={(e) => {
                void handleDocumentPick(e.target.files);
                e.target.value = '';
              }}
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="min-h-[36px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--tami-glass)] transition-colors"
              >
                <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-sky-400" />
                <span>Thêm ảnh</span>
              </button>

              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                className="min-h-[36px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--tami-glass)] transition-colors"
              >
                <Film strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-400" />
                <span>Thêm video</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[36px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--tami-glass)] transition-colors"
              >
                <Paperclip strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-400" />
                <span>Đính kèm tệp</span>
              </button>

              <button
                type="button"
                onClick={handleSaveDraftExplicit}
                className="min-h-[36px] px-3 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] inline-flex items-center gap-1.5 ml-auto"
              >
                <Save strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>Lưu nháp</span>
              </button>
            </div>

            {/* Active Upload Progress */}
            {uploads.length > 0 && (
              <div className="space-y-2">
                {uploads.map((u) => (
                  <div
                    key={u.id}
                    className="p-2.5 rounded-xl tami-glass-subtle space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 truncate font-semibold">
                        <TamiGradientSpinner size={14} />
                        <span className="truncate">{u.name}</span>
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="tabular-nums font-bold">{u.progress}%</span>
                        <button
                          type="button"
                          onClick={() => {
                            u.handle.cancel();
                            setUploads((prev) => prev.filter((item) => item.id !== u.id));
                          }}
                          className="text-red-400 hover:underline font-bold"
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                    <div className="h-1.5 rounded-full bg-black/20 overflow-hidden">
                      <div
                        className="h-full tami-gradient transition-all duration-150"
                        style={{ width: `${u.progress}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Uploaded Media Previews */}
            {media.length > 0 && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {media
                    .filter((m) => m.type === 'image' || m.type === 'video')
                    .map((item) => (
                      <div
                        key={item.id}
                        className="relative aspect-square rounded-2xl overflow-hidden border border-[var(--tami-glass-border)] bg-black/25"
                      >
                        {item.type === 'video' ? (
                          <video
                            src={item.url}
                            controls
                            playsInline
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <img
                            src={item.url}
                            alt={item.name || 'Ảnh đính kèm'}
                            className="w-full h-full object-cover"
                          />
                        )}
                        <LiquidGlassCloseButton
                          size="xs"
                          tone="dark"
                          accent="danger"
                          onClick={() =>
                            setMedia((prev) => prev.filter((m) => m.id !== item.id))
                          }
                          ariaLabel="Gỡ phương tiện"
                          className="!absolute top-1.5 right-1.5"
                        />
                      </div>
                    ))}
                </div>

                {media
                  .filter((m) => m.type === 'file')
                  .map((fileItem) => {
                    const meta = getFileCategoryMeta(fileItem.name, fileItem.mimeType);
                    return (
                      <div
                        key={fileItem.id}
                        className="p-2.5 rounded-xl tami-glass-subtle border border-[var(--tami-glass-border)] flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold shrink-0 ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          <FileText className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
                          <span className="font-semibold truncate">{fileItem.name}</span>
                          {fileItem.size ? (
                            <span className="text-[11px] text-[var(--tami-text-muted)] shrink-0 tabular-nums">
                              ({formatFileSize(fileItem.size)})
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setMedia((prev) => prev.filter((m) => m.id !== fileItem.id))
                          }
                          className="p-1 text-red-400 hover:bg-red-500/10 rounded-lg"
                          aria-label="Gỡ tệp"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
              </div>
            )}
          </>
        ) : (
          /* Live Preview Mode */
          <div className="p-4 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] space-y-3">
            <div className="flex items-center gap-3">
              <Avatar src={targetProfile.avatarUrl} name={targetProfile.name} size="md" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                  <span className="truncate">{targetProfile.name}</span>
                  {targetVerification?.verificationStatus === 'verified' && (
                    <VerifiedGradientBadge
                      type={targetVerification.verificationType || 'personal'}
                      size={14}
                      businessName={targetVerification.businessLegalName}
                    />
                  )}
                </p>
                <p className="text-xs text-[var(--tami-text-muted)] flex items-center gap-1.5">
                  <span>Vừa xong ·</span>
                  <PrivacySvgIcon privacy={privacy} className="w-3.5 h-3.5" />
                  <span>
                    {privacy === 'followers'
                      ? 'Người theo dõi'
                      : privacy === 'private'
                        ? 'Chỉ mình tôi'
                        : 'Công khai'}
                  </span>
                </p>
              </div>
            </div>

            {content.trim() ? (
              <p className="text-sm text-[var(--tami-text-primary)] whitespace-pre-wrap leading-relaxed">
                {content}
              </p>
            ) : (
              <p className="text-xs italic text-[var(--tami-text-muted)]">
                (Chưa nhập nội dung văn bản)
              </p>
            )}

            {media.filter((m) => m.type !== 'file').length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {media
                  .filter((m) => m.type !== 'file')
                  .map((m) =>
                    m.type === 'video' ? (
                      <video
                        key={m.id}
                        src={m.url}
                        controls
                        playsInline
                        className="w-full max-h-56 rounded-xl object-cover bg-black col-span-2"
                      />
                    ) : (
                      <img
                        key={m.id}
                        src={m.url}
                        alt={m.name || 'Xem trước'}
                        className="w-full max-h-56 rounded-xl object-cover"
                      />
                    )
                  )}
              </div>
            )}

            {media
              .filter((m) => m.type === 'file')
              .map((fileItem) => (
                <div
                  key={fileItem.id}
                  className="p-2.5 rounded-xl bg-black/15 flex items-center gap-2 text-xs"
                >
                  <FileText className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80] shrink-0" />
                  <span className="font-semibold truncate">{fileItem.name}</span>
                </div>
              ))}
          </div>
        )}

        {errorMsg && (
          <p className="text-xs font-semibold text-red-500" role="alert">
            {errorMsg}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--tami-divider)]">
          <button
            type="button"
            disabled={submitting}
            onClick={handleSafeClose}
            className="min-h-[38px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
          >
            Hủy
          </button>
          <GradientButton
            size="sm"
            disabled={submitting || uploads.length > 0}
            onClick={() => void handlePublish()}
          >
            {submitting ? 'Đang đăng bài...' : 'Đăng bài'}
          </GradientButton>
        </div>
      </div>
    </Modal>
  );
}
