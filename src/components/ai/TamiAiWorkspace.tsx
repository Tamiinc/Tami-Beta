import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  PanelLeftOpen,
  RotateCcw,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { chatTtsManager } from '@/src/lib/audio/chatTtsManager';
import { auth } from '@/src/lib/firebase/config';
import {
  stripFormattingForTts,
  TamiChatRichText,
} from '@/src/components/ai/TamiChatRichText';

/**
 * Exact logo used inside the OTP lock/deactivate account email template (lib/server/emailOtpService.ts).
 */
export const TAMI_AI_LOGO_URL =
  'https://i.ibb.co/Kjq5TcJG/file-00000000730c81faad11af42bd438366.png';

export const TAMI_AI_THREAD_ID = '__tami_ai_gemini_helium__';

const STORAGE_KEY_PREFIX = 'tami_ai_helium_messages_v1_';
const MAX_STORED_MESSAGES = 80;

export interface TamiAiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAtMs: number;
  error?: boolean;
  retryPrompt?: string;
}

const STARTER_PROMPTS = [
  'Giải phương trình bậc 2 bằng công thức LaTeX',
  'Viết ví dụ hàm TypeScript sắp xếp mảng',
  'Tóm tắt 3 mẹo làm việc hiệu quả hơn mỗi ngày',
];

function getStorageKey(userId: string | undefined): string {
  const safeUid = (userId || 'guest').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'guest';
  return `${STORAGE_KEY_PREFIX}${safeUid}`;
}

export function loadTamiAiMessages(userId: string | undefined): TamiAiMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is TamiAiMessage =>
          Boolean(m) &&
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.text === 'string' &&
          typeof m.createdAtMs === 'number'
      )
      .slice(-MAX_STORED_MESSAGES);
  } catch {
    return [];
  }
}

export function saveTamiAiMessages(userId: string | undefined, messages: TamiAiMessage[]): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = messages.filter((m) => !m.error).slice(-MAX_STORED_MESSAGES);
    window.localStorage.setItem(getStorageKey(userId), JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

function formatClock(ms: number): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export function TamiAiLogoImg({
  className = 'w-full h-full',
  imgClassName = 'w-[68%] h-[68%]',
}: {
  className?: string;
  imgClassName?: string;
}) {
  const [src, setSrc] = useState(TAMI_AI_LOGO_URL);
  return (
    <span className={`${className} flex items-center justify-center`}>
      <img
        src={src}
        alt="Tami Chat"
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => {
          if (src !== '/assets/tami-logo.png') {
            setSrc('/assets/tami-logo.png');
          }
        }}
        className={`${imgClassName} object-contain select-none`}
      />
    </span>
  );
}


