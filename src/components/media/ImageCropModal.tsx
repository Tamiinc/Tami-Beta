import React, { useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, RotateCw, UploadCloud, ZoomIn, ZoomOut } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';

interface ImageCropModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  aspectRatio: number; // e.g., 1 for avatar, 16/6 for cover, 16/10 for chat wallpaper
  circleMask?: boolean;
  outputWidth?: number;
  initialFile?: File | null;
  initialImageUrl?: string | null;
  darkSurface?: boolean;
  onSaveCropped: (blob: Blob, onProgress: (pct: number) => void) => Promise<void>;
}

export function ImageCropModal({
  open,
  onClose,
  title,
  aspectRatio,
  circleMask = false,
  outputWidth = 1024,
  initialFile = null,
  initialImageUrl = null,
  darkSurface = false,
  onSaveCropped,
}: ImageCropModalProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [isObjectUrl, setIsObjectUrl] = useState(false);
  const [useCorsAttr, setUseCorsAttr] = useState(true);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0); // 0, 90, 180, 270
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadFile = (file: File) => {
    const mime = (file.type || '').toLowerCase().split(';')[0].trim();
    const ext = (file.name || '').split('.').pop()?.toLowerCase() || '';
    const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
    const allowedExts = new Set(['jpg', 'jpeg', 'png', 'webp']);
    if (!allowedMimes.has(mime) && !allowedExts.has(ext)) {
      setErrorMsg('Vui lòng chọn tệp hình ảnh hợp lệ (JPEG, JPG, PNG, WebP).');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setErrorMsg('Dung lượng ảnh vượt quá giới hạn tối đa 20 MB.');
      return;
    }
    setErrorMsg('');
    if (imageUrl && isObjectUrl) URL.revokeObjectURL(imageUrl);
    const nextUrl = URL.createObjectURL(file);
    setImageUrl(nextUrl);
    setIsObjectUrl(true);
    setUseCorsAttr(false);
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
  };

  useEffect(() => {
    if (open && initialFile) {
      loadFile(initialFile);
    } else if (open && !initialFile && initialImageUrl) {
      setErrorMsg('');
      setImageUrl(initialImageUrl);
      setIsObjectUrl(false);
      setUseCorsAttr(true);
      setZoom(1);
      setRotation(0);
      setOffset({ x: 0, y: 0 });
    }
    if (!open && imageUrl) {
      if (isObjectUrl) URL.revokeObjectURL(imageUrl);
      setImageUrl(null);
      setIsObjectUrl(false);
      setUseCorsAttr(true);
      setProgress(0);
      setSaving(false);
    }
  }, [open, initialFile, initialImageUrl]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!imageUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setOffset({
      x: Math.max(-320, Math.min(320, dragRef.current.origX + dx)),
      y: Math.max(-320, Math.min(320, dragRef.current.origY + dy)),
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const exportCroppedBlob = async (): Promise<Blob> => {
    const img = imgRef.current;
    const stage = stageRef.current;
    if (!img || !stage) throw new Error('Không thể đọc hình ảnh để cắt.');

    const outW = outputWidth;
    const outH = Math.round(outputWidth / aspectRatio);
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');

    const stageRect = stage.getBoundingClientRect();
    const scaleFactor = outW / Math.max(1, stageRect.width);

    ctx.fillStyle = '#0b0d12';
    ctx.fillRect(0, 0, outW, outH);

    // Match CSS object-cover baseline scale + zoom + rotation + offset
    const rad = (rotation * Math.PI) / 180;
    const rotSwap = rotation % 180 !== 0;
    const effW = rotSwap ? naturalSize.h : naturalSize.w;
    const effH = rotSwap ? naturalSize.w : naturalSize.h;

    const coverScale = Math.max(stageRect.width / effW, stageRect.height / effH);
    const finalScale = coverScale * zoom * scaleFactor;

    ctx.save();
    ctx.translate(outW / 2 + offset.x * scaleFactor, outH / 2 + offset.y * scaleFactor);
    ctx.rotate(rad);
    ctx.scale(finalScale, finalScale);
    ctx.drawImage(img, -naturalSize.w / 2, -naturalSize.h / 2);
    ctx.restore();

    try {
      return await new Promise<Blob>((resolve, reject) => {
        try {
          canvas.toBlob(
            (blob) => {
              if (blob) resolve(blob);
              else reject(new Error('Không thể xuất ảnh đã cắt.'));
            },
            'image/jpeg',
            0.92
          );
        } catch (err) {
          reject(err);
        }
      });
    } catch (err: any) {
      if (err?.name === 'SecurityError' || String(err?.message || '').toLowerCase().includes('tainted')) {
        throw new Error(
          'Ảnh hiện tại từ URL không hỗ trợ cắt trực tiếp — vui lòng nhấn "Đổi ảnh khác" để chọn ảnh từ thiết bị.'
        );
      }
      throw err;
    }
  };

  const handleConfirmSave = async () => {
    if (!imageUrl) return;
    setSaving(true);
    setProgress(0);
    setErrorMsg('');
    try {
      const blob = await exportCroppedBlob();
      await onSaveCropped(blob, (pct) => setProgress(pct));
      setProgress(100);
      onClose();
    } catch (err: any) {
      if (err?.message !== 'UPLOAD_CANCELLED') {
        setErrorMsg(err?.message || 'Không thể tải ảnh lên máy chủ lưu trữ.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-xl" darkSurface={darkSurface}>
      <div className="space-y-4">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/jpg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) loadFile(f);
            e.target.value = '';
          }}
        />

        {!imageUrl ? (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-12 rounded-2xl border-2 border-dashed border-[var(--tami-glass-border)] hover:border-[#22C55E] transition-colors flex flex-col items-center justify-center gap-3 text-center px-4"
          >
            <div className="w-12 h-12 rounded-2xl tami-gradient-soft flex items-center justify-center text-[#16A34A] dark:text-[#4ADE80]">
              <UploadCloud className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-[var(--tami-text-primary)]">
                Chọn ảnh từ thiết bị
              </p>
              <p className="text-xs text-[var(--tami-text-muted)] mt-1">
                Hỗ trợ xem trước, kéo căn chỉnh vị trí, phóng to/thu nhỏ và xoay trước khi lưu
              </p>
            </div>
          </button>
        ) : (
          <>
            {/* Interactive Crop / Pan Viewport */}
            <div className="relative flex items-center justify-center bg-[#090b10] rounded-2xl p-3 overflow-hidden select-none">
              <div
                ref={stageRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={{ aspectRatio: String(aspectRatio) }}
                className={`relative w-full max-h-[340px] overflow-hidden cursor-grab active:cursor-grabbing touch-none border-2 border-white/55 shadow-xl ${
                  circleMask ? 'rounded-full max-w-[280px] mx-auto' : 'rounded-xl'
                }`}
              >
                <img
                  ref={imgRef}
                  src={imageUrl}
                  alt="Xem trước ảnh"
                  crossOrigin={!isObjectUrl && useCorsAttr ? 'anonymous' : undefined}
                  draggable={false}
                  onLoad={(e) =>
                    setNaturalSize({
                      w: e.currentTarget.naturalWidth || 1,
                      h: e.currentTarget.naturalHeight || 1,
                    })
                  }
                  onError={() => {
                    if (!isObjectUrl && useCorsAttr) {
                      setUseCorsAttr(false);
                    }
                  }}
                  style={{
                    transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) rotate(${rotation}deg) scale(${zoom})`,
                  }}
                  className="absolute top-1/2 left-1/2 max-w-none w-full h-full object-cover pointer-events-none select-none"
                />
                {/* Rule-of-thirds subtle alignment grid */}
                <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-30">
                  <div className="border-r border-b border-white/40" />
                  <div className="border-r border-b border-white/40" />
                  <div className="border-b border-white/40" />
                  <div className="border-r border-b border-white/40" />
                  <div className="border-r border-b border-white/40" />
                  <div className="border-b border-white/40" />
                  <div className="border-r border-white/40" />
                  <div className="border-r border-white/40" />
                  <div />
                </div>
              </div>
            </div>

            <p className="text-[11px] text-center text-[var(--tami-text-muted)]">
              Kéo trực tiếp trên ảnh để thay đổi vị trí hiển thị
            </p>

            {/* Zoom & Rotation Controls */}
            <div className="space-y-3 tami-glass-subtle p-3.5 rounded-2xl">
              <div className="flex items-center gap-3">
                <ZoomOut className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(parseFloat(e.target.value))}
                  aria-label="Phóng to thu nhỏ ảnh"
                  style={{ ['--range-pct' as any]: `${((zoom - 1) / 2) * 100}%` }}
                  className="tami-range flex-1"
                />
                <ZoomIn className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
                <span className="text-xs font-mono tabular-nums w-11 text-right">
                  {zoom.toFixed(1)}x
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    className="min-h-[36px] px-3.5 rounded-full tami-glass-btn text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Xoay 90°</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setRotation(0);
                      setOffset({ x: 0, y: 0 });
                    }}
                    className="min-h-[36px] px-3.5 rounded-full tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5 text-[var(--tami-text-secondary)]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Đặt lại</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[36px] px-3.5 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-accent-text)]"
                >
                  Đổi ảnh khác
                </button>
              </div>
            </div>

            {saving && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className="inline-flex items-center gap-2">
                    <TamiGradientSpinner size={18} />
                    <span>
                      {progress >= 100 ? 'Đã tải ảnh lên hoàn tất' : 'Đang tải ảnh lên...'}
                    </span>
                  </span>
                  <span className="tabular-nums">{progress}%</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-black/20 overflow-hidden">
                  <div
                    className="h-full tami-gradient transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}
          </>
        )}

        {errorMsg && (
          <p className="text-xs font-semibold text-red-500 text-center" role="alert">
            {errorMsg}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--tami-divider)]">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
          >
            Hủy
          </button>
          <GradientButton
            size="sm"
            disabled={!imageUrl || saving}
            onClick={() => void handleConfirmSave()}
          >
            {saving ? (
              <>
                <span className="w-5 h-5 rounded-md bg-black/25 inline-flex items-center justify-center shrink-0">
                  <TamiGradientSpinner size={16} />
                </span>
                <span>Đang lưu...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>Lưu hình ảnh</span>
              </>
            )}
          </GradientButton>
        </div>
      </div>
    </Modal>
  );
}
