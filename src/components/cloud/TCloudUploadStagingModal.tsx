import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Image as ImageIcon,
  Layers,
  Send,
  Sparkles,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { formatCloudBytes } from '@/src/lib/cloud/tamiCloudService';
import {
  processImageWithTCloudPlus,
  type TCloudPlusResult,
} from '@/src/lib/media/tCloudPlusProcessor';
import type { TamiCloudProcessingMode, TamiCloudQuota } from '@/src/types/tami';

export interface StagedTCloudPhotoConfirmItem {
  originalFile: File;
  uploadFile: File;
  processingMode: TamiCloudProcessingMode;
  keepOriginal: boolean;
}

interface StagingEntry {
  id: string;
  originalFile: File;
  originalUrl: string;
  originalWidth: number;
  originalHeight: number;
  enhanced?: TCloudPlusResult;
  enhancedUrl?: string;
  error?: string;
}

export function TCloudUploadStagingModal({
  open,
  files,
  quota,
  defaultMode = 'normal',
  defaultKeepOriginal = true,
  onClose,
  onConfirm,
}: {
  open: boolean;
  files: File[];
  quota: TamiCloudQuota | null;
  defaultMode?: TamiCloudProcessingMode;
  defaultKeepOriginal?: boolean;
  onClose: () => void;
  onConfirm: (items: StagedTCloudPhotoConfirmItem[]) => void;
}) {
  const [mode, setMode] = useState<TamiCloudProcessingMode>(defaultMode);
  const [keepOriginal, setKeepOriginal] = useState<boolean>(defaultKeepOriginal);
  const [entries, setEntries] = useState<StagingEntry[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [splitPct, setSplitPct] = useState(50);

  // Initialize previews when modal opens
  useEffect(() => {
    if (!open || files.length === 0) {
      setEntries([]);
      return;
    }

    setMode(defaultMode);
    setKeepOriginal(defaultKeepOriginal);
    setSelectedIndex(0);
    setSplitPct(50);

    const created: StagingEntry[] = files.map((file, idx) => ({
      id: `${idx}_${file.name}_${file.size}`,
      originalFile: file,
      originalUrl: URL.createObjectURL(file),
      originalWidth: 0,
      originalHeight: 0,
    }));
    setEntries(created);

    return () => {
      for (const item of created) {
        URL.revokeObjectURL(item.originalUrl);
        if (item.enhancedUrl) URL.revokeObjectURL(item.enhancedUrl);
      }
    };
  }, [open, files, defaultMode, defaultKeepOriginal]);

  // Run open-source Leica DSP T Cloud+ pipeline only when user chooses T Cloud+
  useEffect(() => {
    if (!open || mode !== 'tcloud_plus' || entries.length === 0) return;

    const needsProcessing = entries.some((e) => !e.enhanced && !e.error);
    if (!needsProcessing) return;

    let cancelled = false;
    setProcessing(true);

    (async () => {
      const updated = [...entries];
      for (let i = 0; i < updated.length; i++) {
        if (cancelled) break;
        const entry = updated[i];
        if (entry.enhanced || entry.error) continue;
        try {
          const result = await processImageWithTCloudPlus(entry.originalFile);
          if (cancelled) break;
          updated[i] = {
            ...entry,
            originalWidth: result.originalWidth,
            originalHeight: result.originalHeight,
            enhanced: result,
            enhancedUrl: URL.createObjectURL(result.enhancedFile),
          };
          setEntries([...updated]);
        } catch (err: any) {
          if (cancelled) break;
          updated[i] = {
            ...entry,
            error: err?.message || 'Không thể xử lý T Cloud+ cho ảnh này.',
          };
          setEntries([...updated]);
        }
      }
      if (!cancelled) setProcessing(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [open, mode, entries.length]);

  const activeEntry = entries[selectedIndex] || entries[0];

  const storageSummary = useMemo(() => {
    let originalTotal = 0;
    let enhancedTotal = 0;
    let plannedUploadTotal = 0;

    for (const e of entries) {
      originalTotal += e.originalFile.size;
      const enhSize = e.enhanced?.enhancedFile.size || e.originalFile.size;
      enhancedTotal += enhSize;

      if (mode === 'tcloud_plus' && e.enhanced) {
        plannedUploadTotal += keepOriginal
          ? e.originalFile.size + e.enhanced.enhancedFile.size
          : e.enhanced.enhancedFile.size;
      } else {
        plannedUploadTotal += e.originalFile.size;
      }
    }

    const freeBytes = quota?.freeBytes ?? 5 * 1024 * 1024 * 1024;
    const exceedsQuota = plannedUploadTotal > freeBytes;
    return {
      originalTotal,
      enhancedTotal,
      plannedUploadTotal,
      freeBytes,
      exceedsQuota,
    };
  }, [entries, mode, keepOriginal, quota]);

  if (!open || files.length === 0) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tải ảnh lên Tami Cloud"
      maxWidthClass="max-w-2xl"
      darkSurface
    >
      <div className="space-y-4 py-1 text-white">
        {/* Mode Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setMode('normal')}
            className={`p-3 rounded-2xl border text-left transition-all ${
              mode === 'normal'
                ? 'bg-white/14 border-white/45 shadow-sm'
                : 'bg-[#0D0F14] border-white/10 hover:border-white/25'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-white/80" />
                Thông thường
              </span>
              {mode === 'normal' && <Check strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-400" />}
            </div>
            <p className="text-[11px] text-white/60 mt-1">
              Giữ nguyên dữ liệu và chất lượng ảnh gốc ban đầu.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMode('tcloud_plus')}
            className={`p-3 rounded-2xl border text-left transition-all ${
              mode === 'tcloud_plus'
                ? 'bg-gradient-to-br from-amber-500/20 to-rose-500/15 border-amber-400/60 shadow-sm'
                : 'bg-[#0D0F14] border-white/10 hover:border-white/25'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                <Sparkles strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                T Cloud+ (Nâng cao chất lượng)
              </span>
              {mode === 'tcloud_plus' && (
                <Check strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-300" />
              )}
            </div>
            <p className="text-[11px] text-white/70 mt-1">
              Tăng sắc nét, khử nhiễu, cân màu tự nhiên chuẩn Leica · Không biến đổi khuôn mặt.
            </p>
          </button>
        </div>

        {/* Before / After Preview Stage */}
        {activeEntry && (
          <div className="rounded-2xl bg-black border border-white/10 overflow-hidden">
            <div className="relative h-[260px] sm:h-[320px] flex items-center justify-center overflow-hidden bg-black">
              {mode === 'tcloud_plus' && activeEntry.enhancedUrl ? (
                <>
                  <img
                    src={activeEntry.enhancedUrl}
                    alt="T Cloud+"
                    className="max-h-full max-w-full object-contain select-none"
                  />
                  <div
                    className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none"
                    style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                  >
                    <img
                      src={activeEntry.originalUrl}
                      alt="Ảnh gốc"
                      className="max-h-full max-w-full object-contain select-none"
                    />
                  </div>
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_10px_rgba(255,255,255,0.9)] pointer-events-none"
                    style={{ left: `${splitPct}%` }}
                  />
                  <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 text-[11px] font-semibold text-white/85">
                    Trước ({formatCloudBytes(activeEntry.originalFile.size)})
                  </span>
                  <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-amber-400 text-[11px] font-bold text-black">
                    T Cloud+ ({formatCloudBytes(activeEntry.enhanced!.enhancedFile.size)})
                  </span>
                  <input
                    type="range"
                    min={5}
                    max={95}
                    value={splitPct}
                    onChange={(e) => setSplitPct(Number(e.target.value))}
                    aria-label="So sánh trước và sau T Cloud+"
                    className="absolute bottom-2.5 left-1/2 -translate-x-1/2 w-[78%] max-w-xs accent-amber-400 cursor-ew-resize"
                  />
                </>
              ) : (
                <>
                  <img
                    src={activeEntry.originalUrl}
                    alt={activeEntry.originalFile.name}
                    className="max-h-full max-w-full object-contain"
                  />
                  {mode === 'tcloud_plus' && processing && (
                    <div className="absolute inset-0 bg-black/65 backdrop-blur-sm flex flex-col items-center justify-center gap-2">
                      <TamiGradientSpinner size={26} />
                      <p className="text-xs font-semibold text-amber-200">
                        Đang xử lý ảnh chất lượng T Cloud+...
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>

            {mode === 'tcloud_plus' && activeEntry.enhanced && (
              <div className="p-3 bg-[#0D0F14] border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="text-white/70">
                  {activeEntry.enhanced.appliedAdjustments.slice(0, 3).join(' · ')}
                </div>
                <div className="text-amber-300 font-semibold tabular-nums">
                  {activeEntry.enhanced.enhancedWidth}×{activeEntry.enhanced.enhancedHeight}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Thumbnail strip when uploading multiple photos */}
        {entries.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {entries.map((entry, idx) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setSelectedIndex(idx)}
                className={`w-14 h-14 rounded-xl overflow-hidden shrink-0 border-2 transition-all ${
                  selectedIndex === idx ? 'border-amber-400 scale-105' : 'border-white/15 opacity-75'
                }`}
              >
                <img
                  src={entry.enhancedUrl && mode === 'tcloud_plus' ? entry.enhancedUrl : entry.originalUrl}
                  alt={entry.originalFile.name}
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        {/* Keep Original option & Clear Storage Cost Breakdown */}
        <div className="rounded-2xl bg-[#0D0F14] border border-white/10 p-3.5 space-y-2.5 text-xs">
          {mode === 'tcloud_plus' && (
            <label className="flex items-start justify-between gap-3 pb-2.5 border-b border-white/10 cursor-pointer">
              <div>
                <p className="font-bold text-white flex items-center gap-1.5">
                  <Layers strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Giữ lại ảnh gốc để khôi phục</span>
                </p>
                <p className="text-[11px] text-white/55 mt-0.5">
                  Ảnh gốc không bao giờ bị tự ý xóa. Nếu giữ cả hai bản, Tami Cloud sẽ tính tổng dung lượng của cả ảnh gốc và bản T Cloud+.
                </p>
              </div>
              <input
                type="checkbox"
                checked={keepOriginal}
                onChange={(e) => setKeepOriginal(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-amber-400 shrink-0"
              />
            </label>
          )}

          <div className="flex items-center justify-between">
            <span className="text-white/60">Dung lượng ảnh gốc</span>
            <span className="font-semibold text-white tabular-nums">
              {formatCloudBytes(storageSummary.originalTotal)}
            </span>
          </div>

          {mode === 'tcloud_plus' && (
            <div className="flex items-center justify-between">
              <span className="text-white/60">Dung lượng sau T Cloud+</span>
              <span className="font-semibold text-amber-300 tabular-nums">
                {processing ? 'Đang tính...' : formatCloudBytes(storageSummary.enhancedTotal)}
              </span>
            </div>
          )}

          <div className="flex items-center justify-between pt-1.5 border-t border-white/10">
            <span className="font-bold text-white">Tổng dung lượng sẽ lưu</span>
            <span
              className={`font-extrabold tabular-nums ${
                storageSummary.exceedsQuota ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {formatCloudBytes(storageSummary.plannedUploadTotal)}
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px] text-white/55">
            <span>Dung lượng còn trống trên Tami Cloud</span>
            <span className="tabular-nums">{formatCloudBytes(storageSummary.freeBytes)}</span>
          </div>
        </div>

        {storageSummary.exceedsQuota && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 flex items-start gap-2 text-xs text-rose-200">
            <AlertTriangle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Không đủ dung lượng Tami Cloud để lưu ({formatCloudBytes(storageSummary.plannedUploadTotal)} vượt quá{' '}
              {formatCloudBytes(storageSummary.freeBytes)} còn trống). Hãy tắt bớt bản sao hoặc giải phóng dung lượng trước khi lưu.
            </span>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={processing || storageSummary.exceedsQuota}
            onClick={() => {
              const staged: StagedTCloudPhotoConfirmItem[] = entries.map((e) => {
                if (mode === 'tcloud_plus' && e.enhanced) {
                  return {
                    originalFile: e.originalFile,
                    uploadFile: e.enhanced.enhancedFile,
                    processingMode: 'tcloud_plus',
                    keepOriginal,
                  };
                }
                return {
                  originalFile: e.originalFile,
                  uploadFile: e.originalFile,
                  processingMode: 'normal',
                  keepOriginal: false,
                };
              });
              onConfirm(staged);
            }}
            className="min-h-[40px] px-5 rounded-xl bg-gradient-to-r from-[#FF9F0A] to-[#FF2E4C] text-black text-xs font-bold inline-flex items-center gap-2 hover:brightness-110 transition-all disabled:opacity-45"
          >
            <Send strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>
              {mode === 'tcloud_plus'
                ? `Lưu ${entries.length} ảnh T Cloud+`
                : `Tải lên ${entries.length} ảnh gốc`}
            </span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
