import { auth } from '@/src/lib/firebase/config';
import { getTwoFactorAuthHeaders } from '@/src/lib/firebase/twoFactorService';
import type { AiToolExecutionTrace } from '@/src/types/tami';

export type AiToolId =
  | 'assistant'
  | 'messenger'
  | 'image'
  | 'summary'
  | 'profile'
  | 'message'
  | 'code'
  | 'translate'
  | 'document';

export type AiProviderPref = 'auto' | 'gemini' | 'openai';

export type AiAttachmentStatus = 'ready' | 'processing' | 'done' | 'error';

export interface AiAttachmentItem {
  id: string;
  name: string;
  formatLabel: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'document' | 'code';
  previewUrl?: string;
  base64?: string;
  textContent?: string;
  fromCamera?: boolean;
  status: AiAttachmentStatus;
  error?: string;
}

export interface AiInvocationResult {
  requestId?: string;
  text?: string;
  imageUrl?: string;
  provider?: string;
  model?: string;
  taskMode?: string;
  toolExecutions?: AiToolExecutionTrace[];
  extractedInputs?: Array<{
    name: string;
    format: string;
    previewText: string;
  }>;
}

export const AI_MAX_ATTACHMENTS = 8;
export const AI_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const AI_MAX_DOC_BYTES = 10 * 1024 * 1024;

export const AI_FILE_ACCEPT =
  '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv,.tsv,.json,.log,.xml,.yaml,.yml,.ts,.tsx,.js,.jsx,.py,.java,.go,.rs,.cpp,.c,.h,.cs,.php,.rb,.sql,.html,.css,.sh,image/png,image/jpeg,image/webp';

const TEXT_CODE_EXTS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'log',
  'xml',
  'yaml',
  'yml',
  'ini',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'java',
  'go',
  'rs',
  'cpp',
  'cc',
  'c',
  'h',
  'hpp',
  'cs',
  'php',
  'rb',
  'sql',
  'html',
  'htm',
  'css',
  'scss',
  'sh',
  'bash',
  'kt',
  'swift',
  'dart',
]);

const CODE_ONLY_EXTS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'java',
  'go',
  'rs',
  'cpp',
  'cc',
  'c',
  'h',
  'hpp',
  'cs',
  'php',
  'rb',
  'sql',
  'html',
  'htm',
  'css',
  'scss',
  'sh',
  'bash',
  'kt',
  'swift',
  'dart',
  'json',
  'xml',
  'yaml',
  'yml',
]);

const OFFICE_PDF_EXTS = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx']);

const CONSENT_STORAGE_KEY = 'tami_ai_external_consent_v1';

