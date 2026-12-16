import React, { useState } from 'react';
import {
  Briefcase,
  Building2,
  Calendar,
  Camera,
  Check,
  ExternalLink,
  Globe,
  Mail,
  MapPin,
  RotateCcw,
} from 'lucide-react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { Avatar } from '@/src/components/ui/Avatar';
import { SmartImage } from '@/src/components/ui/SmartImage';
import { TAMI_ICON_STROKE, VerifiedGradientBadge } from '@/src/components/ui/TamiIcons';
import { sanitizeProfileHttpUrl } from '@/src/lib/firebase/authService';
import { formatLastSeenLabel, type UserPresenceState } from '@/src/lib/firebase/presenceService';
import type { LanguageCode, UserProfile, UserVerificationSummary } from '@/src/types/tami';

interface ProfileHeaderHeroProps {
  profile: UserProfile;
  displayName: string;
  aliasValue?: string;
  verification?: UserVerificationSummary;
  presence: UserPresenceState;
  language: LanguageCode;
  isOwner: boolean;
  isOtherProfile: boolean;
  isAuthenticated: boolean;
  postsCount: number;
  journalsCount: number;
  followersCount: number;
  followingCount: number;
  onEditAvatar: () => void;
  onEditCover: () => void;
  onEditBackground?: () => void;
  onViewAvatar?: () => void;
  onViewCover?: () => void;
  onOpenFollowers: () => void;
  onOpenFollowing: () => void;
  aliasEditOpen: boolean;
  aliasDraft: string;
  onAliasDraftChange: (v: string) => void;
  onSaveAlias: () => Promise<void>;
  onRemoveAlias: () => Promise<void>;
  actionSlot: React.ReactNode;
}

