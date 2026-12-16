import crypto from 'crypto';
import type { IncomingMessage } from 'http';
import Busboy from 'busboy';
import {
  assertActiveAccountServer,
  createJsonResponse,
  createRequestId,
  deleteStorageObjectOptional,
  FIREBASE_PROJECT_ID,
  FIREBASE_STORAGE_BUCKET,
  firestoreCreateDoc,
  firestoreDeleteDoc,
  firestoreGetDoc,
  firestoreRunQuery,
  getCandidateServerBuckets,
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
} from './firebaseServer.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import { validateChatFileDescriptor } from './filesHandler.js';
import {
  CloudinaryConfigError,
  type CloudinaryDeliveryType,
  type CloudinaryResourceType,
  CloudinaryValidationError,
  deleteCloudinaryResource,
  extractCloudinaryPublicId,
  formatCloudinaryStoragePath,
  getCloudinaryPublicHealth,
  inferCloudinaryResourceFromMessageMeta,
  isOwnedCloudinaryPublicId,
  MAX_CLOUDINARY_IMAGE_BYTES,
  normalizeCloudinaryTarget,
  parseCloudinaryStoragePath,
  signCloudinaryDirectUpload,
  uploadImageBufferToCloudinary,
  verifyCloudinaryUploadedResource,
} from './cloudinary.js';

export type MediaTargetType =
  | 'post'
  | 'video'
  | 'avatar'
  | 'cover'
  | 'wallpaper'
  | 'chat'
  | 'cloud'
  | 'verification_doc';

const VALID_TARGETS = new Set<MediaTargetType>([
  'post',
  'video',
  'avatar',
  'cover',
  'wallpaper',
  'chat',
  'cloud',
  'verification_doc',
]);

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v']);
const VERIFICATION_DOC_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const ONE_GB = 1024 * 1024 * 1024;
const TWENTY_MB = 20 * 1024 * 1024;
const FIFTEEN_MB = 15 * 1024 * 1024;
const ONE_MB = 1024 * 1024;

