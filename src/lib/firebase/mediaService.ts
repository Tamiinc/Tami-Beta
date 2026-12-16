import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from './config';
import { getTwoFactorAuthHeaders } from './twoFactorService';
import type { MediaAssetRecord } from '@/src/types/tami';

export type MediaTargetType = MediaAssetRecord['targetType'];
export type CloudinaryImageTargetType =
  | MediaTargetType
  | 'group_avatar'
  | 'group_cover';

const CLOUDINARY_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);
const CLOUDINARY_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp']);

const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v']);
const DOC_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

const ONE_GB = 1024 * 1024 * 1024;
const TWENTY_MB = 20 * 1024 * 1024;
const FIFTEEN_MB = 15 * 1024 * 1024;
// Raw serverless upload cap (compatible with Vercel 4.5 MB limit)
export const MAX_CLOUDINARY_RAW_BYTES = 3.8 * 1024 * 1024;

export type CloudinaryResourceType = 'image' | 'video' | 'raw';
export type CloudinaryDeliveryType = 'upload' | 'authenticated';

export function formatCloudinaryStoragePath(params: {
  publicId: string;
  resourceType?: CloudinaryResourceType;
  deliveryType?: CloudinaryDeliveryType;
}): string {
  const cleanId = params.publicId.trim();
  const rType = params.resourceType || 'image';
  const dType = params.deliveryType || 'upload';
  if (rType === 'image' && dType === 'upload') {
    return `cloudinary:${cleanId}`;
  }
  return `cloudinary:${rType}:${dType}:${cleanId}`;
}

export function parseCloudinaryStoragePath(storagePath?: string | null): {
  publicId: string;
  resourceType?: CloudinaryResourceType;
  deliveryType?: CloudinaryDeliveryType;
} | null {
  if (!storagePath) return null;
  const sp = storagePath.trim();
  if (!sp.startsWith('cloudinary:')) return null;
  const rest = sp.slice('cloudinary:'.length).trim();
  if (!rest) return null;

  const typedMatch = rest.match(/^(image|video|raw):(upload|authenticated):(.+)$/);
  if (typedMatch) {
    return {
      resourceType: typedMatch[1] as CloudinaryResourceType,
      deliveryType: typedMatch[2] as CloudinaryDeliveryType,
      publicId: typedMatch[3].trim(),
    };
  }
  return { publicId: rest };
}

export interface ExtractedVideoMetadata {
  durationSec: number;
  thumbnailDataUrl?: string;
  width?: number;
  height?: number;
}

/**
 * Extracts real duration and a preview frame thumbnail from a browser File/Blob video.
 */
export async function extractVideoFileMetadata(file: Blob): Promise<ExtractedVideoMetadata> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return { durationSec: 0 };
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<ExtractedVideoMetadata>((resolve) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;

      let settled = false;
      const done = (result: ExtractedVideoMetadata) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        video.removeAttribute('src');
        video.load();
        resolve(result);
      };

      const timer = window.setTimeout(() => done({ durationSec: 0 }), 4500);

      video.onloadedmetadata = () => {
        const rawDur = Number(video.duration);
        const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : 0;
        const width = video.videoWidth || undefined;
        const height = video.videoHeight || undefined;

        const seekTarget = Number.isFinite(rawDur) && rawDur > 0.2 ? Math.min(0.8, rawDur * 0.25) : 0;
        try {
          video.currentTime = seekTarget;
        } catch {
          done({ durationSec, width, height });
        }

        video.onseeked = () => {
          try {
            if (video.videoWidth > 0 && video.videoHeight > 0) {
              const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
              const w = Math.max(1, Math.round(video.videoWidth * scale));
              const h = Math.max(1, Math.round(video.videoHeight * scale));
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(video, 0, 0, w, h);
                const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.72);
                done({ durationSec, thumbnailDataUrl, width, height });
                return;
              }
            }
          } catch {
            // Canvas tainted or decode fallback
          }
          done({ durationSec, width, height });
        };
      };

      video.onerror = () => done({ durationSec: 0 });
      video.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function isSupportedCloudinaryImageFile(file: { name?: string; type?: string }): boolean {
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  const ext = (file.name || '').split('.').pop()?.toLowerCase() || '';
  if (mime && CLOUDINARY_IMAGE_MIMES.has(mime)) return true;
  if (!mime && CLOUDINARY_IMAGE_EXTS.has(ext)) return true;
  if (mime === 'application/octet-stream' && CLOUDINARY_IMAGE_EXTS.has(ext)) return true;
  return false;
}

