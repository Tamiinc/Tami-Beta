import React, { useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Ban,
  Bookmark,
  BookOpenText,
  Building2,
  CalendarPlus,
  Copy,
  Edit3,
  LogOut,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  PenSquare,
  Settings,
  Share2,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { GradientButton } from '@/src/components/ui/GradientButton';
import {
  SolidPhoneSvgIcon,
  SolidVideoSvgIcon,
  TAMI_ICON_STROKE,
} from '@/src/components/ui/TamiIcons';
import type { BusinessAdminRole, UserProfile } from '@/src/types/tami';

interface ProfileActionButtonsProps {
  profile: UserProfile;
  isOwner: boolean;
  isBusinessAdmin: boolean;
  adminRole?: BusinessAdminRole | null;
  isAuthenticated: boolean;
  isFollowing: boolean;
  isBlocked: boolean;
  onCreatePost: () => void;
  onCreateJournal: () => void;
  onCreateEvent: () => void;
  onEditProfile: () => void;
  onOpenVerification: () => void;
  onOpenBusinessSettings: () => void;
  onOpenSavedPosts?: () => void;
  onRemoveAvatar?: () => void;
  onRemoveCover?: () => void;
  onNavigateSettings: () => void;
  onNavigateLogin: () => void;
  onLogout: () => void;
  onToggleFollow: () => void;
  onMessage: () => void;
  onVoiceCall: () => void;
  onVideoCall: () => void;
  onShare: () => void;
  onCopyLink: () => void;
  onEditAlias: () => void;
  onToggleBlock: () => void;
  optionsTriggerSignal?: number;
}

export function ProfileActionButtons({
  profile,
  isOwner,
  isBusinessAdmin,
  adminRole,
  isAuthenticated,
  isFollowing,
  isBlocked,
  onCreatePost,
  onCreateJournal,
  onCreateEvent,
  onEditProfile,
  onOpenVerification,
  onOpenBusinessSettings,
  onOpenSavedPosts,
  onRemoveAvatar,
  onRemoveCover,
  onNavigateSettings,
  onNavigateLogin,
  onLogout,
  onToggleFollow,
  onMessage,
  onVoiceCall,
  onVideoCall,
  onShare,
  onCopyLink,
  onEditAlias,
  onToggleBlock,
  optionsTriggerSignal = 0,
}: ProfileActionButtonsProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const canPublish = (isOwner || isBusinessAdmin) && isAuthenticated;

  useEffect(() => {
    if (optionsTriggerSignal > 0) {
      setMenuOpen(true);
    }
  }, [optionsTriggerSignal]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const roleBadgeLabel =
    adminRole === 'owner'
      ? 'Chủ trang'
      : adminRole === 'admin'
        ? 'Quản trị viên'
        : adminRole === 'editor'
          ? 'Biên tập viên'
          : null;

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {canPublish ? (
        <>
          <GradientButton size="sm" onClick={onCreatePost}>
            <PenSquare strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            <span>Đăng bài</span>
          </GradientButton>

          <button
            type="button"
            onClick={onCreateJournal}
            className="min-h-[38px] px-3.5 rounded-full tami-glass-btn text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <BookOpenText strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
            <span>Đăng nhật ký</span>
          </button>

          {isOwner ? (
            <button
              type="button"
              onClick={onEditProfile}
              className="min-h-[38px] px-3.5 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] hover:bg-[var(--tami-glass)] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Edit3 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>Chỉnh sửa hồ sơ</span>
            </button>
          ) : (
            roleBadgeLabel && (
              <span className="min-h-[36px] px-3 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-500 inline-flex items-center gap-1.5 whitespace-nowrap">
                <ShieldCheck strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>{roleBadgeLabel}</span>
              </span>
            )
          )}
        </>
      ) : isOwner && !isAuthenticated ? (
        <GradientButton size="sm" onClick={onNavigateLogin}>
          <span>Đăng nhập để quản lý hồ sơ</span>
        </GradientButton>
      ) : (
        <>
          <GradientButton size="sm" onClick={onToggleFollow}>
            {isFollowing ? (
              <>
                <UserCheck strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                <span>Đang theo dõi</span>
              </>
            ) : (
              <>
                <UserPlus strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                <span>Theo dõi</span>
              </>
            )}
          </GradientButton>

          <button
            type="button"
            onClick={onMessage}
            className="min-h-[38px] px-3.5 rounded-full tami-glass-btn text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <MessageCircle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
            <span>Nhắn tin</span>
          </button>

          <button
            type="button"
            onClick={onVoiceCall}
            aria-label="Gọi thoại"
            title="Gọi thoại"
            className="w-9 h-9 rounded-full tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] flex items-center justify-center transition-colors"
          >
            <SolidPhoneSvgIcon size={16} className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onVideoCall}
            aria-label="Gọi video"
            title="Gọi video"
            className="w-9 h-9 rounded-full tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] flex items-center justify-center transition-colors"
          >
            <SolidVideoSvgIcon size={17} className="w-4 h-4" />
          </button>
        </>
      )}

      <button
        type="button"
        onClick={onShare}
        aria-label="Chia sẻ hồ sơ"
        title="Chia sẻ hồ sơ"
        className="w-9 h-9 rounded-full tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] flex items-center justify-center transition-colors"
      >
        <Share2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
      </button>

      {/* Contextual Options Menu (...) */}
      <div ref={menuRef} className="relative">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="Menu tùy chọn hồ sơ"
          aria-expanded={menuOpen}
          className="w-9 h-9 rounded-full tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] flex items-center justify-center transition-colors"
        >
          <MoreHorizontal strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
        </button>

        {menuOpen && (
          <div className="absolute right-0 mt-2 w-60 rounded-2xl tami-glass-strong border border-[var(--tami-glass-border)] shadow-2xl p-1.5 z-40 space-y-0.5 text-xs">
            {canPublish && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onCreateEvent();
                  }}
                  className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] flex items-center gap-2.5 font-semibold text-left"
                >
                  <CalendarPlus strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
                  <span>Tạo sự kiện mới</span>
                </button>

                {isOwner && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenBusinessSettings();
                      }}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] flex items-center gap-2.5 font-semibold text-left"
                    >
                      <Building2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-sky-400" />
                      <span>
                        {profile.accountKind === 'business'
                          ? 'Quản lý trang doanh nghiệp'
                          : 'Chuyển sang trang doanh nghiệp'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenVerification();
                      }}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] flex items-center gap-2.5 font-semibold text-left"
                    >
                      <BadgeCheck strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-400" />
                      <span>Xác minh tài khoản</span>
                    </button>

                    {onOpenSavedPosts && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenSavedPosts();
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] flex items-center gap-2.5 font-semibold text-left"
                      >
                        <Bookmark strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
                        <span>Bài viết đã lưu</span>
                      </button>
                    )}

                    {profile.avatarUrl && onRemoveAvatar && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onRemoveAvatar();
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-red-500/10 text-red-400 flex items-center gap-2.5 font-semibold text-left"
                      >
                        <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                        <span>Gỡ ảnh đại diện</span>
                      </button>
                    )}

                    {profile.coverUrl && onRemoveCover && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onRemoveCover();
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-red-500/10 text-red-400 flex items-center gap-2.5 font-semibold text-left"
                      >
                        <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                        <span>Gỡ ảnh bìa</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onNavigateSettings();
                      }}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] flex items-center gap-2.5 font-semibold text-left"
                    >
                      <Settings strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                      <span>Cài đặt tài khoản</span>
                    </button>
                  </>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onCopyLink();
              }}
              className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] flex items-center gap-2.5 font-semibold text-left"
            >
              <Copy strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              <span>Sao chép liên kết hồ sơ</span>
            </button>

            {!isOwner && isAuthenticated && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onEditAlias();
                  }}
                  className="w-full px-3 py-2.5 rounded-xl hover:bg-[var(--tami-glass-subtle)] flex items-center gap-2.5 font-semibold text-left"
                >
                  <Pencil strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  <span>Đặt tên gợi nhớ riêng</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onToggleBlock();
                  }}
                  className={`w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 font-semibold text-left ${
                    isBlocked
                      ? 'text-emerald-400 hover:bg-emerald-500/10'
                      : 'text-red-400 hover:bg-red-500/10'
                  }`}
                >
                  <Ban strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  <span>{isBlocked ? 'Bỏ chặn tài khoản này' : 'Chặn tài khoản này'}</span>
                </button>
              </>
            )}

            {isOwner && isAuthenticated && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
                className="w-full px-3 py-2.5 rounded-xl hover:bg-red-500/10 text-red-400 flex items-center gap-2.5 font-semibold text-left border-t border-[var(--tami-divider)] mt-1 pt-2.5"
              >
                <LogOut strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                <span>Đăng xuất</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
