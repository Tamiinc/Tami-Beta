import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BookOpenText,
  CheckCheck,
  Compass,
  Heart,
  Info,
  MessageSquare,
  Reply,
  UserPlus,
} from 'lucide-react';
import { motion } from 'motion/react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { Avatar } from '@/src/components/ui/Avatar';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { IOSToggleSwitch } from '@/src/components/ui/IOSToggleSwitch';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';

type NotificationTab = 'all' | 'unread' | 'interactions' | 'system';

export function NotificationsPage() {
  const {
    notifications,
    unreadNotificationsCount,
    markNotificationRead,
    markAllNotificationsRead,
    openUserProfile,
    navigate,
  } = useAppState();
  const { language, dict } = useLanguage();

  const [tab, setTab] = useState<NotificationTab>('all');
  const [notifyInteractions, setNotifyInteractions] = useState(true);
  const [notifyCommunity, setNotifyCommunity] = useState(false);

  const filtered = useMemo(() => {
    if (tab === 'unread') return notifications.filter((n) => !n.isRead);
    if (tab === 'interactions') {
      return notifications.filter(
        (n) =>
          n.type === 'like' ||
          n.type === 'comment' ||
          n.type === 'reply' ||
          n.type === 'follow'
      );
    }
    if (tab === 'system') {
      return notifications.filter((n) => n.type === 'system' || n.type === 'community');
    }
    return notifications;
  }, [notifications, tab]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-3xl space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => navigate('settings')}
            className="min-h-[36px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 hover:bg-[var(--tami-glass)] transition-colors"
          >
            <ArrowLeft strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>{dict.common.backToSettings}</span>
          </button>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight tami-gradient-text">
              {dict.notifications.title}
            </h1>
            <p className="text-sm text-[var(--tami-text-secondary)] mt-1 tabular-nums">
              {dict.notifications.subtitle} · {unreadNotificationsCount}{' '}
              {dict.notifications.unreadCountLabel}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={markAllNotificationsRead}
          disabled={unreadNotificationsCount === 0}
          className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] hover:bg-[var(--tami-glass)] inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-45 transition-all active:scale-95"
        >
          <CheckCheck strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[var(--tami-accent-text)]" />
          <span>{dict.notifications.markAllRead}</span>
        </button>
      </div>

      {/* Filter Tabs */}
      <LiquidGlassSegmentedDock<NotificationTab>
        ariaLabel="Lọc thông báo"
        size="sm"
        fullWidth={false}
        equalWidth={false}
        className="max-w-full overflow-x-auto no-scrollbar"
        value={tab}
        onChange={setTab}
        options={[
          { id: 'all', label: dict.notifications.tabAll },
          { id: 'unread', label: dict.notifications.tabUnread },
          { id: 'interactions', label: dict.notifications.tabInteractions },
          { id: 'system', label: dict.notifications.tabSystem },
        ]}
      />

      {/* Notification List */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Bell strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />}
          title={dict.notifications.emptyTitle}
          description={dict.notifications.emptyDesc}
          actionLabel={dict.notifications.tabAll}
          onAction={() => setTab('all')}
        />
      ) : (
        <GlassCard padding="none" className="divide-y divide-[var(--tami-divider)] overflow-hidden">
          {filtered.map((item) => {
            const TypeIcon =
              item.type === 'like'
                ? Heart
                : item.type === 'comment'
                  ? MessageSquare
                  : item.type === 'reply'
                    ? Reply
                    : item.type === 'follow'
                      ? UserPlus
                      : item.type === 'journal'
                        ? BookOpenText
                        : item.type === 'community'
                          ? Compass
                          : Info;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  markNotificationRead(item.id);
                  if (item.targetRoute === 'profile' && item.actorId) {
                    openUserProfile(item.actorId);
                  } else {
                    navigate(item.targetRoute);
                  }
                }}
                className={`w-full p-4 sm:p-5 flex items-start gap-3.5 text-left transition-colors hover:bg-[var(--tami-glass-subtle)] ${
                  !item.isRead ? 'tami-gradient-soft' : ''
                }`}
              >
                {item.actorAvatar ? (
                  <div className="relative shrink-0">
                    <Avatar src={item.actorAvatar} name={item.actorName} size="md" />
                    <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[var(--tami-canvas-elevated)] border border-[var(--tami-glass-border)] flex items-center justify-center text-[var(--tami-accent-text)]">
                      <TypeIcon strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                    </span>
                  </div>
                ) : (
                  <div className="w-10 h-10 rounded-full tami-glass-subtle flex items-center justify-center text-[#4ADE80] shrink-0">
                    <TypeIcon strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold text-[var(--tami-text-primary)]">
                      {language === 'vi' ? item.titleVi : item.titleEn}
                    </p>
                    <span className="text-xs text-[var(--tami-text-muted)] tabular-nums shrink-0">
                      {item.createdAt}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--tami-text-secondary)] mt-1 leading-relaxed">
                    {language === 'vi' ? item.bodyVi : item.bodyEn}
                  </p>
                </div>
              </button>
            );
          })}
        </GlassCard>
      )}

      {/* Notification Alert Preferences */}
      <GlassCard padding="md" className="space-y-3">
        <h2 className="text-sm font-bold text-[var(--tami-text-primary)]">
          {dict.notifications.prefsTitle}
        </h2>
        <div className="divide-y divide-[var(--tami-divider)]">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-sm text-[var(--tami-text-secondary)]">
              {dict.notifications.prefInteractions}
            </span>
            <IOSToggleSwitch
              checked={notifyInteractions}
              onChange={setNotifyInteractions}
              ariaLabel={dict.notifications.prefInteractions}
              size="sm"
            />
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-sm text-[var(--tami-text-secondary)]">
              {dict.notifications.prefCommunity}
            </span>
            <IOSToggleSwitch
              checked={notifyCommunity}
              onChange={setNotifyCommunity}
              ariaLabel={dict.notifications.prefCommunity}
              size="sm"
            />
          </div>
        </div>
      </GlassCard>
    </motion.div>
  );
}
