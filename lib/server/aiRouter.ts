import { GoogleGenAI, ThinkingLevel, Type, type FunctionDeclaration } from '@google/genai';
import * as mammoth from 'mammoth';
import JSZip from 'jszip';
import crypto from 'crypto';
import { extractSpreadsheetText } from '../shared/xlsxReader.js';
import {
  createRequestId,
  extractBearerToken,
  firestoreCreateDoc,
  firestoreDeleteDoc,
  firestoreGetDoc,
  firestoreRunQuery,
  firestoreSetDoc,
  logServerError,
  logServerEvent,
  resolveFirestoreBearerToken,
  TokenAuthError,
  verifyFirebaseIdToken,
  type VerifiedFirebaseUser,
} from './firebaseServer.js';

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

export type AiProviderPreference = 'auto' | 'gemini' | 'openai';

export type AiTaskMode =
  | 'conversation'
  | 'reasoning'
  | 'coding'
  | 'file_analysis'
  | 'planning_tools'
  | 'translation'
  | 'image_generation';

export interface AiChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiAttachmentInput {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  kind?: 'image' | 'document' | 'code';
  base64?: string;
  textContent?: string;
}

export interface AiToolExecutionTrace {
  id: string;
  name: string;
  ok: boolean;
  summary: string;
  executedAtMs: number;
  durationMs: number;
  error?: string;
}

export interface AiRouterRequestBody {
  tool?: AiToolId;
  provider?: AiProviderPreference;
  prompt?: string;
  history?: AiChatTurn[];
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
  imageBase64?: string;
  imageMimeType?: string;
  aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  attachments?: AiAttachmentInput[];
  enableTools?: boolean;
}

export interface AiRouterHttpRequest {
  httpMethod: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  clientIp?: string;
}

export interface AiRouterHttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

interface ModelCapabilities {
  provider: 'gemini' | 'openai';
  model: string;
  supportsTools: boolean;
  supportsMultimodal: boolean;
  supportsThinkingLevel: boolean;
  supportsCustomTemperature: boolean;
}

const VALID_TOOLS: readonly AiToolId[] = [
  'assistant',
  'messenger',
  'image',
  'summary',
  'profile',
  'message',
  'code',
  'translate',
  'document',
];

const ALLOWED_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const TEXT_CODE_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'xml', 'yaml', 'yml', 'ini', 'env',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'java', 'go', 'rs', 'cpp', 'cc', 'c', 'h',
  'hpp', 'cs', 'php', 'rb', 'sql', 'html', 'htm', 'css', 'scss', 'sh', 'bash', 'kt', 'swift', 'dart',
]);

const OFFICE_PDF_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx']);

const MAX_PROMPT_CHARS = 32000;
const MAX_DOCUMENT_CHARS = 140000;
const MAX_ATTACHMENT_TEXT_CHARS = 45000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_DOC_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 8;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 35;

const PROVIDER_TIMEOUT_MS = 42_000;
const TOOL_TIMEOUT_MS = 8_000;
const MAX_TOOL_ROUNDS = 4;
const MAX_TRANSIENT_RETRIES = 2;

const ipWindowStore = new Map<string, number[]>();

function checkRateLimit(clientKey: string): { ok: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const timestamps = (ipWindowStore.get(clientKey) || []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    ipWindowStore.set(clientKey, timestamps);
    return { ok: false, retryAfterSec };
  }
  timestamps.push(now);
  ipWindowStore.set(clientKey, timestamps);
  if (ipWindowStore.size > 2000) {
    for (const [key, list] of ipWindowStore.entries()) {
      if (list.every((ts) => now - ts >= RATE_LIMIT_WINDOW_MS)) {
        ipWindowStore.delete(key);
      }
    }
  }
  return { ok: true };
}

function getHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] || '';
  return typeof raw === 'string' ? raw : '';
}

function resolveClientIp(req: AiRouterHttpRequest): string {
  const fwd = getHeaderValue(req.headers, 'x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  const real = getHeaderValue(req.headers, 'x-real-ip');
  if (real) return real.trim();
  return req.clientIp || 'local';
}

function jsonResponse(
  statusCode: number,
  payload: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): AiRouterHttpResponse {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutCode: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(Object.assign(new Error(timeoutCode), { status: 504 }));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function isRetryableProviderError(err: unknown): boolean {
  const anyErr = err as { status?: number; code?: string; message?: string } | null;
  const status = anyErr?.status;
  const msg = String(anyErr?.message || '');
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  if (/429|503|504|ETIMEDOUT|ECONNRESET|rate limit|temporarily unavailable/i.test(msg)) return true;
  return false;
}

async function runWithRetries<T>(
  fn: () => Promise<T>,
  maxRetries = MAX_TRANSIENT_RETRIES
): Promise<T> {
  let attempt = 0;
  let lastErr: unknown;
  while (attempt <= maxRetries) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxRetries || !isRetryableProviderError(err)) {
        throw err;
      }
      const backoffMs = 450 * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
      await new Promise((r) => setTimeout(r, backoffMs));
      attempt++;
    }
  }
  throw lastErr;
}

// =========================================================================
// Task Classification & Model Compatibility Matrix
// =========================================================================

function resolveTaskMode(
  tool: AiToolId,
  prompt: string,
  hasAttachments: boolean
): AiTaskMode {
  if (tool === 'image') return 'image_generation';
  if (tool === 'code') return 'coding';
  if (tool === 'translate') return 'translation';
  if (tool === 'document' || (hasAttachments && tool === 'summary')) return 'file_analysis';

  const normalized = prompt.toLowerCase();
  if (
    tool === 'assistant' &&
    /(lịch|nhắc nhở|nhắc việc|hẹn|schedule|reminder|đăng bài|tạo bài|tìm thành viên|tìm người|xác minh|verify|mấy giờ|hôm nay ngày|bài viết gần đây)/i.test(
      normalized
    )
  ) {
    return 'planning_tools';
  }
  if (/(phân tích sâu|so sánh|suy luận|kiến trúc|tối ưu|chiến lược|trade-?off|proof)/i.test(normalized)) {
    return 'reasoning';
  }
  return 'conversation';
}

function getModelCapabilities(provider: 'gemini' | 'openai', model: string): ModelCapabilities {
  const lower = model.toLowerCase();
  if (provider === 'openai') {
    const isReasoningSeries = lower.startsWith('o1') || lower.startsWith('o3') || lower.startsWith('o4');
    return {
      provider: 'openai',
      model,
      supportsTools: !lower.includes('image') && !lower.includes('o1-mini'),
      supportsMultimodal: !lower.startsWith('o1-mini'),
      supportsThinkingLevel: false,
      supportsCustomTemperature: !isReasoningSeries,
    };
  }

  const isGemini4 = lower.includes('gemini-4');
  const isGemini3 = lower.includes('gemini-3');
  const isGemini25 = lower.includes('gemini-2.5');
  const isImageOnly = lower.includes('image') || lower.includes('imagen');

  return {
    provider: 'gemini',
    model,
    supportsTools: !isImageOnly && (isGemini4 || isGemini3 || isGemini25 || lower.includes('gemini-2.0')),
    supportsMultimodal: true,
    supportsThinkingLevel: isGemini4 || isGemini3 || isGemini25,
    supportsCustomTemperature: !isGemini4,
  };
}

function selectGeminiModelForTask(taskMode: AiTaskMode): ModelCapabilities {
  const defaultModel = process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
  const reasoningModel = process.env.GEMINI_REASONING_MODEL?.trim() || defaultModel;
  const codeModel = process.env.GEMINI_CODE_MODEL?.trim() || reasoningModel;
  const docModel = process.env.GEMINI_DOC_MODEL?.trim() || defaultModel;

  let chosen = defaultModel;
  if (taskMode === 'coding') chosen = codeModel;
  else if (taskMode === 'reasoning') chosen = reasoningModel;
  else if (taskMode === 'file_analysis') chosen = docModel;

  const caps = getModelCapabilities('gemini', chosen);
  if (taskMode === 'planning_tools' && !caps.supportsTools) {
    return getModelCapabilities('gemini', defaultModel);
  }
  return caps;
}

function selectOpenAiModelForTask(taskMode: AiTaskMode): ModelCapabilities {
  const defaultModel = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
  const reasoningModel = process.env.OPENAI_REASONING_MODEL?.trim() || defaultModel;
  const chosen = taskMode === 'coding' || taskMode === 'reasoning' ? reasoningModel : defaultModel;
  return getModelCapabilities('openai', chosen);
}

// =========================================================================
// Attachment Processing (Documents, Office, Code & Images)
// =========================================================================

function stripDataUrlPrefix(raw: string): { base64: string; mimeType?: string } {
  const trimmed = raw.trim();
  const match = trimmed.match(/^data:([^;]+);base64,(.+)$/i);
  if (match) {
    return { mimeType: match[1].toLowerCase(), base64: match[2].trim() };
  }
  return { base64: trimmed };
}