export function ProfileHeaderHero({
  profile,
  displayName,
  aliasValue,
  verification,
  presence,
  language,
  isOwner,
  isOtherProfile,
  isAuthenticated,
  postsCount,
  journalsCount,
  followersCount,
  followingCount,
  onEditAvatar,
  onEditCover,
  onEditBackground,
  onViewAvatar,
  onViewCover,
  onOpenFollowers,
  onOpenFollowing,
  aliasEditOpen,
  aliasDraft,
  onAliasDraftChange,
  onSaveAlias,
  onRemoveAlias,
  actionSlot,
}: ProfileHeaderHeroProps) {
  const [bioExpanded, setBioExpanded] = useState(false);

  const isBusiness =
    profile.accountKind === 'business' || verification?.verificationType === 'business';
  const safeWebsite = sanitizeProfileHttpUrl(profile.website);
  const categoryText = (profile.category || profile.roleLabel || '').trim();
  const bioText = (profile.bio || '').trim();
  const locationText = (profile.location || '').trim();
  const contactText = (profile.publicContact || '').trim();
  const joinedText = (profile.joinedAt || '').trim();
  const hasLongBio = bioText.length > 220;

  const presenceLabel = isOtherProfile ? formatLastSeenLabel(presence, language) : '';

  return (
    <GlassCard padding="none" className="overflow-visible">
      {/* Cover Image Banner */}
      <div
        onClick={profile.coverUrl && onViewCover ? onViewCover : undefined}
        onKeyDown={
          profile.coverUrl && onViewCover
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onViewCover();
                }
              }
            : undefined
        }
        role={profile.coverUrl && onViewCover ? 'button' : undefined}
        tabIndex={profile.coverUrl && onViewCover ? 0 : undefined}
        aria-label={profile.coverUrl && onViewCover ? `Xem ảnh bìa của ${displayName}` : undefined}
        className={`relative h-44 sm:h-60 rounded-t-3xl overflow-hidden bg-gradient-to-br from-[#1f2433] via-[#262b3d] to-[#1a1d28] dark:from-[#161923] dark:to-[#222738] ${
          profile.coverUrl && onViewCover ? 'cursor-pointer group' : ''
        }`}
      >
        {profile.coverUrl ? (
          <SmartImage
            src={profile.coverUrl}
            alt={displayName}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.015]"
            fallbackLabel={displayName}
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-tr from-[#16A34A]/22 via-[#22C55E]/16 to-[#DC2626]/22" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent pointer-events-none" />

        {isOwner && isAuthenticated && (
          <div className="absolute top-3.5 right-3.5 z-10 flex flex-wrap items-center gap-2 justify-end">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEditBackground?.();
              }}
              className="min-h-[36px] px-3.5 rounded-full bg-black/55 backdrop-blur-md border border-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-black/75 transition-all active:scale-95"
            >
              <Camera strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>{profile.customBackgroundUrl ? 'Đổi ảnh nền riêng' : 'Thêm ảnh nền riêng'}</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEditCover();
              }}
              className="min-h-[36px] px-3.5 rounded-full bg-black/55 backdrop-blur-md border border-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-black/75 transition-all active:scale-95"
            >
              <Camera strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>{profile.coverUrl ? 'Chỉnh sửa ảnh bìa' : 'Thêm ảnh bìa'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Avatar + Action Row + Identity Block */}
      <div className="px-4 pb-5 pt-0 sm:px-6 sm:pb-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 -mt-12 sm:-mt-16 mb-4 relative z-10">
          <div className="relative inline-block w-fit">
            {profile.avatarUrl && onViewAvatar ? (
              <button
                type="button"
                onClick={onViewAvatar}
                aria-label={`Xem ảnh đại diện của ${displayName}`}
                className="group relative rounded-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#22C55E] transition-transform active:scale-[0.98]"
              >
                <Avatar
                  src={profile.avatarUrl}
                  name={displayName}
                  size="xl"
                  className="w-24 h-24 sm:w-28 sm:h-28 ring-4 ring-[var(--tami-canvas)] group-hover:brightness-105 transition-all"
                  showStatus={presence.status !== 'unknown'}
                  isOnline={presence.status === 'online'}
                />
              </button>
            ) : (
              <Avatar
                src={profile.avatarUrl}
                name={displayName}
                size="xl"
                className="w-24 h-24 sm:w-28 sm:h-28 ring-4 ring-[var(--tami-canvas)]"
                showStatus={presence.status !== 'unknown'}
                isOnline={presence.status === 'online'}
              />
            )}
            {isOwner && isAuthenticated && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEditAvatar();
                }}
                aria-label="Thay đổi ảnh đại diện"
                title="Thay đổi ảnh đại diện"
                className="absolute bottom-0.5 right-0.5 z-20 w-8 h-8 rounded-full tami-gradient text-white ring-2 ring-[var(--tami-canvas)] flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-transform"
              >
                <Camera strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="pt-1 sm:pt-4">{actionSlot}</div>
        </div>

        <div className="space-y-3">
          {/* Name & Verification */}
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--tami-text-primary)] flex items-center gap-2 flex-wrap">
              <span className="break-words">{displayName}</span>
              {verification?.verificationStatus === 'verified' && (
                <VerifiedGradientBadge
                  type={verification.verificationType || 'personal'}
                  size={20}
                  businessName={verification.businessLegalName}
                />
              )}
              {isBusiness && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg tami-glass-subtle text-[11px] font-bold text-[var(--tami-accent-text)]">
                  <Building2 strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                  <span>Trang doanh nghiệp</span>
                </span>
              )}
            </h1>

            {isOtherProfile && aliasValue && (
              <p className="text-xs font-semibold text-[var(--tami-accent-text)]">
                Tên gợi nhớ riêng · Tên gốc: {profile.name}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-[var(--tami-text-muted)]">
              <span className="font-medium">@{profile.username}</span>

              {categoryText && (
                <span className="inline-flex items-center gap-1">
                  <span>·</span>
                  <Briefcase strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0" />
                  <span>{categoryText}</span>
                </span>
              )}

              {verification?.verificationStatus === 'verified' &&
                verification.verificationType === 'business' &&
                verification.businessLegalName && (
                  <span className="inline-flex items-center gap-1 text-[var(--tami-text-secondary)] font-medium">
                    <span>·</span>
                    <span>{verification.businessLegalName}</span>
                  </span>
                )}

              {presenceLabel && presence.status !== 'unknown' && (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                    presence.status === 'online'
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : presence.status === 'busy'
                        ? 'bg-amber-500/15 text-amber-500'
                        : 'tami-glass-subtle text-[var(--tami-text-muted)]'
                  }`}
                >
                  {presenceLabel}
                </span>
              )}
            </div>
          </div>

          {/* Alias Inline Editor for Other Profiles */}
          {isOtherProfile && aliasEditOpen && (
            <div className="p-3 rounded-2xl tami-glass-subtle flex flex-wrap items-center gap-2 max-w-md">
              <input
                type="text"
                value={aliasDraft}
                onChange={(e) => onAliasDraftChange(e.target.value)}
                maxLength={60}
                placeholder={`Đặt tên gợi nhớ cho ${profile.name}...`}
                className="flex-1 min-w-[180px] min-h-[36px] px-3 rounded-xl tami-glass text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
              />
              <button
                type="button"
                onClick={() => void onSaveAlias()}
                className="min-h-[36px] px-3 rounded-xl tami-gradient text-white text-xs font-bold inline-flex items-center gap-1"
              >
                <Check strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>Lưu</span>
              </button>
              {aliasValue && (
                <button
                  type="button"
                  onClick={() => void onRemoveAlias()}
                  className="min-h-[36px] px-3 rounded-xl tami-glass text-xs font-bold text-[var(--tami-text-secondary)] inline-flex items-center gap-1"
                >
                  <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  <span>Gỡ tên gợi nhớ</span>
                </button>
              )}
            </div>
          )}

          {/* Bio — strictly hidden if empty */}
          {bioText && (
            <div className="max-w-2xl">
              <p className="text-sm sm:text-[15px] text-[var(--tami-text-secondary)] leading-relaxed whitespace-pre-wrap break-words">
                {hasLongBio && !bioExpanded ? `${bioText.slice(0, 220).trimEnd()}...` : bioText}
              </p>
              {hasLongBio && (
                <button
                  type="button"
                  onClick={() => setBioExpanded((v) => !v)}
                  className="mt-1 text-xs font-bold text-[var(--tami-accent-text)] hover:underline"
                >
                  {bioExpanded ? 'Thu gọn' : 'Xem thêm'}
                </button>
              )}
            </div>
          )}

          {/* Metadata items — strictly hidden when empty */}
          {(locationText || contactText || safeWebsite || joinedText) && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--tami-text-muted)]">
              {locationText && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0" />
                  <span>{locationText}</span>
                </span>
              )}

              {contactText && (
                <span className="inline-flex items-center gap-1.5">
                  <Mail strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0" />
                  <span>{contactText}</span>
                </span>
              )}

              {safeWebsite && (
                <a
                  href={safeWebsite}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[var(--tami-accent-text)] font-semibold hover:underline break-all"
                >
                  <Globe strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0" />
                  <span>{safeWebsite.replace(/^https?:\/\//i, '').replace(/\/$/, '')}</span>
                  <ExternalLink strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3 shrink-0" />
                </a>
              )}

              {joinedText && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Calendar strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0" />
                  <span>Tham gia {joinedText}</span>
                </span>
              )}
            </div>
          )}

          {/* Followers / Following / Content Stats */}
          <div className="pt-3 border-t border-[var(--tami-divider)] flex flex-wrap items-center gap-x-6 gap-y-2 text-sm tabular-nums">
            <span>
              <strong className="font-bold text-[var(--tami-text-primary)]">{postsCount}</strong>{' '}
              <span className="text-[var(--tami-text-muted)]">Bài viết</span>
            </span>

            <span>
              <strong className="font-bold text-[var(--tami-text-primary)]">{journalsCount}</strong>{' '}
              <span className="text-[var(--tami-text-muted)]">Nhật ký</span>
            </span>

            <button
              type="button"
              onClick={onOpenFollowers}
              className="hover:underline text-left"
            >
              <strong className="font-bold text-[var(--tami-text-primary)]">
                {followersCount}
              </strong>{' '}
              <span className="text-[var(--tami-text-muted)]">Người theo dõi</span>
            </button>

            {(!isBusiness || followingCount > 0) && (
              <button
                type="button"
                onClick={onOpenFollowing}
                className="hover:underline text-left"
              >
                <strong className="font-bold text-[var(--tami-text-primary)]">
                  {followingCount}
                </strong>{' '}
                <span className="text-[var(--tami-text-muted)]">Đang theo dõi</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </GlassCard>
  );
}
