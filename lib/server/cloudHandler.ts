import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import {
  assertActiveAccountServer,
  createJsonResponse,
  createRequestId,
  firestoreCreateDoc,
  firestoreDeleteDoc,
  firestoreGetDoc,
  firestoreRunQuery,
  firestoreSetDoc,
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
} from './firebaseServer.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import {
  CloudinaryConfigError,
  type CloudinaryDeliveryType,
  type CloudinaryResourceType,
  CloudinaryValidationError,
  deleteCloudinaryResource,
  generateSignedCloudinaryDeliveryUrl,
  inferCloudinaryResourceFromMessageMeta,
  isOwnedCloudinaryPublicId,
  MAX_CLOUDINARY_DIRECT_IMAGE_BYTES,
  MAX_CLOUDINARY_RAW_BYTES,
  MAX_CLOUDINARY_VIDEO_BYTES,
  signCloudinaryDirectUpload,
  verifyCloudinaryUploadedResource,
} from './cloudinary.js';
import { validateChatFileDescriptor } from './filesHandler.js';

export interface CloudServerResponse extends ServerFunctionResponse {
  binaryBody?: Buffer;
}

export interface CloudFunctionRequest extends ServerFunctionRequest {
  query?: Record<string, string | string[] | undefined>;
  bodyObj?: unknown;
}

export const TAMI_CLOUD_QUOTA_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB = 5,368,709,120 bytes

export type CloudItemKind = 'image' | 'video' | 'file' | 'audio' | 'link' | 'text';
export type CloudProcessingMode = 'normal' | 'tcloud_plus';

const CLOUD_KINDS = new Set<CloudItemKind>(['image', 'video', 'file', 'audio', 'link', 'text']);

function parseBody(raw: unknown, bodyObj?: unknown): Record<string, any> {
  if (bodyObj && typeof bodyObj === 'object') return bodyObj as Record<string, any>;
  if (!raw) return {};
  if (typeof raw === 'string') return JSON.parse(raw || '{}');
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

function isSafeId(id: string): boolean {
  return Boolean(id && /^[a-zA-Z0-9_-]{3,140}$/.test(id));
}

function sanitizeDisplayName(name: unknown, fallback = 'Tệp Tami Cloud'): string {
  const clean = typeof name === 'string' ? name.replace(/[\x00-\x1F\x7F]+/g, ' ').trim() : '';
  return (clean || fallback).slice(0, 220);
}

function sanitizeDownloadFilename(name: string): string {
  const cleaned = name
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim();
  return (cleaned || 'tami-cloud-file').slice(0, 180);
}

function getWarningLevel(percentUsed: number): 'none' | 'warning_80' | 'critical_95' | 'full_100' {
  if (percentUsed >= 100) return 'full_100';
  if (percentUsed >= 95) return 'critical_95';
  if (percentUsed >= 80) return 'warning_80';
  return 'none';
}

function buildQuotaSummary(items: Array<Record<string, any>>) {
  let usedBytes = 0;
  const breakdown = {
    image: 0,
    video: 0,
    file: 0,
    audio: 0,
    link: 0,
    text: 0,
  };

  for (const item of items) {
    const itemTotal = Math.max(
      0,
      Number(
        item.totalSizeBytes !== undefined
          ? item.totalSizeBytes
          : Number(item.size || 0) + Number(item.originalSize || 0)
      )
    );
    usedBytes += itemTotal;
    const kind = String(item.kind || 'file') as CloudItemKind;
    if (kind in breakdown) {
      breakdown[kind] += itemTotal;
    } else {
      breakdown.file += itemTotal;
    }
  }

  const quotaBytes = TAMI_CLOUD_QUOTA_BYTES;
  const freeBytes = Math.max(0, quotaBytes - usedBytes);
  const rawPct = (usedBytes / quotaBytes) * 100;
  const percentUsed = Math.min(100, Math.round(rawPct * 100) / 100);
  const warningLevel = getWarningLevel(usedBytes >= quotaBytes ? 100 : rawPct);

  return {
    quotaBytes,
    usedBytes,
    freeBytes,
    percentUsed,
    warningLevel,
    itemCount: items.length,
    breakdown,
  };
}

function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function listUserCloudItems(uid: string, bearerToken: string | null) {
  const rows = await firestoreRunQuery(
    {
      from: [{ collectionId: 'cloud_items' }],
      limit: 500,
    },
    bearerToken,
    `users/${encodeURIComponent(uid)}`
  );

  return rows
    .map((r) => ({ id: r.id, ...r.data }))
    .filter((item: any) => item.account_id === uid)
    .sort((a: any, b: any) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
}

async function syncQuotaDocument(
  uid: string,
  bearerToken: string | null,
  items?: Array<Record<string, any>>
) {
  const activeItems = items ?? (await listUserCloudItems(uid, bearerToken));
  const summary = buildQuotaSummary(activeItems);
  const nowMs = Date.now();
  const payload = {
    account_id: uid,
    quotaBytes: summary.quotaBytes,
    usedBytes: summary.usedBytes,
    freeBytes: summary.freeBytes,
    percentUsed: summary.percentUsed,
    warningLevel: summary.warningLevel,
    itemCount: summary.itemCount,
    breakdown: summary.breakdown,
    updatedAtMs: nowMs,
  };
  await firestoreSetDoc(
    `users/${encodeURIComponent(uid)}/cloud_meta/quota`,
    payload,
    bearerToken
  );
  return { quota: payload, items: activeItems };
}

async function ensureCloudSettingsDoc(uid: string, bearerToken: string | null) {
  const path = `users/${encodeURIComponent(uid)}/cloud_meta/settings`;
  const existing = await firestoreGetDoc(path, bearerToken);
  if (existing.exists && existing.data) {
    return existing.data;
  }
  const defaults = {
    account_id: uid,
    defaultProcessingMode: 'normal',
    keepOriginalOnPlus: true,
    autoSaveLinks: true,
    updatedAtMs: Date.now(),
  };
  await firestoreSetDoc(path, defaults, bearerToken);
  return defaults;
}

function classifyCloudKindFromMime(fileName: string, mimeType: string): CloudItemKind {
  const mime = (mimeType || '').toLowerCase();
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['mp4', 'mov', 'webm', 'm4v'].includes(ext)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac'].includes(ext)) {
    return 'audio';
  }
  return 'file';
}

// ---------- SSRF-Hardened Link Preview Utilities ----------

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / Metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark 198.18.0.0/15
  if (a >= 224) return true; // Multicast & Reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;
  const v = net.isIP(clean);
  if (v === 4) return isPrivateOrReservedIpv4(clean);
  if (v === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // ULA fc00::/7
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (clean.startsWith('ff')) return true; // multicast
    const mappedV4 = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedV4?.[1]) return isPrivateOrReservedIpv4(mappedV4[1]);
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('INVALID_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('UNSUPPORTED_URL_PROTOCOL');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL_CREDENTIALS_DISALLOWED');
  }
  if (parsed.port && !['80', '443', '8080', '8443'].includes(parsed.port)) {
    throw new Error('DISALLOWED_URL_PORT');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.arpa')
  ) {
    throw new Error('DISALLOWED_PRIVATE_HOST');
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('DISALLOWED_PRIVATE_IP');
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }> = [];
  try {
    resolved = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error('DNS_LOOKUP_FAILED');
  }
  if (!resolved.length || resolved.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error('DISALLOWED_RESOLVED_PRIVATE_IP');
  }
  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaContent(html: string, keys: string[]): string {
  const tagRegex = /<meta\s+[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(html)) !== null) {
    const tag = match[0];
    const propMatch = tag.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i);
    const key = propMatch?.[1]?.toLowerCase().trim() || '';
    if (!keys.includes(key)) continue;
    const contentMatch = tag.match(/content\s*=\s*["']([^"']*)["']/i);
    if (contentMatch?.[1]) {
      const decoded = decodeHtmlEntities(contentMatch[1]).slice(0, 320);
      if (decoded) return decoded;
    }
  }
  return '';
}