function getFileExtension(name: string): string {
  const clean = name.trim().toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  return dotIdx >= 0 ? clean.slice(dotIdx + 1) : '';
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec) || 32));
}

function extractReadableStringsFromLegacyBinary(buffer: Buffer): string {
  const utf16Text = buffer.toString('utf16le');
  const utf16Runs = utf16Text.match(/[\p{L}\p{N}\p{P}\p{Zs}\n]{6,}/gu) || [];
  const asciiRuns = buffer.toString('utf8').match(/[\p{L}\p{N}\p{P}\p{Zs}\n]{8,}/gu) || [];

  const filtered = [...utf16Runs, ...asciiRuns]
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => {
      if (s.length < 6) return false;
      if (/^(Root Entry|WordDocument|SummaryInformation|PowerPoint Document|Current User|\d+Table)$/i.test(s)) {
        return false;
      }
      const letterRatio = (s.match(/\p{L}/gu) || []).length / Math.max(1, s.length);
      return letterRatio >= 0.4;
    });

  return Array.from(new Set(filtered)).join('\n').trim();
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  const mod: any = await import('pdf-parse');
  if (typeof mod.PDFParse === 'function') {
    const parser = new mod.PDFParse({ data: buffer });
    try {
      const res = await parser.getText();
      return String(res?.text || '').trim();
    } finally {
      await parser.destroy().catch(() => {});
    }
  }
  if (typeof mod.default === 'function') {
    const res = await mod.default(buffer);
    return String(res?.text || '').trim();
  }
  return '';
}

async function extractPptxText(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
    .sort((a, b) => {
      const numA = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
      const numB = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
      return numA - numB;
    });

  if (slideEntries.length === 0) {
    throw new Error('Không tìm thấy nội dung slide trong tệp PPTX.');
  }

  const sections: string[] = [];
  for (const slidePath of slideEntries.slice(0, 120)) {
    const slideNum = slidePath.match(/slide(\d+)\.xml/i)?.[1] || '?';
    const xml = await zip.file(slidePath)?.async('string');
    if (!xml) continue;
    const paragraphMatches = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) || [];
    const lines: string[] = [];
    for (const para of paragraphMatches) {
      const textRuns = Array.from(para.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g))
        .map((m) => decodeXmlEntities(m[1] || ''))
        .join('');
      const cleanLine = textRuns.trim();
      if (cleanLine) lines.push(cleanLine);
    }
    if (lines.length > 0) {
      sections.push(`--- Slide ${slideNum} ---\n${lines.join('\n')}`);
    }
  }

  return sections.join('\n\n').trim();
}

async function extractWorkbookText(buffer: Buffer, filename = 'workbook.xlsx'): Promise<string> {
  return extractSpreadsheetText(buffer, filename);
}

interface ProcessedAttachmentsResult {
  inlineImages: Array<{ name: string; base64: string; mimeType: string }>;
  inlinePdfs: Array<{ name: string; base64: string; mimeType: 'application/pdf' }>;
  extractedBlocks: Array<{ name: string; formatLabel: string; text: string }>;
}

