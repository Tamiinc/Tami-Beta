import React from 'react';
import {
  BookOpenText,
  Calendar,
  ExternalLink,
  Megaphone,
  Pin,
  PinOff,
  Sparkles,
} from 'lucide-react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { sanitizeProfileHttpUrl } from '@/src/lib/firebase/authService';
import type { JournalItem, PostItem, ProfileEventItem, UserProfile } from '@/src/types/tami';

interface ProfileFeaturedSectionProps {
  profile: UserProfile;
  pinnedPost?: PostItem | null;
  featuredJournal?: JournalItem | null;
  featuredEvent?: ProfileEventItem | null;
  canManage: boolean;
  onUnpinPost?: (post: PostItem) => void;
  onOpenJournal: (journal: JournalItem) => void;
  onJumpToEvents: () => void;
}

export function ProfileFeaturedSection({
  profile,
  pinnedPost,
  featuredJournal,
  featuredEvent,
  canManage,
  onUnpinPost,
  onOpenJournal,
  onJumpToEvents,
}: ProfileFeaturedSectionProps) {
  const notice = (profile.importantNotice || '').trim();
  const featuredLinkUrl = sanitizeProfileHttpUrl(profile.featuredLink?.url);
  const featuredLink =
    profile.featuredLink && featuredLinkUrl
      ? { ...profile.featuredLink, url: featuredLinkUrl }
      : null;

  const hasContent = Boolean(
    notice || featuredLink || pinnedPost || featuredJournal || featuredEvent
  );

  // Strictly hide featured section when empty
  if (!hasContent) return null;

  return (
    <GlassCard padding="md" className="space-y-3">
      <div className="flex items-center gap-2">
        <Sparkles strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
        <h2 className="text-sm font-bold text-[var(--tami-text-primary)]">Nội dung nổi bật</h2>
      </div>

      <div className="space-y-2.5">
        {notice && (
          <div className="p-3.5 rounded-2xl tami-gradient-soft border border-[#22C55E]/25 flex items-start gap-2.5">
            <Megaphone
              strokeWidth={TAMI_ICON_STROKE}
              className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80] shrink-0 mt-0.5"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#16A34A] dark:text-[#4ADE80]">
                Thông báo quan trọng
              </p>
              <p className="text-xs sm:text-sm text-[var(--tami-text-primary)] mt-0.5 leading-relaxed whitespace-pre-wrap">
                {notice}
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {pinnedPost && (
            <div className="p-3.5 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-500">
                  <Pin strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  <span>Bài viết đã ghim</span>
                </span>
                {canManage && onUnpinPost && (
                  <button
                    type="button"
                    onClick={() => onUnpinPost(pinnedPost)}
                    className="text-[11px] font-semibold text-[var(--tami-text-muted)] hover:text-[var(--tami-text-primary)] inline-flex items-center gap-1"
                  >
                    <PinOff strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                    <span>Bỏ ghim</span>
                  </button>
                )}
              </div>
              <p className="text-xs sm:text-sm text-[var(--tami-text-primary)] line-clamp-2 leading-relaxed">
                {pinnedPost.content || 'Bài viết có đính kèm phương tiện'}
              </p>
              <span className="text-[11px] text-[var(--tami-text-muted)] tabular-nums">
                {pinnedPost.createdAt}
              </span>
            </div>
          )}

          {featuredJournal && (
            <button
              type="button"
              onClick={() => onOpenJournal(featuredJournal)}
              className="p-3.5 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] hover:border-[#22C55E]/45 transition-colors flex flex-col justify-between gap-2 text-left"
            >
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#16A34A] dark:text-[#4ADE80]">
                <BookOpenText strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>Nhật ký nổi bật</span>
              </span>
              <p className="text-xs sm:text-sm text-[var(--tami-text-primary)] line-clamp-2 leading-relaxed">
                {featuredJournal.content || 'Nhật ký có hình ảnh / video'}
              </p>
              <span className="text-[11px] text-[var(--tami-text-muted)] tabular-nums">
                Nhấn để đọc chi tiết
              </span>
            </button>
          )}

          {featuredEvent && (
            <button
              type="button"
              onClick={onJumpToEvents}
              className="p-3.5 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] hover:border-[#22C55E]/45 transition-colors flex flex-col justify-between gap-2 text-left"
            >
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-500">
                <Calendar strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>Sự kiện nổi bật</span>
              </span>
              <p className="text-xs sm:text-sm font-bold text-[var(--tami-text-primary)] line-clamp-1">
                {featuredEvent.title}
              </p>
              <span className="text-[11px] text-[var(--tami-text-muted)] tabular-nums">
                {new Date(featuredEvent.startAtMs).toLocaleString('vi-VN', {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </button>
          )}

          {featuredLink && (
            <a
              href={featuredLink.url}
              target="_blank"
              rel="noopener noreferrer"
              className="p-3.5 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] hover:border-[#22C55E]/45 transition-colors flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-sky-400">Liên kết nổi bật</p>
                <p className="text-xs sm:text-sm font-bold text-[var(--tami-text-primary)] truncate mt-0.5">
                  {featuredLink.label}
                </p>
                <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                  {featuredLink.url.replace(/^https?:\/\//i, '')}
                </p>
              </div>
              <ExternalLink
                strokeWidth={TAMI_ICON_STROKE}
                className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0"
              />
            </a>
          )}
        </div>
      </div>
    </GlassCard>
  );
}
