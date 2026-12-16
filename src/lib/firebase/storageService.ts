import {
  ref,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject,
  type UploadTask,
  type UploadTaskSnapshot,
} from 'firebase/storage';
import {
  auth,
  firebaseConfig,
  getCandidateStorageBuckets,
  getStorageForBucket,
  storage,
} from './config';
import { decryptBytes, encryptBytes } from '@/src/lib/crypto/e2ee';
import {
  deleteCloudinaryMediaAsset,
  startCloudinaryMediaUpload,
  type ManagedCloudinaryUploadHandle,
} from './mediaService';
import { getTwoFactorAuthHeaders } from './twoFactorService';
import type { ChatFileVersion, ChatMediaType } from '@/src/types/tami';

// Direct Cloudinary upload caps enforced by backend /api/media & /api/files
export const MAX_ATTACHMENT_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB (video/audio ceiling)
export const MAX_CHAT_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_CHAT_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_CHAT_RAW_BYTES = 25 * 1024 * 1024; // 25 MB documents/archives
// Encrypted payloads upload as Cloudinary raw assets (25 MB raw limit -> 24 MB plaintext headroom)
export const MAX_CLIENT_E2EE_BUFFER_BYTES = 24 * 1024 * 1024; // 24 MB

// Watchdogs preventing infinite 0% or mid-transfer silent hangs when Storage bucket/CORS/network stalls
const ZERO_PROGRESS_STALL_MS = 22_000;
const MID_TRANSFER_STALL_MS = 45_000;
const WATCHDOG_POLL_MS = 3_000;

export const CHAT_FILE_ACCEPT_ATTR =
  '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z,.json,.md,.xml,image/*,video/*,audio/*';

export const ALLOWED_CHAT_EXTENSIONS = new Set([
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
  'xml',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'mp4',
  'webm',
  'mov',
  'm4v',
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'aac',
  'flac',
]);

export const BLOCKED_DANGEROUS_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'com',
  'msi',
  'sh',
  'bash',
  'ps1',
  'vbs',
  'vbe',
  'js',
  'mjs',
  'cjs',
  'ts',
  'html',
  'htm',
  'xhtml',
  'svg',
  'apk',
  'ipa',
  'dmg',
  'pkg',
  'deb',
  'rpm',
  'dll',
  'so',
  'dylib',
  'scr',
  'jar',
  'war',
  'php',
  'py',
  'rb',
  'pl',
]);

const EXTENSION_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  json: 'application/json',
  md: 'text/markdown',
  xml: 'application/xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
};

const BLOCKED_DANGEROUS_MIMES = [
  /text\/html/i,
  /application\/xhtml/i,
  /image\/svg\+xml/i,
  /javascript/i,
  /ecmascript/i,
  /x-msdownload/i,
  /x-msdos-program/i,
  /x-sh\b/i,
  /x-shellscript/i,
  /x-executable/i,
  /x-dosexec/i,
];

export interface UploadAttachmentResult {
  url: string;
  storagePath: string;
  name: string;
  size: number;
  mimeType: string;
  mediaType: ChatMediaType;
  mediaIv?: string;
  assetId?: string;
  duration?: number;
  thumbnailUrl?: string;
}

export function getFileExtension(fileName?: string | null): string {
  if (!fileName) return '';
  const clean = fileName.trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  if (idx <= 0 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1);
}

export function resolveSafeMimeType(file: File): string {
  const raw = (file.type || '').trim().toLowerCase().split(';')[0];
  if (
    raw === 'text/x-markdown' ||
    raw === 'application/x-markdown' ||
    raw === 'text/x-web-markdown'
  ) {
    return 'text/markdown';
  }
  if (raw && raw !== 'application/octet-stream') return raw;
  const ext = getFileExtension(file.name);
  return (ext && EXTENSION_TO_MIME[ext]) || 'application/octet-stream';
}

