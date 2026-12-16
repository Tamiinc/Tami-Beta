import crypto from 'crypto';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';

export type CloudinaryUploadTarget =
  | 'post'
  | 'video'
  | 'avatar'
  | 'cover'
  | 'wallpaper'
  | 'chat'
  | 'cloud'
  | 'verification_doc'
  | 'group_avatar'
  | 'group_cover';

export type FirestoreMediaAssetTarget =
  | 'post'
  | 'video'
  | 'avatar'
  | 'cover'
  | 'wallpaper'
  | 'chat'
  | 'cloud'
  | 'verification_doc';

export type CloudinaryResourceType = 'image' | 'video' | 'raw';
export type CloudinaryDeliveryType = 'upload' | 'authenticated';

export const MAX_CLOUDINARY_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB raw bytes for multipart server-proxied images
export const MAX_CLOUDINARY_DIRECT_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB direct upload image cap
export const MAX_CLOUDINARY_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB video / audio cap
export const MAX_CLOUDINARY_RAW_BYTES = 25 * 1024 * 1024; // 25 MB document / archive / encrypted payload cap
export const CLOUDINARY_CHUNK_BYTES = 5 * 1024 * 1024; // 5 MB chunks for direct chunked uploads

const ALLOWED_TARGET_FOLDERS: Record<
  CloudinaryUploadTarget,
  { folder: string; assetTarget: FirestoreMediaAssetTarget }
> = {
  post: { folder: 'post', assetTarget: 'post' },
  video: { folder: 'video', assetTarget: 'video' },
  avatar: { folder: 'avatar', assetTarget: 'avatar' },
  cover: { folder: 'cover', assetTarget: 'cover' },
  wallpaper: { folder: 'wallpaper', assetTarget: 'wallpaper' },
  chat: { folder: 'chat', assetTarget: 'chat' },
  cloud: { folder: 'cloud', assetTarget: 'cloud' },
  verification_doc: { folder: 'verification_doc', assetTarget: 'verification_doc' },
  group_avatar: { folder: 'group_avatar', assetTarget: 'avatar' },
  group_cover: { folder: 'group_cover', assetTarget: 'cover' },
};

const VALID_FOLDER_SEGMENTS = new Set(
  Object.values(ALLOWED_TARGET_FOLDERS).map((entry) => entry.folder)
);

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'm4v']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac']);
const RAW_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'txt',
  'csv',
  'zip',
  'rar',
  '7z',
  'json',
  'md',
  'enc',
]);

export interface CloudinaryPublicHealth {
  configured: boolean;
  cloudName: string | null;
  missingVars: string[];
}

export interface DetectedImageSignature {
  ok: true;
  format: 'jpg' | 'png' | 'webp';
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
}

export interface CloudinaryUploadResult {
  secure_url: string;
  public_id: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
  resource_type: string;
  delivery_type: CloudinaryDeliveryType;
  created_at: string;
  cloudinary_asset_id?: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  assetTargetType: FirestoreMediaAssetTarget;
}

export interface ParsedCloudinaryStorageLocator {
  publicId: string;
  resourceType?: CloudinaryResourceType;
  deliveryType?: CloudinaryDeliveryType;
}

export interface SignedCloudinaryUploadTicket {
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
  maxFileBytes: number;
  assetTargetType: FirestoreMediaAssetTarget;
  normalizedMime: string;
  extension: string;
}

export interface VerifiedCloudinaryResource {
  public_id: string;
  secure_url: string;
  resource_type: CloudinaryResourceType;
  delivery_type: CloudinaryDeliveryType;
  bytes: number;
  format: string;
  width: number;
  height: number;
  duration?: number;
  created_at: string;
  cloudinary_asset_id?: string;
  thumbnailUrl?: string;
  storagePath: string;
}

export class CloudinaryConfigError extends Error {
  status: number;
  code: string;
  constructor(code: string, message: string, status = 503) {
    super(message);
    this.name = 'CloudinaryConfigError';
    this.code = code;
    this.status = status;
  }
}

export class CloudinaryValidationError extends Error {
  status: number;
  code: string;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'CloudinaryValidationError';
    this.code = code;
    this.status = status;
  }
}

