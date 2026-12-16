import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from '@/src/lib/firebase/config';
import { getTwoFactorAuthHeaders } from '@/src/lib/firebase/twoFactorService';
import type {
  TamiCloudItem,
  TamiCloudLimitsInfo,
  TamiCloudLinkPreview,
  TamiCloudProcessingMode,
  TamiCloudQuota,
  TamiCloudSettings,
} from '@/src/types/tami';
import { TAMI_CLOUD_QUOTA_BYTES } from '@/src/types/tami';

async function getAuthHeaders(): Promise<Record<string, string>> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...getTwoFactorAuthHeaders(user.uid),
  };
}

export function createDefaultTamiCloudQuota(uid: string): TamiCloudQuota {
  return {
    account_id: uid,
    quotaBytes: TAMI_CLOUD_QUOTA_BYTES,
    usedBytes: 0,
    freeBytes: TAMI_CLOUD_QUOTA_BYTES,
    percentUsed: 0,
    warningLevel: 'none',
    itemCount: 0,
    breakdown: { image: 0, video: 0, file: 0, audio: 0, link: 0, text: 0 },
    updatedAtMs: Date.now(),
  };
}

export function createDefaultTamiCloudSettings(uid: string): TamiCloudSettings {
  return {
    account_id: uid,
    defaultProcessingMode: 'normal',
    keepOriginalOnPlus: true,
    autoSaveLinks: true,
    updatedAtMs: Date.now(),
  };
}

export function formatCloudBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export async function fetchTamiCloudSummary(): Promise<{
  quota: TamiCloudQuota;
  settings: TamiCloudSettings;
  items: TamiCloudItem[];
  limits: TamiCloudLimitsInfo;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud?action=summary', {
    method: 'GET',
    headers,
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok) {
    throw new Error(json.message || `Không thể tải dữ liệu Tami Cloud (HTTP ${res.status}).`);
  }
  return {
    quota: json.quota,
    settings: json.settings,
    items: Array.isArray(json.items) ? json.items : [],
    limits: json.limits,
  };
}

export async function initTamiCloudSpace(): Promise<void> {
  const headers = await getAuthHeaders();
  await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'init_space' }),
  });
}

export function subscribeTamiCloudSpace(
  uid: string,
  callbacks: {
    onItems: (items: TamiCloudItem[]) => void;
    onQuota: (quota: TamiCloudQuota) => void;
    onSettings: (settings: TamiCloudSettings) => void;
    onError?: (err: unknown) => void;
  }
): Unsubscribe {
  const itemsRef = collection(db, 'users', uid, 'cloud_items');
  const itemsQuery = query(itemsRef, orderBy('createdAtMs', 'desc'));
  const quotaRef = doc(db, 'users', uid, 'cloud_meta', 'quota');
  const settingsRef = doc(db, 'users', uid, 'cloud_meta', 'settings');

  const unsubItems = onSnapshot(
    itemsQuery,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as TamiCloudItem)
        .filter((i) => i.account_id === uid);
      callbacks.onItems(list);
    },
    (err) => callbacks.onError?.(err)
  );

  const unsubQuota = onSnapshot(
    quotaRef,
    (snap) => {
      if (snap.exists()) {
        callbacks.onQuota(snap.data() as TamiCloudQuota);
      }
    },
    (err) => callbacks.onError?.(err)
  );

  const unsubSettings = onSnapshot(
    settingsRef,
    (snap) => {
      if (snap.exists()) {
        callbacks.onSettings(snap.data() as TamiCloudSettings);
      }
    },
    (err) => callbacks.onError?.(err)
  );

  return () => {
    unsubItems();
    unsubQuota();
    unsubSettings();
  };
}

interface SignedTicket {
  cloudName: string;
  apiKey: string;
  signature: string;
  timestamp: number;
  folder: string;
  publicId: string;
  fullPublicId: string;
  resourceType: 'image' | 'video' | 'raw';
  deliveryType: 'upload' | 'authenticated';
  uploadUrl: string;
  maxChunkBytes: number;
  normalizedMime: string;
}