export function TamiAiWorkspace({
  userId,
  isSidebarCollapsed,
  onExpandSidebar,
  onBackMobile,
  onMessagesChange,
  onToast,
}: {
  userId?: string;
  isSidebarCollapsed?: boolean;
  onExpandSidebar?: () => void;
  onBackMobile: () => void;
  onMessagesChange?: (messages: TamiAiMessage[]) => void;
  onToast?: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}) {
  const [messages, setMessages] = useState<TamiAiMessage[]>(() => loadTamiAiMessages(userId));
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(() =>
    chatTtsManager.getActiveMessageId()
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeUserIdRef = useRef(userId);

  useEffect(() => {
    if (activeUserIdRef.current !== userId) {
      activeUserIdRef.current = userId;
      const loaded = loadTamiAiMessages(userId);
      setMessages(loaded);
      onMessagesChange?.(loaded);
    }
  }, [userId, onMessagesChange]);

  useEffect(() => {
    const unsub = chatTtsManager.subscribe(setSpeakingId);
    return () => {
      unsub();
      if (chatTtsManager.getActiveMessageId()?.startsWith('tami-ai-')) {
        chatTtsManager.stop();
      }
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight;
      });
    }
  }, [messages.length, isSending]);

  const commitMessages = (next: TamiAiMessage[]) => {
    setMessages(next);
    saveTamiAiMessages(userId, next);
    onMessagesChange?.(next.filter((m) => !m.error));
  };

  const sendPrompt = async (rawPrompt: string, options?: { replaceErrorId?: string }) => {
    const prompt = rawPrompt.trim();
    if (!prompt || isSending) return;

    const baseMessages = options?.replaceErrorId
      ? messages.filter((m) => m.id !== options.replaceErrorId)
      : messages;

    const historyForApi = baseMessages
      .filter((m) => !m.error && m.text.trim().length > 0)
      .slice(-16)
      .map((m) => ({ role: m.role, text: m.text }));

    const nextAfterUser = options?.replaceErrorId
      ? baseMessages
      : [
          ...baseMessages,
          {
            id: `tami-ai-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: 'user' as const,
            text: prompt,
            createdAtMs: Date.now(),
          },
        ];

    commitMessages(nextAfterUser);
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    setIsSending(true);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const current = auth.currentUser;
      if (current) {
        try {
          const token = await current.getIdToken();
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          // Proceed without auth header if token refresh fails
        }
      }

      const resp = await fetch('/api/tami-ai', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt,
          history: historyForApi,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || typeof data?.text !== 'string' || !data.text.trim()) {
        const errMsg =
          typeof data?.message === 'string' && data.message.trim()
            ? data.message.trim()
            : 'Không thể nhận phản hồi từ Tami Chat. Vui lòng thử lại.';
        setMessages([
          ...nextAfterUser,
          {
            id: `tami-ai-err-${Date.now()}`,
            role: 'assistant',
            text: errMsg,
            createdAtMs: Date.now(),
            error: true,
            retryPrompt: prompt,
          },
        ]);
        return;
      }

      commitMessages([
        ...nextAfterUser,
        {
          id: `tami-ai-a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: data.text.trim(),
          createdAtMs: Date.now(),
        },
      ]);
    } catch {
      setMessages([
        ...nextAfterUser,
        {
          id: `tami-ai-err-${Date.now()}`,
          role: 'assistant',
          text: 'Không thể kết nối tới Tami Chat. Vui lòng kiểm tra kết nối mạng và thử lại.',
          createdAtMs: Date.now(),
          error: true,
          retryPrompt: prompt,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleClearChat = () => {
    chatTtsManager.stop();
    commitMessages([]);
    onToast?.('Đã xóa lịch sử trò chuyện với Tami Chat.', 'info');
  };

  const handleCopy = async (msg: TamiAiMessage) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1600);
    } catch {
      onToast?.('Không thể sao chép nội dung.', 'warning');
    }
  };

  const handleToggleSpeak = (msg: TamiAiMessage) => {
    if (!chatTtsManager.isSupported()) {
      onToast?.('Trình duyệt hiện tại chưa hỗ trợ đọc văn bản thành giọng nói.', 'warning');
      return;
    }
    chatTtsManager.speak(msg.id, stripFormattingForTts(msg.text), {
      onError: (reason) => onToast?.(reason, 'warning'),
    });
  };

  return (
    <div className="flex-1 min-w-0 h-full min-h-0 flex flex-col bg-[#0D0F14] relative">
      {/* Header */}
      <div className="shrink-0 h-[64px] px-3 sm:px-4 border-b border-white/[0.08] bg-[#12151E]/85 backdrop-blur-xl flex items-center justify-between gap-2.5 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Quay lại danh sách tin nhắn"
            className="lg:hidden w-9 h-9 rounded-full hover:bg-white/[0.08] text-[#F4F6FB] flex items-center justify-center shrink-0 transition-colors"
          >
            <ArrowLeft strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
          </button>

          {isSidebarCollapsed && onExpandSidebar && (
            <button
              type="button"
              onClick={onExpandSidebar}
              aria-label="Mở danh sách tin nhắn"
              title="Mở danh sách tin nhắn"
              className="hidden lg:inline-flex w-9 h-9 rounded-full hover:bg-white/[0.08] text-[#B8BFD0] hover:text-[#4ADE80] items-center justify-center shrink-0 transition-colors"
            >
              <PanelLeftOpen strokeWidth={TAMI_ICON_STROKE} className="w-4.5 h-4.5" />
            </button>
          )}

          <div className="w-10 h-10 rounded-full overflow-hidden border border-white/20 bg-[#0F1118] shrink-0 shadow-md">
            <TamiAiLogoImg className="w-full h-full" />
          </div>

          <div className="min-w-0">
            <h2 className="text-sm sm:text-[15px] font-bold text-white truncate">
              Tami Chat
            </h2>
            <p className="text-[11px] text-[#9BA3B4] truncate">
              Trợ lý trò chuyện
            </p>
          </div>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={handleClearChat}
            aria-label="Xóa đoạn chat Tami Chat"
            title="Làm mới cuộc trò chuyện"
            className="w-9 h-9 rounded-full hover:bg-white/[0.08] text-[#9BA3B4] hover:text-red-400 flex items-center justify-center shrink-0 transition-colors"
          >
            <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-[18px] h-[18px]" />
          </button>
        )}
      </div>

      {/* Messages Area */}
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4 space-y-4"
      >
        {messages.length === 0 ? (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center px-4">
            <div className="w-20 h-20 rounded-full overflow-hidden border border-white/20 bg-[#0F1118] shadow-[0_12px_36px_rgba(0,0,0,0.5)] mb-4">
              <TamiAiLogoImg className="w-full h-full" imgClassName="w-[64%] h-[64%]" />
            </div>
            <h3 className="text-lg font-bold text-white tracking-tight">
              Tami Chat
            </h3>
            <p className="text-xs sm:text-sm text-[#B8BFD0] max-w-sm mt-1.5 leading-relaxed">
              Xin chào, tôi là Tami Chat, tôi có thể giúp gì cho bạn?
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2 max-w-lg">
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => void sendPrompt(item)}
                  className="px-3.5 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.10] text-xs font-medium text-[#E2E8F0] transition-colors text-left"
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-3.5 pb-2">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              const isSpeaking = speakingId === msg.id;

              if (isUser) {
                return (
                  <div key={msg.id} className="flex flex-col items-end">
                    <div className="max-w-[85%] sm:max-w-[75%] px-4 py-2.5 rounded-[22px] rounded-br-md bg-[#16A34A] text-white text-[14px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] shadow-sm">
                      {msg.text}
                    </div>
                    <span className="text-[10px] text-[#7D8597] mt-1 px-1 tabular-nums">
                      {formatClock(msg.createdAtMs)}
                    </span>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="flex items-start gap-2.5">
                  <div className="w-7 h-7 rounded-full overflow-hidden border border-white/15 bg-[#0F1118] shrink-0 mt-0.5">
                    <TamiAiLogoImg className="w-full h-full" />
                  </div>
                  <div className="min-w-0 max-w-[86%] sm:max-w-[78%]">
                    <div
                      className={`px-4 py-2.5 rounded-[22px] rounded-tl-md border ${
                        msg.error
                          ? 'bg-red-500/10 border-red-500/35 text-red-200'
                          : 'bg-[#171B26] border-white/[0.10] text-[#E6EBF5]'
                      }`}
                    >
                      {msg.error ? (
                        <div className="space-y-2 text-[13.5px] leading-relaxed">
                          <div className="flex items-start gap-2">
                            <AlertCircle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                            <span>{msg.text}</span>
                          </div>
                          {msg.retryPrompt && (
                            <button
                              type="button"
                              onClick={() =>
                                void sendPrompt(msg.retryPrompt!, { replaceErrorId: msg.id })
                              }
                              className="px-3 py-1 rounded-full bg-red-500/20 hover:bg-red-500/30 text-xs font-bold text-red-100 inline-flex items-center gap-1.5 transition-colors"
                            >
                              <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                              <span>Thử lại</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <TamiChatRichText text={msg.text} />
                      )}
                    </div>

                    <div className="flex items-center gap-2 mt-1 px-1 text-[10px] text-[#7D8597]">
                      <span className="tabular-nums">{formatClock(msg.createdAtMs)}</span>
                      {!msg.error && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleToggleSpeak(msg)}
                            aria-label={isSpeaking ? 'Dừng đọc tin nhắn' : 'Đọc tin nhắn'}
                            title={isSpeaking ? 'Dừng đọc' : 'Đọc bằng giọng nói'}
                            className={`p-0.5 rounded hover:text-white transition-colors ${
                              isSpeaking ? 'text-[#4ADE80]' : ''
                            }`}
                          >
                            {isSpeaking ? (
                              <VolumeX strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                            ) : (
                              <Volume2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(msg)}
                            aria-label="Sao chép trả lời"
                            title="Sao chép"
                            className="p-0.5 rounded hover:text-white transition-colors"
                          >
                            {copiedId === msg.id ? (
                              <Check strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#4ADE80]" />
                            ) : (
                              <Copy strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {isSending && (
              <div className="flex items-start gap-2.5">
                <div className="w-7 h-7 rounded-full overflow-hidden border border-white/15 bg-[#0F1118] shrink-0 mt-0.5">
                  <TamiAiLogoImg className="w-full h-full" />
                </div>
                <div className="px-4 py-2.5 rounded-[22px] rounded-tl-md bg-[#171B26] border border-white/[0.10] inline-flex items-center gap-2 text-xs text-[#B8BFD0]">
                  <TamiGradientSpinner size={15} />
                  <span>Tami Chat đang trả lời...</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Minimalist Floating Single-Capsule Composer (zero background slab) */}
      <div className="shrink-0 relative z-30 px-2.5 sm:px-4 pb-[max(12px,env(safe-area-inset-bottom,0px))] sm:pb-3.5 pt-1.5 bg-transparent border-0 pointer-events-none [&>*]:pointer-events-auto">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendPrompt(input);
          }}
          className="max-w-3xl mx-auto flex items-center gap-1.5 px-2.5 py-1 rounded-[28px] bg-[#161A25]/82 border border-white/[0.14] focus-within:border-[#22C55E]/60 backdrop-blur-xl shadow-[0_8px_28px_-10px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.12)] transition-all duration-150"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(128, e.target.scrollHeight)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendPrompt(input);
              }
            }}
            placeholder="Nhắn tin cho Tami Chat..."
            className="flex-1 min-w-0 min-h-[36px] max-h-[128px] py-1.5 px-1.5 bg-transparent border-0 text-[14px] text-[#F4F6FB] placeholder:text-[#8E96A8] resize-none focus:outline-none leading-snug"
          />

          <button
            type="submit"
            disabled={isSending || !input.trim()}
            aria-label="Gửi tin nhắn cho Tami Chat"
            title="Gửi"
            className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center active:scale-90 bg-[#16A34A] hover:bg-[#22C55E] text-white cursor-pointer transition-all duration-150 disabled:opacity-40"
          >
            {isSending ? (
              <TamiGradientSpinner size={16} />
            ) : (
              <svg
                viewBox="0 0 24 24"
                width="17"
                height="17"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m22 2-7 20-4-9-9-4Z" />
                <path d="M22 2 11 13" />
              </svg>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