function readCloudinaryCredentials(): {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  missingVars: string[];
} {
  let cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim() || '';
  let apiKey = process.env.CLOUDINARY_API_KEY?.trim() || '';
  let apiSecret = process.env.CLOUDINARY_API_SECRET?.trim() || '';

  // Optional fallback to CLOUDINARY_URL only if individual env vars are absent
  const rawUrl = process.env.CLOUDINARY_URL?.trim();
  if ((!cloudName || !apiKey || !apiSecret) && rawUrl?.startsWith('cloudinary://')) {
    try {
      const parsed = new URL(rawUrl);
      if (!cloudName && parsed.hostname) cloudName = parsed.hostname.trim();
      if (!apiKey && parsed.username) apiKey = decodeURIComponent(parsed.username).trim();
      if (!apiSecret && parsed.password) apiSecret = decodeURIComponent(parsed.password).trim();
    } catch {
      // Ignore malformed CLOUDINARY_URL
    }
  }

  const missingVars: string[] = [];
  if (!cloudName) missingVars.push('CLOUDINARY_CLOUD_NAME');
  if (!apiKey) missingVars.push('CLOUDINARY_API_KEY');
  if (!apiSecret) missingVars.push('CLOUDINARY_API_SECRET');

  return { cloudName, apiKey, apiSecret, missingVars };
}

export function getCloudinaryPublicHealth(): CloudinaryPublicHealth {
  const { cloudName, missingVars } = readCloudinaryCredentials();
  return {
    configured: missingVars.length === 0,
    cloudName: cloudName || null,
    missingVars,
  };
}

function ensureConfiguredCloudinary(): { cloudName: string; apiKey: string; apiSecret: string } {
  const { cloudName, apiKey, apiSecret, missingVars } = readCloudinaryCredentials();
  if (missingVars.length > 0) {
    throw new CloudinaryConfigError(
      'CLOUDINARY_NOT_CONFIGURED',
      `Dịch vụ lưu trữ Cloudinary chưa được cấu hình trên máy chủ (thiếu: ${missingVars.join(', ')}).`,
      503
    );
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });

  return { cloudName, apiKey, apiSecret };
}

/**
 * Inspects actual binary magic bytes to enforce JPEG, PNG, or WebP.
 * Never trusts client-declared MIME type or filename extensions.
 */
export function detectImageMagicBytes(
  buf: Buffer
): DetectedImageSignature | { ok: false; reason: string } {
  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    return {
      ok: false,
      reason: 'Tệp ảnh không hợp lệ hoặc quá nhỏ.',
    };
  }

  // JPEG / JPG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return {
      ok: true,
      format: 'jpg',
      mimeType: 'image/jpeg',
      ext: 'jpg',
    };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return {
      ok: true,
      format: 'png',
      mimeType: 'image/png',
      ext: 'png',
    };
  }

  // WebP: RIFF....WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return {
      ok: true,
      format: 'webp',
      mimeType: 'image/webp',
      ext: 'webp',
    };
  }

  return {
    ok: false,
    reason: 'Định dạng ảnh không được hỗ trợ. Chỉ chấp nhận tệp JPEG, JPG, PNG hoặc WebP hợp lệ.',
  };
}

export function normalizeCloudinaryTarget(raw: unknown): CloudinaryUploadTarget {
  const val = typeof raw === 'string' ? raw.trim() : 'post';
  if (val in ALLOWED_TARGET_FOLDERS) {
    return val as CloudinaryUploadTarget;
  }
  return 'post';
}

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

export function parseCloudinaryStoragePath(
  storagePath: unknown
): ParsedCloudinaryStorageLocator | null {
  if (typeof storagePath !== 'string') return null;
  const sp = storagePath.trim();
  if (!sp.startsWith('cloudinary:')) return null;
  const rest = sp.slice('cloudinary:'.length).trim();
  if (!rest) return null;

  // Format: cloudinary:<resourceType>:<deliveryType>:<publicId>
  const typedMatch = rest.match(/^(image|video|raw):(upload|authenticated):(.+)$/);
  if (typedMatch) {
    const publicId = typedMatch[3].trim();
    if (!publicId.startsWith('tami-chat/')) return null;
    return {
      resourceType: typedMatch[1] as CloudinaryResourceType,
      deliveryType: typedMatch[2] as CloudinaryDeliveryType,
      publicId,
    };
  }

  // Legacy format: cloudinary:<publicId>
  if (rest.startsWith('tami-chat/')) {
    return { publicId: rest };
  }
  return null;
}

