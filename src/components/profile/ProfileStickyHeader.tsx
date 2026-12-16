import React, { useEffect, useState } from 'react';
import { ArrowLeft, MoreHorizontal, Search, Share2 } from 'lucide-react';
import { Avatar } from '@/src/components/ui/Avatar';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { TAMI_ICON_STROKE, VerifiedGradientBadge } from '@/src/components/ui/TamiIcons';
import type { UserProfile, UserVerificationSummary } from '@/src/types/tami';

interface ProfileStickyHeaderProps {
  profile: UserProfile;
  displayName: string;
  verification?: UserVerificationSummary;
  isOnline?: boolean;
  showBackButton: boolean;
  onBack: () => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onShare: () => void;
  onOpenOptions: () => void;
}

export function ProfileStickyHeader({
  profile,
  displayName,
  verification,
  isOnline = false,
  showBackButton,
  onBack,
  searchQuery,
  onSearchChange,
  onShare,
  onOpenOptions,
}: ProfileStickyHeaderProps) {
  const [visible, setVisible] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      const y = typeof window !== 'undefined' ? window.scrollY : 0;
      setVisible(y > 230);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (searchQuery.trim().length > 0) {
      setSearchOpen(true);
    }
  }, [searchQuery]);

  return (
    <div
      className={`fixed left-0 right-0 z-30 top-[calc(8px+env(safe-area-inset-top,0px))] px-3 sm:px-6 transition-all duration-200 ${
        visible
          ? 'opacity-100 translate-y-0 pointer-events-auto'
          : 'opacity-0 -translate-y-2 pointer-events-none'
      }`}
      aria-hidden={!visible}
    >
      <div className="max-w-4xl mx-auto">
        <div className="tami-glass-strong rounded-2xl px-3 py-2 flex items-center justify-between gap-2 shadow-lg">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {showBackButton && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Quay lại"
                className="w-8 h-8 rounded-full tami-glass-subtle flex items-center justify-center text-[var(--tami-text-primary)] shrink-0 hover:bg-[var(--tami-glass)] transition-colors"
              >
                <ArrowLeft strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              </button>
            )}
            <div className="relative shrink-0">
              <Avatar src={profile.avatarUrl} name={displayName} size="sm" />
              {isOnline && (
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[var(--tami-canvas-elevated)]" />
              )}
            </div>
            {!searchOpen && (
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-sm font-bold text-[var(--tami-text-primary)] truncate">
                    {displayName}
                  </span>
                  {verification?.verificationStatus === 'verified' && (
                    <VerifiedGradientBadge
                      type={verification.verificationType || 'personal'}
                      size={14}
                      businessName={verification.businessLegalName}
                    />
                  )}
                </div>
                <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                  @{profile.username}
                </p>
              </div>
            )}
          </div>

          {searchOpen ? (
            <div className="flex items-center gap-1.5 flex-1 max-w-xs sm:max-w-sm">
              <div className="relative flex-1">
                <Search
                  strokeWidth={TAMI_ICON_STROKE}
                  className="w-3.5 h-3.5 text-[var(--tami-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Tìm bài viết, nhật ký, sự kiện..."
                  autoFocus
                  className="w-full min-h-[34px] pl-8 pr-7 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
                {searchQuery && (
                  <LiquidGlassCloseButton
                    size="xs"
                    onClick={() => onSearchChange('')}
                    ariaLabel="Xóa từ khóa"
                    className="!absolute right-1 top-1/2 -translate-y-1/2"
                  />
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  setSearchOpen(false);
                }}
                className="min-h-[34px] px-2.5 rounded-xl tami-glass-subtle text-[11px] font-bold text-[var(--tami-text-secondary)] shrink-0"
              >
                Đóng
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Tìm trong trang cá nhân"
                title="Tìm trong trang cá nhân"
                className="w-8 h-8 rounded-full tami-glass-subtle flex items-center justify-center text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] transition-colors"
              >
                <Search strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onShare}
                aria-label="Chia sẻ hồ sơ"
                title="Chia sẻ hồ sơ"
                className="w-8 h-8 rounded-full tami-glass-subtle flex items-center justify-center text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] transition-colors"
              >
                <Share2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onOpenOptions}
                aria-label="Tùy chọn hồ sơ"
                title="Tùy chọn hồ sơ"
                className="w-8 h-8 rounded-full tami-glass-subtle flex items-center justify-center text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] transition-colors"
              >
                <MoreHorizontal strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
