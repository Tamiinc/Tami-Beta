import crypto from 'crypto';
import {
  assertActiveAccountServer,
  createJsonResponse,
  createRequestId,
  deleteStorageObjectOptional,
  FIREBASE_PROJECT_ID,
  FIREBASE_STORAGE_BUCKET,
  firestoreCreateDoc,
  firestoreGetDoc,
  firestoreSetDoc,
  getOptionalServiceAccountToken,
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
} from './firebaseServer.js';
import { getGroupRole, isGroupAdminRole } from './groupsHandler.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import {
  deleteCloudinaryResource,
  generateSignedCloudinaryDeliveryUrl,
  inferCloudinaryResourceFromMessageMeta,
  isAllowedCloudinaryUrl,
  isOwnedCloudinaryPublicId,
  parseCloudinaryStoragePath,
} from './cloudinary.js';

export interface FileServerResponse extends ServerFunctionResponse {
  binaryBody?: Buffer;
}

const ONE_GB = 1024 * 1024 * 1024;

export const ALLOWED_CHAT_EXTENSIONS = new Set([
  // Documents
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
  // Images
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  // Video
  'mp4',
  'webm',
  'mov',
  'm4v',
  // Audio
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'aac',
  // E2EE ciphertext wrapper
  'enc',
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

const ALLOWED_CHAT_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-rar-compressed',
  'application/vnd.rar',
  'application/x-7z-compressed',
  'application/json',
  'application/xml',
  'text/xml',
  'text/markdown',
  'text/x-markdown',
  'text/x-web-markdown',
  'application/x-markdown',
  'application/octet-stream',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/aac',
]);

const BLOCKED_DANGEROUS_MIME_PATTERNS = [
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
};

const rateMap = new Map<string, number[]>();

function checkFileRateLimit(uid: string, actionKey: string, maxRequests: number, windowMs: number): boolean {
  const key = `${uid}:${actionKey}`;
  const now = Date.now();
  const timestamps = (rateMap.get(key) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) {
    rateMap.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  rateMap.set(key, timestamps);
  return true;
}

function getFileExtension(fileName: string): string {
  const clean = fileName.trim().toLowerCase();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === clean.length - 1) return '';
  return clean.slice(lastDot + 1);
}

export function validateChatFileDescriptor(params: {
  name: string;
  mimeType: string;
  size: number;
  storagePath?: string;
  conversationId?: string;
  uid?: string;
}): { ok: true; normalizedMime: string; extension: string } | { ok: false; message: string } {
  const name = params.name.trim();
  const rawMime = (params.mimeType || '').trim().toLowerCase().split(';')[0];
  const ext = getFileExtension(name);

  if (!name || name.length > 220) {
    return { ok: false, message: 'Tên tệp không hợp lệ.' };
  }
  if (!Number.isFinite(params.size) || params.size <= 0) {
    return { ok: false, message: 'Tệp rỗng (0 B), không thể xử lý.' };
  }
  if (params.size > ONE_GB) {
    return { ok: false, message: 'Dung lượng tệp vượt quá giới hạn tối đa 1 GB.' };
  }

  if (ext && BLOCKED_DANGEROUS_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      message: `Định dạng ".${ext}" bị chặn vì lý do an toàn hệ thống.`,
    };
  }
  if (rawMime && BLOCKED_DANGEROUS_MIME_PATTERNS.some((re) => re.test(rawMime))) {
    return {
      ok: false,
      message: `Loại tệp "${rawMime}" bị chặn vì lý do bảo mật.`,
    };
  }

  if (ext && !ALLOWED_CHAT_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      message: `Định dạng ".${ext}" chưa được hỗ trợ. Hỗ trợ PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, TXT, CSV, ZIP, ảnh, video và âm thanh.`,
    };
  }

  const normalizedRawMime =
    rawMime === 'text/x-markdown' ||
    rawMime === 'application/x-markdown' ||
    rawMime === 'text/x-web-markdown'
      ? 'text/markdown'
      : rawMime;
  const resolvedMime =
    normalizedRawMime && normalizedRawMime !== 'application/octet-stream'
      ? normalizedRawMime
      : (ext && EXTENSION_TO_MIME[ext]) || 'application/octet-stream';

  if (
    resolvedMime !== 'application/octet-stream' &&
    !ALLOWED_CHAT_MIMES.has(resolvedMime) &&
    !resolvedMime.startsWith('image/') &&
    !resolvedMime.startsWith('video/') &&
    !resolvedMime.startsWith('audio/')
  ) {
    return {
      ok: false,
      message: `Loại MIME "${resolvedMime}" không nằm trong danh sách cho phép.`,
    };
  }

  if (params.storagePath) {
    const cleanPath = params.storagePath.trim();
    if (cleanPath.includes('..') || cleanPath.startsWith('/')) {
      return { ok: false, message: 'Đường dẫn lưu trữ không hợp lệ.' };
    }
    if (cleanPath.startsWith('cloudinary:')) {
      const parsedCloudinary = parseCloudinaryStoragePath(cleanPath);
      if (!parsedCloudinary) {
        return {
          ok: false,
          message: 'Đường dẫn Cloudinary không hợp lệ.',
        };
      }
      if (params.uid && !isOwnedCloudinaryPublicId(parsedCloudinary.publicId, params.uid)) {
        return {
          ok: false,
          message: 'Đường dẫn Cloudinary không khớp người gửi.',
        };
      }
      if (!parsedCloudinary.publicId.startsWith('tami-chat/chat/')) {
        return {
          ok: false,
          message: 'Tệp chat Cloudinary phải nằm trong thư mục chat hợp lệ.',
        };
      }
      return { ok: true, normalizedMime: resolvedMime, extension: ext };
    }
    if (params.conversationId && params.uid) {
      const cleanConvId = params.conversationId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const cleanUid = params.uid.replace(/[^a-zA-Z0-9_-]/g, '_');
      const expectedPrefixA = `chat_attachments/${cleanConvId}/${cleanUid}/`;
      const expectedPrefixB = `chat_attachments/${params.conversationId}/${params.uid}/`;
      if (!cleanPath.startsWith(expectedPrefixA) && !cleanPath.startsWith(expectedPrefixB)) {
        return {
          ok: false,
          message: 'Đường dẫn lưu trữ không khớp người gửi và cuộc trò chuyện.',
        };
      }
    } else if (!cleanPath.startsWith('chat_attachments/')) {
      return {
        ok: false,
        message: 'Đường dẫn tệp chat phải nằm trong thư mục chat_attachments.',
      };
    }
  }

  return { ok: true, normalizedMime: resolvedMime, extension: ext };
}

function extractBucketFromFirebaseStorageUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'firebasestorage.googleapis.com') {
      const m = parsed.pathname.match(/^\/v\d+\/b\/([^/]+)\//i);
      return m?.[1] ? decodeURIComponent(m[1]) : null;
    }
    if (host === 'storage.googleapis.com') {
      const m1 = parsed.pathname.match(/^\/storage\/v1\/b\/([^/]+)\//i);
      if (m1?.[1]) return decodeURIComponent(m1[1]);
      const m2 = parsed.pathname.match(/^\/([^/]+)\//i);
      return m2?.[1] ? decodeURIComponent(m2[1]) : null;
    }
    return null;
  } catch {
    return null;
  }
}

function isAllowedFirebaseStorageUrl(rawUrl: string): boolean {
  if (isAllowedCloudinaryUrl(rawUrl)) return true;
  const bucket = extractBucketFromFirebaseStorageUrl(rawUrl);
  if (!bucket) return false;
  const lower = bucket.toLowerCase();
  const projectLower = FIREBASE_PROJECT_ID.toLowerCase();
  return (
    lower === FIREBASE_STORAGE_BUCKET.toLowerCase() ||
    lower === `${projectLower}.firebasestorage.app` ||
    lower === `${projectLower}.appspot.com`
  );
}

function parseBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') return JSON.parse(raw || '{}');
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

function sanitizeDownloadFilename(name: string): string {
  const cleaned = name
    .replace(/[\r\n"/\\<>:*?|]/g, '_')
    .trim()
    .slice(0, 180);
  return cleaned || 'tami-attachment';
}

function isSafeConvOrMsgId(id: string): boolean {
  return Boolean(id) && id.length <= 140 && /^[a-zA-Z0-9_-]+$/.test(id);
}

/**
 * `/api/files` — Authenticated & access-controlled file operations for Tami Chat (§13):
 * - GET  /api/files?action=download&conversationId=...&messageId=...
 *      Verifies caller is active participant of conversation, blocks unauthorized 3rd parties,
 *      validates GCS/Firebase Storage host (anti-SSRF), and streams file with Content-Disposition + nosniff.
 * - POST /api/files (action: 'replace_sent_file')
 *      Verifies sender or group admin ownership, validates replacement file + HTTPS Storage URL,
 *      preserves full previousFileVersions history and increments fileVersion atomically.
 * - POST /api/files (action: 'delete_sent_file')
 *      Works in BOTH 1-1 direct chats & groups; verifies sender or group admin, soft-deletes message,
 *      redacts active mediaUrl, and attempts safe Storage cleanup for replaced/deleted objects.
 */
export async function handleFilesRequest(
  req: ServerFunctionRequest & { query?: Record<string, string | string[] | undefined> }
): Promise<FileServerResponse> {
  const requestId = createRequestId();
  const method = (req.httpMethod || 'GET').toUpperCase();

  try {
    if (method === 'OPTIONS') {
      return createJsonResponse(200, { ok: true, requestId });
    }

    const { user, idToken } = await requireAuthenticatedCaller(req.headers);
    const bearerToken = await resolveFirestoreBearerToken(idToken);
    await assertActiveAccountServer(user.uid, bearerToken, user);

    if (method === 'GET') {
      const action = String(req.query?.action || 'download').trim();
      if (action !== 'download' && action !== 'signed_url') {
        return createJsonResponse(400, { ok: false, error: 'UNSUPPORTED_ACTION', requestId });
      }

      if (!checkFileRateLimit(user.uid, 'file_download', 120, 60_000)) {
        return createJsonResponse(429, {
          ok: false,
          error: 'RATE_LIMITED',
          message: 'Tải xuống quá nhanh. Vui lòng thử lại sau ít giây.',
          requestId,
        });
      }

      const conversationId = String(req.query?.conversationId || '').trim();
      const messageId = String(req.query?.messageId || '').trim();
      const inlinePreview = String(req.query?.inline || '') === '1';

      if (!isSafeConvOrMsgId(conversationId) || !isSafeConvOrMsgId(messageId)) {
        return createJsonResponse(400, {
          ok: false,
          error: 'INVALID_PARAMETERS',
          message: 'Thiếu hoặc sai định dạng mã cuộc trò chuyện / tin nhắn.',
          requestId,
        });
      }

      const convSnap = await firestoreGetDoc(`conversations/${conversationId}`, bearerToken);
      if (!convSnap.exists || !convSnap.data) {
        return createJsonResponse(404, {
          ok: false,
          error: 'CONVERSATION_NOT_FOUND',
          message: 'Không tìm thấy cuộc trò chuyện.',
          requestId,
        });
      }

      const participantIds: string[] = Array.isArray(convSnap.data.participantIds)
        ? convSnap.data.participantIds
        : [];
      const bannedUsers: string[] = Array.isArray(convSnap.data.bannedUsers)
        ? convSnap.data.bannedUsers
        : [];

      if (!participantIds.includes(user.uid) || bannedUsers.includes(user.uid)) {
        logServerEvent('file_download_forbidden', { requestId, conversationId, uid: user.uid });
        return createJsonResponse(403, {
          ok: false,
          error: 'FORBIDDEN_NOT_PARTICIPANT',
          message: 'Bạn không có quyền truy cập tệp trong cuộc trò chuyện này.',
          requestId,
        });
      }

      const msgSnap = await firestoreGetDoc(
        `conversations/${conversationId}/messages/${messageId}`,
        bearerToken
      );
      if (!msgSnap.exists || !msgSnap.data) {
        return createJsonResponse(404, {
          ok: false,
          error: 'MESSAGE_NOT_FOUND',
          message: 'Không tìm thấy tin nhắn chứa tệp.',
          requestId,
        });
      }

      const msgData = msgSnap.data;
      if (msgData.isDeleted) {
        return createJsonResponse(410, {
          ok: false,
          error: 'FILE_RECALLED',
          message: 'Tệp này đã được người gửi thu hồi hoặc quản trị viên gỡ bỏ.',
          requestId,
        });
      }

      const mediaUrl = typeof msgData.mediaUrl === 'string' ? msgData.mediaUrl.trim() : '';
      const mediaStoragePath =
        typeof msgData.mediaStoragePath === 'string' ? msgData.mediaStoragePath.trim() : '';
      const fileName = sanitizeDownloadFilename(
        typeof msgData.mediaName === 'string' ? msgData.mediaName : 'tami-attachment'
      );
      const safeMime =
        typeof msgData.mediaMimeType === 'string' && msgData.mediaMimeType
          ? msgData.mediaMimeType
          : 'application/octet-stream';

      if (!mediaUrl && !mediaStoragePath) {
        return createJsonResponse(404, {
          ok: false,
          error: 'FILE_NOT_FOUND',
          message: 'Tin nhắn này không chứa tệp đính kèm hợp lệ.',
          requestId,
        });
      }

      const cloudinaryMeta = inferCloudinaryResourceFromMessageMeta({
        storagePath: mediaStoragePath,
        url: mediaUrl,
        mediaType: msgData.mediaType,
        mimeType: safeMime,
      });

      if (action === 'signed_url') {
        if (cloudinaryMeta.publicId) {
          const dotIdx = fileName.lastIndexOf('.');
          const extFormat =
            cloudinaryMeta.resourceType === 'raw'
              ? ''
              : dotIdx > 0
                ? fileName.slice(dotIdx + 1).toLowerCase()
                : undefined;
          const signed = generateSignedCloudinaryDeliveryUrl({
            publicId: cloudinaryMeta.publicId,
            resourceType: cloudinaryMeta.resourceType,
            deliveryType: cloudinaryMeta.deliveryType,
            format: extFormat,
            expiresInSec: 900,
          });
          return createJsonResponse(200, {
            ok: true,
            requestId,
            url: signed.url,
            ...(signed.thumbnailUrl ? { thumbnailUrl: signed.thumbnailUrl } : {}),
            expiresAtMs: signed.expiresAtMs,
            fileName,
            mimeType: safeMime,
            mediaType: msgData.mediaType || 'file',
            resourceType: cloudinaryMeta.resourceType,
            deliveryType: cloudinaryMeta.deliveryType,
          });
        }

        if (mediaUrl && !isAllowedFirebaseStorageUrl(mediaUrl)) {
          return createJsonResponse(403, {
            ok: false,
            error: 'DISALLOWED_STORAGE_HOST',
            message: 'Nguồn lưu trữ tệp không thuộc hệ thống Tami Chat.',
            requestId,
          });
        }

        return createJsonResponse(200, {
          ok: true,
          requestId,
          url: mediaUrl,
          fileName,
          mimeType: safeMime,
          mediaType: msgData.mediaType || 'file',
        });
      }

      let upstreamRes: Response | null = null;
      if (cloudinaryMeta.publicId) {
        const signedDelivery = generateSignedCloudinaryDeliveryUrl({
          publicId: cloudinaryMeta.publicId,
          resourceType: cloudinaryMeta.resourceType,
          deliveryType: cloudinaryMeta.deliveryType,
          expiresInSec: 300,
          asDownloadEndpoint: cloudinaryMeta.deliveryType === 'authenticated',
        });
        upstreamRes = await fetch(signedDelivery.url);
        if (!upstreamRes.ok && cloudinaryMeta.deliveryType === 'authenticated') {
          const cdnSigned = generateSignedCloudinaryDeliveryUrl({
            publicId: cloudinaryMeta.publicId,
            resourceType: cloudinaryMeta.resourceType,
            deliveryType: 'authenticated',
            expiresInSec: 300,
            asDownloadEndpoint: false,
          });
          upstreamRes = await fetch(cdnSigned.url);
        }
      } else {
        const serviceToken = await getOptionalServiceAccountToken().catch(() => null);
        const urlBucket = mediaUrl ? extractBucketFromFirebaseStorageUrl(mediaUrl) : null;
        const downloadBucket = urlBucket || FIREBASE_STORAGE_BUCKET;

        if (serviceToken && mediaStoragePath && !mediaStoragePath.includes('..')) {
          const gcsUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
            downloadBucket
          )}/o/${encodeURIComponent(mediaStoragePath)}?alt=media`;
          upstreamRes = await fetch(gcsUrl, {
            headers: { Authorization: `Bearer ${serviceToken}` },
          });
        }

        if ((!upstreamRes || !upstreamRes.ok) && mediaUrl) {
          if (!isAllowedFirebaseStorageUrl(mediaUrl)) {
            return createJsonResponse(403, {
              ok: false,
              error: 'DISALLOWED_STORAGE_HOST',
              message: 'Nguồn lưu trữ tệp không thuộc hệ thống Tami Chat.',
              requestId,
            });
          }
          upstreamRes = await fetch(mediaUrl);
        }
      }

      if (!upstreamRes || !upstreamRes.ok) {
        const upstreamStatus = upstreamRes?.status || 502;
        const mappedStatus = upstreamStatus === 404 ? 404 : upstreamStatus === 403 ? 403 : 502;
        return createJsonResponse(mappedStatus, {
          ok: false,
          error: upstreamStatus === 404 ? 'STORAGE_OBJECT_OR_BUCKET_NOT_FOUND' : 'STORAGE_FETCH_FAILED',
          message:
            upstreamStatus === 404
              ? `Không tìm thấy tệp trên máy chủ lưu trữ (HTTP 404).`
              : `Không thể tải tệp từ máy chủ lưu trữ (HTTP ${upstreamStatus}).`,
          requestId,
        });
      }

      const arrayBuf = await upstreamRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      const dispositionType = inlinePreview && /^(image|video|audio)\//.test(safeMime)
        ? 'inline'
        : 'attachment';
      const encodedName = encodeURIComponent(fileName);

      logServerEvent('file_download_served', {
        requestId,
        conversationId,
        messageId,
        uid: user.uid,
        size: buffer.byteLength,
      });

      return {
        statusCode: 200,
        headers: {
          'Content-Type': msgData.isEncrypted ? 'application/octet-stream' : safeMime,
          'Content-Disposition': `${dispositionType}; filename="${fileName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodedName}`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store, max-age=0',
          'Content-Length': String(buffer.byteLength),
          'X-Request-Id': requestId,
        },
        body: '',
        binaryBody: buffer,
      };
    }

    if (method !== 'POST') {
      return createJsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED', requestId });
    }

    if (!checkFileRateLimit(user.uid, 'file_mutation', 40, 60_000)) {
      return createJsonResponse(429, {
        ok: false,
        error: 'RATE_LIMITED',
        message: 'Thao tác tệp quá nhanh. Vui lòng thử lại sau ít giây.',
        requestId,
      });
    }

    let body: Record<string, any> = {};
    try {
      body = parseBody(req.body);
    } catch {
      return createJsonResponse(400, { ok: false, error: 'INVALID_JSON', requestId });
    }

    const action = String(body.action || '').trim();
    const conversationId = String(body.conversationId || '').trim();
    const messageId = String(body.messageId || '').trim();

    if (!isSafeConvOrMsgId(conversationId) || !isSafeConvOrMsgId(messageId)) {
      return createJsonResponse(400, {
        ok: false,
        error: 'INVALID_PARAMETERS',
        message: 'Mã cuộc trò chuyện hoặc tin nhắn không hợp lệ.',
        requestId,
      });
    }

    const convSnap = await firestoreGetDoc(`conversations/${conversationId}`, bearerToken);
    if (!convSnap.exists || !convSnap.data) {
      return createJsonResponse(404, {
        ok: false,
        error: 'CONVERSATION_NOT_FOUND',
        message: 'Không tìm thấy cuộc trò chuyện.',
        requestId,
      });
    }

    const conv = convSnap.data;
    const participantIds: string[] = Array.isArray(conv.participantIds) ? conv.participantIds : [];
    const bannedUsers: string[] = Array.isArray(conv.bannedUsers) ? conv.bannedUsers : [];
    if (!participantIds.includes(user.uid) || bannedUsers.includes(user.uid)) {
      return createJsonResponse(403, {
        ok: false,
        error: 'FORBIDDEN_NOT_PARTICIPANT',
        message: 'Bạn không thuộc cuộc trò chuyện này.',
        requestId,
      });
    }

    const msgSnap = await firestoreGetDoc(
      `conversations/${conversationId}/messages/${messageId}`,
      bearerToken
    );
    if (!msgSnap.exists || !msgSnap.data) {
      return createJsonResponse(404, {
        ok: false,
        error: 'MESSAGE_NOT_FOUND',
        message: 'Không tìm thấy tin nhắn gốc.',
        requestId,
      });
    }

    const msg = msgSnap.data;
    const callerRole = conv.isGroup ? getGroupRole(conv, user.uid) : 'member';
    const isSender = msg.senderId === user.uid;
    const isGroupAdmin = Boolean(conv.isGroup && isGroupAdminRole(callerRole));

    if (action === 'replace_sent_file') {
      if (!isSender && !isGroupAdmin) {
        return createJsonResponse(403, {
          ok: false,
          error: 'FORBIDDEN_REPLACE_FILE',
          message: 'Chỉ người gửi hoặc quản trị viên nhóm mới có quyền thay thế tệp này.',
          requestId,
        });
      }
      if (msg.isDeleted || msg.isSystemNotice) {
        return createJsonResponse(400, {
          ok: false,
          error: 'CANNOT_REPLACE_DELETED',
          message: 'Không thể thay thế tệp của tin nhắn đã thu hồi hoặc thông báo hệ thống.',
          requestId,
        });
      }

      const name = typeof body.mediaName === 'string' ? body.mediaName.trim().slice(0, 180) : '';
      const rawMime = typeof body.mediaMimeType === 'string' ? body.mediaMimeType.trim() : '';
      const size = Number(body.mediaSize);
      const storagePath =
        typeof body.mediaStoragePath === 'string' ? body.mediaStoragePath.trim() : '';
      const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';
      const mediaType = ['image', 'video', 'audio', 'file'].includes(body.mediaType)
        ? body.mediaType
        : 'file';
      const mediaIv = typeof body.mediaIv === 'string' && body.mediaIv ? body.mediaIv : null;
      const mediaAssetId =
        typeof body.mediaAssetId === 'string' && body.mediaAssetId ? body.mediaAssetId : null;

      if (!mediaUrl || !isAllowedFirebaseStorageUrl(mediaUrl)) {
        return createJsonResponse(400, {
          ok: false,
          error: 'INVALID_STORAGE_URL',
          message: 'Liên kết tệp thay thế không hợp lệ hoặc không thuộc Firebase Storage Tami.',
          requestId,
        });
      }

      const check = validateChatFileDescriptor({
        name,
        mimeType: rawMime,
        size,
        storagePath,
        conversationId,
        uid: user.uid,
      });
      if (!check.ok) {
        return createJsonResponse(400, {
          ok: false,
          error: 'INVALID_REPLACEMENT_FILE',
          message: check.message,
          requestId,
        });
      }

      const nowMs = Date.now();
      const prevVersionNum = Number(msg.fileVersion) || 1;
      const nextVersionNum = prevVersionNum + 1;
      const existingHistory = Array.isArray(msg.previousFileVersions)
        ? [...msg.previousFileVersions]
        : [];

      if (msg.mediaUrl || msg.mediaName) {
        existingHistory.push({
          version: prevVersionNum,
          mediaUrl: msg.mediaUrl || '',
          mediaStoragePath: msg.mediaStoragePath || null,
          mediaName: msg.mediaName || 'Tệp trước đó',
          mediaSize: typeof msg.mediaSize === 'number' ? msg.mediaSize : 0,
          mediaMimeType: msg.mediaMimeType || 'application/octet-stream',
          mediaType: msg.mediaType || 'file',
          replacedAtMs: nowMs,
          replacedBy: user.uid,
        });
      }

      const boundedHistory = existingHistory.slice(-10);

      await firestoreSetDoc(
        `conversations/${conversationId}/messages/${messageId}`,
        {
          mediaUrl,
          mediaStoragePath: storagePath,
          mediaName: name,
          mediaSize: size,
          mediaMimeType: check.normalizedMime,
          mediaType,
          mediaIv,
          mediaAssetId,
          isEncrypted: Boolean(mediaIv),
          fileVersion: nextVersionNum,
          isFileUpdated: true,
          fileUpdatedAtMs: nowMs,
          fileUpdatedBy: user.uid,
          previousFileVersions: boundedHistory,
        },
        bearerToken,
        [
          'mediaUrl',
          'mediaStoragePath',
          'mediaName',
          'mediaSize',
          'mediaMimeType',
          'mediaType',
          'mediaIv',
          'mediaAssetId',
          'isEncrypted',
          'fileVersion',
          'isFileUpdated',
          'fileUpdatedAtMs',
          'fileUpdatedBy',
          'previousFileVersions',
        ]
      );

      if (conv.isGroup) {
        try {
          await firestoreCreateDoc(
            `conversations/${conversationId}/audit_logs`,
            {
              targetId: conversationId,
              targetType: 'group',
              actorUid: user.uid,
              actorName: String(body.actorName || user.name || 'Thành viên').slice(0, 100),
              actorRole: callerRole,
              action: 'replace_sent_file',
              targetUid: msg.senderId || null,
              details: `Thay thế tệp tin nhắn ${messageId} -> ${name} (v${nextVersionNum})`,
              outcome: 'success',
              createdAtMs: nowMs,
            },
            bearerToken
          );
        } catch {
          // Non-fatal
        }
      }

      logServerEvent('sent_file_replaced', {
        requestId,
        conversationId,
        messageId,
        version: nextVersionNum,
        size,
      });

      return createJsonResponse(200, {
        ok: true,
        requestId,
        messageId,
        fileVersion: nextVersionNum,
        fileUpdatedAtMs: nowMs,
        previousFileVersions: boundedHistory,
      });
    }

    if (action === 'forward_file') {
      if (msg.isDeleted || msg.isSystemNotice) {
        return createJsonResponse(400, {
          ok: false,
          error: 'CANNOT_FORWARD_DELETED',
          message: 'Không thể chuyển tiếp tin nhắn hoặc tệp đã thu hồi.',
          requestId,
        });
      }

      if (msg.isEncrypted) {
        return createJsonResponse(400, {
          ok: false,
          error: 'CANNOT_FORWARD_ENCRYPTED',
          message: 'Tin nhắn đang bật mã hóa đầu cuối E2EE nên không thể chuyển tiếp trực tiếp.',
          requestId,
        });
      }

      const rawTargets = Array.isArray(body.targetConversationIds) ? body.targetConversationIds : [];
      const targetConversationIds: string[] = Array.from(
        new Set(
          rawTargets
            .filter((v: unknown): v is string => typeof v === 'string' && isSafeConvOrMsgId(v.trim()))
            .map((v: string) => v.trim())
        )
      ).slice(0, 10);

      if (targetConversationIds.length === 0) {
        return createJsonResponse(400, {
          ok: false,
          error: 'MISSING_TARGET_CONVERSATIONS',
          message: 'Vui lòng chọn ít nhất một cuộc trò chuyện để chuyển tiếp.',
          requestId,
        });
      }

      const senderName = String(body.senderName || user.name || 'Người dùng Tami').slice(0, 120);
      const senderAvatar = typeof body.senderAvatar === 'string' ? body.senderAvatar : '';
      const rawContent = typeof msg.content === 'string' ? msg.content.trim() : '';
      const forwardedPrefix = '[Đã chuyển tiếp] ';
      const forwardedContent = rawContent
        ? rawContent.startsWith('[Đã chuyển tiếp]')
          ? rawContent
          : `${forwardedPrefix}${rawContent}`
        : msg.mediaName
          ? `${forwardedPrefix}${msg.mediaName}`
          : `${forwardedPrefix}Tệp đính kèm`;

      const nowMs = Date.now();
      const createdAtStr = new Date(nowMs).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
      });

      const forwardedResults: Array<{ targetConversationId: string; messageId: string }> = [];

      for (const targetConvId of targetConversationIds) {
        const targetSnap = await firestoreGetDoc(`conversations/${targetConvId}`, bearerToken);
        if (!targetSnap.exists || !targetSnap.data) {
          continue;
        }
        const targetConv = targetSnap.data;
        const targetParticipants: string[] = Array.isArray(targetConv.participantIds)
          ? targetConv.participantIds
          : [];
        const targetBanned: string[] = Array.isArray(targetConv.bannedUsers)
          ? targetConv.bannedUsers
          : [];
        if (!targetParticipants.includes(user.uid) || targetBanned.includes(user.uid)) {
          continue;
        }
        if (targetConv.isGroup) {
          const targetRole = getGroupRole(targetConv, user.uid);
          const mutedMembers: string[] = Array.isArray(targetConv.mutedMembers)
            ? targetConv.mutedMembers
            : [];
          if (mutedMembers.includes(user.uid) && !isGroupAdminRole(targetRole)) {
            continue;
          }
          if (targetConv.settings?.onlyAdminsCanSend && !isGroupAdminRole(targetRole)) {
            continue;
          }
        }

        const newMsgId = `msg_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
        const disappearingSec = Number(targetConv.disappearingDurationSec || 0);
        const isDisappearing = disappearingSec > 0;

        const messageRecord: Record<string, any> = {
          senderId: user.uid,
          senderName,
          senderAvatar,
          content: forwardedContent,
          createdAt: createdAtStr,
          createdAtMs: nowMs,
          status: 'sent',
          deliveredTo: [user.uid],
          readBy: [user.uid],
          reactions: {},
          isEncrypted: false,
          isDisappearing,
          expiresAtMs: isDisappearing ? nowMs + disappearingSec * 1000 : null,
          ...(isDisappearing ? { disappearingDurationSec: disappearingSec } : {}),
          ...(msg.mediaUrl ? { mediaUrl: msg.mediaUrl } : {}),
          ...(msg.mediaStoragePath ? { mediaStoragePath: msg.mediaStoragePath } : {}),
          ...(msg.mediaName ? { mediaName: msg.mediaName } : {}),
          ...(typeof msg.mediaSize === 'number' ? { mediaSize: msg.mediaSize } : {}),
          ...(msg.mediaMimeType ? { mediaMimeType: msg.mediaMimeType } : {}),
          ...(msg.mediaType ? { mediaType: msg.mediaType } : {}),
          ...(msg.mediaAssetId ? { mediaAssetId: msg.mediaAssetId } : {}),
          ...(typeof msg.audioDuration === 'number' ? { audioDuration: msg.audioDuration } : {}),
        };

        await firestoreCreateDoc(
          `conversations/${targetConvId}/messages`,
          messageRecord,
          bearerToken,
          newMsgId
        );

        const nextLastMsg =
          msg.mediaType === 'image'
            ? '[Chuyển tiếp] Hình ảnh'
            : msg.mediaType === 'video'
              ? '[Chuyển tiếp] Video'
              : msg.mediaType === 'audio'
                ? '[Chuyển tiếp] Âm thanh'
                : msg.mediaName
                  ? `[Chuyển tiếp] ${msg.mediaName}`
                  : forwardedContent;

        await firestoreSetDoc(
          `conversations/${targetConvId}`,
          {
            lastMessage: nextLastMsg,
            lastMessageAt: createdAtStr,
            updatedAtMs: nowMs,
          },
          bearerToken,
          ['lastMessage', 'lastMessageAt', 'updatedAtMs']
        ).catch(() => {});

        forwardedResults.push({
          targetConversationId: targetConvId,
          messageId: newMsgId,
        });
      }

      if (forwardedResults.length === 0) {
        return createJsonResponse(403, {
          ok: false,
          error: 'FORWARD_NO_PERMITTED_TARGETS',
          message: 'Bạn không có quyền gửi vào các cuộc trò chuyện đã chọn.',
          requestId,
        });
      }

      logServerEvent('chat_file_forwarded', {
        requestId,
        sourceConversationId: conversationId,
        sourceMessageId: messageId,
        count: forwardedResults.length,
      });

      return createJsonResponse(201, {
        ok: true,
        requestId,
        forwardedCount: forwardedResults.length,
        forwarded: forwardedResults,
      });
    }

    if (action === 'delete_sent_file') {
      if (!isSender && !isGroupAdmin) {
        return createJsonResponse(403, {
          ok: false,
          error: 'FORBIDDEN_DELETE_FILE',
          message: 'Bạn không có quyền thu hồi hoặc gỡ bỏ tin nhắn/tệp này.',
          requestId,
        });
      }

      if (msg.isDeleted === true) {
        return createJsonResponse(200, {
          ok: true,
          message: 'Tin nhắn/tệp đã được thu hồi trước đó.',
          requestId,
          messageId,
          cleanedStoragePaths: [],
        });
      }

      const nowMs = Date.now();
      const actorNameFromDetails =
        typeof conv.participantDetails?.[user.uid]?.name === 'string'
          ? conv.participantDetails[user.uid].name.trim()
          : '';
      const actorNameFallback =
        isSender && typeof msg.senderName === 'string' ? msg.senderName.trim() : '';
      const actorName =
        actorNameFromDetails ||
        actorNameFallback ||
        (typeof user.name === 'string' && user.name.trim()) ||
        'Thành viên';
      const deletedLabel = `${actorName} đã thu hồi tin nhắn`;

      const pathsToDelete = new Set<string>();
      if (typeof msg.mediaStoragePath === 'string' && msg.mediaStoragePath) {
        pathsToDelete.add(msg.mediaStoragePath);
      }
      if (Array.isArray(msg.previousFileVersions)) {
        for (const v of msg.previousFileVersions) {
          if (typeof v?.mediaStoragePath === 'string' && v.mediaStoragePath) {
            pathsToDelete.add(v.mediaStoragePath);
          }
        }
      }

      try {
        await firestoreSetDoc(
          `conversations/${conversationId}/messages/${messageId}`,
          {
            isDeleted: true,
            deletedBy: user.uid,
            deletedByRole: callerRole,
            deletedAtMs: nowMs,
            content: deletedLabel,
            mediaUrl: null,
            mediaStoragePath: null,
          },
          bearerToken,
          ['isDeleted', 'deletedBy', 'deletedByRole', 'deletedAtMs', 'content', 'mediaUrl', 'mediaStoragePath']
        );
      } catch (writeErr: any) {
        logServerError('RECALL_FIRESTORE_WRITE_ERROR', writeErr, {
          requestId,
          conversationId,
          messageId,
        });
        const isPerm = String(writeErr?.message || '').includes('403');
        return createJsonResponse(isPerm ? 403 : 400, {
          ok: false,
          error: isPerm ? 'FORBIDDEN_RECALL' : 'RECALL_FAILED',
          message: isPerm
            ? 'Bạn không có quyền thu hồi tin nhắn này theo quy định cuộc trò chuyện.'
            : 'Không thể cập nhật trạng thái thu hồi trên máy chủ. Vui lòng thử lại.',
          requestId,
        });
      }

      const isLatestPreviewMatch =
        Boolean(conv.lastMessage) &&
        (conv.lastMessage === msg.content ||
          conv.lastMessageAt === msg.createdAt ||
          (typeof msg.createdAtMs === 'number' &&
            typeof conv.updatedAtMs === 'number' &&
            Math.abs(conv.updatedAtMs - msg.createdAtMs) < 3000));
      if (isLatestPreviewMatch) {
        try {
          await firestoreSetDoc(
            `conversations/${conversationId}`,
            {
              lastMessage: deletedLabel,
              updatedAtMs: nowMs,
            },
            bearerToken,
            ['lastMessage', 'updatedAtMs']
          );
        } catch {
          // Non-fatal
        }
      }

      const bucketHint =
        typeof msg.mediaUrl === 'string' ? extractBucketFromFirebaseStorageUrl(msg.mediaUrl) || undefined : undefined;
      for (const p of pathsToDelete) {
        if (p.startsWith('cloudinary:')) {
          const meta = inferCloudinaryResourceFromMessageMeta({
            storagePath: p,
            url: p === msg.mediaStoragePath ? msg.mediaUrl : undefined,
            mediaType: msg.mediaType,
            mimeType: msg.mediaMimeType,
          });
          const ownerUid = typeof msg.senderId === 'string' ? msg.senderId : user.uid;
          if (meta.publicId) {
            await deleteCloudinaryResource({
              publicId: meta.publicId,
              ownerUid,
              resourceType: meta.resourceType,
              deliveryType: meta.deliveryType,
            }).catch(() => {});
          }
        } else {
          await deleteStorageObjectOptional(p, bucketHint);
        }
      }

      logServerEvent('sent_file_deleted', {
        requestId,
        conversationId,
        messageId,
        cleanedObjects: pathsToDelete.size,
      });

      return createJsonResponse(200, {
        ok: true,
        requestId,
        messageId,
        cleanedStoragePaths: Array.from(pathsToDelete),
      });
    }

    return createJsonResponse(400, {
      ok: false,
      error: 'UNSUPPORTED_ACTION',
      message: 'Hành động tệp không được hỗ trợ.',
      requestId,
    });
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, {
        ok: false,
        error: err.message,
        message: 'Vui lòng đăng nhập tài khoản để thực hiện thao tác với tệp.',
        requestId,
      });
    }
    logServerError('FILES_HANDLER_ERROR', err, { requestId, method });
    return createJsonResponse(500, {
      ok: false,
      error: 'FILES_SERVER_ERROR',
      message: err?.message || 'Lỗi máy chủ khi xử lý tệp.',
      requestId,
    });
  }
}

export function createSha256Hint(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 12);
}