export function classifyCloudinaryResourceType(params: {
  fileName: string;
  mimeType: string;
  isEncrypted?: boolean;
  targetType?: CloudinaryUploadTarget;
}): {
  resourceType: CloudinaryResourceType;
  deliveryType: CloudinaryDeliveryType;
  maxBytes: number;
  ext: string;
} {
  const cleanName = (params.fileName || '').trim().toLowerCase();
  const lastDot = cleanName.lastIndexOf('.');
  const ext = lastDot > 0 && lastDot < cleanName.length - 1 ? cleanName.slice(lastDot + 1) : '';
  const mime = (params.mimeType || '').trim().toLowerCase().split(';')[0];
  const deliveryType: CloudinaryDeliveryType =
    params.targetType === 'chat' ||
    params.targetType === 'cloud' ||
    params.targetType === 'verification_doc'
      ? 'authenticated'
      : 'upload';

  if (params.isEncrypted || ext === 'enc') {
    return {
      resourceType: 'raw',
      deliveryType,
      maxBytes: MAX_CLOUDINARY_RAW_BYTES,
      ext: ext || 'enc',
    };
  }

  // Documents and archives strictly go to Cloudinary "raw" (never default PDF/DOCX/ZIP to "image")
  if (
    RAW_EXTENSIONS.has(ext) ||
    mime === 'application/pdf' ||
    mime.includes('wordprocessingml') ||
    mime.includes('spreadsheetml') ||
    mime.includes('presentationml') ||
    mime === 'application/msword' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.ms-powerpoint' ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    mime === 'application/vnd.rar' ||
    mime === 'application/x-rar-compressed' ||
    mime === 'application/x-7z-compressed' ||
    mime === 'application/json' ||
    mime === 'text/plain' ||
    mime === 'text/csv' ||
    mime === 'application/csv' ||
    mime.includes('markdown')
  ) {
    return {
      resourceType: 'raw',
      deliveryType,
      maxBytes: MAX_CLOUDINARY_RAW_BYTES,
      ext,
    };
  }

  // WebM audio or standard audio/video go to Cloudinary "video"
  if (
    VIDEO_EXTENSIONS.has(ext) ||
    AUDIO_EXTENSIONS.has(ext) ||
    mime.startsWith('video/') ||
    mime.startsWith('audio/')
  ) {
    return {
      resourceType: 'video',
      deliveryType,
      maxBytes: MAX_CLOUDINARY_VIDEO_BYTES,
      ext,
    };
  }

  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) {
    return {
      resourceType: 'image',
      deliveryType,
      maxBytes: MAX_CLOUDINARY_DIRECT_IMAGE_BYTES,
      ext,
    };
  }

  return {
    resourceType: 'raw',
    deliveryType,
    maxBytes: MAX_CLOUDINARY_RAW_BYTES,
    ext,
  };
}

export function inferCloudinaryResourceFromMessageMeta(params: {
  storagePath?: unknown;
  url?: unknown;
  mediaType?: unknown;
  mimeType?: unknown;
}): {
  publicId: string | null;
  resourceType: CloudinaryResourceType;
  deliveryType: CloudinaryDeliveryType;
} {
  const parsedPath = parseCloudinaryStoragePath(params.storagePath);
  const urlMeta =
    typeof params.url === 'string' ? extractCloudinaryMetadataFromUrl(params.url) : null;
  const publicId = parsedPath?.publicId || urlMeta?.publicId || null;

  let resourceType: CloudinaryResourceType =
    parsedPath?.resourceType || urlMeta?.resourceType || 'image';
  if (!parsedPath?.resourceType && !urlMeta?.resourceType) {
    const mediaType = typeof params.mediaType === 'string' ? params.mediaType.toLowerCase() : '';
    const mime = typeof params.mimeType === 'string' ? params.mimeType.toLowerCase() : '';
    if (
      mediaType === 'video' ||
      mediaType === 'audio' ||
      mime.startsWith('video/') ||
      mime.startsWith('audio/')
    ) {
      resourceType = 'video';
    } else if (
      mediaType === 'file' ||
      (mime && !mime.startsWith('image/'))
    ) {
      resourceType = 'raw';
    }
  }

  const deliveryType: CloudinaryDeliveryType =
    parsedPath?.deliveryType || urlMeta?.deliveryType || 'upload';

  return { publicId, resourceType, deliveryType };
}