export function getAiConsentApproved(): boolean {
  try {
    return window.localStorage.getItem(CONSENT_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAiConsentApproved(approved: boolean): void {
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, approved ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export function formatAiFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getExtFromFileName(name: string): string {
  const clean = name.trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1) : '';
}

export function readFileAsBase64(file: File): Promise<{ base64: string; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      resolve({
        base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
        dataUrl,
      });
    };
    reader.onerror = () => reject(new Error(`Không thể đọc tệp "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export async function prepareAiAttachmentsFromFiles(
  files: FileList | File[],
  options: { existingCount?: number; fromCamera?: boolean } = {}
): Promise<{ items: AiAttachmentItem[]; errors: string[] }> {
  const fileArray = Array.from(files);
  const existingCount = options.existingCount || 0;
  const items: AiAttachmentItem[] = [];
  const errors: string[] = [];

  for (const file of fileArray) {
    if (existingCount + items.length >= AI_MAX_ATTACHMENTS) {
      errors.push(`Tối đa ${AI_MAX_ATTACHMENTS} tệp đính kèm mỗi lần gửi.`);
      break;
    }

    const ext = getExtFromFileName(file.name);
    const mime = (file.type || '').toLowerCase();
    const isImage =
      mime.startsWith('image/') && ['png', 'jpeg', 'jpg', 'webp'].includes(mime.split('/')[1] || ext);
    const isImageExt = ['png', 'jpg', 'jpeg', 'webp'].includes(ext);

    if (isImage || isImageExt) {
      if (file.size > AI_MAX_IMAGE_BYTES) {
        errors.push(`Ảnh "${file.name}" vượt quá giới hạn 8 MB.`);
        continue;
      }
      try {
        const { base64, dataUrl } = await readFileAsBase64(file);
        items.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          formatLabel: ext ? ext.toUpperCase() : 'IMG',
          mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime || `image/${ext === 'jpg' ? 'jpeg' : ext || 'jpeg'}`,
          size: file.size,
          kind: 'image',
          previewUrl: dataUrl,
          base64,
          fromCamera: options.fromCamera,
          status: 'ready',
        });
      } catch (err: any) {
        errors.push(err?.message || `Lỗi đọc ảnh "${file.name}".`);
      }
      continue;
    }

    if (!TEXT_CODE_EXTS.has(ext) && !OFFICE_PDF_EXTS.has(ext)) {
      errors.push(
        `Không hỗ trợ "${file.name}". Chỉ hỗ trợ PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, TXT, mã nguồn và ảnh.`
      );
      continue;
    }

    if (file.size > AI_MAX_DOC_BYTES) {
      errors.push(`Tài liệu "${file.name}" vượt quá giới hạn 10 MB.`);
      continue;
    }

    try {
      if (TEXT_CODE_EXTS.has(ext)) {
        const textContent = (await file.text()).slice(0, 45000);
        items.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          formatLabel: ext.toUpperCase(),
          mimeType: mime || 'text/plain',
          size: file.size,
          kind: CODE_ONLY_EXTS.has(ext) ? 'code' : 'document',
          textContent,
          status: 'ready',
        });
      } else {
        const { base64 } = await readFileAsBase64(file);
        items.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          formatLabel: ext.toUpperCase(),
          mimeType: mime || 'application/octet-stream',
          size: file.size,
          kind: 'document',
          base64,
          status: 'ready',
        });
      }
    } catch (err: any) {
      errors.push(err?.message || `Không thể đọc "${file.name}".`);
    }
  }

  return { items, errors };
}

export async function invokeTamiAi(payload: {
  tool: AiToolId;
  provider?: AiProviderPref;
  prompt?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  style?: string;
  tone?: string;
  sourceLang?: string;
  targetLang?: string;
  codeTask?: string;
  codeLanguage?: string;
  documentText?: string;
  documentName?: string;
  chatTranscript?: string;
  profileInput?: string;
  aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  imageBase64?: string;
  imageMimeType?: string;
  attachments?: AiAttachmentItem[];
}): Promise<{ ok: true; data: AiInvocationResult } | { ok: false; error: string }> {
  try {
    const serializedAttachments = (payload.attachments || [])
      .filter((a) => a.status !== 'error')
      .map((a) => ({
        id: a.id,
        name: a.name,
        mimeType: a.mimeType,
        size: a.size,
        kind: a.kind,
        ...(a.base64 ? { base64: a.base64 } : {}),
        ...(a.textContent ? { textContent: a.textContent } : {}),
      }));

    await auth.authStateReady().catch(() => {});
    const currentUser = auth.currentUser;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    let endpoint = '/api/ai';
    if (currentUser) {
      try {
        const idToken = await currentUser.getIdToken();
        if (idToken) {
          headers.Authorization = `Bearer ${idToken}`;
          Object.assign(headers, getTwoFactorAuthHeaders(currentUser.uid));
          endpoint = '/api/chat';
        }
      } catch {
        // Fallback to /api/ai
      }
    }

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...payload,
        attachments: serializedAttachments,
      }),
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg =
        data?.message ||
        data?.text ||
        data?.error ||
        'Máy chủ AI không thể phản hồi yêu cầu này.';
      const reqSuffix = data?.requestId ? ` (${data.requestId})` : '';
      return { ok: false, error: `${String(msg)}${reqSuffix}` };
    }

    return { ok: true, data: data as AiInvocationResult };
  } catch {
    return {
      ok: false,
      error: 'Không thể kết nối tới dịch vụ Tami AI. Vui lòng kiểm tra kết nối mạng.',
    };
  }
}

export function extractMessengerInsertCandidates(rawText: string): string[] {
  const cleaned = rawText.trim();
  if (!cleaned) return [];

  // Extract numbered suggestions like "1. ..." or bullet suggestions "- ..."
  const lines = cleaned.split('\n');
  const numbered: string[] = [];
  for (const line of lines) {
    const m = line.trim().match(/^(?:\d+[.)]|[-*•])\s+(.+)$/);
    if (m && m[1]) {
      const candidate = m[1].replace(/^["“]|["”]$/g, '').trim();
      if (candidate.length >= 4 && !candidate.endsWith(':')) {
        numbered.push(candidate);
      }
    }
  }

  if (numbered.length >= 2) {
    return numbered.slice(0, 4);
  }
  return [cleaned];
}