export function validateStrictMediaFile(
  file: File,
  targetType: MediaTargetType
): { ok: true } | { ok: false; reason: string } {
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  if (file.size <= 0) {
    return { ok: false, reason: `Tệp "${file.name}" rỗng (0 B).` };
  }

  if (targetType === 'avatar' || targetType === 'cover' || targetType === 'wallpaper') {
    if (!isSupportedCloudinaryImageFile(file)) {
      return {
        ok: false,
        reason: 'Chỉ hỗ trợ ảnh định dạng JPEG, JPG, PNG hoặc WebP.',
      };
    }
    if (file.size > TWENTY_MB) {
      return { ok: false, reason: 'Ảnh vượt quá giới hạn tối đa 20 MB.' };
    }
    return { ok: true };
  }

  if (targetType === 'video') {
    if (!VIDEO_MIMES.has(mime) && !['mp4', 'webm', 'mov', 'm4v'].includes(ext)) {
      return { ok: false, reason: 'Video chỉ hỗ trợ định dạng MP4, WebM, MOV hoặc M4V.' };
    }
    if (file.size > ONE_GB) {
      return { ok: false, reason: 'Dung lượng video vượt quá giới hạn tối đa 1 GB.' };
    }
    return { ok: true };
  }

  if (targetType === 'post') {
    const isImg = isSupportedCloudinaryImageFile(file);
    const isVid = VIDEO_MIMES.has(mime) || ['mp4', 'webm', 'mov', 'm4v'].includes(ext);
    if (!isImg && !isVid) {
      return {
        ok: false,
        reason: `"${file.name}" không đúng định dạng ảnh (JPEG/JPG/PNG/WebP) hoặc video (MP4/WebM/MOV).`,
      };
    }
    if (isImg && file.size > TWENTY_MB) {
      return { ok: false, reason: 'Ảnh bài viết vượt quá giới hạn tối đa 20 MB.' };
    }
    if (isVid && file.size > ONE_GB) {
      return { ok: false, reason: 'Video vượt quá giới hạn tối đa 1 GB.' };
    }
    return { ok: true };
  }

  if (targetType === 'verification_doc') {
    if (!DOC_MIMES.has(mime) && !['pdf', 'png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
      return {
        ok: false,
        reason: 'Hồ sơ xác minh doanh nghiệp chỉ chấp nhận PDF, PNG, JPEG hoặc WebP.',
      };
    }
    if (file.size > FIFTEEN_MB) {
      return { ok: false, reason: 'Tài liệu xác minh vượt quá giới hạn 15 MB.' };
    }
    return { ok: true };
  }

  if (file.size > ONE_GB) {
    return { ok: false, reason: 'Tệp vượt quá giới hạn tối đa 1 GB.' };
  }
  return { ok: true };
}

/**
 * Downscales/compresses oversized browser images (> 3.8 MB, <= 20 MB) on canvas
 * so high-res phone/DSLR photos upload reliably through Vercel Serverless Functions.
 */
async function prepareImageBlobForServerUpload(
  input: Blob,
  fileName: string
): Promise<{ blob: Blob; uploadName: string; mimeType: string }> {
  const rawMime = (input.type || '').toLowerCase();
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'tami-image';

  if (
    input.size <= MAX_CLOUDINARY_RAW_BYTES &&
    (rawMime === 'image/jpeg' || rawMime === 'image/png' || rawMime === 'image/webp')
  ) {
    return { blob: input, uploadName: fileName, mimeType: rawMime };
  }

  if (input.size > TWENTY_MB) {
    throw new Error('Dung lượng ảnh vượt quá giới hạn tối đa 20 MB.');
  }

  // Decode and resize/re-encode cleanly to <= 3.8 MB JPEG
  const objectUrl = URL.createObjectURL(input);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc tệp ảnh. Vui lòng chọn ảnh JPEG, PNG hoặc WebP hợp lệ.'));
      el.src = objectUrl;
    });

    const maxDim = 2048;
    let width = img.naturalWidth || 1;
    let height = img.naturalHeight || 1;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (input.size <= MAX_CLOUDINARY_RAW_BYTES) {
        return { blob: input, uploadName: fileName, mimeType: rawMime || 'image/jpeg' };
      }
      throw new Error('Trình duyệt không hỗ trợ nén ảnh quá lớn.');
    }

    ctx.drawImage(img, 0, 0, width, height);

    const qualities = [0.88, 0.76, 0.64, 0.5];
    for (const q of qualities) {
      const candidate = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', q)
      );
      if (candidate && candidate.size <= MAX_CLOUDINARY_RAW_BYTES) {
        return {
          blob: candidate,
          uploadName: `${baseName}.jpg`,
          mimeType: 'image/jpeg',
        };
      }
    }

    throw new Error('Ảnh sau khi tối ưu vẫn vượt quá giới hạn tải lên. Vui lòng chọn ảnh nhỏ hơn.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface CloudinaryClientUploadResult {
  secure_url: string;
  public_id: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
  resource_type: string;
  delivery_type?: CloudinaryDeliveryType;
  duration?: number;
  thumbnailUrl?: string;
  storagePath: string;
  mimeType: string;
  name: string;
  asset: MediaAssetRecord;
}

