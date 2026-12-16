import React, { useState } from 'react';
import { ImageUploadQuality } from '@/src/types/tami';
import { X, Check, Send, Trash2, Image as ImageIcon } from 'lucide-react';

export interface StagingImageItem {
  id: string;
  file: File;
  previewUrl: string;
  originalSize: number;
}

interface ImageStagingModalProps {
  isOpen: boolean;
  images: StagingImageItem[];
  onClose: () => void;
  onSend: (selectedQuality: ImageUploadQuality, caption: string) => void;
  onRemoveItem: (id: string) => void;
  onAddMoreFiles: (files: FileList | File[]) => void;
}

export const ImageStagingModal: React.FC<ImageStagingModalProps> = ({
  isOpen,
  images,
  onClose,
  onSend,
  onRemoveItem,
  onAddMoreFiles,
}) => {
  // HD is pre-selected by default every time
  const [quality, setQuality] = useState<ImageUploadQuality>('hd');
  const [caption, setCaption] = useState('');

  if (!isOpen || images.length === 0) return null;

  const totalBytes = images.reduce((acc, item) => acc + item.file.size, 0);

  const formatBytes = (bytes: number) => {
    if (bytes < 1024 * 1024) {
      return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/75 backdrop-blur-md animate-fade-in">
      <div className="w-full max-w-xl rounded-[28px] bg-[#161923] border border-white/[0.12] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[#16A34A]/20 text-[#4ADE80] flex items-center justify-center">
              <ImageIcon className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-white">Gửi ảnh ({images.length})</h3>
              <p className="text-xs text-[#8E96A8]">Tổng dung lượng gốc: {formatBytes(totalBytes)}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[#A0A8B8] hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Preview Grid / Scroll Strip */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {images.map((item) => (
              <div
                key={item.id}
                className="relative group rounded-2xl overflow-hidden bg-black/40 border border-white/[0.08] aspect-square flex items-center justify-center"
              >
                <img
                  src={item.previewUrl}
                  alt={item.file.name}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2.5">
                  <span className="text-[11px] font-medium text-white truncate">
                    {formatBytes(item.file.size)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveItem(item.id)}
                  aria-label="Xóa ảnh này"
                  title="Xóa ảnh này"
                  className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/70 hover:bg-red-600 text-white flex items-center justify-center transition-colors shadow-md"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}

            {/* Add More Button */}
            <label className="rounded-2xl border-2 border-dashed border-white/[0.15] hover:border-[#22C55E]/60 bg-white/[0.02] hover:bg-[#16A34A]/[0.06] flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-all aspect-square text-[#9AA2B2] hover:text-white">
              <span className="w-8 h-8 rounded-full bg-white/[0.08] flex items-center justify-center">
                +
              </span>
              <span className="text-xs font-medium">Thêm ảnh</span>
              <input
                type="file"
                multiple
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) {
                    onAddMoreFiles(e.target.files);
                  }
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          {/* Quality Selector Section */}
          <div className="space-y-2 pt-2 border-t border-white/[0.08]">
            <label className="block text-xs font-bold text-[#B0B8C8] uppercase tracking-wider">
              Chọn chất lượng gửi ảnh
            </label>
            <div className="grid grid-cols-3 gap-2">
              {/* Standard */}
              <button
                type="button"
                onClick={() => setQuality('standard')}
                className={`p-3 rounded-2xl border text-left transition-all flex flex-col justify-between ${
                  quality === 'standard'
                    ? 'bg-[#16A34A]/18 border-[#22C55E] text-white shadow-lg shadow-[#16A34A]/15'
                    : 'bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.08] text-[#9AA2B2]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">Standard</span>
                  {quality === 'standard' && <Check className="w-3.5 h-3.5 text-[#4ADE80]" />}
                </div>
                <span className="text-[10px] text-[#8E96A8] mt-1 leading-tight">
                  Tiêu chuẩn · Nhẹ, tiết kiệm mạng
                </span>
              </button>

              {/* HD (Default) */}
              <button
                type="button"
                onClick={() => setQuality('hd')}
                className={`p-3 rounded-2xl border text-left transition-all flex flex-col justify-between ${
                  quality === 'hd'
                    ? 'bg-[#16A34A]/22 border-[#22C55E] text-white shadow-lg shadow-[#16A34A]/20 ring-1 ring-[#22C55E]/50'
                    : 'bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.08] text-[#9AA2B2]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold">HD</span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-gradient-to-r from-[#16A34A] to-[#DC2626] text-white font-semibold">
                      Mặc định
                    </span>
                  </div>
                  {quality === 'hd' && <Check className="w-3.5 h-3.5 text-[#4ADE80]" />}
                </div>
                <span className="text-[10px] text-[#A8B2C4] mt-1 leading-tight">
                  Chất lượng cao · Cân bằng tối ưu
                </span>
              </button>

              {/* Original */}
              <button
                type="button"
                onClick={() => setQuality('original')}
                className={`p-3 rounded-2xl border text-left transition-all flex flex-col justify-between ${
                  quality === 'original'
                    ? 'bg-[#16A34A]/18 border-[#22C55E] text-white shadow-lg shadow-[#16A34A]/15'
                    : 'bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.08] text-[#9AA2B2]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">Original</span>
                  {quality === 'original' && <Check className="w-3.5 h-3.5 text-[#4ADE80]" />}
                </div>
                <span className="text-[10px] text-[#8E96A8] mt-1 leading-tight">
                  Ảnh gốc · Giữ nguyên vẹn 100%
                </span>
              </button>
            </div>
          </div>

          {/* Caption Input */}
          <div className="pt-1">
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Thêm chú thích cho ảnh (tùy chọn)..."
              className="w-full px-4 py-3 rounded-2xl bg-white/[0.05] border border-white/[0.1] text-sm text-white placeholder:text-[#7D8596] focus:outline-none focus:border-[#22C55E] transition-colors"
            />
          </div>
        </div>

        {/* Footer actions */}
        <div className="px-5 py-4 border-t border-white/[0.08] bg-[#12141D] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-sm font-semibold text-[#A8B2C4] hover:text-white transition-colors"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={() => {
              onSend(quality, caption);
            }}
            className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-sm font-bold text-white shadow-lg shadow-[#16A34A]/30 hover:opacity-95 transition-all flex items-center gap-2"
          >
            <Send className="w-4 h-4" />
            <span>Gửi {images.length} ảnh</span>
          </button>
        </div>
      </div>
    </div>
  );
};