async function signCloudUpload(params: {
  name: string;
  mimeType: string;
  size: number;
  reservedExtraBytes?: number;
}): Promise<SignedTicket> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'sign_upload',
      ...params,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok || !json.ticket) {
    throw new Error(json.message || `Không thể khởi tạo tải lên Tami Cloud (HTTP ${res.status}).`);
  }
  return json.ticket as SignedTicket;
}

async function uploadBlobToCloudinaryWithTicket(params: {
  blob: Blob;
  fileName: string;
  ticket: SignedTicket;
  onProgress?: (pct: number, loaded: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<{ publicId: string }> {
  const { blob, fileName, ticket, onProgress, signal } = params;
  const chunkSize = Math.max(1024 * 1024, ticket.maxChunkBytes || 5 * 1024 * 1024);
  const totalBytes = blob.size;
  const uniqueUploadId = `tamicloud_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const sendChunk = (slice: Blob, start: number, end: number, isChunked: boolean) =>
    new Promise<any>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const abortListener = () => {
        try {
          xhr.abort();
        } catch {
          // ignore
        }
      };
      if (signal) {
        if (signal.aborted) {
          reject(new Error('UPLOAD_CANCELLED'));
          return;
        }
        signal.addEventListener('abort', abortListener, { once: true });
      }

      const fd = new FormData();
      fd.append('api_key', ticket.apiKey);
      fd.append('timestamp', String(ticket.timestamp));
      fd.append('signature', ticket.signature);
      fd.append('folder', ticket.folder);
      fd.append('public_id', ticket.publicId);
      fd.append('type', ticket.deliveryType);
      fd.append('file', slice, fileName);

      xhr.open('POST', ticket.uploadUrl, true);
      if (isChunked) {
        xhr.setRequestHeader('X-Unique-Upload-Id', uniqueUploadId);
        xhr.setRequestHeader('Content-Range', `bytes ${start}-${end - 1}/${totalBytes}`);
      }
      xhr.timeout = 180_000;

      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable || ev.total <= 0) return;
        const ratio = ev.loaded / ev.total;
        const uploaded = Math.min(totalBytes, start + Math.round((end - start) * ratio));
        const pct = Math.min(94, Math.max(4, Math.round((uploaded / totalBytes) * 94)));
        onProgress?.(pct, uploaded, totalBytes);
      };

      const cleanup = () => signal?.removeEventListener('abort', abortListener);

      xhr.onabort = () => {
        cleanup();
        reject(new Error('UPLOAD_CANCELLED'));
      };
      xhr.ontimeout = () => {
        cleanup();
        reject(new Error('Hết thời gian chờ khi tải tệp lên Tami Cloud. Vui lòng thử lại.'));
      };
      xhr.onerror = () => {
        cleanup();
        reject(new Error('Lỗi kết nối mạng khi tải tệp lên Tami Cloud.'));
      };
      xhr.onload = () => {
        cleanup();
        let parsed: any = null;
        try {
          parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          parsed = null;
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          const msg = parsed?.error?.message || parsed?.message || '';
          reject(new Error(msg || `Tải tệp lên thất bại (HTTP ${xhr.status}).`));
          return;
        }
        resolve(parsed || {});
      };

      xhr.send(fd);
    });

  let lastResp: any = null;
  if (totalBytes <= chunkSize) {
    lastResp = await sendChunk(blob, 0, totalBytes, false);
  } else {
    let start = 0;
    while (start < totalBytes) {
      const end = Math.min(totalBytes, start + chunkSize);
      lastResp = await sendChunk(blob.slice(start, end), start, end, true);
      start = end;
    }
  }

  return {
    publicId: String(lastResp?.public_id || ticket.fullPublicId),
  };
}

export async function uploadFileToTamiCloud(params: {
  file: Blob;
  fileName: string;
  mimeType?: string;
  processingMode?: TamiCloudProcessingMode;
  originalFile?: Blob | null;
  originalFileName?: string;
  originalMimeType?: string;
  audioDuration?: number;
  videoDuration?: number;
  caption?: string;
  batchId?: string;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}): Promise<{ item: TamiCloudItem; quota: TamiCloudQuota }> {
  const {
    file,
    fileName,
    mimeType,
    processingMode = 'normal',
    originalFile,
    originalFileName,
    originalMimeType,
    audioDuration,
    videoDuration,
    caption,
    batchId,
    onProgress,
    signal,
  } = params;

  const resolvedMime = (mimeType || file.type || 'application/octet-stream')
    .toLowerCase()
    .split(';')[0]
    .trim();

  onProgress?.(2);
  const hasSeparateOriginal = Boolean(originalFile && originalFile.size > 0);
  const primaryTicket = await signCloudUpload({
    name: fileName,
    mimeType: resolvedMime,
    size: file.size,
    reservedExtraBytes: hasSeparateOriginal ? originalFile!.size : 0,
  });

  let originalTicket: SignedTicket | null = null;
  if (hasSeparateOriginal && originalFile) {
    const origMime = (originalMimeType || originalFile.type || resolvedMime)
      .toLowerCase()
      .split(';')[0]
      .trim();
    originalTicket = await signCloudUpload({
      name: originalFileName || fileName,
      mimeType: origMime,
      size: originalFile.size,
      reservedExtraBytes: file.size,
    });
  }

  const primaryWeight = hasSeparateOriginal ? 0.55 : 0.92;
  const primaryRes = await uploadBlobToCloudinaryWithTicket({
    blob: file,
    fileName,
    ticket: primaryTicket,
    signal,
    onProgress: (pct) => {
      onProgress?.(Math.max(4, Math.round(pct * primaryWeight)));
    },
  });

  let originalRes: { publicId: string } | null = null;
  if (hasSeparateOriginal && originalFile && originalTicket) {
    originalRes = await uploadBlobToCloudinaryWithTicket({
      blob: originalFile,
      fileName: originalFileName || fileName,
      ticket: originalTicket,
      signal,
      onProgress: (pct) => {
        onProgress?.(55 + Math.round(pct * 0.37));
      },
    });
  }

  onProgress?.(95);
  const headers = await getAuthHeaders();
  const confirmRes = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'confirm_and_create_item',
      name: fileName,
      mimeType: primaryTicket.normalizedMime || resolvedMime,
      publicId: primaryRes.publicId,
      resourceType: primaryTicket.resourceType,
      deliveryType: primaryTicket.deliveryType,
      processingMode,
      ...(originalRes && originalTicket
        ? {
            originalPublicId: originalRes.publicId,
            originalResourceType: originalTicket.resourceType,
            originalDeliveryType: originalTicket.deliveryType,
            originalMimeType: originalTicket.normalizedMime,
          }
        : {}),
      ...(audioDuration ? { audioDuration } : {}),
      ...(videoDuration ? { videoDuration } : {}),
      ...(caption ? { caption } : {}),
      ...(batchId ? { batchId } : {}),
    }),
  });

  const confirmJson = (await confirmRes.json().catch(() => ({}))) as any;
  if (!confirmRes.ok || !confirmJson.ok || !confirmJson.item) {
    throw new Error(confirmJson.message || `Không thể lưu tệp vào Tami Cloud (HTTP ${confirmRes.status}).`);
  }

  onProgress?.(100);
  return {
    item: confirmJson.item as TamiCloudItem,
    quota: confirmJson.quota as TamiCloudQuota,
  };
}

export async function fetchLinkPreview(url: string): Promise<TamiCloudLinkPreview> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'link_preview', url }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok || !json.preview) {
    throw new Error(json.message || 'Không thể tạo thẻ xem trước cho liên kết này.');
  }
  return json.preview as TamiCloudLinkPreview;
}

export async function createCloudNoteOrLink(params: {
  kind: 'text' | 'link';
  content: string;
  url?: string;
  linkPreview?: TamiCloudLinkPreview | null;
  savedToLinks?: boolean;
}): Promise<{ item: TamiCloudItem; quota: TamiCloudQuota }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'create_note_or_link',
      ...params,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok || !json.item) {
    throw new Error(json.message || 'Không thể lưu nội dung vào Tami Cloud.');
  }
  return { item: json.item as TamiCloudItem, quota: json.quota as TamiCloudQuota };
}

export async function saveLinkToCloudCategory(params: {
  itemId?: string;
  url: string;
  linkPreview?: TamiCloudLinkPreview | null;
}): Promise<{ item: TamiCloudItem; alreadySaved?: boolean }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'save_link_to_category',
      ...params,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok || !json.item) {
    throw new Error(json.message || 'Không thể lưu liên kết vào Tài liệu của tôi.');
  }
  return { item: json.item as TamiCloudItem, alreadySaved: Boolean(json.alreadySaved) };
}

export async function renameCloudItem(itemId: string, name: string): Promise<TamiCloudItem> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'rename_item', itemId, name }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok || !json.item) {
    throw new Error(json.message || 'Không thể đổi tên tệp.');
  }
  return json.item as TamiCloudItem;
}

export async function switchCloudImageVersion(
  itemId: string,
  version: 'enhanced' | 'original'
): Promise<TamiCloudItem> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'restore_original', itemId, version }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok || !json.item) {
    throw new Error(json.message || 'Không thể chuyển đổi phiên bản ảnh.');
  }
  return json.item as TamiCloudItem;
}

export async function removeEnhancedCopyFromCloud(
  itemId: string
): Promise<{ item: TamiCloudItem; quota: TamiCloudQuota }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'remove_enhanced_copy', itemId }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok || !json.item) {
    throw new Error(json.message || 'Không thể gỡ bản T Cloud+.');
  }
  return { item: json.item as TamiCloudItem, quota: json.quota as TamiCloudQuota };
}

export async function deleteCloudItem(
  itemId: string
): Promise<{ deletedItemId: string; quota: TamiCloudQuota }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'delete_item', itemId }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok) {
    throw new Error(json.message || 'Không thể xóa tệp khỏi Tami Cloud.');
  }
  return { deletedItemId: itemId, quota: json.quota as TamiCloudQuota };
}

export async function saveTamiCloudSettings(patch: {
  defaultProcessingMode: TamiCloudProcessingMode;
  keepOriginalOnPlus: boolean;
  autoSaveLinks: boolean;
}): Promise<TamiCloudSettings> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'save_settings', ...patch }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok || !json.settings) {
    throw new Error(json.message || 'Không thể lưu cài đặt Tami Cloud.');
  }
  return json.settings as TamiCloudSettings;
}

export async function shareCloudItemToChat(params: {
  itemId: string;
  conversationId: string;
  senderName?: string;
  senderAvatar?: string;
}): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cloud', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'share_to_chat', ...params }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok) {
    throw new Error(json.message || 'Không thể chia sẻ mục này vào đoạn chat.');
  }
}

const signedUrlCache = new Map<string, { url: string; thumbnailUrl?: string; expiresAtMs: number }>();

export async function resolveCloudSignedUrl(
  itemId: string,
  version: 'active' | 'original' | 'enhanced' = 'active'
): Promise<{ url: string; thumbnailUrl?: string }> {
  const cacheKey = `${itemId}:${version}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAtMs - Date.now() > 60_000) {
    return { url: cached.url, thumbnailUrl: cached.thumbnailUrl };
  }

  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/cloud?action=signed_url&itemId=${encodeURIComponent(itemId)}&version=${encodeURIComponent(
      version
    )}`,
    { method: 'GET', headers }
  );
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || !json.ok || !json.url) {
    throw new Error(json.message || 'Không thể lấy đường dẫn truy cập tệp đám mây.');
  }
  const entry = {
    url: String(json.url),
    thumbnailUrl: json.thumbnailUrl ? String(json.thumbnailUrl) : undefined,
    expiresAtMs: Number(json.expiresAtMs || Date.now() + 10 * 60 * 1000),
  };
  signedUrlCache.set(cacheKey, entry);
  return { url: entry.url, thumbnailUrl: entry.thumbnailUrl };
}

export async function downloadCloudItem(
  item: TamiCloudItem,
  version: 'active' | 'original' | 'enhanced' = 'active'
): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/cloud?action=download&itemId=${encodeURIComponent(item.id)}&version=${encodeURIComponent(
      version
    )}`,
    { method: 'GET', headers }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as any;
    throw new Error(err?.message || `Không thể tải xuống tệp (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = item.name || 'tami-cloud-file';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

export function extractFirstUrlFromText(text: string): string | null {
  if (!text) return null;
  const match = text.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  if (!match?.[0]) return null;
  return match[0].replace(/[),.;!?]+$/, '');
}
