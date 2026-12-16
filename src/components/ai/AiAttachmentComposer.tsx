import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Paperclip,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  AI_FILE_ACCEPT,
  AI_MAX_ATTACHMENTS,
  formatAiFileSize,
  prepareAiAttachmentsFromFiles,
  type AiAttachmentItem,
} from '@/src/lib/ai/aiClient';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';

interface AiAttachmentComposerProps {
  attachments: AiAttachmentItem[];
  onChange: React.Dispatch<React.SetStateAction<AiAttachmentItem[]>>;
  consentApproved: boolean;
  onConsentChange: (approved: boolean) => void;
  onToast?: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  acceptImagesOnly?: boolean;
  helperLabel?: string;
  compact?: boolean;
}

function getDocBadgeIcon(item: AiAttachmentItem) {
  const fmt = item.formatLabel.toUpperCase();
  if (fmt === 'XLS' || fmt === 'XLSX' || fmt === 'CSV') {
    return <FileSpreadsheet strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-500 shrink-0" />;
  }
  if (item.kind === 'code') {
    return <FileCode2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80] shrink-0" />;
  }
  return <FileText strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#22C55E] shrink-0" />;
}

export function AiAttachmentComposer({
  attachments,
  onChange,
  consentApproved,
  onConsentChange,
  onToast,
  acceptImagesOnly = false,
  helperLabel,
  compact = false,
}: AiAttachmentComposerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState('');
  const [retakeTargetId, setRetakeTargetId] = useState<string | null>(null);
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (!cameraOpen || capturedPreview) {
      return;
    }
    let cancelled = false;
    setCameraError('');

    const startStream = async () => {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setCameraError('Trình duyệt không hỗ trợ mở camera trực tiếp. Hãy chọn ảnh từ thiết bị.');
        return;
      }
      stopCameraStream();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        if (!cancelled) {
          setCameraError(
            'Không có quyền truy cập camera hoặc thiết bị không có camera. Bạn vẫn có thể chọn ảnh từ thư viện.'
          );
        }
      }
    };

    void startStream();
    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [cameraOpen, facingMode, capturedPreview]);

  useEffect(() => {
    return () => stopCameraStream();
  }, []);

  const handleFilesSelected = async (files: FileList | null, fromCamera = false, replaceId?: string | null) => {
    if (!files || files.length === 0) return;
    const { items, errors } = await prepareAiAttachmentsFromFiles(files, {
      existingCount: replaceId ? Math.max(0, attachments.length - 1) : attachments.length,
      fromCamera,
    });

    if (errors.length > 0) {
      onToast?.(errors[0], 'error');
    }

    if (items.length > 0) {
      onChange((prev) => {
        if (replaceId) {
          return prev.map((existing) => (existing.id === replaceId ? items[0] : existing));
        }
        return [...prev, ...items].slice(0, AI_MAX_ATTACHMENTS);
      });
    }
  };

  const handleSnapPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `tami-camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
        const preview = canvas.toDataURL('image/jpeg', 0.9);
        stopCameraStream();
        setCapturedFile(file);
        setCapturedPreview(preview);
      },
      'image/jpeg',
      0.9
    );
  };

  const handleConfirmCaptured = async () => {
    if (!capturedFile) return;
    const targetReplace = retakeTargetId;
    const dt = new DataTransfer();
    dt.items.add(capturedFile);
    await handleFilesSelected(dt.files, true, targetReplace);
    setCapturedPreview(null);
    setCapturedFile(null);
    setRetakeTargetId(null);
    setCameraOpen(false);
  };

  const closeCameraModal = () => {
    stopCameraStream();
    setCapturedPreview(null);
    setCapturedFile(null);
    setRetakeTargetId(null);
    setCameraError('');
    setCameraOpen(false);
  };

  const removeAttachment = (id: string) => {
    onChange((prev) => prev.filter((item) => item.id !== id));
  };

  return (
    <div className="space-y-2.5">
      {/* Hidden multi-file and mobile camera fallback inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={acceptImagesOnly ? 'image/png,image/jpeg,image/webp' : AI_FILE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files, false);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraFallbackInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files, true, retakeTargetId);
          setRetakeTargetId(null);
          setCameraOpen(false);
          e.target.value = '';
        }}
      />

      {/* Explicit Privacy Consent Guard */}
      {!consentApproved && (
        <div className="rounded-2xl px-3.5 py-2.5 tami-glass-subtle border border-[#22C55E]/35 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <ShieldAlert strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5 sm:mt-0" />
            <p className="text-[var(--tami-text-secondary)] leading-snug">
              Tệp và nội dung chỉ được gửi tới mô hình AI khi bạn cho phép và chủ động bấm Gửi.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onConsentChange(true)}
            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white font-bold shrink-0 inline-flex items-center justify-center gap-1.5 shadow-sm hover:brightness-105 active:scale-95 transition-all"
          >
            <Check strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>Cho phép xử lý AI</span>
          </button>
        </div>
      )}

      {/* Compact Multi-File & Camera Preview Tray */}
      {attachments.length > 0 && (
        <div className="rounded-2xl p-2.5 tami-glass-subtle border border-[var(--tami-glass-border)] max-h-40 overflow-y-auto">
          <div className="flex flex-wrap gap-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="group relative flex items-center gap-2.5 p-2 rounded-xl tami-glass border border-[var(--tami-glass-border)] max-w-full sm:max-w-[270px]"
              >
                {att.kind === 'image' && att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    className="w-12 h-12 rounded-xl object-cover shrink-0 border border-white/15"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#16A34A]/15 via-[#22C55E]/15 to-[#DC2626]/15 border border-[#22C55E]/30 flex flex-col items-center justify-center shrink-0">
                    {getDocBadgeIcon(att)}
                    <span className="text-[9px] font-extrabold text-[var(--tami-text-secondary)] mt-0.5 leading-none">
                      {att.formatLabel.slice(0, 4)}
                    </span>
                  </div>
                )}

                <div className="min-w-0 flex-1 pr-1">
                  <p className="text-xs font-bold text-[var(--tami-text-primary)] truncate">
                    {att.name}
                  </p>
                  <div className="flex items-center gap-1.5 text-[10px] text-[var(--tami-text-muted)] tabular-nums mt-0.5">
                    <span>{formatAiFileSize(att.size)}</span>
                    <span>·</span>
                    <span
                      className={
                        att.status === 'error'
                          ? 'text-red-400 font-bold'
                          : att.status === 'processing'
                            ? 'text-[#4ADE80] font-bold'
                            : att.status === 'done'
                              ? 'text-emerald-500 font-bold'
                              : 'text-[var(--tami-accent-text)] font-semibold'
                      }
                    >
                      {att.status === 'processing'
                        ? 'Đang xử lý'
                        : att.status === 'done'
                          ? 'Đã xử lý'
                          : att.status === 'error'
                            ? 'Lỗi tệp'
                            : 'Sẵn sàng'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {att.kind === 'image' && (
                    <button
                      type="button"
                      onClick={() => {
                        setRetakeTargetId(att.id);
                        setCapturedPreview(null);
                        setCameraOpen(true);
                      }}
                      title="Chụp lại ảnh"
                      aria-label="Chụp lại ảnh"
                      className="w-7 h-7 rounded-lg tami-glass-subtle hover:bg-[var(--tami-glass)] text-[var(--tami-text-secondary)] hover:text-[var(--tami-accent-text)] flex items-center justify-center transition-colors"
                    >
                      <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeAttachment(att.id)}
                    title="Xóa tệp"
                    aria-label="Xóa tệp"
                    className="w-7 h-7 rounded-lg tami-glass-subtle hover:bg-red-500/15 text-[var(--tami-text-muted)] hover:text-red-500 flex items-center justify-center transition-colors"
                  >
                    <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Attachment Trigger Bar: File Select + Live Camera side-by-side */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={`${compact ? 'min-h-[36px] px-3' : 'min-h-[40px] px-3.5'} rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-2 text-[var(--tami-text-primary)]`}
          >
            <Paperclip strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#22C55E]" />
            <span>{acceptImagesOnly ? 'Chọn ảnh' : 'Chọn nhiều tệp / ảnh'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setRetakeTargetId(null);
              setCapturedPreview(null);
              setCameraOpen(true);
            }}
            className={`${compact ? 'min-h-[36px] px-3' : 'min-h-[40px] px-3.5'} rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-2 text-[var(--tami-text-primary)]`}
          >
            <Camera strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
            <span>Chụp ảnh</span>
          </button>
        </div>

        <span className="text-[11px] text-[var(--tami-text-muted)]">
          {helperLabel ||
            (acceptImagesOnly
              ? `PNG, JPG, WebP (${attachments.length}/${AI_MAX_ATTACHMENTS})`
              : `PDF, DOC/DOCX, PPT/PPTX, XLS/XLSX, TXT, Code, Ảnh (${attachments.length}/${AI_MAX_ATTACHMENTS})`)}
        </span>
      </div>

      {/* Live Camera Capture Liquid Glass Modal */}
      {cameraOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
          onClick={closeCameraModal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-3xl tami-glass-strong border border-[var(--tami-glass-border)] p-4 sm:p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white flex items-center justify-center">
                  <Camera strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--tami-text-primary)]">
                    Chụp ảnh trực tiếp cho Tami AI
                  </h3>
                  <p className="text-[11px] text-[var(--tami-text-muted)]">
                    Ảnh sẽ hiển thị xem trước và chỉ gửi khi bạn bấm Gửi
                  </p>
                </div>
              </div>
              <LiquidGlassCloseButton
                size="sm"
                onClick={closeCameraModal}
                ariaLabel="Đóng camera"
              />
            </div>

            <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] flex items-center justify-center border border-white/10">
              {capturedPreview ? (
                <img
                  src={capturedPreview}
                  alt="Ảnh vừa chụp"
                  className="w-full h-full object-contain"
                />
              ) : cameraError ? (
                <div className="p-6 text-center space-y-3">
                  <p className="text-xs sm:text-sm text-white/80 leading-relaxed">{cameraError}</p>
                  <button
                    type="button"
                    onClick={() => cameraFallbackInputRef.current?.click()}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white text-xs font-bold inline-flex items-center gap-2"
                  >
                    <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                    <span>Chọn ảnh / Mở camera hệ thống</span>
                  </button>
                </div>
              ) : (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {capturedPreview ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCapturedPreview(null);
                      setCapturedFile(null);
                    }}
                    className="px-4 py-2.5 rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-2"
                  >
                    <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                    <span>Chụp lại</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmCaptured()}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-md"
                  >
                    <Check strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                    <span>Dùng ảnh này</span>
                  </button>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                      }
                      className="px-3 py-2 rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                      <span>Đổi camera</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraFallbackInputRef.current?.click()}
                      className="px-3 py-2 rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                      <span>Thư viện</span>
                    </button>
                  </div>

                  {!cameraError && (
                    <button
                      type="button"
                      onClick={handleSnapPhoto}
                      className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-md hover:brightness-105 active:scale-95 transition-all"
                    >
                      <Camera strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                      <span>Chụp ngay</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
