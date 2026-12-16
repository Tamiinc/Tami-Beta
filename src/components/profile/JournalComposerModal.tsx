import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookOpenText,
  Building2,
  Check,
  Clock,
  Eye,
  Film,
  Image as ImageIcon,
  Save,
  Search,
  Sparkles,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { Avatar } from '@/src/components/ui/Avatar';
import { IOSToggleSwitch } from '@/src/components/ui/IOSToggleSwitch';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE, VerifiedGradientBadge } from '@/src/components/ui/TamiIcons';
import {
  isSupportedCloudinaryImageFile,
  startCloudinaryImageUpload,
  startCloudinaryMediaUpload,
  type ManagedCloudinaryUploadHandle,
} from '@/src/lib/firebase/mediaService';
import { resolveSafeMimeType, validateUploadFile } from '@/src/lib/firebase/storageService';
import { searchRegisteredUsers } from '@/src/lib/firebase/authService';
import {
  clearJournalDraft,
  createJournalEntry,
  loadJournalDraft,
  saveJournalDraft,
  updateJournalEntry,
} from '@/src/lib/firebase/journalService';
import { journalVisibilityBadge } from './JournalDetailModal';
import { useAppState } from '@/src/context/AppStateContext';
import type {
  JournalItem,
  JournalVisibility,
  PostMediaItem,
  UserProfile,
  UserVerificationSummary,
} from '@/src/types/tami';

interface JournalComposerModalProps {
  open: boolean;
  onClose: () => void;
  targetProfile: UserProfile;
  targetVerification?: UserVerificationSummary;
  isBusinessAdmin: boolean;
  knownConnections: UserProfile[];
  journalToEdit?: JournalItem | null;
  onSaved: (saved: JournalItem, isEdit: boolean) => void;
}

interface PendingJournalUpload {
  id: string;
  name: string;
  progress: number;
  handle: ManagedCloudinaryUploadHandle;
}

const EXPIRY_OPTIONS = [
  { hours: 6, label: '6 giờ' },
  { hours: 24, label: '24 giờ' },
  { hours: 72, label: '3 ngày' },
  { hours: 168, label: '7 ngày' },
];