async function processRequestAttachments(
  attachments: AiAttachmentInput[]
): Promise<ProcessedAttachmentsResult> {
  if (attachments.length > MAX_ATTACHMENTS) {
    throw Object.assign(
      new Error(`Chỉ hỗ trợ tối đa ${MAX_ATTACHMENTS} tệp đính kèm mỗi lượt gửi.`),
      { status: 400 }
    );
  }

  const inlineImages: ProcessedAttachmentsResult['inlineImages'] = [];
  const inlinePdfs: ProcessedAttachmentsResult['inlinePdfs'] = [];
  const extractedBlocks: ProcessedAttachmentsResult['extractedBlocks'] = [];

  for (let i = 0; i < attachments.length; i++) {
    const item = attachments[i];
    if (!item || typeof item.name !== 'string') continue;
    const safeName = item.name.replace(/[\r\n\0]/g, '').trim().slice(0, 160) || `file-${i + 1}`;
    const ext = getFileExtension(safeName);
    const rawMime = (item.mimeType || '').toLowerCase();

    if (typeof item.textContent === 'string' && item.textContent.trim() && !ALLOWED_IMAGE_MIME.has(rawMime)) {
      extractedBlocks.push({
        name: safeName,
        formatLabel: ext ? ext.toUpperCase() : 'TEXT',
        text: item.textContent.trim().slice(0, MAX_ATTACHMENT_TEXT_CHARS),
      });
      continue;
    }

    if (typeof item.base64 !== 'string' || !item.base64.trim()) {
      continue;
    }

    const stripped = stripDataUrlPrefix(item.base64);
    const mimeType = rawMime || stripped.mimeType || '';
    const byteSize = Math.floor((stripped.base64.length * 3) / 4);

    if (ALLOWED_IMAGE_MIME.has(mimeType) || ['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
      const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`;
      if (!ALLOWED_IMAGE_MIME.has(normalizedMime)) {
        throw Object.assign(new Error(`Ảnh "${safeName}" không đúng định dạng PNG, JPEG hoặc WebP.`), {
          status: 400,
        });
      }
      if (byteSize > MAX_IMAGE_BYTES) {
        throw Object.assign(new Error(`Ảnh "${safeName}" vượt quá giới hạn 8 MB.`), { status: 400 });
      }
      inlineImages.push({ name: safeName, base64: stripped.base64, mimeType: normalizedMime });
      continue;
    }

    if (!TEXT_CODE_EXTENSIONS.has(ext) && !OFFICE_PDF_EXTENSIONS.has(ext)) {
      throw Object.assign(
        new Error(
          `Định dạng tệp "${safeName}" chưa được hỗ trợ. Hỗ trợ PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, TXT, mã nguồn và ảnh.`
        ),
        { status: 400 }
      );
    }

    if (byteSize > MAX_DOC_BYTES) {
      throw Object.assign(new Error(`Tệp "${safeName}" vượt quá giới hạn 10 MB.`), { status: 400 });
    }

    const buffer = Buffer.from(stripped.base64, 'base64');

    try {
      if (TEXT_CODE_EXTENSIONS.has(ext)) {
        const text = buffer.toString('utf8').trim();
        if (text) {
          extractedBlocks.push({
            name: safeName,
            formatLabel: ext.toUpperCase(),
            text: text.slice(0, MAX_ATTACHMENT_TEXT_CHARS),
          });
        }
        continue;
      }

      if (ext === 'pdf' || mimeType === 'application/pdf') {
        const pdfText = await extractPdfText(buffer);
        if (pdfText.length >= 20) {
          extractedBlocks.push({
            name: safeName,
            formatLabel: 'PDF',
            text: pdfText.slice(0, MAX_ATTACHMENT_TEXT_CHARS),
          });
        } else {
          inlinePdfs.push({ name: safeName, base64: stripped.base64, mimeType: 'application/pdf' });
          extractedBlocks.push({
            name: safeName,
            formatLabel: 'PDF (Scan/Multimodal)',
            text: '[Tệp PDF dạng trang quét/hình ảnh đã được gửi kèm trực tiếp dạng nhị phân để mô hình đọc nội dung trực quan.]',
          });
        }
        continue;
      }

      if (ext === 'docx') {
        const docRes = await mammoth.extractRawText({ buffer });
        const text = (docRes?.value || '').trim();
        if (!text) {
          throw new Error(`Không tìm thấy văn bản đọc được trong "${safeName}".`);
        }
        extractedBlocks.push({
          name: safeName,
          formatLabel: 'DOCX',
          text: text.slice(0, MAX_ATTACHMENT_TEXT_CHARS),
        });
        continue;
      }

      if (ext === 'xlsx' || ext === 'xls') {
        const text = await extractWorkbookText(buffer, safeName);
        extractedBlocks.push({
          name: safeName,
          formatLabel: ext.toUpperCase(),
          text: text.slice(0, MAX_ATTACHMENT_TEXT_CHARS),
        });
        continue;
      }

      if (ext === 'pptx') {
        const text = await extractPptxText(buffer);
        extractedBlocks.push({
          name: safeName,
          formatLabel: 'PPTX',
          text: text.slice(0, MAX_ATTACHMENT_TEXT_CHARS),
        });
        continue;
      }

      if (ext === 'doc' || ext === 'ppt') {
        const text = extractReadableStringsFromLegacyBinary(buffer);
        if (text.length < 20) {
          throw new Error(
            `Tệp "${safeName}" ở định dạng cũ (.${ext}) được mã hóa hoặc không chứa văn bản thuần đọc được. Vui lòng chuyển sang .${ext}x hoặc .pdf.`
          );
        }
        extractedBlocks.push({
          name: safeName,
          formatLabel: `${ext.toUpperCase()} (Legacy)`,
          text: text.slice(0, MAX_ATTACHMENT_TEXT_CHARS),
        });
      }
    } catch (parseErr: any) {
      throw Object.assign(
        new Error(parseErr?.message || `Không thể đọc nội dung tệp "${safeName}".`),
        { status: 400 }
      );
    }
  }

  return { inlineImages, inlinePdfs, extractedBlocks };
}

// =========================================================================
// Tami AI Tool Registry & Real Backend Tool Execution
// =========================================================================

interface RegisteredAiTool {
  name: string;
  requiresAuth: boolean;
  timeoutMs: number;
  declaration: FunctionDeclaration;
  openAiJsonSchema: Record<string, unknown>;
}

const TAMI_TOOLS_REGISTRY: RegisteredAiTool[] = [
  {
    name: 'get_current_datetime',
    requiresAuth: false,
    timeoutMs: 2000,
    declaration: {
      name: 'get_current_datetime',
      description:
        'Lấy ngày giờ chính xác hiện tại từ máy chủ Tami Chat theo múi giờ yêu cầu (mặc định Asia/Ho_Chi_Minh).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          timezone: {
            type: Type.STRING,
            description: 'Tên múi giờ IANA, ví dụ Asia/Ho_Chi_Minh hoặc UTC.',
          },
        },
      },
    },
    openAiJsonSchema: {
      type: 'object',
      properties: {
        timezone: { type: 'string', description: 'Múi giờ IANA (vd Asia/Ho_Chi_Minh)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_schedule_reminder',
    requiresAuth: true,
    timeoutMs: TOOL_TIMEOUT_MS,
    declaration: {
      name: 'manage_schedule_reminder',
      description:
        'Tạo, xem danh sách, đánh dấu hoàn thành hoặc xóa lịch hẹn / nhắc việc thực tế trong tài khoản Tami của người dùng.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description: 'Hành động cần thực hiện: create, list, complete hoặc delete.',
            enum: ['create', 'list', 'complete', 'delete'],
          },
          title: {
            type: Type.STRING,
            description: 'Tiêu đề công việc hoặc lịch hẹn (bắt buộc khi action=create).',
          },
          dueAtIso: {
            type: Type.STRING,
            description: 'Thời gian hẹn theo chuẩn ISO-8601 (tùy chọn, ví dụ 2026-12-05T15:00:00+07:00).',
          },
          notes: {
            type: Type.STRING,
            description: 'Ghi chú bổ sung cho lịch hẹn.',
          },
          scheduleId: {
            type: Type.STRING,
            description: 'ID mục lịch cần hoàn thành hoặc xóa (bắt buộc khi action=complete|delete).',
          },
        },
        required: ['action'],
      },
    },
    openAiJsonSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'list', 'complete', 'delete'] },
        title: { type: 'string' },
        dueAtIso: { type: 'string' },
        notes: { type: 'string' },
        scheduleId: { type: 'string' },
      },
      required: ['action'],
    },
  },
  {
    name: 'search_tami_members',
    requiresAuth: true,
    timeoutMs: TOOL_TIMEOUT_MS,
    declaration: {
      name: 'search_tami_members',
      description: 'Tìm kiếm thành viên đang hoạt động trên Tami Chat theo tên hoặc @username.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: 'Từ khóa tên hoặc username cần tìm.',
          },
          limit: {
            type: Type.NUMBER,
            description: 'Số lượng kết quả tối đa (1..10).',
          },
        },
        required: ['query'],
      },
    },
    openAiJsonSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'number' },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_recent_posts',
    requiresAuth: false,
    timeoutMs: TOOL_TIMEOUT_MS,
    declaration: {
      name: 'list_recent_posts',
      description: 'Đọc danh sách các bài viết công khai gần đây trên bảng tin Tami Chat.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          limit: {
            type: Type.NUMBER,
            description: 'Số bài viết muốn lấy (1..10).',
          },
        },
      },
    },
    openAiJsonSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'create_tami_post',
    requiresAuth: true,
    timeoutMs: TOOL_TIMEOUT_MS,
    declaration: {
      name: 'create_tami_post',
      description:
        'Đăng một bài viết mới thực tế lên bảng tin Tami Chat của người dùng đang đăng nhập. CHỈ gọi khi người dùng yêu cầu rõ ràng đăng bài.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          content: {
            type: Type.STRING,
            description: 'Nội dung văn bản của bài viết (1..5000 ký tự).',
          },
          privacy: {
            type: Type.STRING,
            description: 'Quyền riêng tư: public, followers hoặc private.',
            enum: ['public', 'followers', 'private'],
          },
        },
        required: ['content'],
      },
    },
    openAiJsonSchema: {
      type: 'object',
      properties: {
        content: { type: 'string' },
        privacy: { type: 'string', enum: ['public', 'followers', 'private'] },
      },
      required: ['content'],
    },
  },
  {
    name: 'get_verification_status',
    requiresAuth: true,
    timeoutMs: TOOL_TIMEOUT_MS,
    declaration: {
      name: 'get_verification_status',
      description:
        'Kiểm tra trạng thái xác minh tài khoản cá nhân / doanh nghiệp hiện tại của người dùng trên máy chủ.',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    },
    openAiJsonSchema: {
      type: 'object',
      properties: {},
    },
  },
];

interface CallerAuthContext {
  user: VerifiedFirebaseUser | null;
  idToken: string | null;
}

async function executeRegisteredTool(
  toolName: string,
  args: Record<string, any>,
  authCtx: CallerAuthContext,
  requestId: string
): Promise<{ ok: boolean; result: Record<string, unknown>; summary: string }> {
  const registered = TAMI_TOOLS_REGISTRY.find((t) => t.name === toolName);
  if (!registered) {
    return {
      ok: false,
      result: { error: `UNKNOWN_TOOL: ${toolName}` },
      summary: `Công cụ "${toolName}" không tồn tại.`,
    };
  }

  if (registered.requiresAuth && (!authCtx.user || !authCtx.idToken)) {
    return {
      ok: false,
      result: {
        error: 'AUTH_REQUIRED',
        message: 'Người dùng cần đăng nhập tài khoản Tami Chat để thực hiện công cụ này.',
      },
      summary: `${toolName}: Yêu cầu đăng nhập tài khoản.`,
    };
  }

  const runToolBody = async (): Promise<{ ok: boolean; result: Record<string, unknown>; summary: string }> => {
    const dbToken = await resolveFirestoreBearerToken(authCtx.idToken || undefined);

    switch (toolName) {
      case 'get_current_datetime': {
        const tzRaw = typeof args.timezone === 'string' && args.timezone.trim() ? args.timezone.trim() : 'Asia/Ho_Chi_Minh';
        let formatted = '';
        try {
          formatted = new Intl.DateTimeFormat('vi-VN', {
            timeZone: tzRaw,
            dateStyle: 'full',
            timeStyle: 'medium',
          }).format(new Date());
        } catch {
          formatted = new Date().toISOString();
        }
        return {
          ok: true,
          result: {
            isoUtc: new Date().toISOString(),
            timezone: tzRaw,
            formatted,
            epochMs: Date.now(),
          },
          summary: `Thời gian máy chủ (${tzRaw}): ${formatted}`,
        };
      }

      case 'manage_schedule_reminder': {
        const uid = authCtx.user!.uid;
        const action = String(args.action || 'list');

        if (action === 'create') {
          const title = typeof args.title === 'string' ? args.title.trim().slice(0, 200) : '';
          if (!title) {
            return {
              ok: false,
              result: { error: 'MISSING_SCHEDULE_TITLE', message: 'Thiếu tiêu đề lịch hẹn.' },
              summary: 'Tạo lịch hẹn thất bại vì thiếu tiêu đề.',
            };
          }
          const dueAtIso =
            typeof args.dueAtIso === 'string' && args.dueAtIso.trim()
              ? args.dueAtIso.trim().slice(0, 64)
              : null;
          const notes =
            typeof args.notes === 'string' && args.notes.trim() ? args.notes.trim().slice(0, 600) : '';
          const scheduleId = `sch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
          const createdAtMs = Date.now();

          await firestoreCreateDoc(
            `users/${encodeURIComponent(uid)}/ai_schedules`,
            {
              uid,
              title,
              dueAtIso,
              notes,
              status: 'pending',
              createdAtMs,
              updatedAtMs: createdAtMs,
            },
            dbToken,
            scheduleId
          );

          return {
            ok: true,
            result: { scheduleId, title, dueAtIso, notes, status: 'pending', createdAtMs },
            summary: `Đã lưu lịch "${title}" (${scheduleId}).`,
          };
        }

        if (action === 'list') {
          const rows = await firestoreRunQuery(
            {
              from: [{ collectionId: 'ai_schedules' }],
              orderBy: [{ field: { fieldPath: 'createdAtMs' }, direction: 'DESCENDING' }],
              limit: 15,
            },
            dbToken,
            `users/${encodeURIComponent(uid)}`
          );
          const items = rows.map((r) => ({
            id: r.id,
            title: r.data.title || '',
            dueAtIso: r.data.dueAtIso || null,
            notes: r.data.notes || '',
            status: r.data.status || 'pending',
            createdAtMs: r.data.createdAtMs || 0,
          }));
          return {
            ok: true,
            result: { count: items.length, items },
            summary: `Đã tải ${items.length} lịch hẹn từ Firestore.`,
          };
        }

        if (action === 'complete') {
          const scheduleId = typeof args.scheduleId === 'string' ? args.scheduleId.trim() : '';
          if (!scheduleId || scheduleId.includes('/')) {
            return {
              ok: false,
              result: { error: 'INVALID_SCHEDULE_ID' },
              summary: 'Mã lịch không hợp lệ.',
            };
          }
          await firestoreSetDoc(
            `users/${encodeURIComponent(uid)}/ai_schedules/${encodeURIComponent(scheduleId)}`,
            { status: 'completed', updatedAtMs: Date.now() },
            dbToken,
            ['status', 'updatedAtMs']
          );
          return {
            ok: true,
            result: { scheduleId, status: 'completed' },
            summary: `Đã hoàn thành lịch ${scheduleId}.`,
          };
        }

        if (action === 'delete') {
          const scheduleId = typeof args.scheduleId === 'string' ? args.scheduleId.trim() : '';
          if (!scheduleId || scheduleId.includes('/')) {
            return {
              ok: false,
              result: { error: 'INVALID_SCHEDULE_ID' },
              summary: 'Mã lịch không hợp lệ.',
            };
          }
          await firestoreDeleteDoc(
            `users/${encodeURIComponent(uid)}/ai_schedules/${encodeURIComponent(scheduleId)}`,
            dbToken
          );
          return {
            ok: true,
            result: { scheduleId, deleted: true },
            summary: `Đã xóa lịch ${scheduleId}.`,
          };
        }

        return {
          ok: false,
          result: { error: `UNSUPPORTED_ACTION: ${action}` },
          summary: `Hành động lịch không hỗ trợ: ${action}`,
        };
      }

      case 'search_tami_members': {
        const keyword = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
        const cap = Math.min(10, Math.max(1, Number(args.limit) || 6));
        const rows = await firestoreRunQuery(
          {
            from: [{ collectionId: 'public_profiles' }],
            limit: 60,
          },
          dbToken
        );
        const matched = rows
          .filter((r) => {
            if (!keyword) return true;
            const n = String(r.data.searchName || r.data.name || '').toLowerCase();
            const u = String(r.data.searchUsername || r.data.username || '').toLowerCase();
            return n.includes(keyword) || u.includes(keyword);
          })
          .slice(0, cap)
          .map((r) => ({
            uid: r.id,
            name: r.data.name || 'Thành viên Tami',
            username: r.data.username || 'member',
            verificationStatus: r.data.verificationStatus || 'unverified',
            verificationType: r.data.verificationType || null,
          }));

        return {
          ok: true,
          result: { count: matched.length, members: matched },
          summary: `Tìm thấy ${matched.length} thành viên Tami khớp "${keyword}".`,
        };
      }

      case 'list_recent_posts': {
        const cap = Math.min(10, Math.max(1, Number(args.limit) || 5));
        const rows = await firestoreRunQuery(
          {
            from: [{ collectionId: 'posts' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'privacy' },
                op: 'EQUAL',
                value: { stringValue: 'public' },
              },
            },
            limit: 25,
          },
          dbToken
        );
        const sorted = rows
          .sort((a, b) => Number(b.data.createdAtMs || 0) - Number(a.data.createdAtMs || 0))
          .slice(0, cap)
          .map((r) => ({
            postId: r.id,
            authorName: r.data.authorName || 'Thành viên Tami',
            authorUsername: r.data.authorUsername || 'member',
            content: String(r.data.content || '').slice(0, 280),
            likesCount: Number(r.data.likesCount || 0),
            createdAtMs: Number(r.data.createdAtMs || 0),
          }));

        return {
          ok: true,
          result: { count: sorted.length, posts: sorted },
          summary: `Đã đọc ${sorted.length} bài viết công khai gần nhất.`,
        };
      }

      case 'create_tami_post': {
        const uid = authCtx.user!.uid;
        const content = typeof args.content === 'string' ? args.content.trim().slice(0, 5000) : '';
        if (!content) {
          return {
            ok: false,
            result: { error: 'EMPTY_POST_CONTENT', message: 'Nội dung bài viết không được để trống.' },
            summary: 'Đăng bài thất bại vì nội dung trống.',
          };
        }
        const privacy =
          args.privacy === 'followers' || args.privacy === 'private' ? args.privacy : 'public';

        const profileSnap = await firestoreGetDoc(`users/${encodeURIComponent(uid)}`, dbToken);
        const authorName =
          String(profileSnap.data?.name || authCtx.user?.name || 'Thành viên Tami Chat').slice(0, 100);
        const authorUsername = String(profileSnap.data?.username || uid.slice(0, 10)).slice(0, 60);
        const authorAvatar = profileSnap.data?.avatarUrl || null;
        const nowMs = Date.now();

        const created = await firestoreCreateDoc(
          'posts',
          {
            authorId: uid,
            authorName,
            authorUsername,
            authorAvatar,
            communityId: null,
            communityName: null,
            privacy,
            content,
            imageUrl: null,
            media: [],
            likesCount: 0,
            commentsCount: 0,
            sharesCount: 0,
            viewsCount: 0,
            isFeatured: false,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          },
          dbToken
        );

        return {
          ok: true,
          result: { postId: created.id, privacy, createdAtMs: nowMs },
          summary: `Đã đăng bài viết thực tế (ID: ${created.id}, quyền: ${privacy}).`,
        };
      }

      case 'get_verification_status': {
        const uid = authCtx.user!.uid;
        const profileSnap = await firestoreGetDoc(`users/${encodeURIComponent(uid)}`, dbToken);
        const reqRows = await firestoreRunQuery(
          {
            from: [{ collectionId: 'verification_requests' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'uid' },
                op: 'EQUAL',
                value: { stringValue: uid },
              },
            },
            limit: 10,
          },
          dbToken
        ).catch(() => []);

        const latestReq = reqRows
          .sort((a, b) => Number(b.data.updatedAtMs || 0) - Number(a.data.updatedAtMs || 0))[0];

        return {
          ok: true,
          result: {
            uid,
            verificationStatus: profileSnap.data?.verificationStatus || 'unverified',
            verificationType: profileSnap.data?.verificationType || null,
            verifiedAtMs: profileSnap.data?.verifiedAtMs || null,
            businessLegalName: profileSnap.data?.businessLegalName || null,
            latestRequest: latestReq
              ? {
                  requestId: latestReq.id,
                  status: latestReq.data.status,
                  type: latestReq.data.verificationType,
                  updatedAtMs: latestReq.data.updatedAtMs,
                }
              : null,
          },
          summary: `Trạng thái xác minh hiện tại: ${profileSnap.data?.verificationStatus || 'unverified'}.`,
        };
      }

      default:
        return {
          ok: false,
          result: { error: `UNHANDLED_TOOL_${toolName}` },
          summary: `Không thể xử lý công cụ ${toolName}.`,
        };
    }
  };

  try {
    return await withTimeout(runToolBody(), registered.timeoutMs, `TOOL_TIMEOUT_${toolName}`);
  } catch (err: any) {
    logServerError('ai_tool_execution_error', err, { requestId, toolName });
    return {
      ok: false,
      result: {
        error: err?.message || `TOOL_FAILED_${toolName}`,
      },
      summary: `Lỗi thực thi ${toolName}: ${err?.message || 'Thất bại'}`,
    };
  }
}