function validateMediaRule(params: {
  name: string;
  targetType: MediaTargetType;
  mimeType: string;
  size: number;
  storagePath?: string;
  uid: string;
}): { ok: true; normalizedMime: string } | { ok: false; message: string } {
  const { name, targetType, mimeType, size, storagePath, uid } = params;
  const mime = mimeType.toLowerCase();

  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, message: 'Kích thước tệp không hợp lệ (<= 0 bytes).' };
  }

  if (storagePath && storagePath.startsWith('cloudinary:')) {
    const parsedCloudinary = parseCloudinaryStoragePath(storagePath);
    if (!parsedCloudinary || !isOwnedCloudinaryPublicId(parsedCloudinary.publicId, uid)) {
      return {
        ok: false,
        message: 'Đường dẫn Cloudinary không khớp quyền sở hữu tài khoản.',
      };
    }
    return { ok: true, normalizedMime: mime };
  }

  if (targetType === 'chat' || targetType === 'cloud') {
    const chatCheck = validateChatFileDescriptor({
      name,
      mimeType: mime,
      size,
      storagePath,
    });
    if (!chatCheck.ok) {
      return { ok: false, message: chatCheck.message };
    }
    if (storagePath && !storagePath.includes(`/${uid}/`)) {
      return {
        ok: false,
        message: 'Đường dẫn lưu trữ tệp không khớp tài khoản người gửi.',
      };
    }
    return { ok: true, normalizedMime: chatCheck.normalizedMime };
  }

  if (targetType === 'avatar' || targetType === 'cover' || targetType === 'wallpaper') {
    if (!IMAGE_MIMES.has(mime)) {
      return { ok: false, message: 'Ảnh đại diện / ảnh bìa chỉ chấp nhận PNG, JPEG, WebP hoặc GIF.' };
    }
    if (size > TWENTY_MB) {
      return { ok: false, message: 'Ảnh vượt quá giới hạn 20 MB.' };
    }
  } else if (targetType === 'video') {
    if (!VIDEO_MIMES.has(mime)) {
      return {
        ok: false,
        message: 'Video ngắn chỉ chấp nhận định dạng MP4, WebM, MOV hoặc M4V.',
      };
    }
    if (size > ONE_GB) {
      return { ok: false, message: 'Video vượt quá giới hạn tối đa 1 GB.' };
    }
  } else if (targetType === 'post') {
    if (!IMAGE_MIMES.has(mime) && !VIDEO_MIMES.has(mime)) {
      const docCheck = validateChatFileDescriptor({
        name,
        mimeType: mime,
        size,
        storagePath,
      });
      if (!docCheck.ok) {
        return {
          ok: false,
          message:
            'Tệp đính kèm bài viết chỉ hỗ trợ ảnh, video hoặc tài liệu an toàn (PDF, Word, Excel, PowerPoint, TXT, ZIP...).',
        };
      }
      return { ok: true, normalizedMime: docCheck.normalizedMime };
    }
    if (size > ONE_GB) {
      return { ok: false, message: 'Tệp đính kèm bài viết vượt quá giới hạn 1 GB.' };
    }
  } else if (targetType === 'verification_doc') {
    if (!VERIFICATION_DOC_MIMES.has(mime)) {
      return {
        ok: false,
        message: 'Tài liệu xác minh doanh nghiệp chỉ chấp nhận PDF, PNG, JPEG hoặc WebP.',
      };
    }
    if (size > FIFTEEN_MB) {
      return { ok: false, message: 'Tài liệu xác minh vượt quá giới hạn 15 MB.' };
    }
  } else if (size > ONE_GB) {
    return { ok: false, message: 'Tệp vượt quá giới hạn tối đa 1 GB.' };
  }

  if (storagePath) {
    if (storagePath.includes('..') || storagePath.startsWith('/')) {
      return { ok: false, message: 'Đường dẫn đối tượng lưu trữ không hợp lệ.' };
    }
    const expectedPrefixes: Record<MediaTargetType, string> = {
      avatar: `profile_media/${uid}/`,
      cover: `profile_media/${uid}/`,
      post: `post_media/${uid}/`,
      video: `short_videos/${uid}/`,
      verification_doc: `verification_docs/${uid}/`,
      chat: `chat_attachments/`,
      cloud: `cloud/${uid}/`,
      wallpaper: `chat_wallpapers/`,
    };
    const requiredPrefix = expectedPrefixes[targetType];
    if (!storagePath.startsWith(requiredPrefix)) {
      return {
        ok: false,
        message: 'Đường dẫn lưu trữ không khớp quyền sở hữu tài khoản.',
      };
    }
  }

  return { ok: true, normalizedMime: mime };
}

function getContentTypeHeader(headers: Record<string, string | string[] | undefined>): string {
  const raw = headers['content-type'] ?? headers['Content-Type'];
  if (Array.isArray(raw)) return (raw[0] || '').toLowerCase();
  return typeof raw === 'string' ? raw.toLowerCase() : '';
}

async function readRawJsonBody(rawReq: IncomingMessage): Promise<Record<string, any>> {
  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    rawReq.on('data', (chunk: Buffer) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > ONE_MB) {
        rawReq.destroy();
        reject(new Error('JSON_BODY_TOO_LARGE'));
        return;
      }
      chunks.push(buf);
    });
    rawReq.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    rawReq.on('error', (err) => reject(err));
  });
}

interface ParsedMultipartUpload {
  fields: Record<string, string>;
  fileBuffer: Buffer | null;
  filename: string;
}