export interface ManagedCloudinaryUploadHandle {
  cancel: () => void;
  promise: Promise<CloudinaryClientUploadResult>;
}

/**
 * Uploads an image (JPEG/JPG/PNG/WebP) to Cloudinary via authenticated backend `POST /api/media`
 * with live upload progress, abort support, and persisted `media_assets` metadata.
 */
export function startCloudinaryImageUpload(params: {
  file: Blob;
  fileName?: string;
  targetType: CloudinaryImageTargetType;
  onProgress?: (pct: number, bytesTransferred: number, totalBytes: number) => void;
}): ManagedCloudinaryUploadHandle {
  const { file, fileName = 'tami-image.jpg', targetType, onProgress } = params;

  let activeXhr: XMLHttpRequest | null = null;
  let cancelled = false;

  const promise = (async (): Promise<CloudinaryClientUploadResult> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Thiết bị đang ngoại tuyến. Vui lòng kiểm tra kết nối mạng.');
    }

    if (file instanceof File) {
      const normalizedTarget: MediaTargetType =
        targetType === 'group_avatar'
          ? 'avatar'
          : targetType === 'group_cover'
            ? 'cover'
            : targetType;
      if (!isSupportedCloudinaryImageFile(file)) {
        throw new Error('Chỉ hỗ trợ ảnh định dạng JPEG, JPG, PNG hoặc WebP.');
      }
      if (file.size <= 0) {
        throw new Error(`Tệp "${file.name}" rỗng (0 B).`);
      }
      if (normalizedTarget === 'verification_doc' && file.size > FIFTEEN_MB) {
        throw new Error('Tài liệu ảnh xác minh vượt quá giới hạn 15 MB.');
      }
      if (file.size > TWENTY_MB) {
        throw new Error('Dung lượng ảnh vượt quá giới hạn tối đa 20 MB.');
      }
    } else {
      if (file.size <= 0) {
        throw new Error('Tệp ảnh rỗng (0 B).');
      }
      if (file.size > TWENTY_MB) {
        throw new Error('Dung lượng ảnh vượt quá giới hạn tối đa 20 MB.');
      }
    }

    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tải ảnh.');
    }
    if (cancelled) throw new Error('UPLOAD_CANCELLED');

    onProgress?.(2, 0, file.size);
    const prepared = await prepareImageBlobForServerUpload(file, fileName);
    if (cancelled) throw new Error('UPLOAD_CANCELLED');

    const idToken = await user.getIdToken();
    if (cancelled) throw new Error('UPLOAD_CANCELLED');

    const formData = new FormData();
    formData.append('targetType', targetType);
    formData.append('name', prepared.uploadName);
    formData.append('file', prepared.blob, prepared.uploadName);

    return await new Promise<CloudinaryClientUploadResult>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      activeXhr = xhr;

      xhr.open('POST', '/api/media', true);
      xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
      for (const [k, v] of Object.entries(getTwoFactorAuthHeaders(user.uid))) {
        xhr.setRequestHeader(k, v);
      }
      xhr.timeout = 90_000;

      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable || ev.total <= 0) return;
        const pct = Math.min(94, Math.max(5, Math.round((ev.loaded / ev.total) * 94)));
        onProgress?.(pct, ev.loaded, ev.total);
      };

      xhr.onabort = () => {
        reject(new Error('UPLOAD_CANCELLED'));
      };

      xhr.ontimeout = () => {
        reject(new Error('Hết thời gian chờ khi tải ảnh lên máy chủ. Vui lòng thử lại.'));
      };

      xhr.onerror = () => {
        reject(new Error('Không thể kết nối máy chủ tải ảnh. Vui lòng kiểm tra mạng và thử lại.'));
      };

      xhr.onload = () => {
        let parsed: any = null;
        try {
          parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          parsed = null;
        }

        if (xhr.status < 200 || xhr.status >= 300 || !parsed?.secure_url || !parsed?.public_id) {
          const serverMsg =
            parsed?.message ||
            parsed?.error ||
            `Tải ảnh lên thất bại (HTTP ${xhr.status}).`;
          reject(new Error(serverMsg));
          return;
        }

        onProgress?.(100, prepared.blob.size, prepared.blob.size);
        const storagePath = parsed.asset?.storagePath || `cloudinary:${parsed.public_id}`;
        const asset: MediaAssetRecord = parsed.asset || {
          id: `asset_${Date.now()}`,
          ownerId: user.uid,
          name: prepared.uploadName,
          mimeType: prepared.mimeType,
          size: Number(parsed.bytes || prepared.blob.size),
          storagePath,
          url: parsed.secure_url,
          targetType:
            targetType === 'group_avatar'
              ? 'avatar'
              : targetType === 'group_cover'
                ? 'cover'
                : targetType,
          createdAtMs: Date.now(),
          publicId: parsed.public_id,
          provider: 'cloudinary',
          width: Number(parsed.width || 0),
          height: Number(parsed.height || 0),
          format: String(parsed.format || ''),
        };

        resolve({
          secure_url: String(parsed.secure_url),
          public_id: String(parsed.public_id),
          width: Number(parsed.width || 0),
          height: Number(parsed.height || 0),
          format: String(parsed.format || ''),
          bytes: Number(parsed.bytes || prepared.blob.size),
          resource_type: String(parsed.resource_type || 'image'),
          storagePath,
          mimeType: asset.mimeType || prepared.mimeType,
          name: prepared.uploadName,
          asset,
        });
      };

      xhr.send(formData);
    });
  })();

  return {
    cancel: () => {
      cancelled = true;
      try {
        activeXhr?.abort();
      } catch {
        // Ignore abort error
      }
    },
    promise,
  };
}

