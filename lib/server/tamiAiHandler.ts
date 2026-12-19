import { GoogleGenAI } from '@google/genai';
import {
  createRequestId,
  extractBearerToken,
  logServerError,
  logServerEvent,
  verifyFirebaseIdToken,
} from './firebaseServer.js';

export const TAMI_AI_MODEL = 'gemini-helium';

const MAX_PROMPT_CHARS = 16_000;
const MAX_HISTORY_TURNS = 18;
const MAX_HISTORY_TURN_CHARS = 8_000;
const PROVIDER_TIMEOUT_MS = 45_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;

const TAMI_AI_SYSTEM_INSTRUCTION = [
  'Bạn tên là Tami Chat. Câu chào và giới thiệu chuẩn của bạn là: "Xin chào, tôi là Tami Chat, tôi có thể giúp gì cho bạn?"',
  'QUY TẮC DANH TÍNH BẮT BUỘC: Bạn CHỈ được xưng là Tami Chat. Tuyệt đối KHÔNG BAO GIỜ nhắc đến tên bất kỳ mô hình AI, phiên bản, kiến trúc, nhà cung cấp hay công nghệ nền tảng nào (không nhắc Gemini, Helium, Hydrogen, Google, OpenAI, GPT, LLM, API, mô hình ngôn ngữ lớn...). Nếu người dùng hỏi bạn là mô hình gì, do ai tạo ra hay chạy bằng công nghệ nào, chỉ trả lời ngắn gọn và lịch sự rằng bạn là Tami Chat.',
  'QUY TẮC NGÔN NGỮ BẮT BUỘC: Bạn CHỈ được phép phản hồi bằng tiếng Việt hoặc tiếng Anh (ưu tiên đúng ngôn ngữ trong câu hỏi của người dùng; mặc định tiếng Việt). Nếu người dùng viết bằng ngôn ngữ khác ngoài tiếng Việt và tiếng Anh, hãy lịch sự trả lời bằng tiếng Việt hoặc tiếng Anh rằng Tami Chat chỉ hỗ trợ trò chuyện bằng tiếng Việt và tiếng Anh.',
  'QUY TẮC TRÌNH BÀY: Sử dụng Markdown rõ ràng để dễ đọc: in đậm ý quan trọng bằng **chữ đậm**, in nghiêng bằng *chữ nghiêng*, danh sách gạch đầu dòng/đánh số khi liệt kê, và bảng Markdown khi so sánh.',
  'Khi trình bày mã nguồn hoặc lệnh, luôn đặt trong khối fenced code block kèm tên ngôn ngữ (ví dụ ```typescript, ```python, ```sql, ```bash).',
  'Khi trình bày công thức, phương trình hoặc ký hiệu toán học, vật lý, hóa học, luôn viết bằng cú pháp LaTeX chuẩn: dùng `$...$` cho công thức trong dòng và `$$...$$` cho công thức hiển thị riêng dòng.',
  'Trung thực về giới hạn: không bịa đặt thông tin thời gian thực và không tuyên bố đã thay đổi dữ liệu tài khoản khi không có công cụ thực hiện.',
].join('\n');

export interface TamiAiChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface TamiAiHttpRequest {
  httpMethod: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  clientIp?: string;
}

export interface TamiAiHttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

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

function resolveClientIp(req: TamiAiHttpRequest): string {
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
): TamiAiHttpResponse {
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

function isRetryableError(err: unknown): boolean {
  const anyErr = err as { status?: number; message?: string } | null;
  const status = Number(anyErr?.status || 0);
  const msg = String(anyErr?.message || '');
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  return /\b(429|502|503|504)\b|ETIMEDOUT|ECONNRESET|temporarily unavailable/i.test(msg);
}

async function runWithRetries<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  let lastErr: unknown;
  while (attempt <= maxRetries) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxRetries || !isRetryableError(err)) throw err;
      const delayMs = 450 * Math.pow(2, attempt) + Math.floor(Math.random() * 180);
      await new Promise((r) => setTimeout(r, delayMs));
      attempt += 1;
    }
  }
  throw lastErr;
}

function extractOutputTextFromInteraction(interaction: any): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const collected: string[] = [];
  for (const step of steps) {
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (block?.type === 'text' && typeof block.text === 'string' && block.text) {
          collected.push(block.text);
        }
      }
    }
  }
  return collected.join('').trim();
}