export function isOwnedCloudinaryPublicId(publicId: string, uid: string): boolean {
  const clean = (publicId || '').trim();
  if (!clean || !uid || clean.length > 320 || clean.includes('..') || clean.startsWith('/')) {
    return false;
  }
  if (!/^[a-zA-Z0-9/_-]+(?:\.[a-zA-Z0-9]{1,10})?$/.test(clean)) {
    return false;
  }
  const parts = clean.split('/');
  if (parts.length !== 4) return false;
  const [root, folderSeg, ownerSeg, stem] = parts;
  return (
    root === 'tami-chat' &&
    VALID_FOLDER_SEGMENTS.has(folderSeg) &&
    ownerSeg === uid &&
    stem.length >= 6
  );
}

export function extractCloudinaryMetadataFromUrl(rawUrl: string): {
  publicId: string;
  resourceType: CloudinaryResourceType;
  deliveryType: CloudinaryDeliveryType;
} | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname.toLowerCase() !== 'res.cloudinary.com') return null;

    const match = parsed.pathname.match(
      /^\/[^/]+\/(image|video|raw)\/(upload|authenticated)\/(?:s--[A-Za-z0-9_-]+--\/)?(?:v\d+\/)?(tami-chat\/[a-zA-Z0-9/_.-]+)$/i
    );
    if (!match?.[3]) return null;
    const rType = match[1].toLowerCase() as CloudinaryResourceType;
    const dType = match[2].toLowerCase() as CloudinaryDeliveryType;
    let publicId = match[3];
    if (rType !== 'raw') {
      publicId = publicId.replace(/\.[a-z0-9]{1,8}$/i, '');
    }
    return {
      resourceType: rType,
      deliveryType: dType,
      publicId,
    };
  } catch {
    return null;
  }
}

export function extractCloudinaryPublicId(input: {
  publicId?: unknown;
  storagePath?: unknown;
  url?: unknown;
}): string | null {
  const parsedPath = parseCloudinaryStoragePath(input.storagePath);
  if (parsedPath?.publicId) return parsedPath.publicId;

  if (typeof input.publicId === 'string') {
    const pid = input.publicId.trim();
    const parsedPid = parseCloudinaryStoragePath(pid);
    if (parsedPid?.publicId) return parsedPid.publicId;
    if (pid.startsWith('tami-chat/')) return pid;
  }

  if (typeof input.url === 'string') {
    const meta = extractCloudinaryMetadataFromUrl(input.url);
    if (meta?.publicId) return meta.publicId;
  }
  return null;
}

export function isAllowedCloudinaryUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname.toLowerCase() !== 'res.cloudinary.com') return false;
    const configuredCloud = readCloudinaryCredentials().cloudName;
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 4) return false;
    if (configuredCloud && segments[0] !== configuredCloud) return false;
    const rTypeOk = segments[1] === 'image' || segments[1] === 'video' || segments[1] === 'raw';
    const dTypeOk = segments[2] === 'upload' || segments[2] === 'authenticated';
    return rTypeOk && dTypeOk;
  } catch {
    return false;
  }
}

export function buildSignedCloudinaryVideoThumbnailUrl(params: {
  publicId: string;
  deliveryType?: CloudinaryDeliveryType;
}): string {
  ensureConfiguredCloudinary();
  const deliveryType = params.deliveryType || 'upload';
  return cloudinary.url(params.publicId, {
    resource_type: 'video',
    type: deliveryType,
    format: 'jpg',
    transformation: [{ start_offset: '0.5', width: 640, crop: 'limit', quality: 'auto' }],
    sign_url: deliveryType === 'authenticated',
    secure: true,
  });
}

