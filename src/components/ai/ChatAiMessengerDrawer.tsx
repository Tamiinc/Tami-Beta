import React, { useMemo, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  MessageSquareText,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import {
  extractMessengerInsertCandidates,
  getAiConsentApproved,
  invokeTamiAi,
  setAiConsentApproved,
  type AiAttachmentItem,
} from '@/src/lib/ai/aiClient';
import { AiAttachmentComposer } from '@/src/components/ai/AiAttachmentComposer';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import type { ChatConversation } from '@/src/types/tami';

export type MessengerActionMode =
  | 'reply'
  | 'grammar'
  | 'rewrite'
  | 'compose'
  | 'summarize_chat';

export type MessengerTone = 'friendly' | 'professional' | 'concise' | 'humorous';

interface ChatAiMessengerDrawerProps {
  open: boolean;
  onClose: () => void;
  conversation: ChatConversation;
  draftText: string;
  onInsertIntoDraft: (text: string) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function ChatAiMessengerDrawer({
  open,
  onClose,
  conversation,
  draftText,
  onInsertIntoDraft,
  onToast,
}: ChatAiMessengerDrawerProps) {
  const [mode, setMode] = useState<MessengerActionMode>('reply');
  const [tone, setTone] = useState<MessengerTone>('friendly');
  const [promptInput, setPromptInput] = useState('');
  const [attachments, setAttachments] = useState<AiAttachmentItem[]>([]);
  const [consentApproved, setConsentApproved] = useState<boolean>(() => getAiConsentApproved());
  const [loading, setLoading] = useState(false);
  const [resultText, setResultText] = useState('');
  const [errorText, setErrorText] = useState('');

  const recentTranscript = useMemo(() => {
    const msgs = (conversation.messages || [])
      .filter((m) => !m.isSystemNotice && m.content && !m.content.startsWith('🔒'))
      .slice(-18);
    if (msgs.length === 0) return '';
    return msgs
      .map((m) => {
        const who = m.isOwn ? 'Bạn' : conversation.participantName;
        return `${who}: ${m.content}`;
      })
      .join('\n');
  }, [conversation.messages, conversation.participantName]);

  const candidates = useMemo(() => {
    if (!resultText) return [];
    return extractMessengerInsertCandidates(resultText);
  }, [resultText]);

  if (!open) return null;

  const handleConsentChange = (approved: boolean) => {
    setConsentApproved(approved);
    setAiConsentApproved(approved);
  };

  const handleRun = async (overrideMode?: MessengerActionMode) => {
    const targetMode = overrideMode || mode;
    if (overrideMode) setMode(overrideMode);

    if (!consentApproved) {
      onToast('Vui lòng đồng ý cho phép xử lý AI trước khi gửi nội dung.', 'warning');
      return;
    }

    const effectivePrompt =
      promptInput.trim() ||
      (targetMode === 'grammar' || targetMode === 'rewrite' ? draftText.trim() : '');

    if (
      (targetMode === 'compose' || targetMode === 'grammar' || targetMode === 'rewrite') &&
      !effectivePrompt &&
      attachments.length === 0
    ) {
      onToast(
        targetMode === 'compose'
          ? 'Nhập ý chính bạn muốn AI soạn tin nhắn.'
          : 'Nhập nội dung vào ô tin nhắn hoặc khung yêu cầu để AI xử lý.',
        'warning'
      );
      return;
    }

    if (
      (targetMode === 'summarize_chat' || targetMode === 'reply') &&
      !recentTranscript &&
      !effectivePrompt &&
      attachments.length === 0
    ) {
      onToast('Chưa có nội dung hội thoại khả dụng để AI phân tích.', 'warning');
      return;
    }

    setLoading(true);
    setErrorText('');
    setAttachments((prev) => prev.map((a) => ({ ...a, status: 'processing' })));

    const res = await invokeTamiAi({
      tool: 'messenger',
      style: targetMode,
      tone,
      prompt: effectivePrompt,
      chatTranscript:
        targetMode === 'summarize_chat' || targetMode === 'reply' ? recentTranscript : '',
      attachments,
    });

    setLoading(false);
    if (!res.ok) {
      setErrorText(res.error);
      setAttachments((prev) => prev.map((a) => ({ ...a, status: 'error', error: res.error })));
      return;
    }

    setAttachments((prev) => prev.map((a) => ({ ...a, status: 'done' })));
    setResultText(res.data.text || '');
  };

  return (
    <div className="mb-2 rounded-2xl tami-glass-strong border border-[var(--tami-glass-specular)] shadow-2xl p-3 sm:p-4 space-y-3 max-h-[65dvh] overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--tami-divider)]">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white flex items-center justify-center shrink-0 shadow-sm">
            <Sparkles strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-extrabold tami-gradient-text truncate">
              AI Messenger · Trợ lý hội thoại
            </p>
            <p className="text-[10px] text-[var(--tami-text-muted)] truncate">
              Chọn gợi ý chèn vào ô soạn, bạn kiểm tra rồi mới nhấn Gửi
            </p>
          </div>
        </div>
        <LiquidGlassCloseButton
          size="sm"
          tone="dark"
          onClick={onClose}
          ariaLabel="Đóng AI Messenger"
        />
      </div>

      {/* Mode Switcher (Liquid Glass Segmented Dock) */}
      <LiquidGlassSegmentedDock<MessengerActionMode>
        ariaLabel="Chế độ AI Messenger"
        size="xs"
        tone="dark"
        fullWidth={false}
        equalWidth={false}
        className="max-w-full overflow-x-auto no-scrollbar"
        value={mode}
        onChange={setMode}
        options={[
          { id: 'reply', label: 'Gợi ý trả lời' },
          { id: 'grammar', label: 'Sửa chính tả' },
          { id: 'rewrite', label: 'Viết lại' },
          { id: 'compose', label: 'Soạn tin' },
          { id: 'summarize_chat', label: 'Tóm tắt chat' },
        ]}
      />

      {/* Tone Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-bold text-[var(--tami-text-muted)]">Sắc thái:</span>
        <LiquidGlassSegmentedDock<MessengerTone>
          ariaLabel="Sắc thái AI Messenger"
          size="xs"
          tone="dark"
          fullWidth={false}
          equalWidth={false}
          className="max-w-full overflow-x-auto no-scrollbar"
          value={tone}
          onChange={setTone}
          options={[
            { id: 'friendly', label: 'Thân thiện' },
            { id: 'professional', label: 'Chuyên nghiệp' },
            { id: 'concise', label: 'Ngắn gọn' },
            { id: 'humorous', label: 'Hài hước' },
          ]}
        />
      </div>

      {/* Prompt / Instruction Input */}
      <div className="space-y-2">
        <textarea
          rows={2}
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder={
            mode === 'grammar' || mode === 'rewrite'
              ? draftText.trim()
                ? 'Đang lấy sẵn nội dung từ ô nhập tin nhắn (hoặc nhập yêu cầu thêm)...'
                : 'Dán hoặc nhập đoạn tin nhắn cần sửa chính tả / viết lại...'
              : mode === 'summarize_chat'
                ? 'Yêu cầu bổ sung khi tóm tắt đoạn chat (không bắt buộc)...'
                : mode === 'reply'
                  ? 'Ghi chú ý bạn muốn phản hồi (hoặc để trống để AI tự đọc tin nhắn gần đây)...'
                  : 'Mô tả nội dung tin nhắn bạn muốn soạn...'
          }
          className="w-full p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] text-xs sm:text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:ring-2 focus:ring-[#22C55E] resize-none"
        />

        <AiAttachmentComposer
          compact
          attachments={attachments}
          onChange={setAttachments}
          consentApproved={consentApproved}
          onConsentChange={handleConsentChange}
          onToast={(m, t) => onToast(m, t)}
          helperLabel="Đính kèm ảnh / tài liệu tham khảo"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {draftText.trim() && !promptInput.trim() && (mode === 'grammar' || mode === 'rewrite') ? (
          <span className="text-[11px] text-[var(--tami-accent-text)] font-semibold truncate max-w-[260px]">
            Sẽ xử lý bản nháp trong ô nhập: “{draftText.trim().slice(0, 42)}…”
          </span>
        ) : (
          <span className="text-[11px] text-[var(--tami-text-muted)]">
            {mode === 'reply' || mode === 'summarize_chat'
              ? 'Đọc tối đa 18 tin nhắn gần nhất không mã hóa ẩn'
              : 'Dùng chung hệ thống Tami Intelligence 5.0'}
          </span>
        )}

        <button
          type="button"
          disabled={loading}
          onClick={() => void handleRun()}
          className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-md disabled:opacity-50 hover:brightness-105 active:scale-95 transition-all"
        >
          {loading ? (
            <span className="w-5 h-5 rounded-md bg-black/30 inline-flex items-center justify-center">
              <TamiGradientSpinner size={16} />
            </span>
          ) : (
            <Wand2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
          )}
          <span>{loading ? 'Đang xử lý...' : 'Tạo với AI Messenger'}</span>
        </button>
      </div>

      {errorText && (
        <div className="px-3 py-2 rounded-xl bg-red-500/12 border border-red-500/30 text-xs font-semibold text-red-400">
          {errorText}
        </div>
      )}

      {/* Result & One-Click Insert Candidates */}
      {resultText && (
        <div className="rounded-2xl p-3 tami-glass-subtle border border-[var(--tami-glass-border)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--tami-accent-text)] inline-flex items-center gap-1.5">
              <MessageSquareText className="w-3.5 h-3.5" />
              <span>Kết quả AI Messenger</span>
            </span>
            {mode !== 'summarize_chat' && (
              <button
                type="button"
                onClick={() => {
                  onInsertIntoDraft(resultText);
                  onClose();
                }}
                className="px-2.5 py-1 rounded-xl tami-gradient text-white text-[11px] font-extrabold inline-flex items-center gap-1"
              >
                <ClipboardPaste className="w-3 h-3" />
                <span>Chèn toàn bộ</span>
              </button>
            )}
          </div>

          {mode !== 'summarize_chat' && candidates.length > 1 ? (
            <div className="space-y-1.5">
              {candidates.map((cand, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl tami-glass border border-[var(--tami-glass-border)] flex items-start justify-between gap-2.5"
                >
                  <p className="text-xs text-[var(--tami-text-primary)] leading-relaxed flex-1">
                    {cand}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onInsertIntoDraft(cand);
                      onClose();
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white text-[11px] font-bold shrink-0 inline-flex items-center gap-1"
                  >
                    <Check className="w-3 h-3" />
                    <span>Chọn</span>
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs sm:text-sm text-[var(--tami-text-primary)] whitespace-pre-wrap leading-relaxed">
              {resultText}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