// =========================================================================
// System Instructions & Prompts
// =========================================================================

function buildSystemInstruction(tool: AiToolId, taskMode: AiTaskMode): string {
  const honestyRule =
    'QUY TẮC TRUNG THỰC BẮT BUỘC: Không bao giờ tuyên bố đã tạo lịch, đăng bài hoặc hoàn thành thao tác hệ thống nếu bạn không trực tiếp nhận được kết quả `ok: true` từ công cụ. Nếu công cụ báo lỗi hoặc yêu cầu đăng nhập, hãy thông báo rõ nguyên nhân cho người dùng.';

  switch (tool) {
    case 'summary':
      return `Bạn là Tami AI Summary trong hệ sinh thái Tami Intelligence 5.0. Bạn tóm tắt văn bản dài, nhiều tài liệu và hình ảnh/ảnh chụp màn hình cùng lúc. Luôn phân biệt rõ nguồn từng tài liệu/ảnh nếu có nhiều tệp, trích xuất ý chính, nội dung cốt lõi, số liệu nổi bật và kết luận ngắn gọn, dễ đọc. ${honestyRule}`;
    case 'profile':
      return `Bạn là Tami AI Profile trong hệ sinh thái Tami Intelligence 5.0. Bạn phân tích thông tin hồ sơ người dùng, đề xuất tiểu sử (bio) thu hút, điểm nổi bật cá nhân, thế mạnh và gợi ý định vị thương hiệu cá nhân chuyên nghiệp. ${honestyRule}`;
    case 'messenger':
    case 'message':
      return `Bạn là Tami AI Messenger — trợ lý nhắn tin hợp nhất của Tami Chat & Tami Intelligence 5.0. Bạn hỗ trợ soạn tin nhắn, sửa chính tả & ngữ pháp, viết lại câu chữ đúng sắc thái, tóm tắt đoạn hội thoại và gợi ý câu trả lời tự nhiên. Khi gợi ý trả lời hoặc viết lại, hãy trình bày rõ từng phương án để người dùng dễ chọn và dán vào khung chat. ${honestyRule}`;
    case 'code':
      return `Bạn là Tami AI Code trong hệ sinh thái Tami Intelligence 5.0 — kỹ sư phần mềm cao cấp. Bạn phân tích mã nguồn, log lỗi hoặc ảnh chụp màn hình lỗi. Luôn trả lời có cấu trúc rõ ràng: (1) Nguyên nhân gốc rễ, (2) Các bước sửa lỗi cụ thể, (3) Mã nguồn hoàn chỉnh/đã sửa đặt trong fenced code block kèm tên ngôn ngữ (vd \`\`\`tsx, \`\`\`python, \`\`\`sql). ${honestyRule}`;
    case 'translate':
      return `Bạn là Tami AI Translate trong hệ sinh thái Tami Intelligence 5.0. Bạn dịch chuẩn xác tự nhiên văn bản dài, nội dung trích xuất từ tài liệu và chữ trong hình ảnh sang bất kỳ ngôn ngữ đích nào được yêu cầu. Giữ nguyên bố cục, tiêu đề, danh sách và bảng biểu ở mức tối đa. Chỉ trả về bản dịch sạch sẽ, rõ ràng. ${honestyRule}`;
    case 'document':
      return `Bạn là Tami AI Document trong hệ sinh thái Tami Intelligence 5.0. Bạn đọc và xử lý đồng thời nhiều tệp PDF, Word, PowerPoint, Excel, văn bản và ảnh tài liệu. QUY TẮC BẮT BUỘC: luôn ghi rõ thông tin đến từ tên tệp nào, không bao giờ trộn lẫn dữ liệu giữa các tài liệu khác nhau, phân tích bảng biểu/slide chính xác và nêu rõ nếu thông tin không tồn tại trong tài liệu. ${honestyRule}`;
    case 'image':
      return 'Bạn là Tami AI Image trong hệ sinh thái Tami Intelligence 5.0.';
    case 'assistant':
    default:
      return `Bạn là Tami Intelligence 5.0 (Chế độ tác vụ: ${taskMode}) — trợ lý AI đa năng của Tami Chat™ có khả năng sử dụng công cụ hệ thống thực tế (giờ máy chủ, quản lý lịch hẹn Firestore, tìm thành viên, đọc/đăng bài viết, kiểm tra trạng thái xác minh tài khoản). ${honestyRule}`;
  }
}

