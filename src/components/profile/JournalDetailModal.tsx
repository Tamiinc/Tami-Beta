import React from 'react';
import {
  Archive,
  Clock,
  Edit3,
  Globe,
  Lock,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { Avatar } from '@/src/components/ui/Avatar';
import { TAMI_ICON_STROKE, VerifiedGradientBadge } from '@/src/components/ui/TamiIcons';
import type { JournalItem, JournalVisibility, UserVerificationSummary } from '@/src/types/tami';

interface JournalDetailModalProps {
  journal: JournalItem | null;
  onClose: () => void;
  verification?: UserVerificationSummary;
  canManage: boolean;
  onEdit?: (journal: JournalItem) => void;
  onToggleFeature?: (journal: JournalItem) => void;
  onToggleArchive?: (journal: JournalItem) => void;
  onDelete?: (journal: JournalItem) => void;
}

export function journalVisibilityBadge(visibility: JournalVisibility) {
  switch (visibility) {
    case 'followers':
      return { label: 'Người theo dõi', Icon: Users };
    case 'friends':
      return { label: 'Bạn bè', Icon: UserCheck };
    case 'private':
      return { label: 'Chỉ mình tôi', Icon: Lock };
    case 'custom':
      return { label: 'Danh sách riêng', Icon: Users };
    default:
      return { label: 'Công khai', Icon: Globe };
  }
}

export function JournalDetailModal({
  journal,
  onClose,
  verification,
  canManage,
  onEdit,
  onToggleFeature,
  onToggleArchive,
  onDelete,
}: JournalDetailModalProps) {
  if (!journal) return null;

  const { label: visLabel, Icon: VisIcon } = journalVisibilityBadge(journal.visibility);
  const createdTimeStr = new Date(journal.createdAtMs).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const wasEdited = journal.updatedAtMs && journal.updatedAtMs - journal.createdAtMs > 15_000;

  return (
    <Modal open={Boolean(journal)} onClose={onClose} title="Chi tiết nhật ký" maxWidthClass="max-w-2xl">
      <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
        {/* Author & Timestamp Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar src={journal.authorAvatar} name={journal.authorName} size="md" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5 flex-wrap">
                <span className="truncate">{journal.authorName}</span>
                {verification?.verificationStatus === 'verified' && (
                  <VerifiedGradientBadge
                    type={verification.verificationType || 'personal'}
                    size={15}
                    businessName={verification.businessLegalName}
                  />
                )}
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--tami-text-muted)]">
                <span className="tabular-nums">{createdTimeStr}</span>
                {wasEdited && <span>· Đã chỉnh sửa</span>}
                <span>·</span>
                <span className="inline-flex items-center gap-1 font-semibold">
                  <VisIcon strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  <span>{visLabel}</span>
                </span>
              </div>
              {journal.postedByName && journal.postedByUid !== journal.author_id && (
                <p className="text-[11px] text-[var(--tami-text-muted)] mt-0.5">
                  Đăng bởi quản trị viên: {journal.postedByName}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {journal.is_featured && (
              <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-500 text-[11px] font-bold inline-flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                <span>Nổi bật</span>
              </span>
            )}
            {journal.status === 'archived' && (
              <span className="px-2 py-0.5 rounded-lg tami-glass-subtle text-[11px] font-bold text-[var(--tami-text-muted)]">
                Đã lưu trữ
              </span>
            )}
          </div>
        </div>

        {journal.expiresAtMs && (
          <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-500 inline-flex items-center gap-1.5 font-semibold">
            <Clock strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>
              Tự ẩn sau{' '}
              {new Date(journal.expiresAtMs).toLocaleString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
              })}
            </span>
          </div>
        )}

        {/* Content */}
        {journal.content.trim() && (
          <p className="text-sm sm:text-[15px] text-[var(--tami-text-primary)] leading-relaxed whitespace-pre-wrap break-words">
            {journal.content}
          </p>
        )}

        {/* Media Gallery */}
        {journal.media_assets.length > 0 && (
          <div className="space-y-3">
            {journal.media_assets.map((m) => (
              <div
                key={m.id || m.url}
                className="rounded-2xl overflow-hidden border border-[var(--tami-glass-border)] bg-black/25"
              >
                {m.type === 'video' ? (
                  <video
                    src={m.url}
                    controls
                    playsInline
                    className="w-full max-h-[420px] object-contain bg-black"
                  />
                ) : (
                  <img
                    src={m.url}
                    alt={m.name || 'Ảnh nhật ký'}
                    className="w-full max-h-[520px] object-contain mx-auto"
                  />
                )}
              </div>
            ))}
          </div>
        )}

        {/* Owner/Admin Management Bar */}
        {canManage && (
          <div className="pt-3 border-t border-[var(--tami-divider)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {onEdit && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEdit(journal);
                  }}
                  className="min-h-[34px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Edit3 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  <span>Chỉnh sửa</span>
                </button>
              )}
              {onToggleFeature && (
                <button
                  type="button"
                  onClick={() => onToggleFeature(journal)}
                  className="min-h-[34px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Sparkles strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-amber-400" />
                  <span>{journal.is_featured ? 'Bỏ nổi bật' : 'Đánh dấu nổi bật'}</span>
                </button>
              )}
              {onToggleArchive && (
                <button
                  type="button"
                  onClick={() => onToggleArchive(journal)}
                  className="min-h-[34px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Archive strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  <span>{journal.status === 'archived' ? 'Khôi phục hiển thị' : 'Lưu trữ'}</span>
                </button>
              )}
            </div>

            {onDelete && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onDelete(journal);
                }}
                className="min-h-[34px] px-3 rounded-xl bg-red-500/12 text-red-500 hover:bg-red-500/20 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>Xóa nhật ký</span>
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
