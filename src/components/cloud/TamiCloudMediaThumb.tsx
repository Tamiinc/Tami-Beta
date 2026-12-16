import React, { useEffect, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  FileText,
  Film,
  Forward,
  Image as ImageIcon,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { TamiAudioPlayer } from '@/src/components/chat/TamiAudioPlayer';
import { TamiVideoPlayer } from '@/src/components/chat/TamiVideoPlayer';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import {
  downloadCloudItem,
  formatCloudBytes,
  resolveCloudSignedUrl,
} from '@/src/lib/cloud/tamiCloudService';
import type { TamiCloudItem } from '@/src/types/tami';

export function useResolvedCloudUrl(
  item: TamiCloudItem | null | undefined,
  version: 'active' | 'original' | 'enhanced' = 'active',
  enabled = true
) {
  const [url, setUrl] = useState<string>('');
  const [thumbnailUrl, setThumbnailUrl] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);

  const key = item ? `${item.id}:${version}:${item.activeVersion || 'enhanced'}:${item.updatedAtMs}` : '';

  useEffect(() => {
    if (!enabled || !item) {
      setUrl('');
      setThumbnailUrl('');
      return;
    }
    if (item.kind === 'link' || item.kind === 'text') {
      setUrl(item.url || '');
      return;
    }

    let cancelled = false;
    setLoading(true);

    resolveCloudSignedUrl(item.id, version)
      .then((res) => {
        if (cancelled) return;
        setUrl(res.url);
        setThumbnailUrl(res.thumbnailUrl || item.thumbnailUrl || '');
      })
      .catch(() => {
        if (cancelled) return;
        const fallback =
          version === 'original' || (version === 'active' && item.activeVersion === 'original')
            ? item.originalUrl || item.url || ''
            : item.url || '';
        setUrl(fallback);
        setThumbnailUrl(item.thumbnailUrl || '');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [key, enabled]);

  return { url, thumbnailUrl, loading };
}

export function TamiCloudImageThumb({
  item,
  className = '',
  onClick,
}: {
  item: TamiCloudItem;
  className?: string;
  onClick?: () => void;
}) {
  const { url, loading } = useResolvedCloudUrl(item, 'active', true);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative overflow-hidden bg-[#101218] text-left group ${className}`}
    >
      {url ? (
        <img
          src={url}
          alt={item.name}
          loading="lazy"
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-white/30">
          {loading ? (
            <TamiGradientSpinner size={20} />
          ) : (
            <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-6 h-6" />
          )}
        </div>
      )}
    </button>
  );
}

export function TamiCloudVideoThumb({
  item,
  className = '',
  onClick,
}: {
  item: TamiCloudItem;
  className?: string;
  onClick?: () => void;
}) {
  const { thumbnailUrl, loading } = useResolvedCloudUrl(item, 'active', true);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative overflow-hidden bg-[#0D1017] group ${className}`}
    >
      {thumbnailUrl ? (
        <img
          src={thumbnailUrl}
          alt={item.name}
          loading="lazy"
          className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#141720] to-[#08090C] text-white/35">
          {loading ? (
            <TamiGradientSpinner size={20} />
          ) : (
            <Film strokeWidth={TAMI_ICON_STROKE} className="w-7 h-7" />
          )}
        </div>
      )}
      <span className="absolute inset-0 flex items-center justify-center bg-black/25 group-hover:bg-black/35 transition-colors">
        <span className="w-11 h-11 rounded-full bg-white/15 backdrop-blur-md border border-white/25 flex items-center justify-center text-white shadow-lg">
          <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current translate-x-0.5">
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>
      </span>
      {item.durationSec ? (
        <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-semibold text-white tabular-nums">
          {Math.floor(item.durationSec / 60)}:{String(item.durationSec % 60).padStart(2, '0')}
        </span>
      ) : null}
    </button>
  );
}

export function TamiCloudAudioCard({
  item,
  onShare,
  onDownload,
}: {
  item: TamiCloudItem;
  onShare?: () => void;
  onDownload?: () => void;
}) {
  const { url } = useResolvedCloudUrl(item, 'active', true);
  return (
    <TamiAudioPlayer
      src={url}
      title={item.name}
      mimeType={item.mimeType}
      fileSize={item.size}
      initialDurationSec={item.durationSec || 0}
      variant="bubble"
      isVoiceMessage={item.name.toLowerCase().includes('ghi') || item.mimeType.includes('webm')}
      onDownload={onDownload}
      onForward={onShare}
    />
  );
}

export function TamiCloudPreviewModal({
  item,
  onClose,
  onSwitchVersion,
  onRemoveEnhancedCopy,
  onShare,
  onDelete,
  onToast,
}: {
  item: TamiCloudItem | null;
  onClose: () => void;
  onSwitchVersion: (itemId: string, version: 'enhanced' | 'original') => Promise<void>;
  onRemoveEnhancedCopy: (itemId: string) => Promise<void>;
  onShare: (item: TamiCloudItem) => void;
  onDelete: (item: TamiCloudItem) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}) {
  const isImage = item?.kind === 'image';
  const hasDualVersions = Boolean(item?.originalUrl && item?.originalStoragePath);
  const [compareMode, setCompareMode] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [busyVersion, setBusyVersion] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const activeUrl = useResolvedCloudUrl(item, 'active', Boolean(item));
  const enhancedUrl = useResolvedCloudUrl(item, 'enhanced', Boolean(item && isImage && hasDualVersions));
  const originalUrl = useResolvedCloudUrl(item, 'original', Boolean(item && isImage && hasDualVersions));

  useEffect(() => {
    setCompareMode(false);
    setSplitPct(50);
  }, [item?.id]);

  if (!item) return null;

  const isCurrentlyOriginal = item.activeVersion === 'original' && hasDualVersions;

  const handleDownload = async (version: 'active' | 'original' | 'enhanced' = 'active') => {
    setDownloading(true);
    try {
      await downloadCloudItem(item, version);
    } catch (err: any) {
      onToast(err?.message || 'Không thể tải tệp xuống.', 'error');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[130] bg-black/90 backdrop-blur-xl flex flex-col justify-between p-3 sm:p-5 text-white"
    >
      {/* Top Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between gap-3 max-w-5xl w-full mx-auto pb-3 border-b border-white/10"
      >
        <div className="min-w-0">
          <p className="text-sm font-bold text-white truncate">{item.name}</p>
          <p className="text-xs text-white/60 tabular-nums truncate">
            {formatCloudBytes(item.size)}
            {hasDualVersions
              ? ` · Bản gốc: ${formatCloudBytes(item.originalSize || 0)} · Tổng lưu: ${formatCloudBytes(
                  item.totalSizeBytes
                )}`
              : ''}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isImage && hasDualVersions && (
            <button
              type="button"
              onClick={() => setCompareMode((v) => !v)}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                compareMode
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                  : 'bg-white/10 border-white/15 text-white hover:bg-white/15'
              }`}
            >
              <Sparkles strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>{compareMode ? 'Thoát so sánh' : 'So sánh Trước / Sau'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownload('active')}
            className="min-h-[36px] px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            {downloading ? (
              <TamiGradientSpinner size={14} />
            ) : (
              <Download strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            )}
            <span>Tải xuống</span>
          </button>
          <LiquidGlassCloseButton size="sm" tone="dark" onClick={onClose} ariaLabel="Đóng xem trước" />
        </div>
      </div>

      {/* Center Stage */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex-1 min-h-0 flex items-center justify-center max-w-5xl w-full mx-auto py-4"
      >
        {item.kind === 'image' && (
          <div className="relative w-full h-full flex items-center justify-center">
            {compareMode && hasDualVersions && originalUrl.url && enhancedUrl.url ? (
              <div className="relative max-w-full max-h-[70dvh] aspect-auto overflow-hidden rounded-2xl border border-white/15 bg-black select-none">
                <img
                  src={enhancedUrl.url}
                  alt="T Cloud+"
                  className="max-h-[70dvh] w-auto object-contain block"
                />
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                >
                  <img
                    src={originalUrl.url}
                    alt="Bản gốc"
                    className="w-full h-full object-contain block"
                  />
                </div>
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_12px_rgba(255,255,255,0.9)] pointer-events-none"
                  style={{ left: `${splitPct}%` }}
                />
                <span className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-black/75 text-[11px] font-semibold text-white/85">
                  Ảnh gốc ({formatCloudBytes(item.originalSize || 0)})
                </span>
                <span className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-amber-500/85 text-[11px] font-bold text-black">
                  T Cloud+ ({formatCloudBytes(item.size)})
                </span>
                <input
                  type="range"
                  min={5}
                  max={95}
                  value={splitPct}
                  onChange={(e) => setSplitPct(Number(e.target.value))}
                  aria-label="Thanh trượt so sánh ảnh gốc và T Cloud+"
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 w-[75%] max-w-xs accent-amber-400 cursor-ew-resize"
                />
              </div>
            ) : activeUrl.url ? (
              <img
                src={activeUrl.url}
                alt={item.name}
                className="max-w-full max-h-[72dvh] object-contain rounded-2xl border border-white/10"
              />
            ) : (
              <TamiGradientSpinner size={28} />
            )}
          </div>
        )}

        {item.kind === 'video' && (
          <div className="w-full max-w-3xl">
            {activeUrl.url ? (
              <TamiVideoPlayer
                src={activeUrl.url}
                poster={activeUrl.thumbnailUrl}
                title={item.name}
                initialDurationSec={item.durationSec || 0}
                autoPlay
              />
            ) : (
              <div className="flex justify-center py-12">
                <TamiGradientSpinner size={28} />
              </div>
            )}
          </div>
        )}

        {item.kind === 'audio' && (
          <div className="w-full max-w-lg rounded-2xl bg-[#111319] border border-white/10 p-5">
            {activeUrl.url ? (
              <TamiAudioPlayer
                src={activeUrl.url}
                title={item.name}
                mimeType={item.mimeType}
                fileSize={item.size}
                initialDurationSec={item.durationSec || 0}
                variant="viewer"
                onDownload={() => void handleDownload('active')}
              />
            ) : (
              <div className="flex justify-center py-8">
                <TamiGradientSpinner size={26} />
              </div>
            )}
          </div>
        )}

        {item.kind === 'file' && (
          <div className="w-full max-w-2xl rounded-2xl bg-[#111319] border border-white/10 p-5 text-center space-y-4">
            {item.mimeType === 'application/pdf' && activeUrl.url ? (
              <iframe
                src={activeUrl.url}
                title={item.name}
                className="w-full h-[62dvh] rounded-xl bg-white border border-white/10"
              />
            ) : (
              <>
                <div className="w-16 h-16 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center mx-auto text-amber-300">
                  <FileText strokeWidth={TAMI_ICON_STROKE} className="w-8 h-8" />
                </div>
                <div>
                  <p className="text-base font-bold text-white">{item.name}</p>
                  <p className="text-xs text-white/60 mt-1">
                    Định dạng {(item.extension || 'tệp').toUpperCase()} · {formatCloudBytes(item.size)}
                  </p>
                  <p className="text-xs text-white/50 mt-2">
                    Định dạng tài liệu này hỗ trợ tải xuống trực tiếp để mở bằng ứng dụng chuyên dụng.
                  </p>
                </div>
              </>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void handleDownload('active')}
                className="min-h-[42px] px-5 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 text-black font-bold text-sm inline-flex items-center gap-2 hover:brightness-110 transition-all"
              >
                <Download strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                <span>Tải xuống tệp</span>
              </button>
              {activeUrl.url && (
                <a
                  href={activeUrl.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-sm font-semibold text-white inline-flex items-center gap-2 transition-colors"
                >
                  <ExternalLink strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  <span>Mở tab mới</span>
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-5xl w-full mx-auto pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2.5"
      >
        <div className="flex flex-wrap items-center gap-2">
          {isImage && hasDualVersions && (
            <>
              <button
                type="button"
                disabled={busyVersion}
                onClick={async () => {
                  setBusyVersion(true);
                  try {
                    await onSwitchVersion(
                      item.id,
                      isCurrentlyOriginal ? 'enhanced' : 'original'
                    );
                    onToast(
                      isCurrentlyOriginal
                        ? 'Đã chuyển sang bản nâng cao T Cloud+.'
                        : 'Đã khôi phục hiển thị ảnh gốc.',
                      'success'
                    );
                  } catch (err: any) {
                    onToast(err?.message || 'Không thể chuyển phiên bản.', 'error');
                  } finally {
                    setBusyVersion(false);
                  }
                }}
                className="min-h-[38px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                {isCurrentlyOriginal ? (
                  <Sparkles strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span>
                  {isCurrentlyOriginal ? 'Dùng bản T Cloud+' : 'Khôi phục bản gốc'}
                </span>
              </button>

              <button
                type="button"
                disabled={busyVersion}
                onClick={async () => {
                  setBusyVersion(true);
                  try {
                    await onRemoveEnhancedCopy(item.id);
                    onToast('Đã giữ nguyên ảnh gốc và xóa bản T Cloud+ để giải phóng dung lượng.', 'info');
                  } catch (err: any) {
                    onToast(err?.message || 'Không thể xóa bản T Cloud+.', 'error');
                  } finally {
                    setBusyVersion(false);
                  }
                }}
                className="min-h-[38px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/12 border border-white/10 text-xs font-medium text-white/80 inline-flex items-center gap-1.5"
              >
                <Check strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-white/60" />
                <span>Chỉ giữ bản gốc (giải phóng {formatCloudBytes(item.size)})</span>
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onShare(item)}
            className="min-h-[38px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
          >
            <Forward strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>Chia sẻ lên Tami Chat</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onDelete(item);
            }}
            className="min-h-[38px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs font-semibold text-rose-300 inline-flex items-center gap-1.5"
          >
            <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>Xóa</span>
          </button>
        </div>
      </div>
    </div>
  );
}