function buildUserTaskPrompt(
  body: AiRouterRequestBody,
  tool: AiToolId,
  processed: ProcessedAttachmentsResult
): string {
  const prompt = (body.prompt || '').trim();
  const docContextBlocks: string[] = [];

  if (body.documentText?.trim()) {
    const label = body.documentName?.trim() || 'Tài liệu dán trực tiếp';
    docContextBlocks.push(
      `=== NGUỒN VĂN BẢN: ${label} ===\n${body.documentText.trim()}\n=== HẾT NGUỒN ===`
    );
  }

  processed.extractedBlocks.forEach((blk, idx) => {
    docContextBlocks.push(
      `=== NGUỒN TÀI LIỆU #${idx + 1}: ${blk.name} (${blk.formatLabel}) ===\n${blk.text}\n=== HẾT NGUỒN #${idx + 1} ===`
    );
  });

  if (processed.inlineImages.length > 0) {
    const imgNames = processed.inlineImages.map((img, i) => `#${i + 1}: ${img.name}`).join(', ');
    docContextBlocks.push(`[Danh sách ảnh đính kèm (${processed.inlineImages.length} ảnh): ${imgNames}]`);
  }

  const combinedSources = docContextBlocks.join('\n\n');

  switch (tool) {
    case 'summary': {
      const modeInstruction =
        body.style === 'brief'
          ? 'CHẾ ĐỘ TÓM TẮT NGẮN GỌN: Trình bày thật cô đọng gồm (1) Ý cốt lõi (2-4 gạch đầu dòng) và (2) Kết luận 1-2 câu.'
          : 'CHẾ ĐỘ TÓM TẮT CHI TIẾT: Trình bày đầy đủ gồm (1) Tổng quan nội dung, (2) Các điểm chính có dẫn nguồn rõ ràng nếu có nhiều tệp/ảnh, (3) Số liệu / chi tiết đáng chú ý, (4) Kết luận & hành động tiếp theo.';
      return `${modeInstruction}\n\n${combinedSources ? `Nguồn tài liệu & hình ảnh đính kèm:\n${combinedSources}\n\n` : ''}${prompt ? `Nội dung / Ghi chú thêm:\n${prompt}` : 'Hãy tóm tắt toàn bộ các nguồn tài liệu và hình ảnh đính kèm ở trên.'}`;
    }
    case 'profile': {
      const info = (body.profileInput || prompt).trim();
      const goal = body.style ? `Mục tiêu / phong cách mong muốn: ${body.style}\n` : '';
      return `Hãy phân tích hồ sơ sau và đề xuất:\n1. Đánh giá tổng quan & điểm mạnh nổi bật\n2. 2 gợi ý Bio ngắn gọn (dưới 180 ký tự) sẵn sàng dùng ngay trên Tami Chat\n3. Gợi ý cải thiện hồ sơ để thu hút kết nối\n${goal}\nThông tin hồ sơ:\n${info}${combinedSources ? `\n\nTài liệu đính kèm:\n${combinedSources}` : ''}`;
    }
    case 'messenger':
    case 'message': {
      const toneMap: Record<string, string> = {
        friendly: 'Thân thiện, gần gũi',
        professional: 'Chuyên nghiệp, lịch sự',
        concise: 'Ngắn gọn, đi thẳng vào vấn đề',
        humorous: 'Hài hước, duyên dáng',
      };
      const toneLabel = toneMap[body.tone || 'friendly'] || toneMap.friendly;
      const mode = body.style || 'compose';
      const transcript = (body.chatTranscript || '').trim();

      let modeLabel = 'Soạn tin nhắn mới theo yêu cầu sau';
      if (mode === 'grammar') {
        modeLabel =
          'Kiểm tra và sửa toàn bộ lỗi chính tả, dấu câu, ngữ pháp tiếng Việt/Anh nhưng vẫn giữ nguyên ý nghĩa và văn phong tự nhiên của người viết. Trả về phiên bản đã sửa hoàn chỉnh ở phần đầu.';
      } else if (mode === 'rewrite') {
        modeLabel = 'Viết lại tin nhắn sau cho tự nhiên, rõ ràng và phù hợp sắc thái đã chọn. Đưa ra 1 bản viết lại tốt nhất và 1 phương án thay thế ngắn gọn.';
      } else if (mode === 'summarize_chat') {
        modeLabel = 'Tóm tắt mạch cuộc trò chuyện bên dưới gồm: Chủ đề chính, các ý đã thống nhất và việc cần phản hồi tiếp theo.';
      } else if (mode === 'reply') {
        modeLabel = 'Dựa trên ngữ cảnh cuộc trò chuyện / tin nhắn đối phương, đề xuất 3 phương án trả lời ngắn gọn, tự nhiên đánh số 1, 2, 3 để người dùng chọn gửi ngay.';
      }

      return `Nhiệm vụ: ${modeLabel}\nSắc thái: ${toneLabel}\n${transcript ? `\nNgữ cảnh cuộc trò chuyện gần đây:\n"""\n${transcript}\n"""\n` : ''}${combinedSources ? `\nTệp/Ảnh đính kèm:\n${combinedSources}\n` : ''}\nYêu cầu / Nội dung tin nhắn:\n${prompt || 'Thực hiện theo ngữ cảnh cuộc trò chuyện trên.'}`;
    }
    case 'code': {
      const taskLabel =
        body.codeTask === 'debug'
          ? 'Phân tích lỗi từ mã nguồn, log hoặc ảnh chụp màn hình lỗi -> chỉ rõ nguyên nhân gốc rễ -> liệt kê bước sửa -> cung cấp đầy đủ code đã sửa trong fenced code block.'
          : body.codeTask === 'explain'
            ? 'Giải thích chi tiết kiến trúc/luồng chạy, chỉ ra điểm nghẽn và đề xuất bản code tối ưu trong fenced code block.'
            : 'Viết mã nguồn hoàn chỉnh, chuẩn TypeScript/ngôn ngữ được chọn, có xử lý lỗi và bảo mật an toàn.';
      const lang = body.codeLanguage ? `Ngôn ngữ / Stack ưu tiên: ${body.codeLanguage}\n` : '';
      return `Yêu cầu AI Code: ${taskLabel}\n${lang}${combinedSources ? `\nTệp mã nguồn / tài liệu đính kèm:\n${combinedSources}\n` : ''}\nMô tả / Mã nguồn / Lỗi:\n${prompt || 'Hãy phân tích toàn bộ tệp mã nguồn và ảnh chụp lỗi đính kèm.'}`;
    }
    case 'translate': {
      const src = body.sourceLang || 'Tự nhận diện';
      const dst = body.targetLang || 'Tiếng Anh';
      return `Nhiệm vụ dịch thuật:\n- Ngôn ngữ nguồn: ${src}\n- Ngôn ngữ đích: ${dst}\n- Yêu cầu: Dịch toàn bộ văn bản nhập vào, tài liệu đính kèm và chữ bên trong hình ảnh (nếu có) sang "${dst}". Giữ nguyên cấu trúc đoạn, tiêu đề, gạch đầu dòng và bảng biểu.\n\n${combinedSources ? `Tài liệu / Ảnh cần dịch:\n${combinedSources}\n\n` : ''}${prompt ? `Văn bản cần dịch:\n${prompt}` : ''}`;
    }
    case 'document': {
      let actionHint = '';
      if (body.style === 'compare') {
        actionHint = 'SO SÁNH ĐA TÀI LIỆU: Đối chiếu điểm giống nhau, khác biệt, số liệu và kết luận giữa từng tệp theo tên tệp rõ ràng.';
      } else if (body.style === 'tables') {
        actionHint = 'PHÂN TÍCH BẢNG BIỂU & SLIDE: Trích xuất các bảng số liệu, chỉ số KPI, nội dung từng slide/sheet và nhận xét.';
      } else if (body.style === 'summary_each') {
        actionHint = 'TÓM TẮT TỪNG TÀI LIỆU: Tóm tắt tách biệt từng tệp theo tên tệp, sau đó tổng hợp điểm chung.';
      }
      const question =
        prompt ||
        actionHint ||
        'Hãy phân tích cấu trúc, tóm tắt từng tài liệu theo tên tệp rõ ràng và rút trích thông tin quan trọng nhất.';
      return `${actionHint ? `${actionHint}\n\n` : ''}${combinedSources ? `Danh sách nguồn tài liệu:\n${combinedSources}\n\n` : ''}Câu hỏi / Yêu cầu xử lý:\n${question}`;
    }
    case 'assistant':
    default:
      return `${combinedSources ? `Tài liệu & ảnh đính kèm:\n${combinedSources}\n\n` : ''}${prompt}`;
  }
}