function extractLinkIcon(html: string, baseUrl: URL): string | null {
  const linkRegex = /<link\s+[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null) {
    const tag = match[0];
    const relMatch = tag.match(/rel\s*=\s*["']([^"']+)["']/i);
    const rel = relMatch?.[1]?.toLowerCase() || '';
    if (!rel.includes('icon')) continue;
    const hrefMatch = tag.match(/href\s*=\s*["']([^"']+)["']/i);
    if (hrefMatch?.[1]) {
      try {
        const resolved = new URL(hrefMatch[1].trim(), baseUrl);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
          return resolved.toString().slice(0, 500);
        }
      } catch {
        // Ignore invalid icon href
      }
    }
  }
  return `${baseUrl.origin}/favicon.ico`;
}

async function fetchSafeLinkPreview(rawUrl: string): Promise<{
  url: string;
  domain: string;
  title: string;
  description: string;
  imageUrl: string | null;
  faviconUrl: string | null;
}> {
  let currentUrl = await assertSafePublicUrl(rawUrl);
  const fallbackDomain = currentUrl.hostname.replace(/^www\./i, '');

  const fallback = {
    url: currentUrl.toString(),
    domain: fallbackDomain,
    title: fallbackDomain,
    description: currentUrl.toString(),
    imageUrl: null as string | null,
    faviconUrl: `${currentUrl.origin}/favicon.ico`,
  };

  try {
    let response: Response | null = null;
    for (let redirects = 0; redirects < 3; redirects++) {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(4800),
        headers: {
          'User-Agent': 'TamiCloudLinkPreview/1.0 (+https://tami.chat)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl);
        currentUrl = await assertSafePublicUrl(nextUrl.toString());
        continue;
      }
      break;
    }

    if (!response || !response.ok) {
      return fallback;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      return fallback;
    }

    // Stream-cap at 450 KB so giant HTML pages cannot stall memory
    const reader = response.body?.getReader();
    if (!reader) return fallback;

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    const MAX_PREVIEW_HTML = 450 * 1024;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalBytes += value.byteLength;
        if (totalBytes >= MAX_PREVIEW_HTML) {
          await reader.cancel().catch(() => {});
          break;
        }
      }
    }

    const html = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
    const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title =
      extractMetaContent(html, ['og:title', 'twitter:title']) ||
      (titleTagMatch?.[1] ? decodeHtmlEntities(titleTagMatch[1]).slice(0, 200) : '') ||
      fallbackDomain;

    const description =
      extractMetaContent(html, ['og:description', 'twitter:description', 'description']) ||
      currentUrl.toString();

    const rawImage = extractMetaContent(html, ['og:image', 'twitter:image', 'og:image:url']);
    let imageUrl: string | null = null;
    if (rawImage) {
      try {
        const resolvedImg = new URL(rawImage, currentUrl);
        if (resolvedImg.protocol === 'https:' || resolvedImg.protocol === 'http:') {
          imageUrl = resolvedImg.toString().slice(0, 700);
        }
      } catch {
        imageUrl = null;
      }
    }

    const domain = currentUrl.hostname.replace(/^www\./i, '') || fallbackDomain;
    const faviconUrl = extractLinkIcon(html, currentUrl);

    return {
      url: currentUrl.toString(),
      domain,
      title: title.slice(0, 200),
      description: description.slice(0, 320),
      imageUrl,
      faviconUrl,
    };
  } catch {
    return fallback;
  }
}