export function getFileCategoryMeta(
  fileName?: string | null,
  mimeType?: string | null
): { label: string; badgeClass: string; category: string } {
  const ext = getFileExtension(fileName);
  const mime = (mimeType || '').toLowerCase();

  if (ext === 'pdf' || mime === 'application/pdf') {
    return { label: 'PDF', badgeClass: 'bg-red-500/20 text-red-400 border-red-500/35', category: 'pdf' };
  }
  if (ext === 'doc' || ext === 'docx' || mime.includes('wordprocessingml') || mime === 'application/msword') {
    return { label: ext === 'doc' ? 'DOC' : 'DOCX', badgeClass: 'bg-sky-500/20 text-sky-400 border-sky-500/35', category: 'word' };
  }
  if (ext === 'xls' || ext === 'xlsx' || mime.includes('spreadsheetml') || mime === 'application/vnd.ms-excel') {
    return { label: ext === 'xls' ? 'XLS' : 'XLSX', badgeClass: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/35', category: 'sheet' };
  }
  if (ext === 'ppt' || ext === 'pptx' || mime.includes('presentationml') || mime === 'application/vnd.ms-powerpoint') {
    return { label: ext === 'ppt' ? 'PPT' : 'PPTX', badgeClass: 'bg-orange-500/20 text-orange-400 border-orange-500/35', category: 'slide' };
  }
  if (ext === 'zip' || ext === 'rar' || ext === '7z' || mime.includes('zip') || mime.includes('rar')) {
    return { label: (ext || 'ZIP').toUpperCase(), badgeClass: 'bg-amber-500/20 text-amber-400 border-amber-500/35', category: 'archive' };
  }
  if (ext === 'csv' || mime.includes('csv')) {
    return { label: 'CSV', badgeClass: 'bg-teal-500/20 text-teal-400 border-teal-500/35', category: 'csv' };
  }
  if (
    ext === 'txt' ||
    ext === 'md' ||
    ext === 'json' ||
    ext === 'xml' ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml'
  ) {
    return { label: (ext || 'TXT').toUpperCase(), badgeClass: 'bg-slate-500/20 text-slate-300 border-slate-400/35', category: 'text' };
  }
  if (mime.startsWith('image/')) {
    return { label: (ext || 'IMG').toUpperCase(), badgeClass: 'bg-purple-500/20 text-purple-300 border-purple-500/35', category: 'image' };
  }
  if (mime.startsWith('video/')) {
    return { label: (ext || 'VID').toUpperCase(), badgeClass: 'bg-pink-500/20 text-pink-300 border-pink-500/35', category: 'video' };
  }
  if (mime.startsWith('audio/')) {
    return { label: (ext || 'AUD').toUpperCase(), badgeClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/35', category: 'audio' };
  }
  return {
    label: ext ? ext.toUpperCase().slice(0, 5) : 'FILE',
    badgeClass: 'bg-amber-500/15 text-[#FFB300] border-amber-500/30',
    category: 'file',
  };
}

export function generateUploadIdempotencyKey(prefix = 'upl'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function detectMediaType(file: File): ChatMediaType {
  const mime = resolveSafeMimeType(file);
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Translates Firebase Storage SDK errors into actionable Vietnamese error messages.
 */
export function mapStorageUploadError(err: unknown): string {
  const anyErr = err as { code?: string; message?: string; serverResponse?: string } | null;
  const code = anyErr?.code || '';
  const msg = anyErr?.message || '';
  const serverResp = anyErr?.serverResponse || '';

  if (code === 'storage/canceled' || msg === 'UPLOAD_CANCELLED') {
    return 'UPLOAD_CANCELLED';
  }
  if (msg.startsWith('UPLOAD_STALL:')) {
    return msg.slice('UPLOAD_STALL:'.length);
  }
  if (code === 'storage/unauthenticated') {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tải tệp.';
  }
  if (code === 'storage/unauthorized') {
    return 'Không có quyền ghi tệp lên Firebase Storage (kiểm tra Storage Rules hoặc giới hạn 1 GB).';
  }
  if (code === 'storage/retry-limit-exceeded') {
    return 'Mất kết nối mạng quá lâu hoặc không thể kết nối máy chủ lưu trữ. Vui lòng thử lại.';
  }
  if (code === 'storage/quota-exceeded') {
    return 'Dung lượng Firebase Storage đã vượt giới hạn cho phép.';
  }
  if (
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    serverResp.includes('"code": 404') ||
    serverResp.includes('"code":404') ||
    msg.includes('Not Found')
  ) {
    return 'Firebase Storage chưa được kích hoạt. Vui lòng liên hệ quản trị viên để hoàn tất cấu hình dịch vụ.';
  }
  if (code === 'storage/unknown') {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'Thiết bị đang ngoại tuyến. Vui lòng kết nối mạng và thử lại.';
    }
    return 'Firebase Storage chưa được kích hoạt. Vui lòng liên hệ quản trị viên để hoàn tất cấu hình dịch vụ.';
  }
  return msg || 'Không thể tải tệp lên Firebase Storage.';
}

export interface StorageDiagnosticResult {
  status: 'reachable' | 'bucket_missing' | 'cors_or_network_blocked' | 'offline';
  bucket: string;
  httpStatus?: number;
  detail: string;
}

const BUCKET_CACHE_TTL_MS = 5 * 60 * 1000;
let cachedReachableBucket: { bucket: string; verifiedAtMs: number } | null = null;

async function fetchServerStorageHealth(): Promise<{
  ok: boolean;
  activeBucket: string | null;
  storageEnabled: boolean;
  candidates: Array<{ bucket: string; firebaseStatus: number | null; gcsStatus: number | null; exists: boolean }>;
} | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
  try {
    const user = auth.currentUser;
    if (!user) return null;
    const idToken = await user.getIdToken();
    const res = await fetch('/api/media?action=storage_health', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        ...getTwoFactorAuthHeaders(user.uid),
      },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as {
      ok: boolean;
      activeBucket: string | null;
      storageEnabled: boolean;
      candidates: Array<{ bucket: string; firebaseStatus: number | null; gcsStatus: number | null; exists: boolean }>;
    };
  } catch {
    return null;
  }
}

/**
 * Probes the configured Firebase Storage REST endpoint to distinguish an unprovisioned
 * bucket (HTTP 404 causing CORS preflight failure -> storage/unknown) from CORS/network blocks.
 */
export async function diagnoseStorageBucketIssue(
  bucketName: string = firebaseConfig.storageBucket
): Promise<StorageDiagnosticResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'offline',
      bucket: bucketName,
      detail: 'Thiết bị đang ngoại tuyến. Vui lòng kiểm tra kết nối Internet.',
    };
  }

  const endpoint = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
    bucketName
  )}/o?maxResults=1`;

  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer =
      controller && typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), 5000)
        : null;
    const res = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    }).finally(() => {
      if (timer !== null && typeof window !== 'undefined') window.clearTimeout(timer);
    });
    if (res.status === 404) {
      return {
        status: 'bucket_missing',
        bucket: bucketName,
        httpStatus: 404,
        detail: `Storage bucket "${bucketName}" trả về HTTP 404 (chưa được khởi tạo trên Firebase Console cho dự án "${firebaseConfig.projectId}").`,
      };
    }
    return {
      status: 'reachable',
      bucket: bucketName,
      httpStatus: res.status,
      detail: `Storage bucket "${bucketName}" phản hồi HTTP ${res.status}. Nếu upload vẫn báo storage/unknown, hãy kiểm tra cấu hình CORS (PUT/POST/OPTIONS & header X-Goog-Upload-Protocol) cho origin hiện tại.`,
    };
  } catch {
    const serverHealth = await fetchServerStorageHealth();
    if (serverHealth) {
      const matched = serverHealth.candidates.find((c) => c.bucket === bucketName);
      if (matched && !matched.exists && (matched.firebaseStatus === 404 || matched.gcsStatus === 404)) {
        return {
          status: 'bucket_missing',
          bucket: bucketName,
          httpStatus: 404,
          detail: `Storage bucket "${bucketName}" trả về HTTP 404 (chưa được khởi tạo trên Firebase Console cho dự án "${firebaseConfig.projectId}").`,
        };
      }
      if (matched?.exists) {
        const originLabel = typeof window !== 'undefined' ? window.location.origin : 'trình duyệt hiện tại';
        return {
          status: 'cors_or_network_blocked',
          bucket: bucketName,
          httpStatus: matched.firebaseStatus ?? undefined,
          detail: `Storage bucket "${bucketName}" đã tồn tại nhưng trình duyệt từ origin "${originLabel}" bị chặn bởi CORS hoặc mạng (kiểm tra cors.json).`,
        };
      }
    }
    return {
      status: 'cors_or_network_blocked',
      bucket: bucketName,
      detail: `Không thể kết nối tới bucket "${bucketName}" từ trình duyệt (CORS, tường lửa hoặc mất kết nối).`,
    };
  }
}

/**
 * Resolves the live Firebase Storage bucket for project `tami-chat`, automatically checking
 * both `.firebasestorage.app` and `.appspot.com` before failing cleanly if Storage is not enabled.
 */
async function resolveActiveStorageInstance() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Thiết bị đang ngoại tuyến. Vui lòng kết nối mạng và thử lại.');
  }

  if (
    cachedReachableBucket &&
    Date.now() - cachedReachableBucket.verifiedAtMs < BUCKET_CACHE_TTL_MS
  ) {
    return getStorageForBucket(cachedReachableBucket.bucket);
  }

  const candidates = getCandidateStorageBuckets();
  const missingBuckets: string[] = [];

  for (const candidate of candidates) {
    const diag = await diagnoseStorageBucketIssue(candidate);
    if (diag.status === 'offline') {
      throw new Error(diag.detail);
    }
    if (diag.status === 'reachable') {
      cachedReachableBucket = { bucket: candidate, verifiedAtMs: Date.now() };
      return getStorageForBucket(candidate);
    }
    if (diag.status === 'bucket_missing') {
      missingBuckets.push(candidate);
    }
  }

  if (missingBuckets.length === candidates.length) {
    throw new Error(
      `Firebase Storage chưa được khởi tạo trên dự án "${firebaseConfig.projectId}" (bucket ${missingBuckets.join(
        ' & '
      )} đều trả về HTTP 404). Vui lòng bật Storage trong Firebase Console.`
    );
  }

  return storage;
}

async function resolveStorageFailureMessage(err: unknown): Promise<string> {
  const baseMessage = mapStorageUploadError(err);
  const anyErr = err as { code?: string; message?: string } | null;
  const code = anyErr?.code || '';
  const msg = anyErr?.message || '';

  if (code === 'storage/unknown' || msg.includes('UPLOAD_STALL:')) {
    cachedReachableBucket = null;
    const candidates = getCandidateStorageBuckets();
    const firstDiag = await diagnoseStorageBucketIssue(candidates[0]);
    if (firstDiag.status === 'offline') {
      return firstDiag.detail;
    }
    if (firstDiag.status === 'bucket_missing') {
      const serverHealth = await fetchServerStorageHealth();
      if (serverHealth && !serverHealth.storageEnabled) {
        return `Firebase Storage chưa được khởi tạo trên dự án "${firebaseConfig.projectId}" (${candidates.join(
          ', '
        )} trả về HTTP 404).`;
      }
      return firstDiag.detail;
    }
    if (firstDiag.status === 'cors_or_network_blocked') {
      return firstDiag.detail;
    }
  }
  return baseMessage;
}

/**
 * Verifies the uploaded object's download URL is actually reachable after upload completes.
 */
export async function verifyDownloadUrlReachable(url: string): Promise<void> {
  if (!url || !url.startsWith('https://')) {
    throw new Error('URL tải xuống từ Firebase Storage không hợp lệ.');
  }
  let res: Response;
  try {
    res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
        cache: 'no-store',
      });
    }
  } catch {
    throw new Error(
      'Tệp đã tải lên nhưng không thể xác minh URL tải xuống (kiểm tra CORS cho GET/HEAD trên bucket).'
    );
  }

  if (res.status === 404) {
    throw new Error('Tệp vừa tải lên không tồn tại tại URL tải xuống (HTTP 404).');
  }
  if (res.status === 403) {
    throw new Error('Không có quyền đọc URL tải xuống sau khi tải lên (HTTP 403).');
  }
  if (!res.ok) {
    throw new Error(`Không thể xác minh URL tải xuống (HTTP ${res.status}).`);
  }
}

function computeProgressFromSnapshot(snapshot: UploadTaskSnapshot): number {
  if (snapshot.totalBytes <= 0) return 0;
  const pct = Math.floor((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
  if (snapshot.bytesTransferred >= snapshot.totalBytes) return 100;
  return Math.max(0, Math.min(99, pct));
}

/**
 * Checks real browser upload feasibility (MIME/extension allowlist, executable blocking, 1 GB limit, Web Crypto buffer guard).
 */
export function validateUploadFile(
  file: File,
  options?: { e2eeActive?: boolean; scope?: 'chat' | 'general' }
): { ok: true } | { ok: false; reason: string } {
  const ext = getFileExtension(file.name);
  const rawMime = (file.type || '').toLowerCase();

  if (file.size <= 0) {
    return { ok: false, reason: `Tệp "${file.name}" rỗng (0 B).` };
  }
  if (ext && BLOCKED_DANGEROUS_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      reason: `Tệp ".${ext}" không được phép tải lên vì lý do bảo mật hệ thống.`,
    };
  }
  if (rawMime && BLOCKED_DANGEROUS_MIMES.some((re) => re.test(rawMime))) {
    return {
      ok: false,
      reason: `Loại tệp "${rawMime}" bị chặn vì lý do an toàn hệ thống.`,
    };
  }
  if (options?.scope === 'chat' && ext && !ALLOWED_CHAT_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      reason: `Định dạng ".${ext}" chưa được hỗ trợ trong chat. Hỗ trợ PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, TXT, CSV, ZIP, ảnh, video và âm thanh.`,
    };
  }
  if (options?.e2eeActive && file.size > MAX_CLIENT_E2EE_BUFFER_BYTES) {
    return {
      ok: false,
      reason: `"${file.name}" (${formatFileSize(file.size)}) vượt quá giới hạn 24 MB cho tệp mã hóa đầu cuối E2EE.`,
    };
  }
  if (options?.scope === 'chat') {
    const type = detectMediaType(file);
    if (type === 'image' && file.size > MAX_CHAT_IMAGE_BYTES) {
      return {
        ok: false,
        reason: `Ảnh "${file.name}" (${formatFileSize(file.size)}) vượt quá giới hạn 20 MB.`,
      };
    }
    if ((type === 'video' || type === 'audio') && file.size > MAX_CHAT_VIDEO_BYTES) {
      return {
        ok: false,
        reason: `Video/âm thanh "${file.name}" (${formatFileSize(file.size)}) vượt quá giới hạn 100 MB.`,
      };
    }
    if (type === 'file' && file.size > MAX_CHAT_RAW_BYTES) {
      return {
        ok: false,
        reason: `Tệp "${file.name}" (${formatFileSize(file.size)}) vượt quá giới hạn 25 MB.`,
      };
    }
  }
  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return {
      ok: false,
      reason: `"${file.name}" (${formatFileSize(file.size)}) vượt quá giới hạn tối đa ${formatFileSize(MAX_ATTACHMENT_SIZE_BYTES)} của hệ thống.`,
    };
  }
  return { ok: true };
}

export interface ManagedUploadHandle {
  readonly task: UploadTask | null;
  pause: () => boolean;
  resume: () => boolean;
  cancel: () => void;
  promise: Promise<UploadAttachmentResult>;
}

export interface ManagedPathUploadHandle {
  readonly task: UploadTask | null;
  pause: () => boolean;
  resume: () => boolean;
  cancel: () => void;
  promise: Promise<string>;
}

/**
 * Uploads chat attachments (images, videos, audio, documents, archives, and E2EE blobs)
 * directly to Cloudinary via backend signature + 5MB chunked transfer + server confirmation.
 */
export function startAttachmentUpload(params: {
  conversationId: string;
  senderId: string;
  file: File;
  e2eeKey?: CryptoKey | null;
  onPhaseChange?: (phase: 'encrypting' | 'uploading') => void;
  onProgress?: (pct: number, bytesTransferred: number, totalBytes: number) => void;
  onStateChange?: (state: 'running' | 'paused') => void;
}): ManagedUploadHandle {
  const {
    conversationId,
    file,
    e2eeKey,
    onPhaseChange,
    onProgress,
    onStateChange,
  } = params;

  const validation = validateUploadFile(file, {
    e2eeActive: Boolean(e2eeKey),
    scope: 'chat',
  });
  if (!validation.ok) {
    throw new Error(validation.reason);
  }

  const resolvedMime = resolveSafeMimeType(file);
  const mediaType = detectMediaType(file);
  const shouldEncrypt = Boolean(e2eeKey && file.size <= MAX_CLIENT_E2EE_BUFFER_BYTES);

  let activeCloudHandle: ManagedCloudinaryUploadHandle | null = null;
  let cancelled = false;

  const promise = (async (): Promise<UploadAttachmentResult> => {
    await auth.authStateReady();
    if (!auth.currentUser) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tải tệp.');
    }
    if (cancelled) {
      throw new Error('UPLOAD_CANCELLED');
    }

    let payloadBlob: Blob = file;
    let uploadName = file.name;
    let mediaIv: string | undefined;
    let uploadMime = resolvedMime;

    if (shouldEncrypt && e2eeKey) {
      onPhaseChange?.('encrypting');
      const buffer = await file.arrayBuffer();
      const encrypted = await encryptBytes(buffer, e2eeKey);
      payloadBlob = new Blob([encrypted.encryptedBytes.slice().buffer], {
        type: 'application/octet-stream',
      });
      uploadName = `${file.name}.enc`;
      mediaIv = encrypted.iv;
      uploadMime = 'application/octet-stream';
    }

    if (cancelled) {
      throw new Error('UPLOAD_CANCELLED');
    }

    onPhaseChange?.('uploading');
    onStateChange?.('running');
    onProgress?.(0, 0, payloadBlob.size);

    activeCloudHandle = startCloudinaryMediaUpload({
      file: payloadBlob,
      fileName: uploadName,
      mimeType: uploadMime,
      targetType: 'chat',
      conversationId,
      isEncrypted: shouldEncrypt,
      onProgress,
    });

    const cloudRes = await activeCloudHandle.promise;

    return {
      url: cloudRes.secure_url,
      storagePath: cloudRes.storagePath,
      name: file.name,
      size: file.size,
      mimeType: resolvedMime,
      mediaType,
      mediaIv,
      assetId: cloudRes.asset?.id,
      duration: cloudRes.duration,
      thumbnailUrl: cloudRes.thumbnailUrl,
    };
  })();

  return {
    get task() {
      return null;
    },
    pause: () => false,
    resume: () => false,
    cancel: () => {
      cancelled = true;
      try {
        activeCloudHandle?.cancel();
      } catch {
        // Ignore cancel errors
      }
    },
    promise,
  };
}

/**
 * Generic resumable upload helper for profile avatars, profile covers, chat wallpapers, and post media (up to 1 GB).
 * Awaits Firebase Auth readiness before initiating GCS resumable transfer and includes a 0%-hang watchdog.
 */
export function startResumablePathUpload(params: {
  storagePath: string;
  file: Blob;
  contentType?: string;
  idempotencyKey?: string;
  onProgress?: (pct: number, bytesTransferred: number, totalBytes: number) => void;
  onStateChange?: (state: 'running' | 'paused') => void;
}): ManagedPathUploadHandle {
  const { storagePath, file, contentType, idempotencyKey, onProgress, onStateChange } = params;

  if (!storagePath || storagePath.includes('..') || storagePath.startsWith('/')) {
    throw new Error('Đường dẫn lưu trữ không hợp lệ.');
  }
  if (file.size <= 0) {
    throw new Error('Tệp rỗng (0 B), không thể tải lên.');
  }
  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    throw new Error(`Tệp vượt quá giới hạn tối đa ${formatFileSize(MAX_ATTACHMENT_SIZE_BYTES)}.`);
  }

  let activeTask: UploadTask | null = null;
  let cancelled = false;
  let cleanupAll: (() => void) | null = null;

  const promise = (async (): Promise<string> => {
    await auth.authStateReady();
    if (!auth.currentUser) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tải tệp.');
    }
    if (cancelled) {
      throw new Error('UPLOAD_CANCELLED');
    }

    const activeStorage = await resolveActiveStorageInstance();
    if (cancelled) {
      throw new Error('UPLOAD_CANCELLED');
    }

    onProgress?.(0, 0, file.size);
    const storageRef = ref(activeStorage, storagePath);

    return await new Promise<string>((resolve, reject) => {
      activeTask = uploadBytesResumable(storageRef, file, {
        contentType: contentType || file.type || 'application/octet-stream',
        customMetadata: idempotencyKey ? { idempotencyKey } : undefined,
      });

      let settled = false;
      let isPaused = typeof navigator !== 'undefined' && navigator.onLine === false;
      let lastBytes = 0;
      let lastProgressAt = Date.now();
      let watchdogId: number | null = null;

      const teardown = () => {
        if (watchdogId !== null && typeof window !== 'undefined') {
          window.clearInterval(watchdogId);
          watchdogId = null;
        }
        if (typeof window !== 'undefined') {
          window.removeEventListener('offline', onOffline);
          window.removeEventListener('online', onOnline);
        }
      };
      cleanupAll = teardown;

      const failWith = (err: Error) => {
        if (settled) return;
        settled = true;
        teardown();
        reject(err);
      };

      const onOffline = () => {
        isPaused = true;
        activeTask?.pause();
        onStateChange?.('paused');
      };
      const onOnline = () => {
        isPaused = false;
        lastProgressAt = Date.now();
        activeTask?.resume();
        onStateChange?.('running');
      };

      if (typeof window !== 'undefined') {
        window.addEventListener('offline', onOffline);
        window.addEventListener('online', onOnline);

        watchdogId = window.setInterval(() => {
          if (settled || cancelled || isPaused) return;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
          const elapsed = Date.now() - lastProgressAt;
          const limit = lastBytes === 0 ? ZERO_PROGRESS_STALL_MS : MID_TRANSFER_STALL_MS;
          if (elapsed >= limit) {
            try {
              activeTask?.cancel();
            } catch {
              // Ignore cancel errors
            }
            const stallMsg =
              lastBytes === 0
                ? 'UPLOAD_STALL:Tải lên bị kẹt ở 0% quá lâu — kiểm tra kết nối mạng, Firebase Storage bucket hoặc cấu hình CORS rồi thử lại.'
                : 'UPLOAD_STALL:Kết nối tải tệp bị gián đoạn quá lâu. Vui lòng thử lại.';
            void resolveStorageFailureMessage(new Error(stallMsg)).then((resolvedMsg) => {
              failWith(new Error(resolvedMsg));
            });
          }
        }, WATCHDOG_POLL_MS);
      }

      if (isPaused) {
        activeTask.pause();
        onStateChange?.('paused');
      }

      activeTask.on(
        'state_changed',
        (snapshot) => {
          if (settled) return;
          if (snapshot.state === 'paused') {
            isPaused = true;
            onStateChange?.('paused');
          } else if (snapshot.state === 'running') {
            if (isPaused) {
              isPaused = false;
              lastProgressAt = Date.now();
            }
            onStateChange?.('running');
          }
          if (snapshot.bytesTransferred > lastBytes) {
            lastBytes = snapshot.bytesTransferred;
            lastProgressAt = Date.now();
          }
          if (snapshot.totalBytes > 0) {
            const pct = computeProgressFromSnapshot(snapshot);
            onProgress?.(pct, snapshot.bytesTransferred, snapshot.totalBytes);
          }
        },
        (err) => {
          void resolveStorageFailureMessage(err).then((mapped) => {
            failWith(new Error(mapped));
          });
        },
        async () => {
          if (settled) return;
          settled = true;
          teardown();
          const finalTotal = activeTask?.snapshot.totalBytes || file.size;
          onProgress?.(100, finalTotal, finalTotal);
          try {
            const url = await getDownloadURL(activeTask!.snapshot.ref);
            await verifyDownloadUrlReachable(url);
            resolve(url);
          } catch (e) {
            const resolvedMsg = await resolveStorageFailureMessage(e);
            reject(new Error(resolvedMsg));
          }
        }
      );
    });
  })();

  return {
    get task() {
      return activeTask;
    },
    pause: () => activeTask?.pause() ?? false,
    resume: () => activeTask?.resume() ?? false,
    cancel: () => {
      cancelled = true;
      cleanupAll?.();
      try {
        activeTask?.cancel();
      } catch {
        // Ignore cancel errors
      }
    },
    promise,
  };
}

export async function deleteStorageObjectByPath(storagePath?: string | null): Promise<void> {
  if (!storagePath || storagePath.includes('..') || storagePath.startsWith('/')) return;
  if (storagePath.startsWith('cloudinary:')) {
    await deleteCloudinaryMediaAsset({ storagePath });
    return;
  }
  try {
    const targetStorage = cachedReachableBucket?.bucket
      ? getStorageForBucket(cachedReachableBucket.bucket)
      : storage;
    await deleteObject(ref(targetStorage, storagePath));
  } catch {
    // Non-fatal: already removed or lacks sender ownership
  }
}

/**
 * Requests a short-lived authorized signed delivery URL for a chat attachment (video/audio/image/file).
 */
export async function fetchAuthorizedChatMediaUrl(params: {
  conversationId: string;
  messageId: string;
}): Promise<{
  url: string;
  thumbnailUrl?: string;
  expiresAtMs?: number;
  mimeType?: string;
  fileName?: string;
}> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập tài khoản để xem nội dung này.');
  }

  const idToken = await user.getIdToken();
  const qs = new URLSearchParams({
    action: 'signed_url',
    conversationId: params.conversationId,
    messageId: params.messageId,
  });

  const res = await fetch(`/api/files?${qs.toString()}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...getTwoFactorAuthHeaders(user.uid),
    },
  });

  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    message?: string;
    url?: string;
    thumbnailUrl?: string;
    expiresAtMs?: number;
    mimeType?: string;
    fileName?: string;
  };

  if (!res.ok || !json.ok || !json.url) {
    throw new Error(json.message || `Không thể lấy liên kết an toàn (HTTP ${res.status}).`);
  }

  return {
    url: json.url,
    thumbnailUrl: json.thumbnailUrl,
    expiresAtMs: json.expiresAtMs,
    mimeType: json.mimeType,
    fileName: json.fileName,
  };
}