function normalizeTextFromGeminiResponse(res: any): string {
  if (typeof res?.text === 'string' && res.text.trim()) {
    return res.text.trim();
  }
  const parts = res?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const joined = parts
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
    if (joined) return joined;
  }
  return '';
}

// =========================================================================
// Multi-Turn Gemini & OpenAI Tool-Calling Executors
// =========================================================================

async function runGeminiTextWithTools(params: {
  tool: AiToolId;
  taskMode: AiTaskMode;
  body: AiRouterRequestBody;
  processed: ProcessedAttachmentsResult;
  authCtx: CallerAuthContext;
  requestId: string;
}): Promise<{
  text: string;
  provider: 'gemini';
  model: string;
  taskMode: AiTaskMode;
  toolExecutions: AiToolExecutionTrace[];
}> {
  const { tool, taskMode, body, processed, authCtx, requestId } = params;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw Object.assign(new Error('GEMINI_NOT_CONFIGURED'), { status: 503 });
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const modelCaps = selectGeminiModelForTask(taskMode);
  const systemInstruction = buildSystemInstruction(tool, taskMode);
  const taskPrompt = buildUserTaskPrompt(body, tool, processed);
  const enableTools =
    body.enableTools !== false &&
    modelCaps.supportsTools &&
    (tool === 'assistant' || taskMode === 'planning_tools');

  const history = Array.isArray(body.history)
    ? body.history
        .filter(
          (h): h is AiChatTurn =>
            Boolean(h) &&
            (h.role === 'user' || h.role === 'assistant') &&
            typeof h.text === 'string' &&
            h.text.trim().length > 0
        )
        .slice(-16)
    : [];

  const contents: any[] = history.map((h) => ({
    role: h.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: h.text.slice(0, MAX_PROMPT_CHARS) }],
  }));

  const currentParts: any[] = [];
  for (const img of processed.inlineImages) {
    currentParts.push({ inlineData: { data: img.base64, mimeType: img.mimeType } });
  }
  for (const pdf of processed.inlinePdfs) {
    currentParts.push({ inlineData: { data: pdf.base64, mimeType: pdf.mimeType } });
  }
  currentParts.push({ text: taskPrompt });
  contents.push({ role: 'user', parts: currentParts });

  const config: Record<string, any> = {
    systemInstruction,
  };

  if (modelCaps.supportsThinkingLevel) {
    config.thinkingConfig = {
      thinkingLevel:
        taskMode === 'reasoning' || taskMode === 'coding' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
    };
  }

  if (enableTools) {
    config.tools = [{ functionDeclarations: TAMI_TOOLS_REGISTRY.map((t) => t.declaration) }];
  }

  const toolExecutions: AiToolExecutionTrace[] = [];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response: any = await runWithRetries(() =>
      withTimeout(
        ai.models.generateContent({
          model: modelCaps.model,
          contents,
          config,
        }),
        PROVIDER_TIMEOUT_MS,
        'GEMINI_TIMEOUT'
      )
    );

    const functionCalls = Array.isArray(response?.functionCalls) ? response.functionCalls : [];
    const modelContent = response?.candidates?.[0]?.content;

    if (!enableTools || functionCalls.length === 0) {
      const text = normalizeTextFromGeminiResponse(response);
      if (!text) {
        throw Object.assign(new Error('EMPTY_AI_RESPONSE'), { status: 502 });
      }
      return {
        text,
        provider: 'gemini',
        model: modelCaps.model,
        taskMode,
        toolExecutions,
      };
    }

    if (modelContent) {
      contents.push(modelContent);
    }

    const responseParts: any[] = [];
    for (const fc of functionCalls) {
      const fnName = String(fc?.name || '');
      const fnId = String(fc?.id || `fc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const fnArgs = fc?.args && typeof fc.args === 'object' ? fc.args : {};
      const started = Date.now();

      const executed = await executeRegisteredTool(fnName, fnArgs, authCtx, requestId);
      toolExecutions.push({
        id: fnId,
        name: fnName,
        ok: executed.ok,
        summary: executed.summary,
        executedAtMs: Date.now(),
        durationMs: Date.now() - started,
        ...(!executed.ok ? { error: String(executed.result.error || 'FAILED') } : {}),
      });

      responseParts.push({
        functionResponse: {
          id: fnId,
          name: fnName,
          response: executed.ok
            ? { output: executed.result }
            : { error: executed.result },
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  throw Object.assign(new Error('AI_TOOL_LOOP_EXCEEDED'), { status: 502 });
}

async function runOpenAiTextWithTools(params: {
  tool: AiToolId;
  taskMode: AiTaskMode;
  body: AiRouterRequestBody;
  processed: ProcessedAttachmentsResult;
  authCtx: CallerAuthContext;
  requestId: string;
}): Promise<{
  text: string;
  provider: 'openai';
  model: string;
  taskMode: AiTaskMode;
  toolExecutions: AiToolExecutionTrace[];
}> {
  const { tool, taskMode, body, processed, authCtx, requestId } = params;
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw Object.assign(new Error('OPENAI_NOT_CONFIGURED'), { status: 503 });
  }

  if (processed.inlinePdfs.length > 0 && processed.extractedBlocks.length === 0) {
    throw Object.assign(
      new Error('Tệp PDF dạng quét hình ảnh cần nhà cung cấp Gemini hoặc Tự động để đọc trực tiếp.'),
      { status: 400 }
    );
  }

  const baseUrl = (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const modelCaps = selectOpenAiModelForTask(taskMode);
  const systemInstruction = buildSystemInstruction(tool, taskMode);
  const taskPrompt = buildUserTaskPrompt(body, tool, processed);
  const enableTools =
    body.enableTools !== false &&
    modelCaps.supportsTools &&
    (tool === 'assistant' || taskMode === 'planning_tools');

  const history = Array.isArray(body.history)
    ? body.history
        .filter(
          (h): h is AiChatTurn =>
            Boolean(h) &&
            (h.role === 'user' || h.role === 'assistant') &&
            typeof h.text === 'string' &&
            h.text.trim().length > 0
        )
        .slice(-16)
    : [];

  const userContent: any =
    processed.inlineImages.length > 0
      ? [
          { type: 'text', text: taskPrompt },
          ...processed.inlineImages.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
          })),
        ]
      : taskPrompt;

  const messages: any[] = [
    { role: 'system', content: systemInstruction },
    ...history.map((h) => ({
      role: h.role,
      content: h.text.slice(0, MAX_PROMPT_CHARS),
    })),
    { role: 'user', content: userContent },
  ];

  const openAiTools = enableTools
    ? TAMI_TOOLS_REGISTRY.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.declaration.description,
          parameters: t.openAiJsonSchema,
        },
      }))
    : undefined;

  const toolExecutions: AiToolExecutionTrace[] = [];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const reqPayload: Record<string, unknown> = {
      model: modelCaps.model,
      messages,
      ...(modelCaps.supportsCustomTemperature
        ? { temperature: tool === 'code' || tool === 'translate' || tool === 'document' ? 0.25 : 0.65 }
        : {}),
      ...(openAiTools ? { tools: openAiTools, tool_choice: 'auto' } : {}),
    };

    const data: any = await runWithRetries(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
      try {
        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(reqPayload),
          signal: controller.signal,
        });
        const json: any = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw Object.assign(new Error(json?.error?.message || `OPENAI_HTTP_${resp.status}`), {
            status: resp.status >= 400 && resp.status < 600 ? resp.status : 502,
          });
        }
        return json;
      } finally {
        clearTimeout(timer);
      }
    });

    const msg = data?.choices?.[0]?.message;
    const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

    if (!enableTools || toolCalls.length === 0) {
      const text = String(msg?.content || '').trim();
      if (!text) {
        throw Object.assign(new Error('EMPTY_AI_RESPONSE'), { status: 502 });
      }
      return {
        text,
        provider: 'openai',
        model: modelCaps.model,
        taskMode,
        toolExecutions,
      };
    }

    messages.push(msg);

    for (const tc of toolCalls) {
      const fnName = String(tc?.function?.name || '');
      const fnId = String(tc?.id || `tc_${Date.now()}`);
      let parsedArgs: Record<string, any> = {};
      try {
        parsedArgs = JSON.parse(String(tc?.function?.arguments || '{}'));
      } catch {
        parsedArgs = {};
      }
      const started = Date.now();
      const executed = await executeRegisteredTool(fnName, parsedArgs, authCtx, requestId);
      toolExecutions.push({
        id: fnId,
        name: fnName,
        ok: executed.ok,
        summary: executed.summary,
        executedAtMs: Date.now(),
        durationMs: Date.now() - started,
        ...(!executed.ok ? { error: String(executed.result.error || 'FAILED') } : {}),
      });

      messages.push({
        role: 'tool',
        tool_call_id: fnId,
        content: JSON.stringify(executed.result),
      });
    }
  }

  throw Object.assign(new Error('AI_TOOL_LOOP_EXCEEDED'), { status: 502 });
}

function mapOpenAiImageSize(aspectRatio?: string): '1024x1024' | '1536x1024' | '1024x1536' {
  if (aspectRatio === '16:9' || aspectRatio === '4:3') return '1536x1024';
  if (aspectRatio === '9:16' || aspectRatio === '3:4') return '1024x1536';
  return '1024x1024';
}

async function runImageGenerationOrEdit(
  providerPref: AiProviderPreference,
  prompt: string,
  aspectRatio: string,
  imageData?: { base64: string; mimeType: string }
): Promise<{
  text: string;
  imageUrl: string;
  provider: 'gemini' | 'openai';
  model: string;
  taskMode: AiTaskMode;
  toolExecutions: AiToolExecutionTrace[];
}> {
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const geminiImageModel = process.env.GEMINI_IMAGE_MODEL?.trim();

  const tryOpenAi = async () => {
    if (!openAiKey) {
      throw Object.assign(new Error('OPENAI_NOT_CONFIGURED'), { status: 503 });
    }
    const baseUrl = (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = process.env.OPENAI_IMAGE_MODEL?.trim() || 'gpt-image-1';
    const size = mapOpenAiImageSize(aspectRatio);

    const data: any = await runWithRetries(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
      try {
        let resp: Response;
        if (imageData) {
          const form = new FormData();
          const rawBytes = Buffer.from(imageData.base64, 'base64');
          const ext = imageData.mimeType === 'image/png' ? 'png' : imageData.mimeType === 'image/webp' ? 'webp' : 'jpg';
          const fileBlob = new Blob([rawBytes], { type: imageData.mimeType });
          form.append('model', model);
          form.append('prompt', prompt);
          form.append('size', size);
          form.append('image', fileBlob, `source.${ext}`);
          resp = await fetch(`${baseUrl}/images/edits`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${openAiKey}` },
            body: form,
            signal: controller.signal,
          });
        } else {
          resp = await fetch(`${baseUrl}/images/generations`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${openAiKey}`,
            },
            body: JSON.stringify({ model, prompt, size, n: 1 }),
            signal: controller.signal,
          });
        }
        const json: any = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw Object.assign(new Error(json?.error?.message || `OPENAI_IMAGE_HTTP_${resp.status}`), {
            status: resp.status,
          });
        }
        return json;
      } finally {
        clearTimeout(timer);
      }
    });

    const first = data?.data?.[0];
    const imageUrl = first?.b64_json
      ? `data:image/png;base64,${first.b64_json}`
      : typeof first?.url === 'string'
        ? first.url
        : '';
    if (!imageUrl) {
      throw Object.assign(new Error('EMPTY_IMAGE_RESPONSE'), { status: 502 });
    }

    return {
      text: imageData ? 'Đã chỉnh sửa hình ảnh hoàn tất.' : 'Đã tạo hình ảnh hoàn tất.',
      imageUrl,
      provider: 'openai' as const,
      model,
      taskMode: 'image_generation' as const,
      toolExecutions: [],
    };
  };

  const tryGeminiImage = async () => {
    if (!geminiKey || !geminiImageModel) {
      throw Object.assign(new Error('IMAGE_MODEL_KEY_REQUIRED'), { status: 503 });
    }
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const parts: any[] = [];
    if (imageData) {
      parts.push({
        inlineData: { data: imageData.base64, mimeType: imageData.mimeType },
      });
    }
    parts.push({ text: prompt });

    const response: any = await runWithRetries(() =>
      withTimeout(
        ai.models.generateContent({
          model: geminiImageModel,
          contents: [{ role: 'user', parts }],
          config: {
            imageConfig: { aspectRatio: aspectRatio || '1:1' },
          } as any,
        }),
        PROVIDER_TIMEOUT_MS,
        'GEMINI_IMAGE_TIMEOUT'
      )
    );

    const respParts = response?.candidates?.[0]?.content?.parts;
    if (Array.isArray(respParts)) {
      for (const p of respParts) {
        if (p?.inlineData?.data) {
          const mime = p.inlineData.mimeType || 'image/png';
          return {
            text:
              normalizeTextFromGeminiResponse(response) ||
              (imageData ? 'Đã chỉnh sửa hình ảnh hoàn tất.' : 'Đã tạo hình ảnh hoàn tất.'),
            imageUrl: `data:${mime};base64,${p.inlineData.data}`,
            provider: 'gemini' as const,
            model: geminiImageModel,
            taskMode: 'image_generation' as const,
            toolExecutions: [],
          };
        }
      }
    }
    throw Object.assign(new Error('EMPTY_IMAGE_RESPONSE'), { status: 502 });
  };

  if (providerPref === 'openai') return tryOpenAi();
  if (providerPref === 'gemini') return tryGeminiImage();

  if (geminiKey && geminiImageModel) {
    try {
      return await tryGeminiImage();
    } catch (err) {
      if (openAiKey) return await tryOpenAi();
      throw err;
    }
  }
  if (openAiKey) return tryOpenAi();

  throw Object.assign(new Error('IMAGE_MODEL_KEY_REQUIRED'), { status: 503 });
}

export async function handleAiRouterRequest(
  req: AiRouterHttpRequest
): Promise<AiRouterHttpResponse> {
  const requestId = createRequestId();

  if (req.httpMethod === 'GET') {
    return jsonResponse(200, {
      requestId,
      endpoint: '/api/chat',
      methods: ['POST'],
      registeredTools: TAMI_TOOLS_REGISTRY.map((t) => ({
        name: t.name,
        description: t.declaration.description,
        requiresAuth: t.requiresAuth,
        timeoutMs: t.timeoutMs,
      })),
    });
  }

  if (req.httpMethod !== 'POST') {
    return jsonResponse(405, {
      requestId,
      error: 'METHOD_NOT_ALLOWED',
      message: 'Chỉ hỗ trợ phương thức POST (hoặc GET xem schema công cụ).',
    });
  }

  const clientIp = resolveClientIp(req);
  const rl = checkRateLimit(clientIp);
  if (!rl.ok) {
    return jsonResponse(
      429,
      {
        requestId,
        error: 'RATE_LIMITED',
        message: `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
      },
      { 'Retry-After': String(rl.retryAfterSec || 10) }
    );
  }

  // Optional verified Firebase Auth context (required when running personal/mutating tools)
  const bearerToken = extractBearerToken(req.headers);
  let verifiedUser: VerifiedFirebaseUser | null = null;
  if (bearerToken) {
    try {
      verifiedUser = await verifyFirebaseIdToken(bearerToken);
    } catch (err) {
      if (err instanceof TokenAuthError) {
        return jsonResponse(401, {
          requestId,
          error: err.message,
          message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
        });
      }
    }
  }

  const authCtx: CallerAuthContext = {
    user: verifiedUser,
    idToken: bearerToken,
  };

  let parsedBody: AiRouterRequestBody = {};
  if (typeof req.body === 'string') {
    try {
      parsedBody = JSON.parse(req.body || '{}');
    } catch {
      return jsonResponse(400, {
        requestId,
        error: 'INVALID_JSON',
        message: 'Dữ liệu JSON không hợp lệ.',
      });
    }
  } else if (req.body && typeof req.body === 'object') {
    parsedBody = req.body as AiRouterRequestBody;
  }

  const tool: AiToolId = VALID_TOOLS.includes(parsedBody.tool as AiToolId)
    ? (parsedBody.tool as AiToolId)
    : 'assistant';

  const providerPref: AiProviderPreference =
    parsedBody.provider === 'gemini' || parsedBody.provider === 'openai'
      ? parsedBody.provider
      : 'auto';

  const promptText = typeof parsedBody.prompt === 'string' ? parsedBody.prompt.trim() : '';
  const docText = typeof parsedBody.documentText === 'string' ? parsedBody.documentText.trim() : '';
  const profileText = typeof parsedBody.profileInput === 'string' ? parsedBody.profileInput.trim() : '';
  const transcriptText = typeof parsedBody.chatTranscript === 'string' ? parsedBody.chatTranscript.trim() : '';
  const rawAttachments = Array.isArray(parsedBody.attachments) ? parsedBody.attachments : [];

  if (
    !promptText &&
    !docText &&
    !profileText &&
    !transcriptText &&
    rawAttachments.length === 0 &&
    !parsedBody.imageBase64
  ) {
    return jsonResponse(400, {
      requestId,
      error: 'INVALID_PROMPT',
      message: 'Vui lòng nhập nội dung yêu cầu hoặc đính kèm tệp cho Tami Intelligence.',
    });
  }

  if (
    promptText.length > MAX_PROMPT_CHARS ||
    docText.length > MAX_DOCUMENT_CHARS ||
    transcriptText.length > MAX_DOCUMENT_CHARS
  ) {
    return jsonResponse(400, {
      requestId,
      error: 'PAYLOAD_TOO_LARGE',
      message: 'Nội dung vượt quá giới hạn ký tự cho phép.',
    });
  }

  let legacyImage: { base64: string; mimeType: string } | undefined;
  if (typeof parsedBody.imageBase64 === 'string' && parsedBody.imageBase64.trim()) {
    const stripped = stripDataUrlPrefix(parsedBody.imageBase64);
    const mimeType = (parsedBody.imageMimeType || stripped.mimeType || 'image/png').toLowerCase();
    if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
      return jsonResponse(400, {
        requestId,
        error: 'UNSUPPORTED_IMAGE_TYPE',
        message: 'Chỉ hỗ trợ ảnh PNG, JPEG hoặc WebP.',
      });
    }
    const byteSize = Math.floor((stripped.base64.length * 3) / 4);
    if (byteSize > MAX_IMAGE_BYTES) {
      return jsonResponse(400, {
        requestId,
        error: 'IMAGE_TOO_LARGE',
        message: 'Kích thước ảnh tải lên vượt quá 8 MB.',
      });
    }
    legacyImage = { base64: stripped.base64, mimeType };
  }

  try {
    const processed = await processRequestAttachments(rawAttachments);
    if (legacyImage && processed.inlineImages.length === 0) {
      processed.inlineImages.push({
        name: parsedBody.documentName || 'source-image',
        base64: legacyImage.base64,
        mimeType: legacyImage.mimeType,
      });
    }

    const taskMode = resolveTaskMode(
      tool,
      promptText,
      processed.extractedBlocks.length > 0 || processed.inlineImages.length > 0 || processed.inlinePdfs.length > 0
    );

    logServerEvent('ai_request_started', {
      requestId,
      tool,
      taskMode,
      providerPref,
      authenticated: Boolean(verifiedUser),
      attachmentsCount: rawAttachments.length,
    });

    if (tool === 'image') {
      const targetImg = processed.inlineImages[0]
        ? { base64: processed.inlineImages[0].base64, mimeType: processed.inlineImages[0].mimeType }
        : legacyImage;
      const result = await runImageGenerationOrEdit(
        providerPref,
        promptText,
        parsedBody.aspectRatio || '1:1',
        targetImg
      );
      logServerEvent('ai_request_completed', {
        requestId,
        tool,
        provider: result.provider,
        model: result.model,
      });
      return jsonResponse(200, { requestId, ...result });
    }

    const defaultProvider =
      process.env.AI_DEFAULT_PROVIDER === 'openai' ? 'openai' : 'gemini';

    const extractedMeta = processed.extractedBlocks.map((b) => ({
      name: b.name,
      format: b.formatLabel,
      previewText: b.text.slice(0, 600),
    }));

    const runCandidate = async (candidate: 'gemini' | 'openai') => {
      if (candidate === 'openai') {
        return await runOpenAiTextWithTools({
          tool,
          taskMode,
          body: parsedBody,
          processed,
          authCtx,
          requestId,
        });
      }
      return await runGeminiTextWithTools({
        tool,
        taskMode,
        body: parsedBody,
        processed,
        authCtx,
        requestId,
      });
    };

    if (providerPref === 'openai' || providerPref === 'gemini') {
      const result = await runCandidate(providerPref);
      logServerEvent('ai_request_completed', {
        requestId,
        tool,
        provider: result.provider,
        model: result.model,
        toolsCalled: result.toolExecutions.length,
      });
      return jsonResponse(200, {
        requestId,
        ...result,
        extractedInputs: extractedMeta,
      });
    }

    const order: Array<'gemini' | 'openai'> =
      defaultProvider === 'openai' ? ['openai', 'gemini'] : ['gemini', 'openai'];

    let lastErr: any = null;
    for (const candidate of order) {
      const hasKey =
        candidate === 'gemini'
          ? Boolean(process.env.GEMINI_API_KEY?.trim())
          : Boolean(process.env.OPENAI_API_KEY?.trim());
      if (!hasKey) continue;
      try {
        const result = await runCandidate(candidate);
        logServerEvent('ai_request_completed', {
          requestId,
          tool,
          provider: result.provider,
          model: result.model,
          toolsCalled: result.toolExecutions.length,
        });
        return jsonResponse(200, {
          requestId,
          ...result,
          extractedInputs: extractedMeta,
        });
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) throw lastErr;

    return jsonResponse(503, {
      requestId,
      error: 'AI_NOT_CONFIGURED',
      message:
        'Chưa cấu hình khóa API AI trên máy chủ (GEMINI_API_KEY hoặc OPENAI_API_KEY). Bạn có thể bổ sung sau trong phần Secrets / .env.',
      text: 'Chưa cấu hình khóa API AI trên máy chủ.',
    });
  } catch (err: any) {
    const code = err?.message || 'AI_SERVER_ERROR';
    const status = typeof err?.status === 'number' ? err.status : 500;
    logServerError('ai_request_failed', err, { requestId, tool, status });

    if (code === 'IMAGE_MODEL_KEY_REQUIRED') {
      return jsonResponse(503, {
        requestId,
        error: 'IMAGE_MODEL_KEY_REQUIRED',
        message:
          'Tính năng AI Image cần khóa API tạo ảnh (OPENAI_API_KEY hoặc GEMINI_API_KEY kèm GEMINI_IMAGE_MODEL). Bạn có thể cấu hình sau trong phần Secrets / .env.',
      });
    }

    if (code === 'GEMINI_NOT_CONFIGURED' || code === 'OPENAI_NOT_CONFIGURED') {
      return jsonResponse(503, {
        requestId,
        error: code,
        message:
          'Nhà cung cấp AI đã chọn chưa được cấu hình API Key trên máy chủ. Hãy thêm khóa trong Secrets / .env hoặc chọn chế độ Tự động.',
        text: 'Nhà cung cấp AI chưa được cấu hình API Key.',
      });
    }

    return jsonResponse(status, {
      requestId,
      error: code,
      message:
        status === 400
          ? code
          : status === 504
            ? 'Yêu cầu AI vượt quá thời gian xử lý (Timeout). Vui lòng thử lại.'
            : 'Không thể hoàn tất yêu cầu AI từ máy chủ. Vui lòng kiểm tra khóa API hoặc thử lại sau.',
      text: status === 400 ? code : 'Không thể hoàn tất yêu cầu AI từ máy chủ.',
    });
  }
}