/**
 * Direct / 5MB-chunked Cloudinary upload for images, videos, audio, documents, archives, and E2EE blobs.
 * Uses backend `sign_upload`, transfers directly to Cloudinary CDN upload endpoint with real XHR progress,
 * and requires backend `confirm_upload` verification before resolving.
 */
export function startCloudinaryMediaUpload(params: {
  file: Blob;
  fileName: string;
  mimeType?: string;
  targetType: CloudinaryImageTargetType;
  conversationId?: string;
  isEncrypted?: boolean;
  onProgress?: (pct: number, bytesTransferred: number, totalBytes: number) => void;
}): ManagedCloudinaryUploadHandle {
  const {
    file,
    fileName,
    mimeType,
    targetType,
    conversationId,
    isEncrypted = false,
    onProgress,
  } = params;

  let activeXhr: XMLHttpRequest | null = null;
  let cancelled = false;

  const promise = (async (): Promise<CloudinaryClientUploadResult> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Thiết bị đang ngoại tuyến. Vui lòng kiểm tra kết nối mạng.');
    }

    if (file.size <= 0) {
      throw new Error(`Tệp "${fileName}" rỗng (0 B).`);
    }

    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tải tệp lên.');
    }
    if (cancelled) throw new Error('UPLOAD_CANCELLED');

    const resolvedMime = (mimeType || file.type || 'application/octet-stream')
      .toLowerCase()
      .split(';')[0]
      .trim();

    onProgress?.(2, 0, file.size);
    const idToken = await user.getIdToken();
    if (cancelled) throw new Error('UPLOAD_CANCELLED');

    // Step 1: Request signed Cloudinary upload ticket from server (API Secret stays server-side)
    const signRes = await fetch('/api/media', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...getTwoFactorAuthHeaders(user.uid),
      },
      body: JSON.stringify({
        action: 'sign_upload',
        targetType,
        name: fileName,
        mimeType: resolvedMime,
        size: file.size,
        conversationId,
        isEncrypted,
      }),
    });

    const signJson = (await signRes.json().catch(() => ({}))) as {
      ok?: boolean;
      message?: string;
      ticket?: {
        cloudName: string;
        apiKey: string;
        signature: string;
        timestamp: number;
        folder: string;
        publicId: string;
        fullPublicId: string;
        resourceType: CloudinaryResourceType;
        deliveryType: CloudinaryDeliveryType;
        uploadUrl: string;
        maxChunkBytes: number;
        normalizedMime: string;
      };
    };

    if (!signRes.ok || !signJson.ok || !signJson.ticket) {
      throw new Error(signJson.message || `Không thể khởi tạo phiên tải tệp (HTTP ${signRes.status}).`);
    }
    if (cancelled) throw new Error('UPLOAD_CANCELLED');

    const ticket = signJson.ticket;
    const chunkSize = Math.max(1024 * 1024, ticket.maxChunkBytes || 5 * 1024 * 1024);
    const totalBytes = file.size;
    const uniqueUploadId = `tami_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    const sendChunk = (chunkBlob: Blob, start: number, end: number, isChunked: boolean) =>
      new Promise<any>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        activeXhr = xhr;

        const formData = new FormData();
        formData.append('api_key', ticket.apiKey);
        formData.append('timestamp', String(ticket.timestamp));
        formData.append('signature', ticket.signature);
        formData.append('folder', ticket.folder);
        formData.append('public_id', ticket.publicId);
        formData.append('type', ticket.deliveryType);
        formData.append('file', chunkBlob, fileName);

        xhr.open('POST', ticket.uploadUrl, true);
        if (isChunked) {
          xhr.setRequestHeader('X-Unique-Upload-Id', uniqueUploadId);
          xhr.setRequestHeader('Content-Range', `bytes ${start}-${end - 1}/${totalBytes}`);
        }
        xhr.timeout = 180_000;

        xhr.upload.onprogress = (ev) => {
          if (!ev.lengthComputable || ev.total <= 0) return;
          const chunkRatio = ev.loaded / ev.total;
          const uploadedSoFar = Math.min(totalBytes, start + Math.round((end - start) * chunkRatio));
          const pct = Math.min(92, Math.max(4, Math.round((uploadedSoFar / totalBytes) * 92)));
          onProgress?.(pct, uploadedSoFar, totalBytes);
        };

        xhr.onabort = () => reject(new Error('UPLOAD_CANCELLED'));
        xhr.ontimeout = () =>
          reject(new Error('Hết thời gian chờ khi tải tệp lên Cloudinary. Vui lòng thử lại.'));
        xhr.onerror = () =>
          reject(new Error('Lỗi kết nối mạng khi tải tệp lên Cloudinary. Vui lòng thử lại.'));

        xhr.onload = () => {
          let parsed: any = null;
          try {
            parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
          } catch {
            parsed = null;
          }

          if (xhr.status < 200 || xhr.status >= 300) {
            const rawErrMsg = parsed?.error?.message || parsed?.message || '';
            if (/file size too large/i.test(rawErrMsg)) {
              reject(
                new Error(
                  `Tệp "${fileName}" vượt quá giới hạn dung lượng của gói Cloudinary hiện tại (${rawErrMsg}).`
                )
              );
              return;
            }
            reject(
              new Error(rawErrMsg || `Tải tệp lên Cloudinary thất bại (HTTP ${xhr.status}).`)
            );
            return;
          }

          resolve(parsed || {});
        };

        xhr.send(formData);
      });

    // Step 2: Upload single part or sequential 5 MB chunks directly to Cloudinary
    let finalCloudinaryResponse: any = null;
    if (totalBytes <= chunkSize) {
      finalCloudinaryResponse = await sendChunk(file, 0, totalBytes, false);
    } else {
      let start = 0;
      while (start < totalBytes) {
        if (cancelled) throw new Error('UPLOAD_CANCELLED');
        const end = Math.min(totalBytes, start + chunkSize);
        const slice = file.slice(start, end);
        finalCloudinaryResponse = await sendChunk(slice, start, end, true);
        start = end;
      }
    }

    if (cancelled) throw new Error('UPLOAD_CANCELLED');
    onProgress?.(95, totalBytes, totalBytes);

    // Step 3: Verify upload & persist metadata in Firestore before marking upload successful
    const freshToken = await user.getIdToken();
    const confirmRes = await fetch('/api/media', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${freshToken}`,
        ...getTwoFactorAuthHeaders(user.uid),
      },
      body: JSON.stringify({
        action: 'confirm_upload',
        targetType,
        name: fileName,
        mimeType: ticket.normalizedMime || resolvedMime,
        publicId: finalCloudinaryResponse?.public_id || ticket.fullPublicId,
        resourceType: ticket.resourceType,
        deliveryType: ticket.deliveryType,
        isEncrypted,
      }),
    });

    const confirmJson = (await confirmRes.json().catch(() => ({}))) as {
      ok?: boolean;
      message?: string;
      secure_url?: string;
      public_id?: string;
      resource_type?: string;
      delivery_type?: CloudinaryDeliveryType;
      bytes?: number;
      format?: string;
      width?: number;
      height?: number;
      duration?: number;
      thumbnailUrl?: string;
      storagePath?: string;
      asset?: MediaAssetRecord;
    };

    if (!confirmRes.ok || !confirmJson.ok || !confirmJson.secure_url || !confirmJson.public_id) {
      throw new Error(
        confirmJson.message || `Không thể xác nhận tệp trên Cloudinary (HTTP ${confirmRes.status}).`
      );
    }

    onProgress?.(100, totalBytes, totalBytes);
    const storagePath =
      confirmJson.storagePath ||
      formatCloudinaryStoragePath({
        publicId: confirmJson.public_id,
        resourceType: ticket.resourceType,
        deliveryType: ticket.deliveryType,
      });

    const asset: MediaAssetRecord = confirmJson.asset || {
      id: `asset_${Date.now()}`,
      ownerId: user.uid,
      name: fileName,
      mimeType: ticket.normalizedMime || resolvedMime,
      size: Number(confirmJson.bytes || totalBytes),
      storagePath,
      url: confirmJson.secure_url,
      targetType:
        targetType === 'group_avatar'
          ? 'avatar'
          : targetType === 'group_cover'
            ? 'cover'
            : targetType,
      createdAtMs: Date.now(),
      publicId: confirmJson.public_id,
      provider: 'cloudinary',
      resourceType: ticket.resourceType,
      deliveryType: ticket.deliveryType,
      thumbnailUrl: confirmJson.thumbnailUrl,
      duration: confirmJson.duration,
      width: Number(confirmJson.width || 0),
      height: Number(confirmJson.height || 0),
      format: String(confirmJson.format || ''),
    };

    return {
      secure_url: String(confirmJson.secure_url),
      public_id: String(confirmJson.public_id),
      width: Number(confirmJson.width || 0),
      height: Number(confirmJson.height || 0),
      format: String(confirmJson.format || ''),
      bytes: Number(confirmJson.bytes || totalBytes),
      resource_type: String(confirmJson.resource_type || ticket.resourceType),
      delivery_type: confirmJson.delivery_type || ticket.deliveryType,
      duration: confirmJson.duration,
      thumbnailUrl: confirmJson.thumbnailUrl,
      storagePath,
      mimeType: asset.mimeType || resolvedMime,
      name: fileName,
      asset,
    };
  })();

  return {
    cancel: () => {
      cancelled = true;
      try {
        activeXhr?.abort();
      } catch {
        // Ignore abort error
      }
    },
    promise,
  };
}

