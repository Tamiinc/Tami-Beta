import React, { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, CornerDownRight, Search, User } from 'lucide-react';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { normalizeSearchText } from '@/src/lib/firebase/authService';
import type { ChatMessage } from '@/src/types/tami';

interface MessageSearchDrawerProps {
  open: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  onJumpToMessage: (messageId: string) => void;
  resolveDisplayName: (uid: string | undefined | null, fallbackName: string) => string;
}

const PAGE_SIZE = 25;

function highlightSnippet(text: string, rawQuery: string): React.ReactNode {
  const q = rawQuery.trim();
  if (!q) return text;
  const lowerText = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  const idx = lowerText.indexOf(lowerQ);
  if (idx === -1) return text;
  const start = Math.max(0, idx - 36);
  const end = Math.min(text.length, idx + q.length + 56);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  const before = text.slice(start, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length, end);
  return (
    <>
      {prefix}
      {before}
      <mark className="bg-[#16A34A]/30 text-[#4ADE80] px-0.5 rounded font-semibold">{match}</mark>
      {after}
      {suffix}
    </>
  );
}

export function MessageSearchDrawer({
  open,
  onClose,
  messages,
  onJumpToMessage,
  resolveDisplayName,
}: MessageSearchDrawerProps) {
  const [keyword, setKeyword] = useState('');
  const [senderFilter, setSenderFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  const senders = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of messages) {
      if (!m.senderId || m.isDeleted) continue;
      if (!map.has(m.senderId)) {
        map.set(m.senderId, resolveDisplayName(m.senderId, m.senderName || 'Thành viên'));
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [messages, resolveDisplayName]);

  const filtered = useMemo(() => {
    const normQuery = normalizeSearchText(keyword);
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    const results = messages.filter((m) => {
      if (m.isDeleted) return false;
      if (senderFilter !== 'all' && m.senderId !== senderFilter) return false;
      const msgTs = m.createdAtMs || 0;
      if (fromMs !== null && msgTs > 0 && msgTs < fromMs) return false;
      if (toMs !== null && msgTs > 0 && msgTs > toMs) return false;

      if (normQuery) {
        const hayContent = normalizeSearchText(m.content || '');
        const hayMedia = normalizeSearchText(m.mediaName || '');
        const haySender = normalizeSearchText(
          resolveDisplayName(m.senderId, m.senderName || '')
        );
        if (
          !hayContent.includes(normQuery) &&
          !hayMedia.includes(normQuery) &&
          !haySender.includes(normQuery)
        ) {
          return false;
        }
      }
      return true;
    });

    return results.slice().reverse();
  }, [messages, keyword, senderFilter, dateFrom, dateTo, resolveDisplayName]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  if (!open) return null;

  return (
    <aside
      aria-label="Tìm kiếm tin nhắn trong hội thoại"
      className="dark [color-scheme:dark] w-full sm:w-[370px] lg:w-[390px] h-full shrink-0 bg-[#12151E]/98 backdrop-blur-2xl border-l border-white/[0.08] text-[#F4F6FB] flex flex-col overflow-hidden z-30 absolute inset-0 sm:static"
    >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0 bg-[#151824]/90">
        <div className="flex items-center gap-2 min-w-0">
          <Search strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80] shrink-0" />
          <h3 className="text-sm font-bold text-white truncate">Tìm tin nhắn</h3>
        </div>
        <LiquidGlassCloseButton
          size="sm"
          tone="dark"
          onClick={onClose}
          ariaLabel="Đóng tìm kiếm"
        />
      </div>

      {/* Filters */}
      <div className="p-3.5 space-y-2.5 border-b border-white/[0.08] bg-[#141722] shrink-0">
        <div className="relative">
          <Search
            strokeWidth={TAMI_ICON_STROKE}
            className="w-4 h-4 text-[#8A93A6] absolute left-3 top-1/2 -translate-y-1/2"
          />
          <input
            type="text"
            autoFocus
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              setPage(1);
            }}
            placeholder="Nhập từ khóa hoặc nội dung tin nhắn..."
            className="w-full min-h-[40px] pl-9 pr-8 rounded-xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] placeholder-[#8A93A6] focus:outline-none focus:border-[#22C55E]"
          />
          {keyword && (
            <LiquidGlassCloseButton
              size="xs"
              tone="dark"
              onClick={() => {
                setKeyword('');
                setPage(1);
              }}
              ariaLabel="Xóa từ khóa"
              className="!absolute right-1.5 top-1/2 -translate-y-1/2"
            />
          )}
        </div>

        <div className="grid grid-cols-1 gap-2">
          <div className="relative">
            <User
              strokeWidth={TAMI_ICON_STROKE}
              className="w-3.5 h-3.5 text-[#8A93A6] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <select
              value={senderFilter}
              onChange={(e) => {
                setSenderFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Lọc theo người gửi"
              className="w-full min-h-[36px] pl-8 pr-3 rounded-xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] focus:outline-none focus:border-[#22C55E]"
            >
              <option value="all" className="bg-[#161923] text-[#F4F6FB]">
                Tất cả người gửi
              </option>
              {senders.map((s) => (
                <option key={s.id} value={s.id} className="bg-[#161923] text-[#F4F6FB]">
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-[10px] font-semibold text-[#8A93A6] flex items-center gap-1">
                <Calendar className="w-3 h-3" /> Từ ngày
              </span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                className="w-full min-h-[34px] px-2.5 rounded-xl bg-[#1D2130] border border-white/[0.1] text-[11px] text-[#F4F6FB] [color-scheme:dark] focus:outline-none focus:border-[#22C55E]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] font-semibold text-[#8A93A6] flex items-center gap-1">
                <Calendar className="w-3 h-3" /> Đến ngày
              </span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                className="w-full min-h-[34px] px-2.5 rounded-xl bg-[#1D2130] border border-white/[0.1] text-[11px] text-[#F4F6FB] [color-scheme:dark] focus:outline-none focus:border-[#22C55E]"
              />
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[#8A93A6] pt-0.5 tabular-nums">
          <span>Tìm thấy {filtered.length} tin nhắn</span>
          {(keyword || senderFilter !== 'all' || dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setKeyword('');
                setSenderFilter('all');
                setDateFrom('');
                setDateTo('');
                setPage(1);
              }}
              className="text-[#4ADE80] hover:underline font-semibold"
            >
              Đặt lại bộ lọc
            </button>
          )}
        </div>
      </div>

      {/* Results list */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
        {pageItems.length === 0 ? (
          <div className="py-16 text-center space-y-2 px-4">
            <Search strokeWidth={TAMI_ICON_STROKE} className="w-7 h-7 text-[#8A93A6] mx-auto opacity-70" />
            <p className="text-xs text-[#8A93A6]">
              Không tìm thấy tin nhắn nào khớp với tiêu chí lọc.
            </p>
          </div>
        ) : (
          pageItems.map((m) => {
            const sender = resolveDisplayName(m.senderId, m.senderName || 'Thành viên');
            const preview = m.isEncrypted
              ? '[Tin nhắn đã mã hóa]'
              : m.content?.trim() || (m.mediaName ? `[Tệp] ${m.mediaName}` : '[Phương tiện]');
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onJumpToMessage(m.id)}
                className="w-full text-left p-3 rounded-2xl bg-[#191D2A] hover:bg-[#22283B] border border-white/[0.07] hover:border-[#22C55E]/40 transition-colors space-y-1.5 group"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-[#F4F6FB] truncate">{sender}</span>
                  <span className="text-[#8A93A6] shrink-0 tabular-nums">{m.createdAt}</span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs text-[#B8BFD0] line-clamp-2 break-words [overflow-wrap:anywhere]">
                    {highlightSnippet(preview, keyword)}
                  </p>
                  <CornerDownRight className="w-3.5 h-3.5 text-[#8A93A6] group-hover:text-[#4ADE80] shrink-0 mt-0.5 transition-colors" />
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="px-4 py-2.5 border-t border-white/[0.08] bg-[#151824] flex items-center justify-between gap-2 text-xs shrink-0 tabular-nums">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="min-h-[34px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[#F4F6FB] disabled:opacity-40 inline-flex items-center gap-1 transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Trước</span>
          </button>
          <span className="text-[#B8BFD0] font-semibold">
            Trang {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="min-h-[34px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[#F4F6FB] disabled:opacity-40 inline-flex items-center gap-1 transition-colors"
          >
            <span>Sau</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </aside>
  );
}