export function generateSignedCloudinaryDeliveryUrl(params: {
  publicId: string;
  resourceType: CloudinaryResourceType;
  deliveryType: CloudinaryDeliveryType;
  format?: string;
  expiresInSec?: number;
  attachmentFilename?: string;
  asDownloadEndpoint?: boolean;
}): { url: string; thumbnailUrl?: string; expiresAtMs: number } {
  ensureConfiguredCloudinary();
  const ttlSec = Math.min(Math.max(Number(params.expiresInSec || 900), 60), 3600);
  const expiresAtSec = Math.floor(Date.now() / 1000) + ttlSec;
  const expiresAtMs = expiresAtSec * 1000;

  let url: string;
  if (params.asDownloadEndpoint || params.attachmentFilename) {
    url = cloudinary.utils.private_download_url(params.publicId, params.format || '', {
      resource_type: params.resourceType,
      type: params.deliveryType,
      expires_at: expiresAtSec,
      ...(params.attachmentFilename ? { attachment: true } : {}),
    });
  } else if (params.deliveryType === 'authenticated') {
    url = cloudinary.url(params.publicId, {
      resource_type: params.resourceType,
      type: 'authenticated',
      ...(params.format ? { format: params.format } : {}),
      sign_url: true,
      secure: true,
    });
  } else {
    url = cloudinary.url(params.publicId, {
      resource_type: params.resourceType,
      type: 'upload',
      ...(params.format ? { format: params.format } : {}),
      secure: true,
    });
  }

  let thumbnailUrl: string | undefined;
  if (params.resourceType === 'video') {
    thumbnailUrl = buildSignedCloudinaryVideoThumbnailUrl({
      publicId: params.publicId,
      deliveryType: params.deliveryType,
    });
  }

  return { url, thumbnailUrl, expiresAtMs };
}

