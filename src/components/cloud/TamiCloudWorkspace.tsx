import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  FolderOpen,
  Forward,
  HardDrive,
  Image as ImageIcon,
  Info,
  Link2,
  Mic,
  MoreVertical,
  Paperclip,
  PanelLeftOpen,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { FileFormatSvgIcon } from '@/src/components/chat/FileFormatSvgIcon';
import {
  TamiCloudAudioCard,
  TamiCloudImageThumb,
  TamiCloudPreviewModal,
  TamiCloudVideoThumb,
} from '@/src/components/cloud/TamiCloudMediaThumb';
import {
  TamiCloudDeleteConfirmModal,
  TamiCloudInfoModal,
  TamiCloudLinkActionSheet,
  TamiCloudQuotaModal,
  TamiCloudRenameModal,
  TamiCloudSettingsModal,
  TamiCloudShareToChatModal,
} from '@/src/components/cloud/TamiCloudModals';
import {
  TCloudUploadStagingModal,
  type StagedTCloudPhotoConfirmItem,
} from '@/src/components/cloud/TCloudUploadStagingModal';
import { TamiCloudDocumentsView } from '@/src/components/cloud/TamiCloudDocumentsView';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { useAppState } from '@/src/context/AppStateContext';
import {
  createCloudNoteOrLink,
  deleteCloudItem,
  downloadCloudItem,
  extractFirstUrlFromText,
  fetchLinkPreview,
  formatCloudBytes,
  removeEnhancedCopyFromCloud,
  renameCloudItem,
  saveLinkToCloudCategory,
  saveTamiCloudSettings,
  shareCloudItemToChat,
  switchCloudImageVersion,
  uploadFileToTamiCloud,
} from '@/src/lib/cloud/tamiCloudService';
import { extractVideoFileMetadata } from '@/src/lib/firebase/mediaService';
import {
  TAMI_CLOUD_LOGO_URL,
  TAMI_CLOUD_QUOTA_BYTES,
  type TamiCloudItem,
  type TamiCloudLinkPreview,
} from '@/src/types/tami';

interface ActiveUploadTask {
  id: string;
  name: string;
  size: number;
  progress: number;
  status: 'uploading' | 'error';
  error?: string;
  controller: AbortController;
}

function isImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  return mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext);
}

function formatChatTime(ms: number): string {
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

function formatDayDivider(ms: number): string {
  const target = new Date(ms);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate()
  ).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / (24 * 60 * 60 * 1000));
  if (diffDays === 0) return 'Hôm nay';
  if (diffDays === 1) return 'Hôm qua';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(target);
}