async function parseMultipartImageUpload(rawReq: IncomingMessage): Promise<ParsedMultipartUpload> {
  return await new Promise((resolve, reject) => {
    const busboy = Busboy({
      headers: rawReq.headers,
      limits: {
        files: 1,
        fields: 12,
        fieldSize: 32 * 1024,
        fileSize: MAX_CLOUDINARY_IMAGE_BYTES,
      },
    });

    const fields: Record<string, string> = {};
    const fileChunks: Buffer[] = [];
    let fileCount = 0;
    let totalBytes = 0;
    let filename = '';
    let truncated = false;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      rawReq.unpipe(busboy);
      reject(err);
    };

    busboy.on('field', (fieldName, val) => {
      fields[fieldName] = String(val || '').slice(0, 512);
    });

    busboy.on('file', (_fieldName, stream, info) => {
      fileCount++;
      if (fileCount > 1) {
        stream.resume();
        return;
      }
      filename = String(info?.filename || 'image').trim().slice(0, 180);

      stream.on('data', (chunk: Buffer) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > MAX_CLOUDINARY_IMAGE_BYTES) {
          truncated = true;
          stream.resume();
          return;
        }
        fileChunks.push(buf);
      });

      stream.on('limit', () => {
        truncated = true;
      });
    });

    busboy.on('filesLimit', () => {
      fail(new CloudinaryValidationError('TOO_MANY_FILES', 'Chỉ hỗ trợ tải lên từng ảnh một mỗi yêu cầu.'));
    });

    busboy.on('error', (err: any) => {
      fail(new CloudinaryValidationError('INVALID_MULTIPART', err?.message || 'Dữ liệu multipart không hợp lệ.'));
    });

    busboy.on('finish', () => {
      if (settled) return;
      settled = true;
      if (truncated) {
        reject(
          new CloudinaryValidationError(
            'IMAGE_TOO_LARGE',
            'Dung lượng ảnh tải lên vượt quá giới hạn tối đa 4 MB.'
          )
        );
        return;
      }
      resolve({
        fields,
        fileBuffer: fileChunks.length > 0 ? Buffer.concat(fileChunks) : null,
        filename,
      });
    });

    rawReq.pipe(busboy);
  });
}

function parseBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') return JSON.parse(raw || '{}');
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

export interface MediaFunctionRequest extends ServerFunctionRequest {
  query?: Record<string, string | string[] | undefined>;
  rawReq?: IncomingMessage;
  bodyObj?: unknown;
}

/**
 * HTTP API for Media Upload (Cloudinary), Validation, Metadata Registry & Cleanup:
 * - GET    /api/media?action=cloudinary_health -> Cloudinary backend config check (no secrets exposed)
 * - GET    /api/media?action=storage_health    -> Legacy Firebase Storage probe
 * - GET    /api/media                          -> Lists authenticated caller's uploaded media_assets
 * - POST   /api/media (multipart/form-data)    -> Validates magic bytes/size, uploads to Cloudinary, persists media_assets
 * - POST   /api/media (application/json)       -> Validates MIME/size or registers external Storage metadata
 * - DELETE /api/media                          -> Deletes owned media_assets record & destroys Cloudinary/Storage asset
 */