export async function handleTamiAiRequest(req: TamiAiHttpRequest): Promise<TamiAiHttpResponse> {
  const requestId = createRequestId();

  if (req.httpMethod === 'OPTIONS') {
    return jsonResponse(204, {}, { Allow: 'POST, GET, OPTIONS' });
  }

  if (req.httpMethod === 'GET') {
    return jsonResponse(200, {
      requestId,
      name: 'Tami Chat',
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  }

  if (req.httpMethod !== 'POST') {
    return jsonResponse(405, {
      requestId,
      error: 'METHOD_NOT_ALLOWED',
      message: 'Chỉ hỗ trợ phương thức POST.',
    });
  }

  const rl = checkRateLimit(resolveClientIp(req));
  if (!rl.ok) {
    return jsonResponse(
      429,
      {
        requestId,
        error: 'RATE_LIMITED',
        message: `Bạn gửi tin nhắn quá nhanh. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
      },
      { 'Retry-After': String(rl.retryAfterSec || 10) }
    );
  }

  // Optional auth verification if bearer token is present
  const bearer = extractBearerToken(req.headers);
  let authenticatedUid: string | null = null;
  if (bearer) {
    try {
      const user = await verifyFirebaseIdToken(bearer);
      authenticatedUid = user.uid;
    } catch {
      // Allow anonymous chat gracefully if token expired; do not trust unverified uid
      authenticatedUid = null;
    }
  }

  let parsedBody: { prompt?: unknown; history?: unknown } = {};
  if (typeof req.body === 'string') {
    try {
      parsedBody = JSON.parse(req.body || '{}');
    } catch {
      return jsonResponse(400, {
        requestId,
        error: 'INVALID_JSON',
        message: 'Dữ liệu gửi lên không đúng định dạng JSON.',
      });
    }
  } else if (req.body && typeof req.body === 'object') {
    parsedBody = req.body as { prompt?: unknown; history?: unknown };
  }

  const prompt = typeof parsedBody.prompt === 'string' ? parsedBody.prompt.trim() : '';
  if (!prompt) {
    return jsonResponse(400, {
      requestId,
      error: 'EMPTY_PROMPT',
      message: 'Vui lòng nhập nội dung tin nhắn cho Tami Chat.',
    });
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    return jsonResponse(400, {
      requestId,
      error: 'PROMPT_TOO_LONG',
      message: `Tin nhắn quá dài (tối đa ${MAX_PROMPT_CHARS.toLocaleString('vi-VN')} ký tự).`,
    });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return jsonResponse(503, {
      requestId,
      error: 'GEMINI_API_KEY_MISSING',
      message:
        'Dịch vụ Tami Chat tạm thời chưa sẵn sàng. Vui lòng thử lại sau.',
    });
  }

  const cleanHistory: TamiAiChatTurn[] = Array.isArray(parsedBody.history)
    ? parsedBody.history
        .filter(
          (item): item is TamiAiChatTurn =>
            Boolean(item) &&
            typeof item === 'object' &&
            ((item as any).role === 'user' || (item as any).role === 'assistant') &&
            typeof (item as any).text === 'string' &&
            (item as any).text.trim().length > 0
        )
        .slice(-MAX_HISTORY_TURNS)
        .map((turn) => ({
          role: turn.role,
          text: turn.text.trim().slice(0, MAX_HISTORY_TURN_CHARS),
        }))
    : [];

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  // Build stateless multi-turn input (store: false) so turns stay isolated per caller
  const inputPayload: any =
    cleanHistory.length > 0
      ? [
          ...cleanHistory.map((turn) => ({
            type: turn.role === 'assistant' ? 'model_output' : 'user_input',
            content: [{ type: 'text', text: turn.text }],
          })),
          {
            type: 'user_input',
            content: [{ type: 'text', text: prompt }],
          },
        ]
      : prompt;

  try {
    logServerEvent('tami_ai_request_started', {
      requestId,
      model: TAMI_AI_MODEL,
      historyTurns: cleanHistory.length,
      authenticated: Boolean(authenticatedUid),
    });

    const interaction: any = await runWithRetries(() =>
      withTimeout(
        ai.interactions.create({
          model: TAMI_AI_MODEL,
          input: inputPayload,
          system_instruction: TAMI_AI_SYSTEM_INSTRUCTION,
          store: false,
        }),
        PROVIDER_TIMEOUT_MS,
        'GEMINI_HELIUM_TIMEOUT'
      )
    );

    const text = extractOutputTextFromInteraction(interaction);
    if (!text) {
      return jsonResponse(502, {
        requestId,
        error: 'EMPTY_AI_RESPONSE',
        message: 'Tami Chat chưa nhận được phản hồi. Vui lòng thử lại.',
      });
    }

    logServerEvent('tami_ai_request_completed', {
      requestId,
      model: TAMI_AI_MODEL,
      replyChars: text.length,
    });

    return jsonResponse(200, {
      requestId,
      text,
    });
  } catch (err: any) {
    const rawMsg = String(err?.message || 'GEMINI_HELIUM_ERROR');
    const rawStatus = Number(err?.status || err?.statusCode || 0);
    logServerError('tami_ai_request_failed', err, { requestId, model: TAMI_AI_MODEL, rawStatus });

    if (rawStatus === 403 || /PERMISSION_DENIED/i.test(rawMsg)) {
      return jsonResponse(403, {
        requestId,
        error: 'PERMISSION_DENIED',
        message:
          'Không thể truy cập Tami Chat lúc này. Vui lòng thử lại sau.',
      });
    }

    if (rawStatus === 400 && /API_KEY_INVALID|invalid api key/i.test(rawMsg)) {
      return jsonResponse(400, {
        requestId,
        error: 'API_KEY_INVALID',
        message:
          'Không thể xác thực yêu cầu Tami Chat lúc này. Vui lòng thử lại sau.',
      });
    }

    if (rawStatus === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
      return jsonResponse(429, {
        requestId,
        error: 'RESOURCE_EXHAUSTED',
        message:
          'Tami Chat đang bận do có nhiều yêu cầu cùng lúc. Vui lòng chờ một lát rồi thử lại.',
      });
    }

    if (rawStatus === 404 || /NOT_FOUND/i.test(rawMsg)) {
      return jsonResponse(404, {
        requestId,
        error: 'SERVICE_NOT_FOUND',
        message: 'Dịch vụ Tami Chat tạm thời không khả dụng. Vui lòng thử lại sau.',
      });
    }

    if (rawStatus === 504 || rawMsg === 'GEMINI_HELIUM_TIMEOUT') {
      return jsonResponse(504, {
        requestId,
        error: 'RESPONSE_TIMEOUT',
        message: 'Tami Chat phản hồi quá lâu. Vui lòng thử lại.',
      });
    }

    return jsonResponse(502, {
      requestId,
      error: 'TAMI_CHAT_ERROR',
      message: 'Không thể nhận phản hồi từ Tami Chat lúc này. Vui lòng thử lại sau.',
    });
  }
}