/**
 * Fetches an access-controlled chat file as a decrypted Blob for in-app preview or download.
 */
export async function fetchAuthorizedChatFileBlob(params: {
  conversationId: string;
  messageId: string;
  fileName?: string;
  mimeType?: string;
  isEncrypted?: boolean;
  mediaIv?: string;
  decryptKey?: CryptoKey | null;
  onProgress?: (pct: number) => void;
}): Promise<{ blob: Blob; mimeType: string; fileName: string }> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập tài khoản để tải tệp này.');
  }

  const idToken = await user.getIdToken();
  const qs = new URLSearchParams({
    action: 'download',
    conversationId: params.conversationId,
    messageId: params.messageId,
  });

  const res = await fetch(`/api/files?${qs.toString()}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...getTwoFactorAuthHeaders(user.uid),
    },
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(errJson.message || `Không thể tải tệp (HTTP ${res.status}).`);
  }

  let fileBytes: ArrayBuffer;
  const totalHeader = Number(res.headers.get('content-length') || 0);
  if (params.onProgress && res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    params.onProgress(5);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (totalHeader > 0) {
          params.onProgress(Math.min(96, Math.round((received / totalHeader) * 96)));
        } else {
          params.onProgress(Math.min(90, 15 + Math.round(Math.log10(received + 1) * 14)));
        }
      }
    }
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    fileBytes = merged.buffer;
  } else {
    fileBytes = await res.arrayBuffer();
  }

  if (params.isEncrypted && params.mediaIv) {
    if (!params.decryptKey) {
      throw new Error('Thiếu khóa giải mã E2EE cho tệp này.');
    }
    fileBytes = await decryptBytes(fileBytes, params.mediaIv, params.decryptKey);
  }
  params.onProgress?.(100);

  const resolvedMime =
    params.mimeType || res.headers.get('content-type') || 'application/octet-stream';
  const blob = new Blob([fileBytes], { type: resolvedMime });

  return {
    blob,
    mimeType: resolvedMime,
    fileName: params.fileName || 'tami-attachment',
  };
}

/**
 * Downloads a private chat attachment through `/api/files?action=download`,
 * verifying participant access, decrypting E2EE payloads if needed, and triggering browser download.
 */
export async function downloadAuthorizedChatFile(params: {
  conversationId: string;
  messageId: string;
  fileName?: string;
  mimeType?: string;
  isEncrypted?: boolean;
  mediaIv?: string;
  decryptKey?: CryptoKey | null;
  onProgress?: (pct: number) => void;
}): Promise<void> {
  const { blob, fileName } = await fetchAuthorizedChatFileBlob(params);
  const blobUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
  }
}

/**
 * Uploads a replacement file for an existing sent message, registers metadata,
 * and calls `POST /api/files` (`replace_sent_file`) to atomically update the message and preserve version history.
 */
export async function replaceSentChatMessageFile(params: {
  conversationId: string;
  messageId: string;
  senderId: string;
  actorName?: string;
  file: File;
  e2eeKey?: CryptoKey | null;
  onPhaseChange?: (phase: 'encrypting' | 'uploading' | 'updating') => void;
  onProgress?: (pct: number) => void;
}): Promise<{
  fileVersion: number;
  fileUpdatedAtMs: number;
  previousFileVersions: ChatFileVersion[];
}> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }

  const handle = startAttachmentUpload({
    conversationId: params.conversationId,
    senderId: params.senderId || user.uid,
    file: params.file,
    e2eeKey: params.e2eeKey,
    onPhaseChange: (p) => params.onPhaseChange?.(p),
    onProgress: (pct) => params.onProgress?.(pct),
  });

  const uploaded = await handle.promise;
  const assetId = uploaded.assetId || null;
  params.onPhaseChange?.('updating');

  const idToken = await user.getIdToken();
  const res = await fetch('/api/files', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      ...getTwoFactorAuthHeaders(user.uid),
    },
    body: JSON.stringify({
      action: 'replace_sent_file',
      conversationId: params.conversationId,
      messageId: params.messageId,
      actorName: params.actorName,
      mediaUrl: uploaded.url,
      mediaStoragePath: uploaded.storagePath,
      mediaName: uploaded.name,
      mediaSize: uploaded.size,
      mediaMimeType: uploaded.mimeType,
      mediaType: uploaded.mediaType,
      mediaIv: uploaded.mediaIv || null,
      mediaAssetId: assetId,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    message?: string;
    fileVersion?: number;
    fileUpdatedAtMs?: number;
    previousFileVersions?: ChatFileVersion[];
  };

  if (!res.ok || !data.ok) {
    if (uploaded.storagePath.startsWith('cloudinary:')) {
      await deleteCloudinaryMediaAsset({
        assetId,
        storagePath: uploaded.storagePath,
      });
    } else {
      await deleteStorageObjectByPath(uploaded.storagePath);
    }
    throw new Error(data.message || `Không thể thay thế tệp (HTTP ${res.status}).`);
  }

  return {
    fileVersion: Number(data.fileVersion) || 2,
    fileUpdatedAtMs: Number(data.fileUpdatedAtMs) || Date.now(),
    previousFileVersions: Array.isArray(data.previousFileVersions) ? data.previousFileVersions : [],
  };
}

/**
 * Recalls / deletes a sent message or file in BOTH 1-1 direct chats and group chats via `POST /api/files`,
 * redacting message URLs and deleting Storage objects safely.
 */
export async function deleteSentChatMessageFile(params: {
  conversationId: string;
  messageId: string;
  knownStoragePaths?: Array<string | null | undefined>;
}): Promise<{ cleanedStoragePaths: string[] }> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập tài khoản để thu hồi tin nhắn.');
  }

  const idToken = await user.getIdToken();
  const res = await fetch('/api/files', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      ...getTwoFactorAuthHeaders(user.uid),
    },
    body: JSON.stringify({
      action: 'delete_sent_file',
      conversationId: params.conversationId,
      messageId: params.messageId,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    message?: string;
    cleanedStoragePaths?: string[];
  };

  if (!res.ok || !data.ok) {
    throw new Error(data.message || `Không thể thu hồi tệp/tin nhắn (HTTP ${res.status}).`);
  }

  // Client-side best-effort Storage cleanup for sender-owned paths when server runs without service-account credentials
  const paths = new Set<string>(data.cleanedStoragePaths || []);
  for (const p of params.knownStoragePaths || []) {
    if (typeof p === 'string' && p) paths.add(p);
  }
  await Promise.all(Array.from(paths).map((p) => deleteStorageObjectByPath(p)));

  return { cleanedStoragePaths: Array.from(paths) };
}
