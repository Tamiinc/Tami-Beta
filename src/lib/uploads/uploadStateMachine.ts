import { formatFileSize } from '@/src/lib/firebase/storageService';

/**
 * Single unified state machine across Post, Video, and Chat media uploads.
 * Guarantees only one consistent status/progress truth per file and composer submission.
 */
export type UnifiedUploadStatus =
  | 'queued'
  | 'uploading'
  | 'paused'
  | 'uploaded'
  | 'submitting'
  | 'published'
  | 'error'
  | 'cancelled';

export interface UnifiedMediaProgressItem {
  id: string;
  file: File;
  previewUrl: string;
  type: 'image' | 'video';
  status: UnifiedUploadStatus;
  progress: number;
  bytesTransferred: number;
  idempotencyKey: string;
  assetId?: string;
  publicId?: string;
  provider?: 'cloudinary' | 'firebase';
  width?: number;
  height?: number;
  format?: string;
  uploadedUrl?: string;
  storagePath?: string;
  error?: string;
  pauseFn?: () => boolean;
  resumeFn?: () => boolean;
  cancelFn?: () => void;
}

export function isMediaBlockingSubmit(status: UnifiedUploadStatus): boolean {
  return status === 'queued' || status === 'uploading' || status === 'paused' || status === 'error';
}

export function formatUnifiedUploadStatusLabel(
  item: Pick<
    UnifiedMediaProgressItem,
    'status' | 'progress' | 'bytesTransferred' | 'file' | 'error'
  >
): string {
  switch (item.status) {
    case 'queued':
      return 'Đang chờ bắt đầu...';
    case 'uploading': {
      const transferred = formatFileSize(item.bytesTransferred);
      const total = formatFileSize(item.file.size);
      return item.progress > 0
        ? `Đang tải ${item.progress}% · ${transferred}/${total}`
        : `Đang kết nối máy chủ · 0/${total}`;
    }
    case 'paused':
      return `Tạm dừng ${item.progress}%`;
    case 'uploaded':
      return 'Đã tải xong (100%)';
    case 'submitting':
      return 'Đang hoàn tất bài viết...';
    case 'published':
      return 'Đã đăng tải';
    case 'cancelled':
      return 'Đã hủy tải lên';
    case 'error':
      return item.error || 'Tải lên thất bại';
  }
}