export function JournalComposerModal({
  open,
  onClose,
  targetProfile,
  targetVerification,
  isBusinessAdmin,
  knownConnections,
  journalToEdit = null,
  onSaved,
}: JournalComposerModalProps) {
  const { currentUser, pushToast } = useAppState();
  const draftKeyUid = `${currentUser.id}_${targetProfile.id}`;
  const isEditMode = Boolean(journalToEdit);

  const [content, setContent] = useState('');
  const [visibility, setVisibility] = useState<JournalVisibility>('public');
  const [allowedViewerIds, setAllowedViewerIds] = useState<string[]>([]);
  const [mediaAssets, setMediaAssets] = useState<PostMediaItem[]>([]);
  const [uploads, setUploads] = useState<PendingJournalUpload[]>([]);
  const [expiresEnabled, setExpiresEnabled] = useState(false);
  const [expiresConfirmed, setExpiresConfirmed] = useState(false);
  const [expiresInHours, setExpiresInHours] = useState(24);
  const [isFeatured, setIsFeatured] = useState(false);
  const [notifyAudience, setNotifyAudience] = useState(false);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [hasDraftPrompt, setHasDraftPrompt] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

  // Custom viewer search
  const [viewerQuery, setViewerQuery] = useState('');
  const [searchedViewers, setSearchedViewers] = useState<UserProfile[]>([]);
  const [searchingViewers, setSearchingViewers] = useState(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setViewMode('edit');
    setErrorMsg('');
    setCancelConfirmOpen(false);
    setViewerQuery('');
    setSearchedViewers([]);

    if (journalToEdit) {
      setContent(journalToEdit.content || '');
      setVisibility(journalToEdit.visibility || 'public');
      setAllowedViewerIds(journalToEdit.allowed_viewer_ids || []);
      setMediaAssets(journalToEdit.media_assets || []);
      const hasExp = Boolean(journalToEdit.expiresAtMs);
      setExpiresEnabled(hasExp);
      setExpiresConfirmed(hasExp);
      setExpiresInHours(24);
      setIsFeatured(Boolean(journalToEdit.is_featured));
      setNotifyAudience(false);
      setHasDraftPrompt(false);
    } else {
      setContent('');
      setVisibility('public');
      setAllowedViewerIds([]);
      setMediaAssets([]);
      setExpiresEnabled(false);
      setExpiresConfirmed(false);
      setExpiresInHours(24);
      setIsFeatured(false);
      setNotifyAudience(false);

      const savedDraft = loadJournalDraft(draftKeyUid);
      setHasDraftPrompt(
        Boolean(savedDraft && (savedDraft.content.trim() || savedDraft.mediaAssets.length > 0))
      );
    }
  }, [open, journalToEdit, draftKeyUid]);

  // Search registered users when custom visibility is selected
  useEffect(() => {
    if (!open || visibility !== 'custom') return;
    const clean = viewerQuery.trim();
    if (!clean) {
      setSearchedViewers(knownConnections);
      return;
    }
    let cancelled = false;
    setSearchingViewers(true);
    const timer = window.setTimeout(() => {
      searchRegisteredUsers(clean, currentUser.id, { maxResults: 20 })
        .then((users) => {
          if (!cancelled) {
            const merged = [...knownConnections, ...users];
            const uniq = Array.from(new Map(merged.map((u) => [u.id, u])).values());
            setSearchedViewers(
              uniq.filter((u) => {
                const hay = `${u.name} ${u.username}`.toLowerCase();
                return hay.includes(clean.toLowerCase());
              })
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setSearchingViewers(false);
        });
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, visibility, viewerQuery, currentUser.id, knownConnections]);

  const handleRestoreDraft = () => {
    const draft = loadJournalDraft(draftKeyUid);
    if (!draft) return;
    setContent(draft.content || '');
    setVisibility(draft.visibility || 'public');
    setAllowedViewerIds(draft.allowedViewerIds || []);
    setMediaAssets(draft.mediaAssets || []);
    setExpiresEnabled(Boolean(draft.expiresConsent));
    setExpiresConfirmed(Boolean(draft.expiresConsent));
    setExpiresInHours(draft.expiresInHours || 24);
    setNotifyAudience(Boolean(draft.notifyAudience));
    setHasDraftPrompt(false);
    pushToast('Đã khôi phục bản nháp nhật ký.', 'info');
  };

  const handleSaveDraftExplicit = () => {
    if (!content.trim() && mediaAssets.length === 0) {
      pushToast('Hãy nhập nội dung hoặc thêm ảnh/video trước khi lưu nháp.', 'warning');
      return;
    }
    saveJournalDraft(draftKeyUid, {
      content,
      visibility,
      allowedViewerIds,
      expiresConsent: expiresEnabled && expiresConfirmed,
      expiresInHours,
      notifyAudience,
      mediaAssets,
      updatedAtMs: Date.now(),
    });
    setHasDraftPrompt(true);
    pushToast('Đã lưu bản nháp nhật ký.', 'success');
  };

  const hasUnsavedChanges =
    content.trim().length > 0 ||
    mediaAssets.length > 0 ||
    (isEditMode && journalToEdit?.visibility !== visibility);

  const handleRequestClose = () => {
    if (submitting) return;
    if (hasUnsavedChanges && !cancelConfirmOpen) {
      setCancelConfirmOpen(true);
      return;
    }
    uploads.forEach((u) => u.handle.cancel());
    setUploads([]);
    onClose();
  };

  const confirmDiscardAndClose = () => {
    uploads.forEach((u) => u.handle.cancel());
    setUploads([]);
    setCancelConfirmOpen(false);
    onClose();
  };

  const handleSaveDraftAndClose = () => {
    if (!isEditMode) {
      saveJournalDraft(draftKeyUid, {
        content,
        visibility,
        allowedViewerIds,
        expiresConsent: expiresEnabled && expiresConfirmed,
        expiresInHours,
        notifyAudience,
        mediaAssets,
        updatedAtMs: Date.now(),
      });
    }
    confirmDiscardAndClose();
  };

  const handleImagePick = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    const picked = Array.from(files).slice(0, Math.max(0, 8 - mediaAssets.length));
    for (const file of picked) {
      if (!isSupportedCloudinaryImageFile(file)) {
        setErrorMsg(`"${file.name}" không đúng định dạng ảnh JPEG, PNG hoặc WebP.`);
        continue;
      }
      if (file.size > 20 * 1024 * 1024) {
        setErrorMsg(`Ảnh "${file.name}" vượt quá giới hạn 20 MB.`);
        continue;
      }
      const uploadId = `jrn_img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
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
      setUploads((prev) => [...prev, { id: uploadId, name: file.name, progress: 2, handle }]);
      try {
        const res = await handle.promise;
        setMediaAssets((prev) => [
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
    const uploadId = `jrn_vid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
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
    setUploads((prev) => [...prev, { id: uploadId, name: file.name, progress: 2, handle }]);
    try {
      const res = await handle.promise;
      setMediaAssets((prev) => [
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

  const toggleCustomViewer = (uid: string) => {
    setAllowedViewerIds((prev) =>
      prev.includes(uid) ? prev.filter((x) => x !== uid) : [...prev, uid]
    );
  };

  const handleSubmit = async () => {
    if (uploads.length > 0) {
      setErrorMsg('Vui lòng đợi quá trình tải ảnh/video hoàn tất.');
      return;
    }
    if (!content.trim() && mediaAssets.length === 0) {
      setErrorMsg('Nhật ký cần có nội dung văn bản hoặc ít nhất một ảnh/video.');
      return;
    }
    if (visibility === 'custom' && allowedViewerIds.length === 0) {
      setErrorMsg('Vui lòng chọn ít nhất một người được phép xem nhật ký riêng.');
      return;
    }
    if (expiresEnabled && !expiresConfirmed) {
      setErrorMsg('Vui lòng xác nhận đồng ý thời hạn tự ẩn hoặc tắt chế độ tự hết hạn.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      let result: JournalItem;
      if (isEditMode && journalToEdit) {
        result = await updateJournalEntry({
          journalId: journalToEdit.id,
          content: content.trim(),
          mediaAssets,
          visibility,
          allowedViewerIds: visibility === 'custom' ? allowedViewerIds : [],
          isFeatured,
          ...(expiresEnabled
            ? { expiresConsent: true, expiresInHours }
            : { clearExpiry: true }),
        });
        pushToast('Đã cập nhật nhật ký.', 'success');
      } else {
        result = await createJournalEntry({
          authorId: isBusinessAdmin ? targetProfile.id : undefined,
          content: content.trim(),
          mediaAssets,
          visibility,
          allowedViewerIds: visibility === 'custom' ? allowedViewerIds : [],
          expiresConsent: expiresEnabled && expiresConfirmed,
          expiresInHours: expiresEnabled && expiresConfirmed ? expiresInHours : undefined,
          isFeatured,
          notifyAudience: visibility === 'private' ? false : notifyAudience,
        });
        clearJournalDraft(draftKeyUid);
        pushToast('Đã đăng nhật ký thành công.', 'success');
      }
      onSaved(result, isEditMode);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể lưu nhật ký lúc này.');
    } finally {
      setSubmitting(false);
    }
  };

  const { label: previewVisLabel, Icon: PreviewVisIcon } = journalVisibilityBadge(visibility);

  return (
    <Modal
      open={open}
      onClose={handleRequestClose}
      title={isEditMode ? 'Chỉnh sửa nhật ký' : 'Đăng nhật ký mới'}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
        {isBusinessAdmin && (
          <div className="p-3 rounded-2xl tami-gradient-soft border border-[#22C55E]/30 flex items-center gap-2 text-xs font-semibold">
            <Building2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80] shrink-0" />
            <span>
              Đăng nhật ký cho trang doanh nghiệp <strong>{targetProfile.name}</strong>.
            </span>
          </div>
        )}

        {hasDraftPrompt && !isEditMode && (
          <div className="p-3 rounded-2xl tami-glass-subtle flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--tami-text-secondary)]">
              Có bản nháp nhật ký đã lưu trước đó.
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
                  clearJournalDraft(draftKeyUid);
                  setHasDraftPrompt(false);
                }}
                className="px-2.5 py-1 rounded-lg tami-glass text-[var(--tami-text-muted)] font-semibold"
              >
                Xóa nháp
              </button>
            </div>
          </div>
        )}

        {cancelConfirmOpen && (
          <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 space-y-2.5 text-xs">
            <p className="font-bold text-[var(--tami-text-primary)]">
              Bạn có thay đổi chưa lưu trong nhật ký này.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {!isEditMode && (
                <button
                  type="button"
                  onClick={handleSaveDraftAndClose}
                  className="min-h-[32px] px-3 rounded-xl tami-gradient text-white font-bold"
                >
                  Lưu bản nháp & đóng
                </button>
              )}
              <button
                type="button"
                onClick={confirmDiscardAndClose}
                className="min-h-[32px] px-3 rounded-xl bg-red-500/15 text-red-400 font-bold"
              >
                Bỏ thay đổi
              </button>
              <button
                type="button"
                onClick={() => setCancelConfirmOpen(false)}
                className="min-h-[32px] px-3 rounded-xl tami-glass font-semibold"
              >
                Tiếp tục viết
              </button>
            </div>
          </div>
        )}

        {/* Top Bar: Mode Switcher + Visibility */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex p-1 rounded-xl tami-glass-subtle gap-1">
            <button
              type="button"
              onClick={() => setViewMode('edit')}
              className={`min-h-[32px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 ${
                viewMode === 'edit'
                  ? 'bg-[var(--tami-canvas-elevated)] text-[var(--tami-text-primary)] shadow-sm'
                  : 'text-[var(--tami-text-muted)]'
              }`}
            >
              <BookOpenText strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>Soạn thảo</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`min-h-[32px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 ${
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
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as JournalVisibility)}
            aria-label="Quyền riêng tư nhật ký"
            className="min-h-[34px] px-3 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
          >
            <option value="public">Công khai</option>
            <option value="followers">Người theo dõi</option>
            <option value="friends">Bạn bè (theo dõi chéo)</option>
            <option value="private">Chỉ mình tôi</option>
            <option value="custom">Tùy chọn người xem</option>
          </select>
        </div>

        {viewMode === 'edit' ? (
          <>
            <textarea
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              maxLength={8000}
              placeholder="Ghi lại khoảnh khắc, suy nghĩ hoặc nhật ký hành trình của bạn..."
              className="w-full p-3.5 rounded-2xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] resize-y focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />

            {/* Custom Audience Picker */}
            {visibility === 'custom' && (
              <div className="p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[var(--tami-text-primary)]">
                    Chọn người được xem ({allowedViewerIds.length})
                  </p>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--tami-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={viewerQuery}
                    onChange={(e) => setViewerQuery(e.target.value)}
                    placeholder="Tìm tên hoặc @username..."
                    className="w-full min-h-[34px] pl-8 pr-3 rounded-xl tami-glass text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                  />
                </div>
                {searchingViewers ? (
                  <p className="text-[11px] text-[var(--tami-text-muted)]">Đang tìm tài khoản...</p>
                ) : searchedViewers.length === 0 ? (
                  <p className="text-[11px] text-[var(--tami-text-muted)]">
                    Nhập tên tài khoản để thêm vào danh sách xem riêng.
                  </p>
                ) : (
                  <div className="max-h-36 overflow-y-auto divide-y divide-[var(--tami-divider)]">
                    {searchedViewers.map((u) => {
                      const selected = allowedViewerIds.includes(u.id);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => toggleCustomViewer(u.id)}
                          className="w-full py-2 px-1 flex items-center justify-between gap-2 text-left hover:bg-[var(--tami-glass)] rounded-lg"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Avatar src={u.avatarUrl} name={u.name} size="sm" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold truncate">{u.name}</p>
                              <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                                @{u.username}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              selected
                                ? 'tami-gradient border-transparent text-white'
                                : 'border-[var(--tami-glass-border)]'
                            }`}
                          >
                            {selected && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Media Controls */}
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

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="min-h-[36px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--tami-glass)]"
              >
                <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-sky-400" />
                <span>Thêm ảnh</span>
              </button>

              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                className="min-h-[36px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--tami-glass)]"
              >
                <Film strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-400" />
                <span>Thêm video</span>
              </button>

              {!isEditMode && (
                <button
                  type="button"
                  onClick={handleSaveDraftExplicit}
                  className="min-h-[36px] px-3 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] inline-flex items-center gap-1.5 ml-auto"
                >
                  <Save strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  <span>Lưu nháp</span>
                </button>
              )}
            </div>

            {/* Active Uploads */}
            {uploads.length > 0 && (
              <div className="space-y-2">
                {uploads.map((u) => (
                  <div key={u.id} className="p-2.5 rounded-xl tami-glass-subtle space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 truncate font-semibold">
                        <TamiGradientSpinner size={14} />
                        <span className="truncate">{u.name}</span>
                      </span>
                      <span className="tabular-nums font-bold">{u.progress}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-black/20 overflow-hidden">
                      <div className="h-full tami-gradient" style={{ width: `${u.progress}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Uploaded Media Previews */}
            {mediaAssets.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {mediaAssets.map((m) => (
                  <div
                    key={m.id}
                    className="relative aspect-square rounded-2xl overflow-hidden border border-[var(--tami-glass-border)] bg-black/25"
                  >
                    {m.type === 'video' ? (
                      <video
                        src={m.url}
                        controls
                        playsInline
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <img
                        src={m.url}
                        alt={m.name || 'Ảnh nhật ký'}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <LiquidGlassCloseButton
                      size="xs"
                      tone="dark"
                      accent="danger"
                      onClick={() =>
                        setMediaAssets((prev) => prev.filter((item) => item.id !== m.id))
                      }
                      ariaLabel="Xóa phương tiện"
                      className="!absolute top-1.5 right-1.5"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Journal Persistence & Options */}
            <div className="p-3.5 rounded-2xl tami-glass-subtle space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <span>Gắn nổi bật trên hồ sơ</span>
                  </p>
                  <p className="text-[11px] text-[var(--tami-text-muted)]">
                    Hiển thị trong mục Nội dung nổi bật (tôn trọng quyền riêng tư).
                  </p>
                </div>
                <IOSToggleSwitch
                  checked={isFeatured}
                  onChange={setIsFeatured}
                  size="sm"
                  ariaLabel="Gắn nhật ký nổi bật"
                />
              </div>

              {!isEditMode && (
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--tami-divider)]">
                  <div className="min-w-0">
                    <p className="font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-sky-400" />
                      <span>Thông báo cho đối tượng được phép xem</span>
                    </p>
                    <p className="text-[11px] text-[var(--tami-text-muted)]">
                      {visibility === 'private'
                        ? 'Tắt tự động khi nhật ký ở chế độ Chỉ mình tôi.'
                        : 'Chỉ gửi thông báo tới người đủ quyền xem.'}
                    </p>
                  </div>
                  <IOSToggleSwitch
                    checked={visibility === 'private' ? false : notifyAudience}
                    disabled={visibility === 'private'}
                    onChange={setNotifyAudience}
                    size="sm"
                    ariaLabel="Gửi thông báo nhật ký"
                  />
                </div>
              )}

              <div className="pt-2 border-t border-[var(--tami-divider)] space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
                      <span>Tự động ẩn sau thời hạn (mặc định lưu vĩnh viễn)</span>
                    </p>
                    <p className="text-[11px] text-[var(--tami-text-muted)]">
                      Tắt để lưu trữ nhật ký lâu dài không giới hạn thời gian.
                    </p>
                  </div>
                  <IOSToggleSwitch
                    checked={expiresEnabled}
                    onChange={(v) => {
                      setExpiresEnabled(v);
                      if (!v) setExpiresConfirmed(false);
                    }}
                    size="sm"
                    ariaLabel="Bật chế độ tự ẩn sau thời hạn"
                  />
                </div>

                {expiresEnabled && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {EXPIRY_OPTIONS.map((opt) => (
                        <button
                          key={opt.hours}
                          type="button"
                          onClick={() => setExpiresInHours(opt.hours)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                            expiresInHours === opt.hours
                              ? 'tami-gradient text-white'
                              : 'tami-glass text-[var(--tami-text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <label className="flex items-start gap-2 cursor-pointer text-[11px] text-[var(--tami-text-primary)]">
                      <input
                        type="checkbox"
                        checked={expiresConfirmed}
                        onChange={(e) => setExpiresConfirmed(e.target.checked)}
                        className="mt-0.5 accent-[#16A34A]"
                      />
                      <span>
                        Tôi xác nhận đặt thời hạn tự ẩn cho nhật ký này (không tự xóa nếu không chọn).
                      </span>
                    </label>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          /* Live Preview Mode */
          <div className="p-4 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3 min-w-0">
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
                    <PreviewVisIcon className="w-3.5 h-3.5" />
                    <span>{previewVisLabel}</span>
                    {!expiresEnabled && <span>· Lưu vĩnh viễn</span>}
                  </p>
                </div>
              </div>
              {isFeatured && (
                <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-500 text-[11px] font-bold">
                  Nổi bật
                </span>
              )}
            </div>

            {content.trim() ? (
              <p className="text-sm text-[var(--tami-text-primary)] whitespace-pre-wrap leading-relaxed">
                {content}
              </p>
            ) : (
              <p className="text-xs italic text-[var(--tami-text-muted)]">
                (Nhật ký dạng hình ảnh/video)
              </p>
            )}

            {mediaAssets.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {mediaAssets.map((m) =>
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
            onClick={handleRequestClose}
            className="min-h-[38px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
          >
            Hủy
          </button>
          <GradientButton
            size="sm"
            disabled={submitting || uploads.length > 0}
            onClick={() => void handleSubmit()}
          >
            {submitting
              ? 'Đang lưu...'
              : isEditMode
                ? 'Lưu thay đổi'
                : 'Đăng nhật ký'}
          </GradientButton>
        </div>
      </div>
    </Modal>
  );
}
