import React, { useEffect, useRef, useState } from 'react';
import { Check, ImagePlus, RotateCcw, Shield, UploadCloud } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { uploadImageToCloudinary } from '@/src/lib/firebase/mediaService';
import wallpaperObsidianSilk from '@/src/assets/images/wallpaper_obsidian_silk_1796810837355.jpg';
import wallpaperAmberNocturne from '@/src/assets/images/wallpaper_amber_nocturne_1796810837229.jpg';
import wallpaperIndigoMist from '@/src/assets/images/wallpaper_indigo_mist_1796810836028.jpg';
import wallpaperCarbonWeave from '@/src/assets/images/wallpaper_carbon_weave_1796810838194.jpg';

export const BUILTIN_DARK_WALLPAPERS = [
  {
    id: 'obsidian-silk',
    name: 'Lụa Đen Obsidian',
    url: wallpaperObsidianSilk,
  },
  {
    id: 'amber-nocturne',
    name: 'Đêm Hổ Phách',
    url: wallpaperAmberNocturne,
  },
  {
    id: 'indigo-mist',
    name: 'Sương Chàm Đêm',
    url: wallpaperIndigoMist,
  },
  {
    id: 'carbon-weave',
    name: 'Sợi Carbon Tối',
    url: wallpaperCarbonWeave,
  },
] as const;

interface WallpaperPickerModalProps {
  open: boolean;
  onClose: () => void;
  currentWallpaperUrl?: string | null;
  onApplyWallpaper: (wallpaperUrl: string | null) => Promise<void>;
  onError?: (msg: string) => void;
}

export function WallpaperPickerModal({
  open,
  onClose,
  currentWallpaperUrl,
  onApplyWallpaper,
  onError,
}: WallpaperPickerModalProps) {
  const [selectedUrl, setSelectedUrl] = useState<string | null>(currentWallpaperUrl || null);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedUrl(currentWallpaperUrl || null);
      setLocalError(null);
      setUploadPct(0);
    }
  }, [open, currentWallpaperUrl]);

  const handleUploadCustom = async (file: File) => {
    setLocalError(null);
    setUploading(true);
    setUploadPct(0);
    try {
      const res = await uploadImageToCloudinary({
        file,
        fileName: file.name || 'chat_wallpaper.jpg',
        targetType: 'wallpaper',
        onProgress: (pct) => setUploadPct(pct),
      });
      setSelectedUrl(res.secure_url);
    } catch (err: any) {
      const msg = err?.message || 'Không thể tải hình nền lên máy chủ.';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    if (saving || uploading) return;
    setLocalError(null);
    setSaving(true);
    try {
      await onApplyWallpaper(selectedUrl || null);
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'Không thể lưu hình nền cuộc trò chuyện.';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = async () => {
    if (saving || uploading) return;
    setLocalError(null);
    setSaving(true);
    try {
      await onApplyWallpaper(null);
      setSelectedUrl(null);
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'Không thể khôi phục hình nền mặc định.';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Đổi hình nền cuộc trò chuyện"
      maxWidthClass="max-w-xl"
      darkSurface
    >
      <div className="space-y-4">
        {/* Live Preview Window */}
        <div
          className="relative h-44 rounded-2xl overflow-hidden border border-white/[0.1] bg-[#0E1017] p-4 flex flex-col justify-end gap-2"
          style={
            selectedUrl
              ? {
                  backgroundImage: `linear-gradient(180deg, rgba(11,13,19,0.35), rgba(11,13,19,0.72)), url(${selectedUrl})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }
              : undefined
          }
        >
          <span className="absolute top-2.5 left-3 text-[11px] font-semibold text-[#B8BFD0] bg-black/45 px-2.5 py-1 rounded-lg backdrop-blur-md">
            Xem trước hình nền
          </span>
          <div className="self-start max-w-[72%] px-3.5 py-2 rounded-2xl rounded-bl-md bg-[#1C202E]/92 border border-white/[0.08] text-xs text-[#F4F6FB]">
            Xin chào! Hình nền tối rất dễ đọc.
          </div>
          <div className="self-end max-w-[72%] px-3.5 py-2 rounded-2xl rounded-br-md tami-gradient text-xs text-white font-medium shadow-md">
            Đã áp dụng giao diện Dark Mode đồng nhất.
          </div>
        </div>

        {/* Preset Gallery */}
        <div className="space-y-2">
          <p className="text-xs font-bold text-[#B8BFD0]">Bộ sưu tập hình nền tối</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {BUILTIN_DARK_WALLPAPERS.map((wp) => {
              const active = selectedUrl === wp.url;
              return (
                <button
                  key={wp.id}
                  type="button"
                  onClick={() => setSelectedUrl(wp.url)}
                  className={`group relative rounded-xl overflow-hidden border text-left transition-all ${
                    active
                      ? 'border-[#22C55E] ring-2 ring-[#22C55E]/40'
                      : 'border-white/[0.1] hover:border-white/30'
                  }`}
                >
                  <div className="aspect-[16/10] w-full bg-[#151824] overflow-hidden">
                    <img
                      src={wp.url}
                      alt={wp.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                  </div>
                  <div className="px-2 py-1.5 bg-[#171A25] flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-[#F4F6FB] truncate">
                      {wp.name}
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Upload */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-2xl bg-[#1A1E2B] border border-white/[0.08]">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadCustom(f);
              e.target.value = '';
            }}
          />
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/[0.06] flex items-center justify-center text-[#4ADE80] shrink-0">
              {uploading ? <TamiGradientSpinner size={18} /> : <ImagePlus className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#F4F6FB]">Tải ảnh cá nhân lên</p>
              <p className="text-[11px] text-[#8A93A6]">
                {uploading ? `Đang tải lên (${uploadPct}%)...` : 'PNG, JPG, WebP tối đa 20MB'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={uploading || saving}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[36px] px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
          >
            <UploadCloud strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>Chọn ảnh</span>
          </button>
        </div>

        <p className="text-[11px] text-[#8A93A6] flex items-center gap-1.5 px-1">
          <Shield strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#8A93A6] shrink-0" />
          <span>Hình nền chỉ hiển thị riêng trên tài khoản và các thiết bị đã đăng nhập của bạn.</span>
        </p>

        {localError && (
          <p className="text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-3 py-2">
            {localError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
          <button
            type="button"
            disabled={saving || uploading || !currentWallpaperUrl}
            onClick={() => void handleResetDefault()}
            className="min-h-[40px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-[#B8BFD0] hover:text-white inline-flex items-center gap-1.5 disabled:opacity-40 transition-colors"
          >
            <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>Khôi phục mặc định</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-[#B8BFD0] transition-colors"
            >
              Hủy
            </button>
            <GradientButton
              size="sm"
              disabled={saving || uploading}
              onClick={() => void handleSave()}
            >
              {saving ? 'Đang lưu...' : 'Áp dụng'}
            </GradientButton>
          </div>
        </div>
      </div>
    </Modal>
  );
}