export function signCloudinaryDirectUpload(params: {
  uid: string;
  targetType: CloudinaryUploadTarget;
  fileName: string;
  mimeType: string;
  size: number;
  normalizedMime: string;
  isEncrypted?: boolean;
}): SignedCloudinaryUploadTicket {
  const { uid, targetType, fileName, size, normalizedMime, isEncrypted } = params;

  if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    throw new CloudinaryValidationError('INVALID_OWNER_UID', 'Mã tài khoản không hợp lệ.');
  }

  if (!Number.isFinite(size) || size <= 0) {
    throw new CloudinaryValidationError('EMPTY_FILE', 'Tệp tải lên rỗng (0 B).');
  }

  const classified = classifyCloudinaryResourceType({
    fileName,
    mimeType: normalizedMime,
    isEncrypted,
    targetType,
  });

  if (size > classified.maxBytes) {
    const maxMb = Math.round(classified.maxBytes / (1024 * 1024));
    throw new CloudinaryValidationError(
      'FILE_TOO_LARGE',
      `Dung lượng tệp vượt quá giới hạn tối đa ${maxMb} MB cho loại tệp này.`
    );
  }

  const { cloudName, apiKey, apiSecret } = ensureConfiguredCloudinary();

  const targetMeta = ALLOWED_TARGET_FOLDERS[targetType] || ALLOWED_TARGET_FOLDERS.chat;
  const folder = `tami-chat/${targetMeta.folder}/${uid}`;
  const rawStem = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  // Cloudinary raw uploads retain extension cleanly in public_id for proper MIME/filename serving
  const publicIdStem =
    classified.resourceType === 'raw' && classified.ext
      ? `${rawStem}.${classified.ext.replace(/[^a-z0-9]/gi, '').slice(0, 10)}`
      : rawStem;
  const fullPublicId = `${folder}/${publicIdStem}`;
  const timestamp = Math.floor(Date.now() / 1000);

  const paramsToSign: Record<string, string | number> = {
    folder,
    public_id: publicIdStem,
    timestamp,
    type: classified.deliveryType,
  };

  const signature = cloudinary.utils.api_sign_request(paramsToSign, apiSecret);
  const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${classified.resourceType}/upload`;

  return {
    cloudName,
    apiKey,
    signature,
    timestamp,
    folder,
    publicId: publicIdStem,
    fullPublicId,
    resourceType: classified.resourceType,
    deliveryType: classified.deliveryType,
    uploadUrl,
    maxChunkBytes: CLOUDINARY_CHUNK_BYTES,
    maxFileBytes: classified.maxBytes,
    assetTargetType: targetMeta.assetTarget,
    normalizedMime,
    extension: classified.ext,
  };
}

export async function verifyCloudinaryUploadedResource(params: {
  publicId: string;
  ownerUid: string;
  resourceType: CloudinaryResourceType;
  deliveryType: CloudinaryDeliveryType;
  maxBytes?: number;
}): Promise<VerifiedCloudinaryResource> {
  const { publicId, ownerUid, resourceType, deliveryType, maxBytes } = params;

  const cleanPublicId = (publicId || '').trim();
  const baseCheckId = cleanPublicId.replace(/\.[a-z0-9]{1,10}$/i, '');
  if (!isOwnedCloudinaryPublicId(baseCheckId, ownerUid)) {
    throw new CloudinaryValidationError(
      'FORBIDDEN_PUBLIC_ID',
      'Tài nguyên Cloudinary không thuộc quyền sở hữu của người dùng.',
      403
    );
  }

  ensureConfiguredCloudinary();

  let resource: any;
  try {
    resource = await cloudinary.api.resource(cleanPublicId, {
      resource_type: resourceType,
      type: deliveryType,
    });
  } catch (err: any) {
    const httpCode = Number(err?.error?.http_code || err?.http_code || 0);
    if (httpCode === 404) {
      throw new CloudinaryValidationError(
        'CLOUDINARY_RESOURCE_NOT_FOUND',
        'Tệp chưa hoàn tất tải lên Cloudinary hoặc đã bị xóa.',
        404
      );
    }
    throw err;
  }

  const actualBytes = Number(resource?.bytes || 0);
  const actualFormat = String(resource?.format || '').toLowerCase();
  const allowedMax =
    maxBytes ||
    (resourceType === 'video'
      ? MAX_CLOUDINARY_VIDEO_BYTES
      : resourceType === 'image'
        ? MAX_CLOUDINARY_DIRECT_IMAGE_BYTES
        : MAX_CLOUDINARY_RAW_BYTES);

  if (!Number.isFinite(actualBytes) || actualBytes <= 0 || actualBytes > allowedMax) {
    await cloudinary.uploader
      .destroy(cleanPublicId, { resource_type: resourceType, type: deliveryType, invalidate: true })
      .catch(() => {});
    throw new CloudinaryValidationError(
      'INVALID_UPLOADED_FILE_SIZE',
      'Dung lượng tệp thực tế trên Cloudinary không hợp lệ hoặc vượt quá giới hạn.',
      400
    );
  }

  // Reject HTML / SVG / executable disguised uploads if Cloudinary detected dangerous format
  if (['html', 'htm', 'svg', 'js', 'exe', 'sh'].includes(actualFormat)) {
    await cloudinary.uploader
      .destroy(cleanPublicId, { resource_type: resourceType, type: deliveryType, invalidate: true })
      .catch(() => {});
    throw new CloudinaryValidationError(
      'DANGEROUS_UPLOADED_FORMAT',
      `Định dạng tệp "${actualFormat}" không được phép lưu trữ vì lý do bảo mật.`,
      400
    );
  }

  const secureUrl = String(resource?.secure_url || '');
  if (!secureUrl || !isAllowedCloudinaryUrl(secureUrl)) {
    throw new Error('CLOUDINARY_INVALID_RESOURCE_URL');
  }

  const storagePath = formatCloudinaryStoragePath({
    publicId: String(resource?.public_id || cleanPublicId),
    resourceType,
    deliveryType,
  });

  const thumbnailUrl =
    resourceType === 'video'
      ? buildSignedCloudinaryVideoThumbnailUrl({
          publicId: String(resource?.public_id || cleanPublicId),
          deliveryType,
        })
      : undefined;

  return {
    public_id: String(resource?.public_id || cleanPublicId),
    secure_url: secureUrl,
    resource_type: resourceType,
    delivery_type: deliveryType,
    bytes: actualBytes,
    format: actualFormat,
    width: Number(resource?.width || 0),
    height: Number(resource?.height || 0),
    ...(Number.isFinite(Number(resource?.duration)) && Number(resource?.duration) > 0
      ? { duration: Number(resource.duration) }
      : {}),
    created_at: String(resource?.created_at || new Date().toISOString()),
    ...(resource?.asset_id ? { cloudinary_asset_id: String(resource.asset_id) } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    storagePath,
  };
}

export async function uploadImageBufferToCloudinary(params: {
  buffer: Buffer;
  uid: string;
  targetType: CloudinaryUploadTarget;
}): Promise<CloudinaryUploadResult> {
  const { buffer, uid, targetType } = params;

  if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    throw new CloudinaryValidationError('INVALID_OWNER_UID', 'Mã tài khoản không hợp lệ.');
  }

  if (!Buffer.isBuffer(buffer) || buffer.byteLength <= 0) {
    throw new CloudinaryValidationError('EMPTY_IMAGE', 'Tệp ảnh rỗng (0 B).');
  }

  if (buffer.byteLength > MAX_CLOUDINARY_IMAGE_BYTES) {
    throw new CloudinaryValidationError(
      'IMAGE_TOO_LARGE',
      'Dung lượng ảnh tải lên vượt quá giới hạn tối đa 4 MB.'
    );
  }

  const magic = detectImageMagicBytes(buffer);
  if (!magic.ok) {
    throw new CloudinaryValidationError('INVALID_IMAGE_SIGNATURE', magic.reason);
  }

  ensureConfiguredCloudinary();

  const targetMeta = ALLOWED_TARGET_FOLDERS[targetType] || ALLOWED_TARGET_FOLDERS.post;
  const deliveryType: CloudinaryDeliveryType =
    targetType === 'chat' ||
    targetType === 'cloud' ||
    targetType === 'verification_doc'
      ? 'authenticated'
      : 'upload';
  const folder = `tami-chat/${targetMeta.folder}/${uid}`;
  const publicIdStem = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

  const uploadRes = await new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: publicIdStem,
        resource_type: 'image',
        type: deliveryType,
        overwrite: false,
        unique_filename: false,
        use_filename: false,
      },
      (error, result) => {
        if (error || !result) {
          reject(error || new Error('CLOUDINARY_EMPTY_RESPONSE'));
          return;
        }
        resolve(result);
      }
    );
    stream.end(buffer);
  });

  if (!uploadRes.secure_url || !uploadRes.public_id) {
    throw new Error('CLOUDINARY_INVALID_UPLOAD_RESULT');
  }

  return {
    secure_url: uploadRes.secure_url,
    public_id: uploadRes.public_id,
    width: Number(uploadRes.width || 0),
    height: Number(uploadRes.height || 0),
    format: String(uploadRes.format || magic.format),
    bytes: Number(uploadRes.bytes || buffer.byteLength),
    resource_type: String(uploadRes.resource_type || 'image'),
    delivery_type: deliveryType,
    created_at: String(uploadRes.created_at || new Date().toISOString()),
    ...(uploadRes.asset_id ? { cloudinary_asset_id: String(uploadRes.asset_id) } : {}),
    mimeType: magic.mimeType,
    assetTargetType: targetMeta.assetTarget,
  };
}

export async function deleteCloudinaryResource(params: {
  publicId: string;
  ownerUid: string;
  resourceType?: CloudinaryResourceType;
  deliveryType?: CloudinaryDeliveryType;
}): Promise<{ ok: true; deleted: boolean; alreadyMissing: boolean }> {
  const { publicId, ownerUid, resourceType, deliveryType } = params;
  const parsedLocator = parseCloudinaryStoragePath(publicId);
  const cleanPublicId = (parsedLocator?.publicId || publicId || '').trim();
  const baseCheckId = cleanPublicId.replace(/\.[a-z0-9]{1,10}$/i, '');

  if (!isOwnedCloudinaryPublicId(baseCheckId, ownerUid)) {
    throw new CloudinaryValidationError(
      'FORBIDDEN_PUBLIC_ID',
      'Không có quyền xóa tài nguyên Cloudinary không thuộc quyền sở hữu của bạn.',
      403
    );
  }

  ensureConfiguredCloudinary();

  const resolvedResourceTypes: CloudinaryResourceType[] = resourceType
    ? [resourceType]
    : parsedLocator?.resourceType
      ? [parsedLocator.resourceType]
      : ['image', 'video', 'raw'];
  const resolvedDeliveryTypes: CloudinaryDeliveryType[] = deliveryType
    ? [deliveryType]
    : parsedLocator?.deliveryType
      ? [parsedLocator.deliveryType]
      : ['authenticated', 'upload'];

  for (const rType of resolvedResourceTypes) {
    for (const dType of resolvedDeliveryTypes) {
      const res = await cloudinary.uploader.destroy(cleanPublicId, {
        resource_type: rType,
        type: dType,
        invalidate: true,
      });
      const resultStr = String(res?.result || '').toLowerCase();
      if (resultStr === 'ok') {
        return { ok: true, deleted: true, alreadyMissing: false };
      }
      if (resultStr && resultStr !== 'not found') {
        throw new Error(`CLOUDINARY_DESTROY_UNEXPECTED_${resultStr.toUpperCase()}`);
      }
    }
  }

  return { ok: true, deleted: false, alreadyMissing: true };
}

export async function deleteCloudinaryImage(params: {
  publicId: string;
  ownerUid: string;
}): Promise<{ ok: true; deleted: boolean; alreadyMissing: boolean }> {
  return deleteCloudinaryResource({
    publicId: params.publicId,
    ownerUid: params.ownerUid,
  });
}