export async function uploadImageToCloudinary(params: {
  file: Blob;
  fileName?: string;
  targetType: CloudinaryImageTargetType;
  onProgress?: (pct: number, bytesTransferred: number, totalBytes: number) => void;
}): Promise<CloudinaryClientUploadResult> {
  return await startCloudinaryImageUpload(params).promise;
}

/**
 * Deletes an owned Cloudinary media asset via authenticated `DELETE /api/media`.
 */
export async function deleteCloudinaryMediaAsset(params: {
  assetId?: string | null;
  publicId?: string | null;
  storagePath?: string | null;
  resourceType?: CloudinaryResourceType;
  deliveryType?: CloudinaryDeliveryType;
}): Promise<boolean> {
  const parsedPath = parseCloudinaryStoragePath(params.storagePath);
  const rawPublicId = params.publicId?.trim() || parsedPath?.publicId || '';
  const assetId = params.assetId?.trim() || '';

  if (!assetId && !rawPublicId) return false;

  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return false;

  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/media', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...getTwoFactorAuthHeaders(user.uid),
      },
      body: JSON.stringify({
        ...(assetId ? { assetId } : {}),
        ...(rawPublicId ? { publicId: rawPublicId } : {}),
        ...(params.resourceType || parsedPath?.resourceType
          ? { resourceType: params.resourceType || parsedPath?.resourceType }
          : {}),
        ...(params.deliveryType || parsedPath?.deliveryType
          ? { deliveryType: params.deliveryType || parsedPath?.deliveryType }
          : {}),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Registers uploaded Storage object metadata via backend `/api/media` (with Firestore fallback)
 * so every uploaded image/video/document receives a verified `assetId` and persistent Storage URL.
 */
export async function registerMediaAssetMetadata(params: {
  name: string;
  mimeType: string;
  size: number;
  storagePath: string;
  url: string;
  targetType: MediaTargetType;
  requireConfirmed?: boolean;
}): Promise<MediaAssetRecord | null> {
  const { requireConfirmed = false, ...payload } = params;

  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    if (requireConfirmed) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để xác nhận tệp.');
    }
    return null;
  }

  if (!payload.url || (!payload.url.startsWith('https://') && !payload.url.startsWith('http://'))) {
    if (requireConfirmed) {
      throw new Error('URL lưu trữ tệp không hợp lệ.');
    }
    return null;
  }

  let serverErrorMsg = '';
  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/media', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...getTwoFactorAuthHeaders(user.uid),
      },
      body: JSON.stringify({
        action: 'register',
        ...payload,
      }),
    });
    if (res.ok) {
      const json = (await res.json().catch(() => ({}))) as { asset?: MediaAssetRecord };
      if (json.asset?.id) return json.asset;
    } else {
      const errJson = (await res.json().catch(() => ({}))) as { message?: string };
      serverErrorMsg = errJson.message || `HTTP_${res.status}`;
    }
  } catch (err: any) {
    serverErrorMsg = err?.message || 'API_MEDIA_UNREACHABLE';
  }

  try {
    const assetId = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const record: Omit<MediaAssetRecord, 'id'> = {
      ownerId: user.uid,
      name: payload.name.slice(0, 180),
      mimeType: payload.mimeType || 'application/octet-stream',
      size: payload.size,
      storagePath: payload.storagePath,
      url: payload.url,
      targetType: payload.targetType,
      createdAtMs: Date.now(),
    };
    await setDoc(doc(db, 'media_assets', assetId), record);
    return { id: assetId, ...record };
  } catch (fsErr: any) {
    if (requireConfirmed) {
      throw new Error(
        `Không thể xác nhận metadata tệp "${payload.name}" (${serverErrorMsg || fsErr?.message || 'Firestore error'}).`
      );
    }
    return null;
  }
}
