import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  BookOpenText,
  Clock,
  Edit3,
  Eye,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { Avatar } from '@/src/components/ui/Avatar';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { TAMI_ICON_STROKE, VerifiedGradientBadge } from '@/src/components/ui/TamiIcons';
import { journalVisibilityBadge } from './JournalDetailModal';
import type { JournalItem, UserVerificationSummary } from '@/src/types/tami';

interface JournalFeedSectionProps {
  journals: JournalItem[];
  loading: boolean;
  canManage: boolean;
  showArchived: boolean;
  onToggleShowArchived: (next: boolean) => void;
  verification?: UserVerificationSummary;
  onCreateJournal: () => void;
  onOpenDetail: (journal: JournalItem) => void;
  onEditJournal: (journal: JournalItem) => void;
  onToggleFeature: (journal: JournalItem) => void;
  onToggleArchive: (journal: JournalItem) => void;
  onDeleteJournal: (journal: JournalItem) => Promise<void>;
}

function formatJournalTime(ms: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  return new Date(ms).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function JournalFeedSection({
  journals,
  loading,
  canManage,
  showArchived,
  onToggleShowArchived,
  verification,
  onCreateJournal,
  onOpenDetail,
  onEditJournal,
  onToggleFeature,
  onToggleArchive,
  onDeleteJournal,
}: JournalFeedSectionProps) {
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const sortedJournals = useMemo(() => {
    const filtered = showArchived
      ? journals
      : journals.filter((j) => j.status !== 'archived');
    return [...filtered].sort((a, b) =>
      sortOrder === 'newest' ? b.createdAtMs - a.createdAtMs : a.createdAtMs - b.createdAtMs
    );
  }, [journals, showArchived, sortOrder]);

  return (
    <section className="space-y-3" aria-label="Khu vực Nhật ký">
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpenText strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
          <h2 className="text-base font-bold text-[var(--tami-text-primary)]">
            Nhật ký
          </h2>
          <span className="text-xs font-bold text-[var(--tami-text-muted)] tabular-nums">
            ({sortedJournals.length})
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {canManage && (
            <button
              type="button"
              onClick={() => onToggleShowArchived(!showArchived)}
              className={`min-h-[32px] px-2.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                showArchived
                  ? 'tami-gradient text-white'
                  : 'tami-glass-subtle text-[var(--tami-text-secondary)]'
              }`}
            >
              <Archive className="w-3 h-3" />
              <span>{showArchived ? 'Đang hiện lưu trữ' : 'Xem lưu trữ'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
            className="min-h-[32px] px-2.5 rounded-xl tami-glass-subtle text-[11px] font-bold text-[var(--tami-text-secondary)] inline-flex items-center gap-1"
          >
            <ArrowUpDown className="w-3 h-3" />
            <span>{sortOrder === 'newest' ? 'Mới nhất' : 'Cũ nhất'}</span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={onCreateJournal}
              className="min-h-[32px] px-3 rounded-xl tami-glass-btn text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
              <span>Viết nhật ký</span>
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      {loading && journals.length === 0 ? (
        <GlassCard padding="md" className="text-center text-xs text-[var(--tami-text-muted)]">
          Đang tải nhật ký...
        </GlassCard>
      ) : sortedJournals.length === 0 ? (
        <EmptyState
          icon={<BookOpenText strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />}
          title="Chưa có nhật ký nào"
          description={
            canManage
              ? 'Ghi lại những dòng nhật ký, hình ảnh và khoảnh khắc quan trọng theo đúng đối tượng người xem bạn chọn.'
              : 'Tài khoản này chưa chia sẻ nhật ký công khai hoặc nhật ký dành cho bạn.'
          }
          actionLabel={canManage ? 'Đăng nhật ký đầu tiên' : undefined}
          onAction={canManage ? onCreateJournal : undefined}
        />
      ) : (
        <div className="space-y-3">
          {sortedJournals.map((journal) => {
            const { label: visLabel, Icon: VisIcon } = journalVisibilityBadge(journal.visibility);
            const longText = journal.content.length > 320;
            const mediaCount = journal.media_assets.length;

            return (
              <GlassCard
                key={journal.id}
                padding="md"
                className="space-y-3 border border-[var(--tami-glass-border)]"
              >
                {/* Journal Card Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar src={journal.authorAvatar} name={journal.authorName} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5 flex-wrap">
                        <span className="truncate">{journal.authorName}</span>
                        {verification?.verificationStatus === 'verified' && (
                          <VerifiedGradientBadge
                            type={verification.verificationType || 'personal'}
                            size={14}
                            businessName={verification.businessLegalName}
                          />
                        )}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--tami-text-muted)]">
                        <span
                          className="tabular-nums"
                          title={new Date(journal.createdAtMs).toLocaleString('vi-VN')}
                        >
                          {formatJournalTime(journal.createdAtMs)}
                        </span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <VisIcon className="w-3 h-3" />
                          <span>{visLabel}</span>
                        </span>
                        {journal.expiresAtMs && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 text-amber-500 font-semibold">
                              <Clock className="w-3 h-3" />
                              <span>Có thời hạn</span>
                            </span>
                          </>
                        )}
                      </div>
                      {journal.postedByName && journal.postedByUid !== journal.author_id && (
                        <p className="text-[11px] text-[var(--tami-text-muted)]">
                          Đăng bởi {journal.postedByName}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {journal.is_featured && (
                      <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-500 text-[10px] font-bold inline-flex items-center gap-1">
                        <Sparkles className="w-3 h-3" />
                        <span>Nổi bật</span>
                      </span>
                    )}
                    {journal.status === 'archived' && (
                      <span className="px-2 py-0.5 rounded-lg tami-glass-subtle text-[10px] font-bold text-[var(--tami-text-muted)]">
                        Lưu trữ
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenDetail(journal)}
                      aria-label="Mở trình đọc chi tiết nhật ký"
                      title="Xem chi tiết"
                      className="w-8 h-8 rounded-full tami-glass-subtle flex items-center justify-center text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)]"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Journal Content */}
                {journal.content.trim() && (
                  <div>
                    <p className="text-sm text-[var(--tami-text-primary)] leading-relaxed whitespace-pre-wrap break-words">
                      {longText ? `${journal.content.slice(0, 320).trimEnd()}...` : journal.content}
                    </p>
                    {longText && (
                      <button
                        type="button"
                        onClick={() => onOpenDetail(journal)}
                        className="mt-1 text-xs font-bold text-[var(--tami-accent-text)] hover:underline"
                      >
                        Đọc chi tiết
                      </button>
                    )}
                  </div>
                )}

                {/* Media Grid */}
                {mediaCount > 0 && (
                  <div
                    className={`grid gap-2 ${
                      mediaCount === 1
                        ? 'grid-cols-1'
                        : mediaCount === 2
                          ? 'grid-cols-2'
                          : 'grid-cols-2 sm:grid-cols-3'
                    }`}
                  >
                    {journal.media_assets.slice(0, 6).map((m, idx) => (
                      <div
                        key={m.id || idx}
                        className="relative rounded-2xl overflow-hidden border border-[var(--tami-glass-border)] bg-black/25 cursor-pointer"
                        onClick={() => {
                          if (m.type !== 'video') onOpenDetail(journal);
                        }}
                      >
                        {m.type === 'video' ? (
                          <video
                            src={m.url}
                            controls
                            playsInline
                            className="w-full max-h-72 object-cover bg-black"
                          />
                        ) : (
                          <img
                            src={m.url}
                            alt={m.name || 'Ảnh nhật ký'}
                            className={`w-full object-cover ${
                              mediaCount === 1 ? 'max-h-96' : 'h-44 sm:h-48'
                            }`}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Manager Controls */}
                {canManage && (
                  <div className="pt-2.5 border-t border-[var(--tami-divider)] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onEditJournal(journal)}
                        className="min-h-[30px] px-2.5 rounded-lg tami-glass-subtle font-semibold inline-flex items-center gap-1 hover:bg-[var(--tami-glass)]"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Sửa</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleFeature(journal)}
                        className="min-h-[30px] px-2.5 rounded-lg tami-glass-subtle font-semibold inline-flex items-center gap-1 hover:bg-[var(--tami-glass)]"
                      >
                        <Sparkles className="w-3 h-3 text-amber-400" />
                        <span>{journal.is_featured ? 'Bỏ nổi bật' : 'Nổi bật'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleArchive(journal)}
                        className="min-h-[30px] px-2.5 rounded-lg tami-glass-subtle font-semibold inline-flex items-center gap-1 hover:bg-[var(--tami-glass)]"
                      >
                        <Archive className="w-3 h-3" />
                        <span>{journal.status === 'archived' ? 'Khôi phục' : 'Lưu trữ'}</span>
                      </button>
                    </div>

                    {confirmDeleteId === journal.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyId === journal.id}
                          onClick={async () => {
                            setBusyId(journal.id);
                            try {
                              await onDeleteJournal(journal);
                              setConfirmDeleteId(null);
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="min-h-[30px] px-2.5 rounded-lg bg-red-600 text-white font-bold"
                        >
                          {busyId === journal.id ? 'Đang xóa...' : 'Xác nhận xóa'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[30px] px-2.5 rounded-lg tami-glass-subtle font-semibold"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(journal.id)}
                        className="min-h-[30px] px-2.5 rounded-lg text-red-400 hover:bg-red-500/10 font-semibold inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Xóa</span>
                      </button>
                    )}
                  </div>
                )}
              </GlassCard>
            );
          })}
        </div>
      )}
    </section>
  );
}