export async function handleMediaRequest(
  req: MediaFunctionRequest
): Promise<ServerFunctionResponse> {
  const requestId = createRequestId();
  const method = req.httpMethod.toUpperCase();

  try {
    if (method === 'OPTIONS') {
      return createJsonResponse(200, { ok: true, requestId });
    }

    if (method === 'GET' && String(req.query?.action || '').trim() === 'cloudinary_health') {
      const health = getCloudinaryPublicHealth();
      return createJsonResponse(200, {
        requestId,
        ok: health.configured,
        provider: 'cloudinary',
        ...health,
      });
    }

    const { user, idToken } = await requireAuthenticatedCaller(req.headers);
    const dbToken = await resolveFirestoreBearerToken(idToken);
    await assertActiveAccountServer(user.uid, dbToken, user);

    if (method === 'GET') {
      const action = String(req.query?.action || '').trim();
      if (action === 'storage_health') {
        const candidateBuckets = getCandidateServerBuckets();
        const probes = await Promise.all(
          candidateBuckets.map(async (bucket) => {
            const firebaseEndpoint = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
              bucket
            )}/o?maxResults=1`;
            const gcsEndpoint = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}`;
            let firebaseStatus: number | null = null;
            let gcsStatus: number | null = null;
            try {
              const fbRes = await fetch(firebaseEndpoint, { method: 'GET' });
              firebaseStatus = fbRes.status;
            } catch {
              firebaseStatus = null;
            }
            try {
              const gcsRes = await fetch(gcsEndpoint, { method: 'GET' });
              gcsStatus = gcsRes.status;
            } catch {
              gcsStatus = null;
            }
            const exists =
              (firebaseStatus !== null && firebaseStatus !== 404) ||
              (gcsStatus !== null && gcsStatus !== 404);
            return {
              bucket,
              firebaseStatus,
              gcsStatus,
              exists,
            };
          })
        );

        const activeCandidate = probes.find((p) => p.exists) || null;
        return createJsonResponse(200, {
          requestId,
          ok: Boolean(activeCandidate),
          status: activeCandidate ? 'READY' : 'BLOCKED_STORAGE_NOT_PROVISIONED',
          projectId: FIREBASE_PROJECT_ID,
          configuredBucket: FIREBASE_STORAGE_BUCKET,
          defaultBucket: `${FIREBASE_PROJECT_ID}.firebasestorage.app`,
          activeBucket: activeCandidate?.bucket || null,
          storageEnabled: Boolean(activeCandidate),
          cloudinary: getCloudinaryPublicHealth(),
          candidates: probes,
        });
      }

      const rows = await firestoreRunQuery(
        {
          from: [{ collectionId: 'media_assets' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerId' },
              op: 'EQUAL',
              value: { stringValue: user.uid },
            },
          },
          limit: 50,
        },
        dbToken
      );
      const items = rows
        .map((r) => ({ id: r.id, ...r.data }))
        .sort((a: any, b: any) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));

      return createJsonResponse(200, { requestId, assets: items });
    }

    const contentType = getContentTypeHeader(req.headers);

    if (method === 'POST' && contentType.includes('multipart/form-data')) {
      if (!req.rawReq) {
        return createJsonResponse(500, {
          requestId,
          error: 'MULTIPART_STREAM_UNAVAILABLE',
          message: 'Máy chủ không thể đọc luồng tệp tải lên.',
        });
      }

      const parsed = await parseMultipartImageUpload(req.rawReq);
      if (!parsed.fileBuffer || parsed.fileBuffer.byteLength <= 0) {
        return createJsonResponse(400, {
          requestId,
          error: 'MISSING_IMAGE_FILE',
          message: 'Vui lòng chọn tệp ảnh hợp lệ để tải lên.',
        });
      }

      const targetType = normalizeCloudinaryTarget(parsed.fields.targetType);
      const uploaded = await uploadImageBufferToCloudinary({
        buffer: parsed.fileBuffer,
        uid: user.uid,
        targetType,
      });

      const originalName = (parsed.fields.name || parsed.filename || `image.${uploaded.format}`)
        .trim()
        .slice(0, 180);
      const assetId = `asset_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const createdAtMs = Date.now();
      const storagePath = formatCloudinaryStoragePath({
        publicId: uploaded.public_id,
        resourceType: 'image',
        deliveryType: uploaded.delivery_type,
      });

      // Keep top-level media_assets fields strictly compatible with firestore.rules allowlist
      const firestoreRecord = {
        ownerId: user.uid,
        name: originalName || `tami-image.${uploaded.format}`,
        mimeType: uploaded.mimeType,
        size: uploaded.bytes,
        storagePath,
        url: uploaded.secure_url,
        targetType: uploaded.assetTargetType,
        createdAtMs,
      };

      try {
        await firestoreCreateDoc('media_assets', firestoreRecord, dbToken, assetId);
      } catch (fsErr) {
        // Roll back Cloudinary asset so failed Firestore write leaves no orphan
        await deleteCloudinaryResource({
          publicId: uploaded.public_id,
          ownerUid: user.uid,
          resourceType: 'image',
          deliveryType: uploaded.delivery_type,
        }).catch(() => {});
        throw fsErr;
      }

      logServerEvent('cloudinary_image_uploaded', {
        requestId,
        assetId,
        targetType,
        publicId: uploaded.public_id,
        bytes: uploaded.bytes,
        format: uploaded.format,
      });

      return createJsonResponse(201, {
        requestId,
        provider: 'cloudinary',
        secure_url: uploaded.secure_url,
        public_id: uploaded.public_id,
        width: uploaded.width,
        height: uploaded.height,
        format: uploaded.format,
        bytes: uploaded.bytes,
        resource_type: uploaded.resource_type,
        created_at: uploaded.created_at,
        asset: {
          id: assetId,
          ...firestoreRecord,
          publicId: uploaded.public_id,
          provider: 'cloudinary',
          width: uploaded.width,
          height: uploaded.height,
          format: uploaded.format,
        },
      });
    }

    let body: Record<string, any> = {};
    try {
      if (req.bodyObj && typeof req.bodyObj === 'object') {
        body = req.bodyObj as Record<string, any>;
      } else if (typeof req.body === 'string' && req.body.trim()) {
        body = parseBody(req.body);
      } else if (req.rawReq && contentType.includes('application/json')) {
        body = await readRawJsonBody(req.rawReq);
      } else {
        body = parseBody(req.body);
      }
    } catch {
      return createJsonResponse(400, { requestId, error: 'INVALID_JSON' });
    }

    if (method === 'POST') {
      const action = typeof body.action === 'string' ? body.action.trim() : 'register';
      const targetType = VALID_TARGETS.has(body.targetType)
        ? (body.targetType as MediaTargetType)
        : 'post';
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 180) : '';
      const mimeType =
        typeof body.mimeType === 'string' && body.mimeType.trim()
          ? body.mimeType.trim().toLowerCase()
          : 'application/octet-stream';
      const size = Number(body.size);
      const storagePath = typeof body.storagePath === 'string' ? body.storagePath.trim() : '';
      const url = typeof body.url === 'string' ? body.url.trim() : '';

      if (action === 'sign_upload') {
        if (!name) {
          return createJsonResponse(400, {
            requestId,
            error: 'MISSING_MEDIA_INFO',
            message: 'Thiếu tên tệp đính kèm.',
          });
        }

        const conversationId =
          typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
        if (targetType === 'chat' && conversationId && /^[a-zA-Z0-9_-]{1,140}$/.test(conversationId)) {
          const convSnap = await firestoreGetDoc(`conversations/${conversationId}`, dbToken);
          if (!convSnap.exists || !convSnap.data) {
            return createJsonResponse(404, {
              requestId,
              error: 'CONVERSATION_NOT_FOUND',
              message: 'Không tìm thấy cuộc trò chuyện để tải tệp lên.',
            });
          }
          const participantIds: string[] = Array.isArray(convSnap.data.participantIds)
            ? convSnap.data.participantIds
            : [];
          const bannedUsers: string[] = Array.isArray(convSnap.data.bannedUsers)
            ? convSnap.data.bannedUsers
            : [];
          if (!participantIds.includes(user.uid) || bannedUsers.includes(user.uid)) {
            return createJsonResponse(403, {
              requestId,
              error: 'FORBIDDEN_NOT_PARTICIPANT',
              message: 'Bạn không có quyền gửi tệp vào cuộc trò chuyện này.',
            });
          }
        }

        let normalizedMime = mimeType;
        if (targetType === 'chat') {
          const chatCheck = validateChatFileDescriptor({
            name,
            mimeType,
            size,
          });
          if (!chatCheck.ok) {
            return createJsonResponse(400, {
              requestId,
              error: 'MEDIA_VALIDATION_FAILED',
              message: chatCheck.message,
            });
          }
          normalizedMime = chatCheck.normalizedMime;
        } else {
          const mediaCheck = validateMediaRule({
            name,
            targetType,
            mimeType,
            size,
            uid: user.uid,
          });
          if (!mediaCheck.ok) {
            return createJsonResponse(400, {
              requestId,
              error: 'MEDIA_VALIDATION_FAILED',
              message: mediaCheck.message,
            });
          }
          normalizedMime = mediaCheck.normalizedMime;
        }

        const ticket = signCloudinaryDirectUpload({
          uid: user.uid,
          targetType: normalizeCloudinaryTarget(body.targetType || targetType),
          fileName: name,
          mimeType: normalizedMime,
          size,
          normalizedMime,
          isEncrypted: Boolean(body.isEncrypted),
        });

        logServerEvent('cloudinary_upload_signed', {
          requestId,
          targetType,
          resourceType: ticket.resourceType,
          deliveryType: ticket.deliveryType,
          size,
        });

        return createJsonResponse(200, {
          requestId,
          ok: true,
          provider: 'cloudinary',
          ticket,
        });
      }

      if (action === 'confirm_upload') {
        const publicId =
          typeof body.publicId === 'string'
            ? body.publicId.trim()
            : typeof body.fullPublicId === 'string'
              ? body.fullPublicId.trim()
              : '';
        const rType: CloudinaryResourceType =
          body.resourceType === 'video' || body.resourceType === 'raw'
            ? body.resourceType
            : 'image';
        const dType: CloudinaryDeliveryType =
          body.deliveryType === 'authenticated' ? 'authenticated' : 'upload';

        if (!publicId) {
          return createJsonResponse(400, {
            requestId,
            error: 'MISSING_PUBLIC_ID',
            message: 'Thiếu mã tài nguyên Cloudinary để xác nhận.',
          });
        }

        const verified = await verifyCloudinaryUploadedResource({
          publicId,
          ownerUid: user.uid,
          resourceType: rType,
          deliveryType: dType,
        });

        const assetId = `asset_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const createdAtMs = Date.now();
        const assetTarget = normalizeCloudinaryTarget(body.targetType || targetType);
        const safeName = (name || `tami-file.${verified.format || 'bin'}`).slice(0, 180);
        const resolvedMime =
          mimeType && mimeType !== 'application/octet-stream'
            ? mimeType
            : verified.resource_type === 'video'
              ? `video/${verified.format || 'mp4'}`
              : verified.resource_type === 'image'
                ? `image/${verified.format || 'jpeg'}`
                : 'application/octet-stream';

        const firestoreRecord = {
          ownerId: user.uid,
          name: safeName,
          mimeType: resolvedMime,
          size: verified.bytes,
          storagePath: verified.storagePath,
          url: verified.secure_url,
          targetType: assetTarget === 'group_avatar' ? 'avatar' : assetTarget === 'group_cover' ? 'cover' : assetTarget,
          createdAtMs,
        };

        try {
          await firestoreCreateDoc('media_assets', firestoreRecord, dbToken, assetId);
        } catch (fsErr) {
          await deleteCloudinaryResource({
            publicId: verified.public_id,
            ownerUid: user.uid,
            resourceType: verified.resource_type,
            deliveryType: verified.delivery_type,
          }).catch(() => {});
          throw fsErr;
        }

        logServerEvent('cloudinary_upload_confirmed', {
          requestId,
          assetId,
          targetType,
          resourceType: verified.resource_type,
          deliveryType: verified.delivery_type,
          bytes: verified.bytes,
        });

        return createJsonResponse(201, {
          requestId,
          ok: true,
          provider: 'cloudinary',
          secure_url: verified.secure_url,
          public_id: verified.public_id,
          resource_type: verified.resource_type,
          delivery_type: verified.delivery_type,
          bytes: verified.bytes,
          format: verified.format,
          width: verified.width,
          height: verified.height,
          ...(verified.duration ? { duration: verified.duration } : {}),
          ...(verified.thumbnailUrl ? { thumbnailUrl: verified.thumbnailUrl } : {}),
          storagePath: verified.storagePath,
          created_at: verified.created_at,
          asset: {
            id: assetId,
            ...firestoreRecord,
            publicId: verified.public_id,
            resourceType: verified.resource_type,
            deliveryType: verified.delivery_type,
            ...(verified.thumbnailUrl ? { thumbnailUrl: verified.thumbnailUrl } : {}),
            ...(verified.duration ? { duration: verified.duration } : {}),
            provider: 'cloudinary',
          },
        });
      }

      if (!name) {
        return createJsonResponse(400, {
          requestId,
          error: 'MISSING_MEDIA_INFO',
          message: 'Thiếu tên tệp đính kèm.',
        });
      }

      const check = validateMediaRule({
        name,
        targetType,
        mimeType,
        size,
        storagePath: action === 'register' ? storagePath : undefined,
        uid: user.uid,
      });
      if (!check.ok) {
        return createJsonResponse(400, {
          requestId,
          error: 'MEDIA_VALIDATION_FAILED',
          message: check.message,
        });
      }

      if (action === 'validate') {
        return createJsonResponse(200, {
          requestId,
          valid: true,
          targetType,
          mimeType: check.normalizedMime,
          size,
        });
      }

      if (!storagePath || !url || !/^https?:\/\//i.test(url)) {
        return createJsonResponse(400, {
          requestId,
          error: 'INVALID_STORAGE_URL',
          message: 'Thiếu storagePath hoặc URL tải xuống hợp lệ.',
        });
      }

      const assetId = `asset_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const createdAtMs = Date.now();
      const record = {
        ownerId: user.uid,
        name,
        mimeType: check.normalizedMime,
        size,
        storagePath,
        url,
        targetType,
        createdAtMs,
      };

      await firestoreCreateDoc('media_assets', record, dbToken, assetId);
      logServerEvent('media_asset_registered', { requestId, assetId, targetType, size });

      return createJsonResponse(201, {
        requestId,
        asset: { id: assetId, ...record },
      });
    }

    if (method === 'DELETE') {
      const assetId =
        typeof body.assetId === 'string'
          ? body.assetId.trim()
          : typeof req.query?.assetId === 'string'
            ? req.query.assetId.trim()
            : '';
      const directPublicId =
        typeof body.publicId === 'string'
          ? body.publicId.trim()
          : typeof req.query?.publicId === 'string'
            ? req.query.publicId.trim()
            : '';

      if (assetId && !assetId.includes('/')) {
        const existing = await firestoreGetDoc(`media_assets/${encodeURIComponent(assetId)}`, dbToken);
        if (!existing.exists || !existing.data) {
          return createJsonResponse(404, { requestId, error: 'ASSET_NOT_FOUND' });
        }
        if (existing.data.ownerId !== user.uid) {
          return createJsonResponse(403, {
            requestId,
            error: 'FORBIDDEN_NOT_OWNER',
            message: 'Bạn không có quyền xóa tài nguyên media của tài khoản khác.',
          });
        }

        const meta = inferCloudinaryResourceFromMessageMeta({
          storagePath: existing.data.storagePath,
          url: existing.data.url,
          mediaType: existing.data.targetType,
          mimeType: existing.data.mimeType,
        });
        const cloudinaryPublicId =
          meta.publicId ||
          extractCloudinaryPublicId({
            storagePath: existing.data.storagePath,
            url: existing.data.url,
          });

        let cloudinaryResult: { deleted: boolean; alreadyMissing: boolean } | null = null;
        if (cloudinaryPublicId) {
          cloudinaryResult = await deleteCloudinaryResource({
            publicId: cloudinaryPublicId,
            ownerUid: user.uid,
            resourceType: meta.resourceType,
            deliveryType: meta.deliveryType,
          });
        } else if (typeof existing.data.storagePath === 'string') {
          await deleteStorageObjectOptional(existing.data.storagePath);
        }

        await firestoreDeleteDoc(`media_assets/${encodeURIComponent(assetId)}`, dbToken);

        logServerEvent('media_asset_deleted', {
          requestId,
          assetId,
          cloudinaryPublicId: cloudinaryPublicId || undefined,
          alreadyMissing: cloudinaryResult?.alreadyMissing,
        });
        return createJsonResponse(200, {
          requestId,
          ok: true,
          assetId,
          ...(cloudinaryPublicId ? { publicId: cloudinaryPublicId, cloudinaryResult } : {}),
        });
      }

      if (directPublicId) {
        const parsedLocator = parseCloudinaryStoragePath(directPublicId);
        const normalizedId = parsedLocator?.publicId || directPublicId;

        if (!isOwnedCloudinaryPublicId(normalizedId, user.uid)) {
          return createJsonResponse(403, {
            requestId,
            error: 'FORBIDDEN_PUBLIC_ID',
            message: 'Bạn không có quyền xóa tài nguyên Cloudinary của tài khoản khác.',
          });
        }

        const rTypeHint: CloudinaryResourceType | undefined =
          body.resourceType === 'video' || body.resourceType === 'raw' || body.resourceType === 'image'
            ? body.resourceType
            : parsedLocator?.resourceType;
        const dTypeHint: CloudinaryDeliveryType | undefined =
          body.deliveryType === 'authenticated' || body.deliveryType === 'upload'
            ? body.deliveryType
            : parsedLocator?.deliveryType;

        const cloudinaryResult = await deleteCloudinaryResource({
          publicId: normalizedId,
          ownerUid: user.uid,
          resourceType: rTypeHint,
          deliveryType: dTypeHint,
        });

        // Clean matching media_assets metadata record if present
        try {
          const matchingRows = await firestoreRunQuery(
            {
              from: [{ collectionId: 'media_assets' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    {
                      fieldFilter: {
                        field: { fieldPath: 'ownerId' },
                        op: 'EQUAL',
                        value: { stringValue: user.uid },
                      },
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: 'storagePath' },
                        op: 'EQUAL',
                        value: { stringValue: `cloudinary:${normalizedId}` },
                      },
                    },
                  ],
                },
              },
              limit: 5,
            },
            dbToken
          );
          for (const row of matchingRows) {
            if (row.data?.ownerId === user.uid) {
              await firestoreDeleteDoc(`media_assets/${encodeURIComponent(row.id)}`, dbToken);
            }
          }
        } catch {
          // Non-fatal if metadata query index not present or doc already removed
        }

        logServerEvent('cloudinary_asset_deleted', {
          requestId,
          publicId: normalizedId,
          alreadyMissing: cloudinaryResult.alreadyMissing,
        });
        return createJsonResponse(200, {
          requestId,
          ok: true,
          publicId: normalizedId,
          cloudinaryResult,
        });
      }

      return createJsonResponse(400, { requestId, error: 'INVALID_ASSET_ID' });
    }

    return createJsonResponse(405, { requestId, error: 'METHOD_NOT_ALLOWED' });
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, {
        requestId,
        error: err.message,
        message: 'Vui lòng đăng nhập để quản lý tệp đa phương tiện.',
      });
    }
    if (err instanceof CloudinaryConfigError || err instanceof CloudinaryValidationError) {
      return createJsonResponse(err.status, {
        requestId,
        error: err.code,
        message: err.message,
      });
    }
    logServerError('media_handler_error', err, { requestId, method });
    return createJsonResponse(500, {
      requestId,
      error: 'MEDIA_SERVER_ERROR',
      message: err?.message || 'Lỗi máy chủ khi xử lý tệp.',
    });
  }
}