export async function handleCloudRequest(req: CloudFunctionRequest): Promise<CloudServerResponse> {
  const requestId = createRequestId();
  const method = (req.httpMethod || 'GET').toUpperCase();

  try {
    if (method === 'OPTIONS') {
      return createJsonResponse(200, { ok: true, requestId });
    }

    const { user, idToken } = await requireAuthenticatedCaller(req.headers);
    const dbToken = await resolveFirestoreBearerToken(idToken);
    await assertActiveAccountServer(user.uid, dbToken, user);

    if (method === 'GET') {
      const action = String(req.query?.action || 'summary').trim();

      if (action === 'download' || action === 'signed_url') {
        const itemId = String(req.query?.itemId || '').trim();
        const version = String(req.query?.version || 'active').trim(); // 'active' | 'original' | 'enhanced'
        const inlinePreview = String(req.query?.inline || '') === '1';

        if (!isSafeId(itemId)) {
          return createJsonResponse(400, {
            ok: false,
            error: 'INVALID_ITEM_ID',
            message: 'Mã tài liệu Tami Cloud không hợp lệ.',
            requestId,
          });
        }

        const itemSnap = await firestoreGetDoc(
          `users/${encodeURIComponent(user.uid)}/cloud_items/${encodeURIComponent(itemId)}`,
          dbToken
        );
        if (!itemSnap.exists || !itemSnap.data || itemSnap.data.account_id !== user.uid) {
          return createJsonResponse(404, {
            ok: false,
            error: 'CLOUD_ITEM_NOT_FOUND',
            message: 'Không tìm thấy tệp trong Tami Cloud của bạn.',
            requestId,
          });
        }

        const item = itemSnap.data;
        const useOriginal =
          version === 'original' ||
          (version === 'active' && item.activeVersion === 'original' && Boolean(item.originalStoragePath));

        const targetUrl = useOriginal
          ? String(item.originalUrl || item.url || '')
          : String(item.url || '');
        const targetStoragePath = useOriginal
          ? String(item.originalStoragePath || item.storagePath || '')
          : String(item.storagePath || '');
        const targetMime =
          (useOriginal ? item.originalMimeType : item.mimeType) || 'application/octet-stream';
        const fileName = sanitizeDownloadFilename(String(item.name || 'tami-cloud-file'));

        const cloudMeta = inferCloudinaryResourceFromMessageMeta({
          storagePath: targetStoragePath,
          url: targetUrl,
          mediaType: item.kind,
          mimeType: targetMime,
        });

        if (!cloudMeta.publicId) {
          return createJsonResponse(404, {
            ok: false,
            error: 'CLOUD_RESOURCE_MISSING',
            message: 'Không tìm thấy tệp lưu trữ đám mây cho mục này.',
            requestId,
          });
        }

        if (action === 'signed_url') {
          const dotIdx = fileName.lastIndexOf('.');
          const extFormat =
            cloudMeta.resourceType === 'raw'
              ? ''
              : dotIdx > 0
                ? fileName.slice(dotIdx + 1).toLowerCase()
                : undefined;
          const signed = generateSignedCloudinaryDeliveryUrl({
            publicId: cloudMeta.publicId,
            resourceType: cloudMeta.resourceType,
            deliveryType: cloudMeta.deliveryType,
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
            mimeType: targetMime,
          });
        }

        const signedDelivery = generateSignedCloudinaryDeliveryUrl({
          publicId: cloudMeta.publicId,
          resourceType: cloudMeta.resourceType,
          deliveryType: cloudMeta.deliveryType,
          expiresInSec: 300,
          asDownloadEndpoint: cloudMeta.deliveryType === 'authenticated',
        });

        let upstream = await fetch(signedDelivery.url);
        if (!upstream.ok && cloudMeta.deliveryType === 'authenticated') {
          const fallbackSigned = generateSignedCloudinaryDeliveryUrl({
            publicId: cloudMeta.publicId,
            resourceType: cloudMeta.resourceType,
            deliveryType: 'authenticated',
            expiresInSec: 300,
            asDownloadEndpoint: false,
          });
          upstream = await fetch(fallbackSigned.url);
        }

        if (!upstream.ok) {
          return createJsonResponse(upstream.status === 404 ? 404 : 502, {
            ok: false,
            error: 'CLOUD_FETCH_FAILED',
            message: `Không thể tải tệp từ đám mây (HTTP ${upstream.status}).`,
            requestId,
          });
        }

        const buf = Buffer.from(await upstream.arrayBuffer());
        const disposition =
          inlinePreview && /^(image|video|audio)\/|application\/pdf/.test(targetMime)
            ? 'inline'
            : 'attachment';
        const encodedName = encodeURIComponent(fileName);

        return {
          statusCode: 200,
          headers: {
            'Content-Type': targetMime,
            'Content-Disposition': `${disposition}; filename="${fileName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodedName}`,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, no-store, max-age=0',
            'Content-Length': String(buf.byteLength),
            'X-Request-Id': requestId,
          },
          body: '',
          binaryBody: buf,
        };
      }

      // Default GET action: summary (syncs real quota + returns items, quota, settings, infrastructure limits)
      const [{ quota, items }, settings] = await Promise.all([
        syncQuotaDocument(user.uid, dbToken),
        ensureCloudSettingsDoc(user.uid, dbToken),
      ]);

      return createJsonResponse(200, {
        ok: true,
        requestId,
        quota,
        settings,
        items,
        limits: {
          quotaBytes: TAMI_CLOUD_QUOTA_BYTES,
          maxImageBytes: MAX_CLOUDINARY_DIRECT_IMAGE_BYTES,
          maxVideoAudioBytes: MAX_CLOUDINARY_VIDEO_BYTES,
          maxDocumentBytes: MAX_CLOUDINARY_RAW_BYTES,
          provider: 'Firebase Firestore + Cloudinary Authenticated CDN',
        },
      });
    }

    if (method !== 'POST') {
      return createJsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED', requestId });
    }

    let body: Record<string, any> = {};
    try {
      body = parseBody(req.body, req.bodyObj);
    } catch {
      return createJsonResponse(400, { ok: false, error: 'INVALID_JSON', requestId });
    }

    const action = typeof body.action === 'string' ? body.action.trim() : '';

    if (action === 'init_space') {
      const [{ quota }, settings] = await Promise.all([
        syncQuotaDocument(user.uid, dbToken),
        ensureCloudSettingsDoc(user.uid, dbToken),
      ]);
      return createJsonResponse(200, {
        ok: true,
        requestId,
        quota,
        settings,
      });
    }

    if (action === 'link_preview') {
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      if (!rawUrl || rawUrl.length > 2000) {
        return createJsonResponse(400, {
          ok: false,
          error: 'INVALID_URL',
          message: 'Liên kết không hợp lệ.',
          requestId,
        });
      }
      try {
        const preview = await fetchSafeLinkPreview(rawUrl);
        return createJsonResponse(200, {
          ok: true,
          requestId,
          preview,
        });
      } catch (err: any) {
        return createJsonResponse(400, {
          ok: false,
          error: err?.message || 'LINK_PREVIEW_REJECTED',
          message: 'Liên kết không hợp lệ hoặc thuộc địa chỉ mạng nội bộ bị chặn vì bảo mật.',
          requestId,
        });
      }
    }

    if (action === 'sign_upload') {
      const name = sanitizeDisplayName(body.name, '');
      const mimeType =
        typeof body.mimeType === 'string' && body.mimeType.trim()
          ? body.mimeType.trim().toLowerCase()
          : 'application/octet-stream';
      const size = Number(body.size);
      const reservedExtraBytes = Math.max(0, Number(body.reservedExtraBytes || 0));

      if (!name || !Number.isFinite(size) || size <= 0) {
        return createJsonResponse(400, {
          ok: false,
          error: 'INVALID_FILE_INFO',
          message: 'Thông tin tệp tải lên Tami Cloud không hợp lệ.',
          requestId,
        });
      }

      const fileCheck = validateChatFileDescriptor({
        name,
        mimeType,
        size,
      });
      if (!fileCheck.ok) {
        return createJsonResponse(400, {
          ok: false,
          error: 'CLOUD_FILE_VALIDATION_FAILED',
          message: fileCheck.message,
          requestId,
        });
      }

      const { quota } = await syncQuotaDocument(user.uid, dbToken);
      const totalRequestedBytes = size + reservedExtraBytes;
      if (quota.usedBytes >= TAMI_CLOUD_QUOTA_BYTES) {
        return createJsonResponse(413, {
          ok: false,
          error: 'CLOUD_QUOTA_FULL',
          message:
            'Tami Cloud đã sử dụng 100% dung lượng (5 GB). Vui lòng giải phóng dung lượng trước khi tải tệp mới.',
          quota,
          requestId,
        });
      }
      if (quota.usedBytes + totalRequestedBytes > TAMI_CLOUD_QUOTA_BYTES) {
        return createJsonResponse(413, {
          ok: false,
          error: 'CLOUD_QUOTA_EXCEEDED',
          message: `Không đủ dung lượng trống trên Tami Cloud (cần ${formatBytesHuman(
            totalRequestedBytes
          )}, còn trống ${formatBytesHuman(quota.freeBytes)}).`,
          quota,
          requestId,
        });
      }

      const ticket = signCloudinaryDirectUpload({
        uid: user.uid,
        targetType: 'cloud',
        fileName: name,
        mimeType: fileCheck.normalizedMime,
        size,
        normalizedMime: fileCheck.normalizedMime,
        isEncrypted: false,
      });

      return createJsonResponse(200, {
        ok: true,
        requestId,
        ticket,
        quota,
      });
    }

    if (action === 'confirm_and_create_item') {
      const primaryPublicId =
        typeof body.publicId === 'string' ? body.publicId.trim() : '';
      const primaryResourceType: CloudinaryResourceType =
        body.resourceType === 'video' || body.resourceType === 'raw' ? body.resourceType : 'image';
      const primaryDeliveryType: CloudinaryDeliveryType =
        body.deliveryType === 'upload' ? 'upload' : 'authenticated';

      const originalPublicId =
        typeof body.originalPublicId === 'string' ? body.originalPublicId.trim() : '';
      const originalResourceType: CloudinaryResourceType =
        body.originalResourceType === 'video' || body.originalResourceType === 'raw'
          ? body.originalResourceType
          : 'image';
      const originalDeliveryType: CloudinaryDeliveryType =
        body.originalDeliveryType === 'upload' ? 'upload' : 'authenticated';

      const displayName = sanitizeDisplayName(body.name, 'Tệp Tami Cloud');
      const declaredMime =
        typeof body.mimeType === 'string' && body.mimeType.trim()
          ? body.mimeType.trim().toLowerCase()
          : 'application/octet-stream';
      const processingMode: CloudProcessingMode =
        body.processingMode === 'tcloud_plus' ? 'tcloud_plus' : 'normal';
      const batchId = typeof body.batchId === 'string' ? body.batchId.trim().slice(0, 80) : undefined;
      const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 2000) : undefined;
      const audioDuration =
        Number.isFinite(Number(body.audioDuration)) && Number(body.audioDuration) > 0
          ? Math.round(Number(body.audioDuration))
          : undefined;
      const videoDuration =
        Number.isFinite(Number(body.videoDuration)) && Number(body.videoDuration) > 0
          ? Math.round(Number(body.videoDuration))
          : undefined;

      if (!primaryPublicId) {
        return createJsonResponse(400, {
          ok: false,
          error: 'MISSING_PUBLIC_ID',
          message: 'Thiếu mã tệp Cloudinary để xác nhận.',
          requestId,
        });
      }

      const verifiedPrimary = await verifyCloudinaryUploadedResource({
        publicId: primaryPublicId,
        ownerUid: user.uid,
        resourceType: primaryResourceType,
        deliveryType: primaryDeliveryType,
      });

      let verifiedOriginal = null as Awaited<ReturnType<typeof verifyCloudinaryUploadedResource>> | null;
      if (originalPublicId) {
        try {
          verifiedOriginal = await verifyCloudinaryUploadedResource({
            publicId: originalPublicId,
            ownerUid: user.uid,
            resourceType: originalResourceType,
            deliveryType: originalDeliveryType,
          });
        } catch (origErr) {
          await deleteCloudinaryResource({
            publicId: verifiedPrimary.public_id,
            ownerUid: user.uid,
            resourceType: verifiedPrimary.resource_type,
            deliveryType: verifiedPrimary.delivery_type,
          }).catch(() => {});
          throw origErr;
        }
      }

      const existingItems = await listUserCloudItems(user.uid, dbToken);
      const currentSummary = buildQuotaSummary(existingItems);
      const addedBytes = verifiedPrimary.bytes + (verifiedOriginal?.bytes || 0);

      if (currentSummary.usedBytes + addedBytes > TAMI_CLOUD_QUOTA_BYTES) {
        // Roll back newly uploaded Cloudinary assets immediately
        await deleteCloudinaryResource({
          publicId: verifiedPrimary.public_id,
          ownerUid: user.uid,
          resourceType: verifiedPrimary.resource_type,
          deliveryType: verifiedPrimary.delivery_type,
        }).catch(() => {});
        if (verifiedOriginal) {
          await deleteCloudinaryResource({
            publicId: verifiedOriginal.public_id,
            ownerUid: user.uid,
            resourceType: verifiedOriginal.resource_type,
            deliveryType: verifiedOriginal.delivery_type,
          }).catch(() => {});
        }
        return createJsonResponse(413, {
          ok: false,
          error: 'CLOUD_QUOTA_EXCEEDED',
          message: `Không đủ dung lượng trống trên Tami Cloud (tệp cần ${formatBytesHuman(
            addedBytes
          )}, còn trống ${formatBytesHuman(currentSummary.freeBytes)}).`,
          quota: currentSummary,
          requestId,
        });
      }

      const resolvedKind = classifyCloudKindFromMime(displayName, declaredMime);
      const ext = (displayName.split('.').pop() || verifiedPrimary.format || '').toLowerCase().slice(0, 14);
      const nowMs = Date.now();
      const itemId = `cloud_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;

      const itemRecord: Record<string, unknown> = {
        id: itemId,
        account_id: user.uid,
        kind: resolvedKind,
        name: displayName,
        extension: ext,
        mimeType: declaredMime,
        size: verifiedPrimary.bytes,
        totalSizeBytes: addedBytes,
        url: verifiedPrimary.secure_url,
        storagePath: verifiedPrimary.storagePath,
        publicId: verifiedPrimary.public_id,
        resourceType: verifiedPrimary.resource_type,
        deliveryType: verifiedPrimary.delivery_type,
        status: 'synced',
        processingMode: verifiedOriginal ? processingMode : 'normal',
        activeVersion: 'enhanced',
        width: verifiedPrimary.width || undefined,
        height: verifiedPrimary.height || undefined,
        durationSec:
          audioDuration ||
          videoDuration ||
          (verifiedPrimary.duration ? Math.round(verifiedPrimary.duration) : undefined),
        thumbnailUrl: verifiedPrimary.thumbnailUrl || undefined,
        ...(caption ? { content: caption } : {}),
        ...(batchId ? { batchId } : {}),
        ...(verifiedOriginal
          ? {
              originalUrl: verifiedOriginal.secure_url,
              originalStoragePath: verifiedOriginal.storagePath,
              originalPublicId: verifiedOriginal.public_id,
              originalSize: verifiedOriginal.bytes,
              originalMimeType:
                typeof body.originalMimeType === 'string' && body.originalMimeType
                  ? body.originalMimeType
                  : declaredMime,
              originalWidth: verifiedOriginal.width || undefined,
              originalHeight: verifiedOriginal.height || undefined,
            }
          : {}),
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };

      try {
        await firestoreCreateDoc(
          `users/${encodeURIComponent(user.uid)}/cloud_items`,
          itemRecord,
          dbToken,
          itemId
        );
      } catch (fsErr) {
        await deleteCloudinaryResource({
          publicId: verifiedPrimary.public_id,
          ownerUid: user.uid,
          resourceType: verifiedPrimary.resource_type,
          deliveryType: verifiedPrimary.delivery_type,
        }).catch(() => {});
        if (verifiedOriginal) {
          await deleteCloudinaryResource({
            publicId: verifiedOriginal.public_id,
            ownerUid: user.uid,
            resourceType: verifiedOriginal.resource_type,
            deliveryType: verifiedOriginal.delivery_type,
          }).catch(() => {});
        }
        throw fsErr;
      }

      const { quota } = await syncQuotaDocument(user.uid, dbToken, [
        itemRecord as Record<string, any>,
        ...existingItems,
      ]);

      logServerEvent('tami_cloud_item_created', {
        requestId,
        uid: user.uid,
        itemId,
        kind: resolvedKind,
        addedBytes,
        processingMode,
      });

      return createJsonResponse(201, {
        ok: true,
        requestId,
        item: itemRecord,
        quota,
      });
    }

    if (action === 'create_note_or_link') {
      const kind = body.kind === 'link' ? 'link' : 'text';
      const content = typeof body.content === 'string' ? body.content.trim().slice(0, 12000) : '';
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';

      if (!content && !rawUrl) {
        return createJsonResponse(400, {
          ok: false,
          error: 'EMPTY_CONTENT',
          message: 'Nội dung ghi chú hoặc liên kết không được để trống.',
          requestId,
        });
      }

      let linkPreview = body.linkPreview && typeof body.linkPreview === 'object' ? body.linkPreview : null;
      let resolvedUrl = rawUrl;

      if (kind === 'link' && rawUrl) {
        try {
          const safeUrl = await assertSafePublicUrl(rawUrl);
          resolvedUrl = safeUrl.toString();
          if (!linkPreview) {
            linkPreview = await fetchSafeLinkPreview(resolvedUrl);
          }
        } catch {
          return createJsonResponse(400, {
            ok: false,
            error: 'INVALID_LINK_URL',
            message: 'Đường dẫn không hợp lệ hoặc không được phép lưu.',
            requestId,
          });
        }
      }

      const payloadByteSize = Math.max(
        1,
        Buffer.byteLength(JSON.stringify({ content, resolvedUrl, linkPreview }), 'utf8')
      );
      const existingItems = await listUserCloudItems(user.uid, dbToken);
      const currentSummary = buildQuotaSummary(existingItems);
      if (currentSummary.usedBytes + payloadByteSize > TAMI_CLOUD_QUOTA_BYTES) {
        return createJsonResponse(413, {
          ok: false,
          error: 'CLOUD_QUOTA_EXCEEDED',
          message: 'Tami Cloud đã đầy 5 GB. Vui lòng xóa bớt tệp trước khi lưu thêm.',
          quota: currentSummary,
          requestId,
        });
      }

      const nowMs = Date.now();
      const itemId = `cloud_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
      const displayName =
        kind === 'link'
          ? sanitizeDisplayName(linkPreview?.title || linkPreview?.domain || resolvedUrl, 'Liên kết đã lưu')
          : sanitizeDisplayName(content.split('\n')[0] || 'Ghi chú văn bản', 'Ghi chú văn bản').slice(0, 96);

      const record: Record<string, unknown> = {
        id: itemId,
        account_id: user.uid,
        kind,
        name: displayName,
        extension: kind === 'link' ? 'url' : 'txt',
        mimeType: kind === 'link' ? 'text/uri-list' : 'text/plain',
        size: payloadByteSize,
        totalSizeBytes: payloadByteSize,
        content,
        ...(resolvedUrl ? { url: resolvedUrl } : {}),
        ...(linkPreview
          ? {
              linkPreview: {
                url: String(linkPreview.url || resolvedUrl),
                domain: String(linkPreview.domain || ''),
                title: String(linkPreview.title || displayName).slice(0, 200),
                description: String(linkPreview.description || '').slice(0, 320),
                imageUrl:
                  typeof linkPreview.imageUrl === 'string' && /^https?:\/\//i.test(linkPreview.imageUrl)
                    ? linkPreview.imageUrl
                    : null,
                faviconUrl:
                  typeof linkPreview.faviconUrl === 'string' &&
                  /^https?:\/\//i.test(linkPreview.faviconUrl)
                    ? linkPreview.faviconUrl
                    : null,
              },
            }
          : {}),
        savedToLinks: kind === 'link' ? Boolean(body.savedToLinks ?? true) : false,
        status: 'synced',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };

      await firestoreCreateDoc(
        `users/${encodeURIComponent(user.uid)}/cloud_items`,
        record,
        dbToken,
        itemId
      );

      const { quota } = await syncQuotaDocument(user.uid, dbToken, [
        record as Record<string, any>,
        ...existingItems,
      ]);

      return createJsonResponse(201, {
        ok: true,
        requestId,
        item: record,
        quota,
      });
    }

    if (action === 'save_link_to_category') {
      const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';

      if (isSafeId(itemId)) {
        const docPath = `users/${encodeURIComponent(user.uid)}/cloud_items/${encodeURIComponent(itemId)}`;
        const snap = await firestoreGetDoc(docPath, dbToken);
        if (snap.exists && snap.data && snap.data.account_id === user.uid) {
          if (snap.data.kind === 'link') {
            const updated = {
              ...snap.data,
              savedToLinks: true,
              updatedAtMs: Date.now(),
            };
            await firestoreSetDoc(docPath, updated, dbToken, ['savedToLinks', 'updatedAtMs']);
            return createJsonResponse(200, { ok: true, requestId, item: { id: itemId, ...updated } });
          }
        }
      }

      if (!rawUrl) {
        return createJsonResponse(400, {
          ok: false,
          error: 'MISSING_URL',
          message: 'Thiếu đường dẫn để lưu vào mục Liên kết.',
          requestId,
        });
      }

      const safeUrl = await assertSafePublicUrl(rawUrl);
      const normalizedUrl = safeUrl.toString();

      // Avoid duplicating if this exact URL is already saved in Liên kết
      const existingItems = await listUserCloudItems(user.uid, dbToken);
      const existingSaved = existingItems.find(
        (i: any) => i.kind === 'link' && i.savedToLinks !== false && i.url === normalizedUrl
      );
      if (existingSaved) {
        return createJsonResponse(200, {
          ok: true,
          alreadySaved: true,
          requestId,
          item: existingSaved,
        });
      }

      const preview =
        body.linkPreview && typeof body.linkPreview === 'object'
          ? body.linkPreview
          : await fetchSafeLinkPreview(normalizedUrl);
      const byteSize = Math.max(1, Buffer.byteLength(JSON.stringify(preview), 'utf8'));
      const nowMs = Date.now();
      const newId = `cloud_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
      const record: Record<string, unknown> = {
        id: newId,
        account_id: user.uid,
        kind: 'link',
        name: sanitizeDisplayName(preview.title || preview.domain || normalizedUrl, 'Liên kết đã lưu'),
        extension: 'url',
        mimeType: 'text/uri-list',
        size: byteSize,
        totalSizeBytes: byteSize,
        content: normalizedUrl,
        url: normalizedUrl,
        linkPreview: preview,
        savedToLinks: true,
        status: 'synced',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };

      await firestoreCreateDoc(
        `users/${encodeURIComponent(user.uid)}/cloud_items`,
        record,
        dbToken,
        newId
      );
      const { quota } = await syncQuotaDocument(user.uid, dbToken, [
        record as Record<string, any>,
        ...existingItems,
      ]);

      return createJsonResponse(201, {
        ok: true,
        requestId,
        item: record,
        quota,
      });
    }

    if (action === 'rename_item') {
      const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
      const nextName = sanitizeDisplayName(body.name, '');
      if (!isSafeId(itemId) || !nextName) {
        return createJsonResponse(400, {
          ok: false,
          error: 'INVALID_RENAME_INPUT',
          message: 'Tên tệp mới không hợp lệ hoặc bị trống.',
          requestId,
        });
      }

      const docPath = `users/${encodeURIComponent(user.uid)}/cloud_items/${encodeURIComponent(itemId)}`;
      const snap = await firestoreGetDoc(docPath, dbToken);
      if (!snap.exists || !snap.data || snap.data.account_id !== user.uid) {
        return createJsonResponse(404, {
          ok: false,
          error: 'CLOUD_ITEM_NOT_FOUND',
          message: 'Không tìm thấy mục trong Tami Cloud.',
          requestId,
        });
      }

      const nowMs = Date.now();
      const updated = {
        ...snap.data,
        name: nextName,
        updatedAtMs: nowMs,
      };
      await firestoreSetDoc(docPath, updated, dbToken, ['name', 'updatedAtMs']);
      return createJsonResponse(200, {
        ok: true,
        requestId,
        item: { id: itemId, ...updated },
      });
    }

    if (action === 'restore_original' || action === 'switch_version') {
      const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
      const targetVersion = body.version === 'enhanced' ? 'enhanced' : 'original';

      if (!isSafeId(itemId)) {
        return createJsonResponse(400, {
          ok: false,
          error: 'INVALID_ITEM_ID',
          message: 'Mã mục không hợp lệ.',
          requestId,
        });
      }

      const docPath = `users/${encodeURIComponent(user.uid)}/cloud_items/${encodeURIComponent(itemId)}`;
      const snap = await firestoreGetDoc(docPath, dbToken);
      if (!snap.exists || !snap.data || snap.data.account_id !== user.uid) {
        return createJsonResponse(404, {
          ok: false,
          error: 'CLOUD_ITEM_NOT_FOUND',
          message: 'Không tìm thấy ảnh trong Tami Cloud.',
          requestId,
        });
      }

      if (!snap.data.originalUrl || !snap.data.originalStoragePath) {
        return createJsonResponse(400, {
          ok: false,
          error: 'NO_ORIGINAL_STORED',
          message: 'Mục này đang sử dụng bản gốc duy nhất.',
          requestId,
        });
      }

      const nowMs = Date.now();
      const updated = {
        ...snap.data,
        activeVersion: targetVersion,
        updatedAtMs: nowMs,
      };
      await firestoreSetDoc(docPath, updated, dbToken, ['activeVersion', 'updatedAtMs']);

      return createJsonResponse(200, {
        ok: true,
        requestId,
        item: { id: itemId, ...updated },
      });
    }

    if (action === 'remove_enhanced_copy') {
      const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
      if (!isSafeId(itemId)) {
        return createJsonResponse(400, { ok: false, error: 'INVALID_ITEM_ID', requestId });
      }
      const docPath = `users/${encodeURIComponent(user.uid)}/cloud_items/${encodeURIComponent(itemId)}`;
      const snap = await firestoreGetDoc(docPath, dbToken);
      if (!snap.exists || !snap.data || snap.data.account_id !== user.uid) {
        return createJsonResponse(404, { ok: false, error: 'CLOUD_ITEM_NOT_FOUND', requestId });
      }
      const item = snap.data;
      if (!item.originalUrl || !item.originalStoragePath || !item.originalPublicId) {
        return createJsonResponse(400, {
          ok: false,
          error: 'CANNOT_REMOVE_ONLY_COPY',
          message: 'Không thể gỡ bản T Cloud+ vì đây là tệp duy nhất.',
          requestId,
        });
      }

      // Delete enhanced asset from Cloudinary, promote original to primary while keeping original intact
      if (item.publicId && isOwnedCloudinaryPublicId(String(item.publicId).replace(/\.[a-z0-9]+$/i, ''), user.uid)) {
        await deleteCloudinaryResource({
          publicId: String(item.publicId),
          ownerUid: user.uid,
          resourceType: (item.resourceType as CloudinaryResourceType) || 'image',
          deliveryType: (item.deliveryType as CloudinaryDeliveryType) || 'authenticated',
        }).catch(() => {});
      }

      const origSize = Number(item.originalSize || item.size || 0);
      const nowMs = Date.now();
      const nextData = {
        ...item,
        url: item.originalUrl,
        storagePath: item.originalStoragePath,
        publicId: item.originalPublicId,
        size: origSize,
        totalSizeBytes: origSize,
        width: item.originalWidth || item.width,
        height: item.originalHeight || item.height,
        mimeType: item.originalMimeType || item.mimeType,
        processingMode: 'normal',
        activeVersion: 'original',
        originalUrl: null,
        originalStoragePath: null,
        originalPublicId: null,
        originalSize: 0,
        updatedAtMs: nowMs,
      };
      await firestoreSetDoc(docPath, nextData, dbToken);
      const { quota } = await syncQuotaDocument(user.uid, dbToken);
      return createJsonResponse(200, {
        ok: true,
        requestId,
        item: { id: itemId, ...nextData },
        quota,
      });
    }

    if (action === 'delete_item') {
      const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
      if (!isSafeId(itemId)) {
        return createJsonResponse(400, {
          ok: false,
          error: 'INVALID_ITEM_ID',
          message: 'Mã tệp không hợp lệ.',
          requestId,
        });
      }

      const docPath = `users/${encodeURIComponent(user.uid)}/cloud_items/${encodeURIComponent(itemId)}`;
      const snap = await firestoreGetDoc(docPath, dbToken);
      if (!snap.exists || !snap.data || snap.data.account_id !== user.uid) {
        return createJsonResponse(404, {
          ok: false,
          error: 'CLOUD_ITEM_NOT_FOUND',
          message: 'Mục này không tồn tại hoặc đã bị xóa.',
          requestId,
        });
      }

      const item = snap.data;
      if (item.storagePath && String(item.storagePath).startsWith('cloudinary:')) {
        await deleteCloudinaryResource({
          publicId: String(item.storagePath),
          ownerUid: user.uid,
          resourceType: (item.resourceType as CloudinaryResourceType) || undefined,
          deliveryType: (item.deliveryType as CloudinaryDeliveryType) || undefined,
        }).catch(() => {});
      }
      if (item.originalStoragePath && String(item.originalStoragePath).startsWith('cloudinary:')) {
        await deleteCloudinaryResource({
          publicId: String(item.originalStoragePath),
          ownerUid: user.uid,
          resourceType: 'image',
          deliveryType: 'authenticated',
        }).catch(() => {});
      }

      await firestoreDeleteDoc(docPath, dbToken);
      const { quota } = await syncQuotaDocument(user.uid, dbToken);

      logServerEvent('tami_cloud_item_deleted', {
        requestId,
        uid: user.uid,
        itemId,
      });

      return createJsonResponse(200, {
        ok: true,
        requestId,
        deletedItemId: itemId,
        quota,
      });
    }

    if (action === 'save_settings') {
      const path = `users/${encodeURIComponent(user.uid)}/cloud_meta/settings`;
      const payload = {
        account_id: user.uid,
        defaultProcessingMode:
          body.defaultProcessingMode === 'tcloud_plus' ? 'tcloud_plus' : 'normal',
        keepOriginalOnPlus:
          typeof body.keepOriginalOnPlus === 'boolean' ? body.keepOriginalOnPlus : true,
        autoSaveLinks:
          typeof body.autoSaveLinks === 'boolean' ? body.autoSaveLinks : true,
        updatedAtMs: Date.now(),
      };
      await firestoreSetDoc(path, payload, dbToken);
      return createJsonResponse(200, {
        ok: true,
        requestId,
        settings: payload,
      });
    }

    if (action === 'share_to_chat') {
      const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
      const conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
      if (!isSafeId(itemId) || !isSafeId(conversationId)) {
        return createJsonResponse(400, {
          ok: false,
          error: 'INVALID_SHARE_PARAMS',
          message: 'Thiếu thông tin tệp hoặc cuộc trò chuyện đích.',
          requestId,
        });
      }

      const [itemSnap, convSnap] = await Promise.all([
        firestoreGetDoc(
          `users/${encodeURIComponent(user.uid)}/cloud_items/${encodeURIComponent(itemId)}`,
          dbToken
        ),
        firestoreGetDoc(`conversations/${encodeURIComponent(conversationId)}`, dbToken),
      ]);

      if (!itemSnap.exists || !itemSnap.data || itemSnap.data.account_id !== user.uid) {
        return createJsonResponse(404, {
          ok: false,
          error: 'CLOUD_ITEM_NOT_FOUND',
          message: 'Không tìm thấy tài liệu Tami Cloud để chia sẻ.',
          requestId,
        });
      }
      if (!convSnap.exists || !convSnap.data) {
        return createJsonResponse(404, {
          ok: false,
          error: 'CONVERSATION_NOT_FOUND',
          message: 'Không tìm thấy cuộc trò chuyện đích.',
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
        return createJsonResponse(403, {
          ok: false,
          error: 'FORBIDDEN_NOT_PARTICIPANT',
          message: 'Bạn không thuộc cuộc trò chuyện này.',
          requestId,
        });
      }

      const item = itemSnap.data;
      const nowMs = Date.now();
      const timeLabel = new Intl.DateTimeFormat('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(nowMs));
      const msgId = `msg_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;
      const senderName =
        typeof body.senderName === 'string' && body.senderName.trim()
          ? body.senderName.trim().slice(0, 80)
          : user.name || 'Thành viên Tami';

      const isMedia =
        item.kind === 'image' || item.kind === 'video' || item.kind === 'audio' || item.kind === 'file';
      const useOrig = item.activeVersion === 'original' && Boolean(item.originalUrl);

      const messagePayload: Record<string, unknown> = {
        senderId: user.uid,
        senderName,
        ...(typeof body.senderAvatar === 'string' && body.senderAvatar
          ? { senderAvatar: body.senderAvatar }
          : {}),
        content:
          item.kind === 'text'
            ? String(item.content || item.name || '')
            : item.kind === 'link'
              ? String(item.url || item.content || '')
              : String(item.content || ''),
        createdAt: timeLabel,
        createdAtMs: nowMs,
        status: 'sent',
        deliveredTo: [user.uid],
        readBy: [user.uid],
        ...(isMedia
          ? {
              mediaUrl: useOrig ? item.originalUrl : item.url,
              mediaStoragePath: useOrig ? item.originalStoragePath : item.storagePath,
              mediaName: item.name,
              mediaSize: Number(useOrig ? item.originalSize || item.size : item.size || 0),
              mediaMimeType:
                (useOrig ? item.originalMimeType : item.mimeType) || 'application/octet-stream',
              mediaType: item.kind,
              ...(item.durationSec ? { mediaDuration: Number(item.durationSec) } : {}),
            }
          : {}),
      };

      await firestoreCreateDoc(
        `conversations/${encodeURIComponent(conversationId)}/messages`,
        messagePayload,
        dbToken,
        msgId
      );

      const previewLabel =
        item.kind === 'image'
          ? `[Ảnh] ${item.name}`
          : item.kind === 'video'
            ? `[Video] ${item.name}`
            : item.kind === 'audio'
              ? `[Ghi âm] ${item.name}`
              : item.kind === 'file'
                ? `[Tệp] ${item.name}`
                : item.kind === 'link'
                  ? String(item.url || item.name)
                  : String(item.content || item.name).slice(0, 90);

      await firestoreSetDoc(
        `conversations/${encodeURIComponent(conversationId)}`,
        {
          lastMessage: previewLabel,
          lastMessageAt: timeLabel,
          updatedAtMs: nowMs,
        },
        dbToken,
        ['lastMessage', 'lastMessageAt', 'updatedAtMs']
      );

      return createJsonResponse(200, {
        ok: true,
        requestId,
        messageId: msgId,
        conversationId,
      });
    }

    return createJsonResponse(400, {
      ok: false,
      error: 'UNSUPPORTED_CLOUD_ACTION',
      message: 'Thao tác Tami Cloud không được hỗ trợ.',
      requestId,
    });
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return createJsonResponse(err.status, {
        ok: false,
        error: err.message,
        message: 'Vui lòng đăng nhập để truy cập Tami Cloud.',
        requestId,
      });
    }
    if (err instanceof CloudinaryConfigError || err instanceof CloudinaryValidationError) {
      return createJsonResponse(err.status, {
        ok: false,
        error: err.code,
        message: err.message,
        requestId,
      });
    }
    logServerError('cloud_handler_error', err, { requestId, method });
    return createJsonResponse(500, {
      ok: false,
      error: 'CLOUD_SERVER_ERROR',
      message: err?.message || 'Lỗi máy chủ Tami Cloud.',
      requestId,
    });
  }
}
