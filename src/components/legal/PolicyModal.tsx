import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileText, Mail, Search, ShieldCheck } from 'lucide-react';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import {
  POLICY_DOCUMENTS,
  type PolicyDocumentId,
} from '@/src/data/policies';

interface PolicyModalProps {
  open: boolean;
  initialTab?: PolicyDocumentId;
  onClose: () => void;
  onAccept?: () => void;
  acceptLabel?: string;
}

export function PolicyModal({
  open,
  initialTab = 'terms',
  onClose,
  onAccept,
  acceptLabel = 'Tôi Đã Hiểu & Đồng Ý',
}: PolicyModalProps) {
  const [activeTab, setActiveTab] = useState<PolicyDocumentId>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setSearchQuery('');
      scrollBodyRef.current?.scrollTo({ top: 0 });
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const doc = POLICY_DOCUMENTS[activeTab];

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredChapters = useMemo(() => {
    if (!normalizedQuery) return doc.chapters;
    return doc.chapters
      .map((chapter) => {
        const chapterMatches = chapter.title.toLowerCase().includes(normalizedQuery);
        if (chapterMatches) return chapter;
        const matchingArticles = chapter.articles.filter((article) => {
          const haystacks = [
            article.title,
            ...article.paragraphs,
            ...(article.bullets ?? []),
            ...(article.ordered ?? []),
            ...(article.closing ?? []),
          ];
          return haystacks.some((line) => line.toLowerCase().includes(normalizedQuery));
        });
        if (matchingArticles.length === 0) return null;
        return { ...chapter, articles: matchingArticles };
      })
      .filter((ch): ch is NonNullable<typeof ch> => ch !== null);
  }, [doc.chapters, normalizedQuery]);

  const handleTabChange = (nextTab: PolicyDocumentId) => {
    setActiveTab(nextTab);
    setSearchQuery('');
    scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToChapter = (chapterId: string) => {
    const container = scrollBodyRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`#${chapterId}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tami-policy-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-[130] bg-black/75 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-3xl tami-glass-strong border border-[var(--tami-glass-specular)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-6 pt-4 pb-3 border-b border-[var(--tami-divider)] space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--tami-accent-text)]">
                Tami Chat · TamiOS 27.0 · TimeSO™
              </p>
              <h2
                id="tami-policy-modal-title"
                className="text-base sm:text-lg font-extrabold text-[var(--tami-text-primary)] tracking-tight mt-0.5"
              >
                {doc.title}
              </h2>
              <p className="text-xs text-[var(--tami-text-muted)] mt-0.5">
                {doc.versionBadge} · Ban hành & hiệu lực: 05/12/2026
              </p>
            </div>
            <LiquidGlassCloseButton
              size="sm"
              onClick={onClose}
              ariaLabel="Đóng tài liệu chính sách"
            />
          </div>

          {/* Document Switcher + Quick Filter */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <LiquidGlassSegmentedDock<PolicyDocumentId>
              ariaLabel="Chọn tài liệu chính sách"
              size="sm"
              fullWidth={false}
              equalWidth={false}
              className="self-start"
              value={activeTab}
              onChange={handleTabChange}
              options={[
                {
                  id: 'terms',
                  label: 'Điều khoản dịch vụ',
                  icon: <FileText className="w-3.5 h-3.5" />,
                },
                {
                  id: 'privacy',
                  label: 'Chính sách quyền riêng tư',
                  icon: <ShieldCheck className="w-3.5 h-3.5" />,
                },
              ]}
            />

            <div className="flex items-center gap-2 flex-1 sm:max-w-xs">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[var(--tami-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm điều khoản, từ khóa..."
                  aria-label="Tìm kiếm trong chính sách"
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl tami-glass-subtle border border-[var(--tami-glass-border)] text-xs text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400"
                />
              </div>
              {!normalizedQuery && (
                <select
                  aria-label="Chuyển nhanh đến chương"
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) {
                      scrollToChapter(e.target.value);
                      e.target.value = '';
                    }
                  }}
                  className="max-w-[140px] py-1.5 px-2.5 rounded-xl tami-glass-subtle border border-[var(--tami-glass-border)] text-xs font-semibold text-[var(--tami-text-primary)] bg-[var(--tami-canvas-elevated)] focus:outline-none focus:border-emerald-400"
                >
                  <option value="" disabled>
                    Mục lục ({doc.chapters.length})
                  </option>
                  {doc.chapters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        {/* Scrollable Document Body */}
        <div
          ref={scrollBodyRef}
          className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-6 text-[var(--tami-text-secondary)]"
        >
          {/* Document Hero Block */}
          <div className="space-y-2 pb-4 border-b border-[var(--tami-divider)]">
            <p className="text-xs font-extrabold tracking-widest uppercase text-[var(--tami-accent-text)]">
              {doc.brandTitle}
            </p>
            <h3 className="text-lg sm:text-xl font-black text-[var(--tami-text-primary)] tracking-tight">
              {doc.title}
            </h3>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--tami-text-muted)]">
              {doc.subtitle}
            </p>
            <p className="text-xs font-bold text-[var(--tami-text-primary)] pt-0.5">
              {doc.versionBadge}
            </p>
          </div>

          {/* Metadata Table */}
          <div className="overflow-hidden rounded-2xl border border-[var(--tami-divider)]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[var(--tami-glass-subtle)] border-b border-[var(--tami-divider)]">
                  <th className="py-2.5 px-3.5 font-bold text-[var(--tami-text-primary)] w-2/5">
                    Thông tin
                  </th>
                  <th className="py-2.5 px-3.5 font-bold text-[var(--tami-text-primary)]">
                    Chi tiết
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--tami-divider)]">
                {doc.metadata.map((row) => (
                  <tr key={row.label} className="hover:bg-[var(--tami-glass-subtle)]/50">
                    <td className="py-2 px-3.5 font-semibold text-[var(--tami-text-secondary)]">
                      {row.label}
                    </td>
                    <td className="py-2 px-3.5 font-medium text-[var(--tami-text-primary)]">
                      {row.value}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Chapters & Articles */}
          {filteredChapters.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-sm font-bold text-[var(--tami-text-primary)]">
                Không tìm thấy điều khoản phù hợp
              </p>
              <p className="text-xs text-[var(--tami-text-muted)]">
                Thử tìm bằng từ khóa khác hoặc xóa bộ lọc tìm kiếm.
              </p>
            </div>
          ) : (
            <div className="space-y-7">
              {filteredChapters.map((chapter) => (
                <section
                  key={chapter.id}
                  id={chapter.id}
                  className="space-y-4 scroll-mt-4"
                >
                  <h4 className="text-sm sm:text-base font-black text-[var(--tami-text-primary)] pb-2 border-b border-[var(--tami-divider)] tracking-tight">
                    {chapter.title}
                  </h4>

                  <div className="space-y-4">
                    {chapter.articles.map((article) => (
                      <article key={article.title} className="space-y-2">
                        <h5 className="text-xs sm:text-sm font-extrabold text-[var(--tami-accent-text)]">
                          {article.title}
                        </h5>

                        {article.paragraphs.map((p, idx) => (
                          <p
                            key={idx}
                            className="text-xs sm:text-[13px] leading-relaxed text-[var(--tami-text-secondary)]"
                          >
                            {p}
                          </p>
                        ))}

                        {article.bullets && article.bullets.length > 0 && (
                          <ul className="list-disc pl-5 space-y-1 text-xs sm:text-[13px] leading-relaxed text-[var(--tami-text-secondary)]">
                            {article.bullets.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        )}

                        {article.ordered && article.ordered.length > 0 && (
                          <ol className="list-decimal pl-5 space-y-1 text-xs sm:text-[13px] leading-relaxed text-[var(--tami-text-secondary)]">
                            {article.ordered.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ol>
                        )}

                        {article.closing &&
                          article.closing.map((line, idx) => (
                            <p
                              key={idx}
                              className="text-xs sm:text-[13px] leading-relaxed text-[var(--tami-text-secondary)]"
                            >
                              {line}
                            </p>
                          ))}
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* Official Declaration */}
          <div className="rounded-2xl tami-glass-subtle border border-[var(--tami-divider)] p-4 sm:p-5 space-y-2.5">
            <p className="text-xs font-black uppercase tracking-wider text-[var(--tami-accent-text)]">
              {doc.declarationTitle}
            </p>
            {doc.declarationLines.map((line, idx) => (
              <p
                key={idx}
                className="text-xs sm:text-[13px] leading-relaxed text-[var(--tami-text-secondary)]"
              >
                {line}
              </p>
            ))}
            <p className="text-xs sm:text-sm font-black tracking-wide text-[var(--tami-text-primary)] pt-1">
              {doc.declarationMotto}
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-3 text-xs text-[var(--tami-text-muted)]">
              <a
                href="mailto:tami.inc.os@gmail.com"
                className="inline-flex items-center gap-1.5 font-semibold text-[var(--tami-accent-text)] hover:underline"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>tami.inc.os@gmail.com</span>
              </a>
              <span>·</span>
              <span>Tami Inc. · TamiOS 27.0 · TimeSO™</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 border-t border-[var(--tami-divider)] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <p className="text-[11px] text-[var(--tami-text-muted)]">
            Hiệu lực từ 05/12/2026 · Liên hệ hỗ trợ: tami.inc.os@gmail.com
          </p>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-4 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] whitespace-nowrap shrink-0 transition-colors"
            >
              Đóng
            </button>
            {onAccept && (
              <button
                type="button"
                onClick={() => {
                  onAccept();
                  onClose();
                }}
                className="min-h-[38px] px-4 rounded-xl tami-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:brightness-105 transition-all"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{acceptLabel}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