export function TamiCloudWorkspace({
  isSidebarCollapsed,
  onExpandSidebar,
  onBackMobile,
}: {
  isSidebarCollapsed?: boolean;
  onExpandSidebar?: () => void;
  onBackMobile: () => void;
}) {
  const {
    currentUser,
    conversations,
    pushToast,
    tamiCloudItems,
    tamiCloudQuota,
    tamiCloudSettings,
    tamiCloudLimits,
    tamiCloudLoading,
    refreshTamiCloudSummary,
  } = useAppState();

  const [viewMode, setViewMode] = useState<'chat' | 'documents'>('chat');
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Modals & sheets
  const [quotaModalOpen, setQuotaModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [infoModalOpen, setInfoModalOpen] = useState(false);
  const [previewItem, setPreviewItem] = useState<TamiCloudItem | null>(null);
  const [renameTarget, setRenameTarget] = useState<TamiCloudItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TamiCloudItem | null>(null);
  const [shareTarget, setShareTarget] = useState<TamiCloudItem | null>(null);
  const [linkSheetTarget, setLinkSheetTarget] = useState<{
    item?: TamiCloudItem;
    preview: TamiCloudLinkPreview;
  } | null>(null);

  // Composer & uploads
  const [textInput, setTextInput] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [draftLinkPreview, setDraftLinkPreview] = useState<TamiCloudLinkPreview | null>(null);
  const [loadingDraftPreview, setLoadingDraftPreview] = useState(false);
  const [stagedPhotos, setStagedPhotos] = useState<File[]>([]);
  const [uploadTasks, setUploadTasks] = useState<ActiveUploadTask[]>([]);

  // Voice recording
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordDurationRef = useRef<number>(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const scrollBottomRef = useRef<HTMLDivElement | null>(null);

  const totalBytes = tamiCloudQuota?.quotaBytes || TAMI_CLOUD_QUOTA_BYTES;
  const usedBytes = Math.max(0, tamiCloudQuota?.usedBytes || 0);
  const freeBytes = Math.max(0, totalBytes - usedBytes);
  const percentUsed = Math.min(100, Math.round(((usedBytes / totalBytes) * 100) * 10) / 10);
  const isStorageFull = usedBytes >= totalBytes || percentUsed >= 100;

  // Keep previewItem synced with live Firestore updates
  const livePreviewItem = useMemo(() => {
    if (!previewItem) return null;
    return tamiCloudItems.find((i) => i.id === previewItem.id) || previewItem;
  }, [previewItem, tamiCloudItems]);

  // Chronological timeline (oldest at top -> newest at bottom like chat)
  const timelineGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = tamiCloudItems
      .filter((item) => {
        if (!q) return true;
        return (
          item.name.toLowerCase().includes(q) ||
          (item.content || '').toLowerCase().includes(q) ||
          (item.url || '').toLowerCase().includes(q) ||
          (item.linkPreview?.title || '').toLowerCase().includes(q) ||
          (item.linkPreview?.domain || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));

    const groups: Array<{ dateLabel: string; items: TamiCloudItem[] }> = [];
    for (const item of filtered) {
      const dateLabel = formatDayDivider(item.createdAtMs || Date.now());
      const last = groups[groups.length - 1];
      if (last && last.dateLabel === dateLabel) {
        last.items.push(item);
      } else {
        groups.push({ dateLabel, items: [item] });
      }
    }
    return groups;
  }, [tamiCloudItems, searchQuery]);

  // Scroll to bottom when first opening or new item added
  useEffect(() => {
    if (viewMode === 'chat') {
      scrollBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [tamiCloudItems.length, viewMode]);

  // Debounced URL detection & preview while typing in composer
  useEffect(() => {
    const detected = extractFirstUrlFromText(textInput);
    if (!detected) {
      setDraftLinkPreview(null);
      setLoadingDraftPreview(false);
      return;
    }

    let cancelled = false;
    setLoadingDraftPreview(true);
    const timer = window.setTimeout(async () => {
      try {
        const preview = await fetchLinkPreview(detected);
        if (!cancelled) setDraftLinkPreview(preview);
      } catch {
        if (!cancelled) setDraftLinkPreview(null);
      } finally {
        if (!cancelled) setLoadingDraftPreview(false);
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [textInput]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const uploadSingleCloudTask = async (params: {
    file: Blob;
    fileName: string;
    mimeType?: string;
    processingMode?: 'normal' | 'tcloud_plus';
    originalFile?: Blob | null;
    originalFileName?: string;
    originalMimeType?: string;
    audioDuration?: number;
    videoDuration?: number;
  }) => {
    const taskId = `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const controller = new AbortController();
    const totalTaskSize = params.file.size + (params.originalFile?.size || 0);

    setUploadTasks((prev) => [
      ...prev,
      {
        id: taskId,
        name: params.fileName,
        size: totalTaskSize,
        progress: 2,
        status: 'uploading',
        controller,
      },
    ]);

    try {
      await uploadFileToTamiCloud({
        file: params.file,
        fileName: params.fileName,
        mimeType: params.mimeType,
        processingMode: params.processingMode,
        originalFile: params.originalFile,
        originalFileName: params.originalFileName,
        originalMimeType: params.originalMimeType,
        audioDuration: params.audioDuration,
        videoDuration: params.videoDuration,
        signal: controller.signal,
        onProgress: (pct) => {
          setUploadTasks((prev) =>
            prev.map((t) => (t.id === taskId ? { ...t, progress: pct } : t))
          );
        },
      });
      setUploadTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch (err: any) {
      if (err?.message === 'UPLOAD_CANCELLED') {
        setUploadTasks((prev) => prev.filter((t) => t.id !== taskId));
        return;
      }
      setUploadTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'error',
                error: err?.message || 'Không thể tải lên Tami Cloud.',
              }
            : t
        )
      );
      pushToast(err?.message || `Lỗi tải tệp "${params.fileName}".`, 'error');
    }
  };

  const handlePickedFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    if (isStorageFull) {
      pushToast(
        'Tami Cloud đã đạt 100% dung lượng (5 GB). Vui lòng giải phóng dung lượng trước khi tải lên.',
        'error'
      );
      setQuotaModalOpen(true);
      return;
    }

    const allFiles = Array.from(fileList);
    const photos = allFiles.filter(isImageFile);
    const nonPhotos = allFiles.filter((f) => !isImageFile(f));

    // Photos always allow explicit Normal vs T Cloud+ selection with preview before uploading
    if (photos.length > 0) {
      setStagedPhotos(photos);
    }

    // Upload multiple documents, videos, audio, archives directly in parallel/queue
    for (const file of nonPhotos) {
      let videoDuration = 0;
      if (file.type.startsWith('video/')) {
        const meta = await extractVideoFileMetadata(file).catch(() => ({ durationSec: 0 }));
        videoDuration = meta.durationSec || 0;
      }
      void uploadSingleCloudTask({
        file,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        processingMode: 'normal',
        videoDuration: videoDuration > 0 ? videoDuration : undefined,
      });
    }
  };

  const handleConfirmStagedPhotos = async (stagedItems: StagedTCloudPhotoConfirmItem[]) => {
    setStagedPhotos([]);
    for (const item of stagedItems) {
      const keepOrig = item.processingMode === 'tcloud_plus' && item.keepOriginal;
      void uploadSingleCloudTask({
        file: item.uploadFile,
        fileName: item.originalFile.name,
        mimeType: item.uploadFile.type || item.originalFile.type,
        processingMode: item.processingMode,
        originalFile: keepOrig ? item.originalFile : null,
        originalFileName: keepOrig ? item.originalFile.name : undefined,
        originalMimeType: keepOrig ? item.originalFile.type : undefined,
      });
    }
  };

  const handleSendComposer = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = textInput.trim();
    if (!clean || sendingText) return;

    if (isStorageFull) {
      pushToast('Tami Cloud đã đầy 5 GB. Vui lòng xóa bớt dữ liệu trước khi lưu mới.', 'error');
      setQuotaModalOpen(true);
      return;
    }

    setSendingText(true);
    try {
      const url = extractFirstUrlFromText(clean);
      if (url) {
        let preview = draftLinkPreview?.url === url ? draftLinkPreview : null;
        if (!preview) {
          preview = await fetchLinkPreview(url).catch(() => null);
        }
        await createCloudNoteOrLink({
          kind: 'link',
          content: clean,
          url,
          linkPreview: preview,
          savedToLinks: tamiCloudSettings?.autoSaveLinks ?? true,
        });
      } else {
        await createCloudNoteOrLink({
          kind: 'text',
          content: clean,
        });
      }
      setTextInput('');
      setDraftLinkPreview(null);
    } catch (err: any) {
      pushToast(err?.message || 'Không thể lưu vào Tami Cloud.', 'error');
    } finally {
      setSendingText(false);
    }
  };

  const toggleVoiceRecording = async () => {
    if (isRecording) {
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    if (isStorageFull) {
      pushToast('Dung lượng Tami Cloud đã đạt 100%.', 'error');
      setQuotaModalOpen(true);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      pushToast('Trình duyệt không hỗ trợ ghi âm trực tiếp.', 'warning');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      recordChunksRef.current = [];
      recordDurationRef.current = 0;
      setRecordSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordChunksRef.current, { type: mimeType.split(';')[0] });
        const durationSec = Math.max(1, recordDurationRef.current);
        if (blob.size > 0) {
          const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
          const stamp = new Intl.DateTimeFormat('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
          })
            .format(new Date())
            .replace(':', 'h');
          void uploadSingleCloudTask({
            file: blob,
            fileName: `Bản ghi âm ${stamp}.${ext}`,
            mimeType: mimeType.split(';')[0],
            processingMode: 'normal',
            audioDuration: durationSec,
          });
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        recordDurationRef.current += 1;
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      pushToast('Không thể truy cập micro để ghi âm.', 'error');
    }
  };

  const handleCopyText = async (txt: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      pushToast('Đã sao chép vào bộ nhớ tạm.', 'success');
    } catch {
      pushToast('Không thể tự động sao chép trên trình duyệt này.', 'warning');
    }
  };

  const renderLinkCard = (item: TamiCloudItem) => {
    const preview: TamiCloudLinkPreview = item.linkPreview || {
      url: item.url || item.content || '',
      domain: item.name,
      title: item.name,
      description: item.url || '',
      imageUrl: null,
      faviconUrl: null,
    };

    return (
      <button
        type="button"
        onClick={() => setLinkSheetTarget({ item, preview })}
        className="w-full max-w-md rounded-2xl overflow-hidden bg-[#101218]/92 backdrop-blur-xl border border-white/12 hover:border-amber-400/50 text-left transition-all shadow-[0_10px_30px_rgba(0,0,0,0.45)] group"
      >
        {preview.imageUrl && (
          <div className="w-full aspect-[16/9] max-h-44 overflow-hidden bg-black">
            <img
              src={preview.imageUrl}
              alt={preview.title}
              loading="lazy"
              className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
            />
          </div>
        )}
        <div className="p-3.5 space-y-1.5">
          <div className="flex items-center gap-2">
            {preview.faviconUrl ? (
              <img
                src={preview.faviconUrl}
                alt={preview.domain}
                className="w-4 h-4 rounded-sm object-contain shrink-0"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            ) : (
              <Link2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            )}
            <span className="text-[11px] font-bold text-amber-300 truncate">{preview.domain}</span>
          </div>
          <p className="text-sm font-bold text-white line-clamp-2">{preview.title || preview.domain}</p>
          {preview.description && preview.description !== preview.url && (
            <p className="text-xs text-white/60 line-clamp-2">{preview.description}</p>
          )}
          <p className="text-[11px] text-sky-400/90 truncate pt-0.5">{preview.url}</p>
        </div>
      </button>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-black text-white relative">
      {viewMode === 'documents' ? (
        <TamiCloudDocumentsView
          items={tamiCloudItems}
          quota={tamiCloudQuota}
          onBack={() => setViewMode('chat')}
          onRefresh={() => void refreshTamiCloudSummary()}
          onOpenQuota={() => setQuotaModalOpen(true)}
          onOpenSettings={() => setSettingsModalOpen(true)}
          onPreviewItem={(it) => setPreviewItem(it)}
          onDownloadItem={async (it) => {
            try {
              await downloadCloudItem(it, 'active');
            } catch (err: any) {
              pushToast(err?.message || 'Không thể tải tệp xuống.', 'error');
            }
          }}
          onShareItem={(it) => setShareTarget(it)}
          onRenameItem={(it) => setRenameTarget(it)}
          onDeleteItem={(it) => setDeleteTarget(it)}
          onOpenLinkSheet={(target) => setLinkSheetTarget(target)}
          onCopyText={(txt) => void handleCopyText(txt)}
        />
      ) : (
        <>
          {/* Black Liquid Glass Header */}
          <div className="shrink-0 px-3 sm:px-4 py-2.5 bg-black/92 backdrop-blur-2xl border-b border-white/[0.08] flex items-center justify-between gap-2.5 relative z-20">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={onBackMobile}
                aria-label="Quay lại danh sách"
                className="lg:hidden p-2 text-white hover:text-white/80 shrink-0"
              >
                <ArrowLeft strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
              </button>

              {isSidebarCollapsed && onExpandSidebar && (
                <button
                  type="button"
                  onClick={onExpandSidebar}
                  title="Mở danh sách tin nhắn"
                  aria-label="Mở danh sách tin nhắn"
                  className="hidden lg:inline-flex p-2 rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-white/85 shrink-0"
                >
                  <PanelLeftOpen strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                </button>
              )}

              <div className="relative shrink-0 w-9 h-9 rounded-full overflow-hidden bg-gradient-to-tr from-[#1E2330] to-[#121622] border border-white/15 shadow-sm flex items-center justify-center">
                <img
                  src={TAMI_CLOUD_LOGO_URL}
                  alt="Tami Cloud"
                  className="w-full h-full object-cover select-none scale-105"
                  draggable={false}
                />
              </div>

              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-white truncate">Tami Cloud</h2>
                <p className="text-[11px] text-white/55 tabular-nums truncate">
                  {tamiCloudLoading
                    ? 'Đang đồng bộ đám mây...'
                    : `${formatCloudBytes(usedBytes)} / 5 GB (${percentUsed}%) · Đã lưu ${tamiCloudItems.length} mục`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative">
              <button
                type="button"
                onClick={() => setViewMode('documents')}
                className="min-h-[34px] px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/12 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
              >
                <FolderOpen strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-amber-300" />
                <span className="hidden sm:inline">Tài liệu của tôi</span>
              </button>

              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                aria-label="Tìm kiếm trong Tami Cloud"
                className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                  searchOpen
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-white/[0.07] hover:bg-white/[0.12] text-white/85'
                }`}
              >
                <Search strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="Menu Tami Cloud"
                className="w-9 h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.12] flex items-center justify-center text-white/85 transition-colors"
              >
                <MoreVertical strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              </button>

              {menuOpen && (
                <div onClick={() => setMenuOpen(false)} className="fixed inset-0 z-40">
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-3 sm:right-5 top-14 w-64 rounded-2xl bg-[#111319]/96 backdrop-blur-2xl border border-white/15 p-1.5 shadow-2xl space-y-0.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setQuotaModalOpen(true);
                      }}
                      className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center justify-between gap-2 text-left text-white"
                    >
                      <span className="flex items-center gap-2.5">
                        <HardDrive strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-300" />
                        <span className="font-semibold">Dung lượng lưu trữ</span>
                      </span>
                      <span className="text-[11px] text-white/60 tabular-nums">{percentUsed}%</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setViewMode('documents');
                      }}
                      className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-left text-white"
                    >
                      <FolderOpen strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-400" />
                      <span className="font-semibold">Quản lý tài liệu</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setSearchOpen(true);
                      }}
                      className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-left text-white"
                    >
                      <Search strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-sky-400" />
                      <span>Tìm kiếm tài liệu</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void refreshTamiCloudSummary();
                        pushToast('Đã làm mới dữ liệu Tami Cloud.', 'info');
                      }}
                      className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-left text-white"
                    >
                      <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-white/75" />
                      <span>Làm mới dữ liệu</span>
                    </button>

                    <div className="my-1 border-t border-white/10" />

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setSettingsModalOpen(true);
                      }}
                      className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-left text-white"
                    >
                      <Settings strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-white/75" />
                      <span>Cài đặt Tami Cloud</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setInfoModalOpen(true);
                      }}
                      className="w-full min-h-[40px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-left text-white"
                    >
                      <Info strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-white/75" />
                      <span>Thông tin lưu trữ</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Inline Search Strip */}
          {searchOpen && (
            <div className="shrink-0 px-3 sm:px-4 py-2 bg-[#08090C] border-b border-white/[0.08]">
              <div className="relative max-w-2xl mx-auto">
                <Search
                  strokeWidth={TAMI_ICON_STROKE}
                  className="w-4 h-4 text-white/45 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm kiếm nhanh tệp, ảnh, ghi chú hoặc liên kết trong Tami Cloud..."
                  autoFocus
                  className="w-full min-h-[38px] pl-10 pr-9 rounded-full bg-white/[0.07] border border-white/12 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-amber-400/60"
                />
                <LiquidGlassCloseButton
                  size="xs"
                  tone="dark"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  ariaLabel="Đóng tìm kiếm"
                  className="!absolute right-1.5 top-1/2 -translate-y-1/2"
                />
              </div>
            </div>
          )}

          {/* Quota Warning Strip (>= 80%, 95%, 100%) */}
          {percentUsed >= 80 && (
            <button
              type="button"
              onClick={() => setQuotaModalOpen(true)}
              className={`shrink-0 px-4 py-2 text-xs flex items-center justify-between gap-2 text-left border-b transition-colors ${
                isStorageFull
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                  : percentUsed >= 95
                    ? 'bg-orange-500/20 border-orange-500/35 text-orange-200'
                    : 'bg-amber-500/15 border-amber-500/30 text-amber-200'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0 truncate">
                <AlertTriangle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
                <span className="truncate font-semibold">
                  {isStorageFull
                    ? 'Tami Cloud đã đạt 100% dung lượng (5 GB). Chức năng tải lên đang tạm khóa.'
                    : percentUsed >= 95
                      ? `Dung lượng gần đạt giới hạn (${percentUsed}% · Còn ${formatCloudBytes(freeBytes)}).`
                      : `Dung lượng Tami Cloud sắp đầy (${percentUsed}% · Còn ${formatCloudBytes(freeBytes)}).`}
                </span>
              </span>
              <span className="font-bold underline shrink-0">Xem chi tiết</span>
            </button>
          )}

          {/* Main Black Liquid-Glass Timeline */}
          <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4 space-y-5">
            {timelineGroups.length === 0 ? (
              <div className="max-w-md mx-auto py-12 text-center space-y-4">
                <div className="relative w-24 h-24 mx-auto rounded-full overflow-hidden bg-gradient-to-tr from-[#1E2330] to-[#121622] border-2 border-white/20 shadow-2xl flex items-center justify-center">
                  <img
                    src={TAMI_CLOUD_LOGO_URL}
                    alt="Tami Cloud"
                    className="w-full h-full object-cover select-none scale-105"
                    draggable={false}
                  />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-lg font-extrabold text-white">Không gian Tami Cloud của bạn</h3>
                  <p className="text-xs text-white/60 leading-relaxed">
                    Lưu trữ an toàn 5 GB miễn phí hình ảnh chất lượng cao với T Cloud+, video, tài liệu Office/PDF, bản ghi âm, ghi chú và liên kết đồng bộ tức thời giữa điện thoại và máy tính.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="min-h-[38px] px-4 rounded-xl bg-gradient-to-r from-[#FF9F0A] to-[#FF2E4C] text-black text-xs font-bold inline-flex items-center gap-1.5 hover:brightness-110"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Gửi ảnh & thử T Cloud+</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[38px] px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/12 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>Tải nhiều tệp lên</span>
                  </button>
                </div>
              </div>
            ) : (
              timelineGroups.map((group) => (
                <div key={group.dateLabel} className="space-y-3">
                  <div className="flex justify-center">
                    <span className="px-3 py-1 rounded-full bg-white/[0.07] backdrop-blur-md text-[11px] font-semibold text-white/60">
                      {group.dateLabel}
                    </span>
                  </div>

                  {group.items.map((item) => {
                    const hasDual = Boolean(item.originalUrl && item.originalStoragePath);
                    const isOrigActive = item.activeVersion === 'original' && hasDual;

                    return (
                      <div key={item.id} className="flex flex-col items-end gap-1">
                        {/* Link Preview Card */}
                        {item.kind === 'link' && renderLinkCard(item)}

                        {/* Image Card */}
                        {item.kind === 'image' && (
                          <div className="max-w-xs sm:max-w-sm w-full rounded-2xl overflow-hidden bg-[#101218] border border-white/12 shadow-xl">
                            <TamiCloudImageThumb
                              item={item}
                              onClick={() => setPreviewItem(item)}
                              className="w-full max-h-80 aspect-[4/3]"
                            />
                            <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[#0B0D12]">
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">{item.name}</p>
                                <p className="text-[11px] text-white/50 tabular-nums">
                                  {formatCloudBytes(isOrigActive ? item.originalSize || item.size : item.size)}
                                  {hasDual
                                    ? isOrigActive
                                      ? ' · Đang xem Bản gốc'
                                      : ' · T Cloud+ (Leica)'
                                    : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {hasDual && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await switchCloudImageVersion(
                                          item.id,
                                          isOrigActive ? 'enhanced' : 'original'
                                        );
                                        pushToast(
                                          isOrigActive
                                            ? 'Đã bật lại bản T Cloud+.'
                                            : 'Đã khôi phục hiển thị ảnh gốc.',
                                          'success'
                                        );
                                      } catch (err: any) {
                                        pushToast(err?.message || 'Lỗi chuyển phiên bản.', 'error');
                                      }
                                    }}
                                    title={isOrigActive ? 'Dùng T Cloud+' : 'Khôi phục bản gốc'}
                                    className="px-2 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-semibold text-amber-300 inline-flex items-center gap-1"
                                  >
                                    {isOrigActive ? (
                                      <Sparkles className="w-3 h-3" />
                                    ) : (
                                      <RotateCcw className="w-3 h-3" />
                                    )}
                                    <span>{isOrigActive ? 'T+' : 'Gốc'}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void downloadCloudItem(item, 'active')}
                                  title="Tải xuống"
                                  className="p-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-white"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Video Card */}
                        {item.kind === 'video' && (
                          <div className="max-w-xs sm:max-w-sm w-full rounded-2xl overflow-hidden bg-[#101218] border border-white/12 shadow-xl">
                            <TamiCloudVideoThumb
                              item={item}
                              onClick={() => setPreviewItem(item)}
                              className="w-full aspect-video"
                            />
                            <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[#0B0D12]">
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">{item.name}</p>
                                <p className="text-[11px] text-white/50 tabular-nums">
                                  Video · {formatCloudBytes(item.size)}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => void downloadCloudItem(item, 'active')}
                                title="Tải xuống"
                                className="p-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-white shrink-0"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Audio / Voice Recording Card */}
                        {item.kind === 'audio' && (
                          <div className="max-w-xs sm:max-w-sm w-full rounded-2xl bg-[#101218] border border-white/12 p-3">
                            <TamiCloudAudioCard
                              item={item}
                              onDownload={() => void downloadCloudItem(item, 'active')}
                              onShare={() => setShareTarget(item)}
                            />
                          </div>
                        )}

                        {/* Document / Generic File Card */}
                        {item.kind === 'file' && (
                          <div className="max-w-xs sm:max-w-md w-full rounded-2xl bg-[#101218] border border-white/12 p-3 flex items-center justify-between gap-3 shadow-lg">
                            <button
                              type="button"
                              onClick={() => setPreviewItem(item)}
                              className="flex items-center gap-3 min-w-0 flex-1 text-left"
                            >
                              <FileFormatSvgIcon
                                fileName={item.name}
                                mimeType={item.mimeType}
                                size={38}
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-white truncate">{item.name}</p>
                                <p className="text-[11px] text-white/55 tabular-nums truncate mt-0.5">
                                  {(item.extension || 'FILE').toUpperCase()} · {formatCloudBytes(item.size)} · Đã lưu đám mây
                                </p>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void downloadCloudItem(item, 'active')}
                              title="Tải xuống"
                              className="p-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.16] text-white shrink-0"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          </div>
                        )}

                        {/* Text Note Bubble */}
                        {item.kind === 'text' && (
                          <div className="max-w-xs sm:max-w-md rounded-2xl bg-gradient-to-br from-[#1C1F2A] to-[#111319] border border-white/12 px-4 py-2.5 text-sm text-white whitespace-pre-wrap break-words shadow-md">
                            {item.content || item.name}
                          </div>
                        )}

                        {/* Compact Timeline Footer Actions */}
                        <div className="flex items-center gap-2.5 px-1 text-[10px] text-white/45">
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                            {formatChatTime(item.createdAtMs)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShareTarget(item)}
                            className="hover:text-white transition-colors"
                          >
                            Chia sẻ
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenameTarget(item)}
                            className="hover:text-white transition-colors"
                          >
                            Đổi tên
                          </button>
                          {item.kind === 'text' && (
                            <button
                              type="button"
                              onClick={() => void handleCopyText(item.content || item.name)}
                              className="hover:text-white transition-colors inline-flex items-center gap-0.5"
                            >
                              <Copy className="w-2.5 h-2.5" />
                              Chép
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            className="hover:text-rose-300 transition-colors"
                          >
                            Xóa
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
            <div ref={scrollBottomRef} />
          </div>

          {/* Active Multi-file Upload Queue */}
          {uploadTasks.length > 0 && (
            <div className="shrink-0 px-3 sm:px-5 py-2 bg-[#0B0D12] border-t border-white/10 space-y-1.5 max-h-36 overflow-y-auto">
              {uploadTasks.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center justify-between gap-3 text-xs rounded-xl bg-white/[0.04] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white truncate">{task.name}</span>
                      <span className="text-[11px] tabular-nums text-white/60 shrink-0">
                        {task.status === 'error' ? 'Lỗi' : `${task.progress}%`}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden mt-1.5">
                      <div
                        className={`h-full transition-all duration-200 ${
                          task.status === 'error'
                            ? 'bg-rose-500'
                            : 'bg-gradient-to-r from-[#FF9F0A] to-[#FF2E4C]'
                        }`}
                        style={{ width: `${task.progress}%` }}
                      />
                    </div>
                  </div>
                  <LiquidGlassCloseButton
                    size="xs"
                    tone="dark"
                    onClick={() => {
                      task.controller.abort();
                      setUploadTasks((prev) => prev.filter((t) => t.id !== task.id));
                    }}
                    ariaLabel="Hủy tải tệp"
                  />
                </div>
              ))}
            </div>
          )}

          {/* Live Link Preview Draft Above Composer */}
          {(loadingDraftPreview || draftLinkPreview) && (
            <div className="shrink-0 px-3 sm:px-5 py-2 bg-[#08090C] border-t border-white/10">
              {loadingDraftPreview ? (
                <div className="flex items-center gap-2 text-xs text-white/60">
                  <TamiGradientSpinner size={14} />
                  <span>Đang tạo thẻ xem trước liên kết...</span>
                </div>
              ) : draftLinkPreview ? (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.05] p-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {draftLinkPreview.imageUrl ? (
                      <img
                        src={draftLinkPreview.imageUrl}
                        alt={draftLinkPreview.title}
                        className="w-10 h-10 rounded-lg object-cover shrink-0"
                      />
                    ) : (
                      <Link2 className="w-4 h-4 text-amber-300 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        {draftLinkPreview.title}
                      </p>
                      <p className="text-[11px] text-amber-300 truncate">{draftLinkPreview.domain}</p>
                    </div>
                  </div>
                  <LiquidGlassCloseButton
                    size="xs"
                    tone="dark"
                    onClick={() => setDraftLinkPreview(null)}
                    ariaLabel="Ẩn thẻ xem trước"
                  />
                </div>
              ) : null}
            </div>
          )}

          {/* Black Liquid-Glass Composer */}
          <div className="shrink-0 px-3 sm:px-4 py-2.5 bg-black/95 backdrop-blur-2xl border-t border-white/[0.08]">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z,.json,.md,.xml,.mp3,.wav,.ogg,.m4a,.aac,.mp4,.mov,.webm,.m4v,.png,.jpg,.jpeg,.webp,.gif"
              className="hidden"
              onChange={(e) => {
                void handlePickedFiles(e.target.files);
                e.currentTarget.value = '';
              }}
            />
            <input
              ref={photoInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/jpg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  if (isStorageFull) {
                    pushToast(
                      'Tami Cloud đã đầy 100% (5 GB). Vui lòng giải phóng dung lượng trước.',
                      'error'
                    );
                    setQuotaModalOpen(true);
                  } else {
                    setStagedPhotos(Array.from(e.target.files));
                  }
                }
                e.currentTarget.value = '';
              }}
            />

            {isStorageFull ? (
              <div className="flex items-center justify-between gap-3 rounded-2xl bg-rose-500/15 border border-rose-500/35 px-3.5 py-2.5 text-xs">
                <span className="text-rose-200 font-semibold">
                  Dung lượng Tami Cloud đã đạt 100% (5 GB). Chức năng tải lên tạm khóa.
                </span>
                <button
                  type="button"
                  onClick={() => setQuotaModalOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-rose-500 text-white font-bold shrink-0"
                >
                  Giải phóng ngay
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSendComposer(e)} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  title="Tải ảnh & nâng cao T Cloud+"
                  aria-label="Tải ảnh lên Tami Cloud"
                  className="w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-amber-300 shrink-0 transition-colors"
                >
                  <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Tải nhiều tệp tin (PDF, Word, Excel, Video, ZIP...)"
                  aria-label="Chọn nhiều tệp tải lên Tami Cloud"
                  className="w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white/85 shrink-0 transition-colors"
                >
                  <Paperclip strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void toggleVoiceRecording()}
                  title={isRecording ? 'Dừng ghi âm & lưu vào Tami Cloud' : 'Ghi âm lưu đám mây'}
                  aria-label={isRecording ? 'Dừng ghi âm' : 'Ghi âm'}
                  className={`h-10 rounded-full flex items-center justify-center gap-1.5 shrink-0 transition-all ${
                    isRecording
                      ? 'px-3 bg-rose-500 text-white font-bold text-xs animate-pulse'
                      : 'w-10 bg-white/[0.08] hover:bg-white/[0.15] text-white/85'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span className="tabular-nums">
                        {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
                      </span>
                    </>
                  ) : (
                    <Mic strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  )}
                </button>

                <input
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Gửi văn bản, dán liên kết hoặc kéo thả tệp vào Tami Cloud..."
                  className="flex-1 min-w-0 min-h-[42px] px-4 rounded-full bg-[#111319] border border-white/12 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-amber-400/60"
                />

                <button
                  type="submit"
                  disabled={!textInput.trim() || sendingText}
                  aria-label="Lưu vào Tami Cloud"
                  className="w-10 h-10 rounded-full bg-gradient-to-r from-[#FF9F0A] to-[#FF2E4C] text-black flex items-center justify-center shrink-0 hover:brightness-110 transition-all disabled:opacity-40"
                >
                  {sendingText ? (
                    <TamiGradientSpinner size={16} />
                  ) : (
                    <Send strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  )}
                </button>
              </form>
            )}
          </div>
        </>
      )}

      {/* T Cloud+ Image Staging & Before/After Comparison Modal */}
      <TCloudUploadStagingModal
        open={stagedPhotos.length > 0}
        files={stagedPhotos}
        quota={tamiCloudQuota}
        defaultMode={tamiCloudSettings?.defaultProcessingMode || 'normal'}
        defaultKeepOriginal={tamiCloudSettings?.keepOriginalOnPlus ?? true}
        onClose={() => setStagedPhotos([])}
        onConfirm={(items) => void handleConfirmStagedPhotos(items)}
      />

      {/* Full Preview + Before/After Compare Modal */}
      <TamiCloudPreviewModal
        item={livePreviewItem}
        onClose={() => setPreviewItem(null)}
        onSwitchVersion={async (itemId, version) => {
          await switchCloudImageVersion(itemId, version);
        }}
        onRemoveEnhancedCopy={async (itemId) => {
          await removeEnhancedCopyFromCloud(itemId);
        }}
        onShare={(it) => setShareTarget(it)}
        onDelete={(it) => setDeleteTarget(it)}
        onToast={pushToast}
      />

      {/* Link Preview Bottom Action Sheet */}
      <TamiCloudLinkActionSheet
        target={linkSheetTarget}
        onClose={() => setLinkSheetTarget(null)}
        onCopy={(url) => void handleCopyText(url)}
        onSaveToLinks={async (target) => {
          const res = await saveLinkToCloudCategory({
            itemId: target.item?.id,
            url: target.preview.url,
            linkPreview: target.preview,
          });
          pushToast(
            res.alreadySaved
              ? 'Liên kết này đã có sẵn trong Tài liệu của tôi.'
              : 'Đã lưu liên kết vào Tài liệu của tôi · Liên kết.',
            'success'
          );
        }}
      />

      {/* 5 GB Storage Quota Modal */}
      <TamiCloudQuotaModal
        open={quotaModalOpen}
        onClose={() => setQuotaModalOpen(false)}
        quota={tamiCloudQuota}
        onOpenDocuments={() => setViewMode('documents')}
      />

      {/* Settings & Infrastructure Info Modals */}
      <TamiCloudSettingsModal
        open={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        settings={tamiCloudSettings}
        onSave={async (patch) => {
          await saveTamiCloudSettings(patch);
          pushToast('Đã lưu cài đặt Tami Cloud.', 'success');
        }}
      />

      <TamiCloudInfoModal
        open={infoModalOpen}
        onClose={() => setInfoModalOpen(false)}
        limits={tamiCloudLimits}
      />

      {/* Share to Tami Chat Modal */}
      <TamiCloudShareToChatModal
        item={shareTarget}
        conversations={conversations}
        onClose={() => setShareTarget(null)}
        onConfirmShare={async (it, convId) => {
          await shareCloudItemToChat({
            itemId: it.id,
            conversationId: convId,
            senderName: currentUser.name,
            senderAvatar: currentUser.avatarUrl,
          });
          pushToast('Đã chia sẻ từ Tami Cloud sang cuộc trò chuyện.', 'success');
        }}
      />

      {/* Rename & Delete Modals */}
      <TamiCloudRenameModal
        item={renameTarget}
        onClose={() => setRenameTarget(null)}
        onConfirm={async (itemId, newName) => {
          await renameCloudItem(itemId, newName);
          pushToast('Đã đổi tên tệp trên Tami Cloud.', 'success');
        }}
      />

      <TamiCloudDeleteConfirmModal
        item={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async (itemId) => {
          await deleteCloudItem(itemId);
          pushToast('Đã xóa tệp và cập nhật lại dung lượng Tami Cloud.', 'success');
        }}
      />
    </div>
  );
}
