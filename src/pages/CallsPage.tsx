import React, { useMemo, useState } from 'react';
import {
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Search,
} from 'lucide-react';
import { motion } from 'motion/react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { Avatar } from '@/src/components/ui/Avatar';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import {
  SolidPhoneSvgIcon,
  SolidVideoSvgIcon,
  TAMI_ICON_STROKE,
  VerifiedGradientBadge,
} from '@/src/components/ui/TamiIcons';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';

type CallFilterTab = 'all' | 'missed';

function formatCallDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function CallsPage() {
  const {
    isAuthenticated,
    currentUser,
    callHistory,
    conversations,
    verifiedUsersMap,
    resolveDisplayName,
    openUserProfile,
    startCall,
    navigate,
  } = useAppState();
  const { language, dict } = useLanguage();

  const [filterTab, setFilterTab] = useState<CallFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [callingPeerId, setCallingPeerId] = useState<string | null>(null);

  const handleStartCall = async (
    peerId: string,
    peerName: string,
    isVideo: boolean,
    conversationId?: string,
    peerAvatar?: string
  ) => {
    if (callingPeerId) return;
    setCallingPeerId(peerId);
    try {
      await startCall(peerId, peerName, isVideo, conversationId, peerAvatar);
    } finally {
      window.setTimeout(() => setCallingPeerId(null), 500);
    }
  };

  const quickContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations
      .filter((c) => !c.isGroup)
      .map((conv) => {
        const peerId =
          conv.participantIds?.find((id) => id !== currentUser.id) || conv.id;
        const peerDetail = peerId ? conv.participantDetails?.[peerId] : undefined;
        const rawName = peerDetail?.name || conv.participantName;
        const displayName = resolveDisplayName(peerId, rawName);
        const username = peerDetail?.username || conv.participantUsername;
        const avatarUrl = peerDetail?.avatarUrl || conv.participantAvatar;
        const verified = peerId ? verifiedUsersMap[peerId] : undefined;
        return {
          conversationId: conv.id,
          peerId,
          displayName,
          username,
          avatarUrl,
          isVerified: verified?.verificationStatus === 'verified',
        };
      })
      .filter((item) => {
        if (!q) return true;
        return (
          item.displayName.toLowerCase().includes(q) ||
          item.username.toLowerCase().includes(q)
        );
      })
      .slice(0, 12);
  }, [conversations, currentUser.id, resolveDisplayName, searchQuery, verifiedUsersMap]);

  const filteredCalls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return callHistory.filter((item) => {
      const isMissed = item.status === 'missed' || item.status === 'rejected';
      if (filterTab === 'missed' && !isMissed) return false;
      if (!q) return true;
      const outgoing = item.callerId === currentUser.id;
      const peerId = outgoing ? item.calleeId : item.callerId;
      const rawPeerName = outgoing ? item.calleeName : item.callerName;
      const peerName = resolveDisplayName(peerId, rawPeerName).toLowerCase();
      return peerName.includes(q);
    });
  }, [callHistory, currentUser.id, filterTab, resolveDisplayName, searchQuery]);

  const missedCount = useMemo(
    () => callHistory.filter((c) => c.status === 'missed' || c.status === 'rejected').length,
    [callHistory]
  );

  const locale = language === 'vi' ? 'vi-VN' : language;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className="space-y-4 max-w-4xl mx-auto pb-28 sm:pb-36"
    >
      {/* Header */}
      <GlassCard padding="md" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight tami-gradient-text">
              {dict.calls.title}
            </h1>
            <p className="text-xs text-[var(--tami-text-muted)] mt-0.5">
              {dict.calls.subtitle}
            </p>
          </div>

          <LiquidGlassSegmentedDock<CallFilterTab>
            ariaLabel="Lọc lịch sử cuộc gọi"
            size="sm"
            fullWidth={false}
            equalWidth={false}
            value={filterTab}
            onChange={setFilterTab}
            options={[
              { id: 'all', label: dict.calls.filterAll, badge: callHistory.length },
              { id: 'missed', label: dict.calls.filterMissed, badge: missedCount },
            ]}
          />
        </div>

        <div className="relative">
          <Search
            strokeWidth={TAMI_ICON_STROKE}
            className="w-4 h-4 text-[var(--tami-text-muted)] absolute left-4 top-1/2 -translate-y-1/2"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={dict.common.search}
            className="w-full min-h-[42px] pl-11 pr-4 rounded-full tami-glass-subtle border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]/50"
          />
        </div>
      </GlassCard>

      {!isAuthenticated && (
        <GlassCard padding="md" className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-sm font-bold text-[var(--tami-text-primary)]">
              {dict.calls.title}
            </p>
            <p className="text-xs text-[var(--tami-text-muted)]">
              {dict.calls.emptyDesc}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('login')}
            className="min-h-[40px] px-5 rounded-full tami-gradient text-white text-xs font-bold shadow-sm"
          >
            {dict.nav.login}
          </button>
        </GlassCard>
      )}

      {/* Quick Call Contacts */}
      {isAuthenticated && quickContacts.length > 0 && (
        <GlassCard padding="md" className="space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--tami-text-muted)]">
            {dict.chat.tabCalls}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {quickContacts.map((contact) => (
              <div
                key={contact.conversationId}
                className="p-3 rounded-3xl tami-glass-subtle flex items-center justify-between gap-2.5"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!contact.conversationId.startsWith('conv-')) {
                      openUserProfile(contact.peerId);
                    }
                  }}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                >
                  <Avatar src={contact.avatarUrl} name={contact.displayName} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[var(--tami-text-primary)] truncate inline-flex items-center gap-1 max-w-full">
                      <span className="truncate">{contact.displayName}</span>
                      {contact.isVerified && (
                        <VerifiedGradientBadge
                          type={verifiedUsersMap[contact.peerId]?.verificationType || 'personal'}
                          size={12}
                          businessName={verifiedUsersMap[contact.peerId]?.businessLegalName}
                        />
                      )}
                    </p>
                    <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                      @{contact.username}
                    </p>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={callingPeerId !== null}
                    onClick={() =>
                      void handleStartCall(
                        contact.peerId,
                        contact.displayName,
                        false,
                        contact.conversationId,
                        contact.avatarUrl
                      )
                    }
                    aria-label={dict.calls.voiceCall}
                    title={dict.calls.voiceCall}
                    className="p-1.5 bg-transparent border-0 rounded-none flex items-center justify-center text-[var(--tami-text-primary)] hover:text-white transition-transform active:scale-90 disabled:opacity-50"
                  >
                    <SolidPhoneSvgIcon size={17} />
                  </button>
                  <button
                    type="button"
                    disabled={callingPeerId !== null}
                    onClick={() =>
                      void handleStartCall(
                        contact.peerId,
                        contact.displayName,
                        true,
                        contact.conversationId,
                        contact.avatarUrl
                      )
                    }
                    aria-label={dict.calls.videoCall}
                    title={dict.calls.videoCall}
                    className="p-1.5 bg-transparent border-0 rounded-none flex items-center justify-center text-[var(--tami-text-primary)] hover:text-[#4ADE80] transition-transform active:scale-90 disabled:opacity-50"
                  >
                    <SolidVideoSvgIcon size={19} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Recent Call History */}
      <GlassCard padding="none" className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--tami-divider)] flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--tami-text-muted)]">
            {dict.calls.title}
          </span>
          <span className="text-[11px] font-semibold text-[var(--tami-text-muted)] tabular-nums">
            {filteredCalls.length}
          </span>
        </div>

        {filteredCalls.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<SolidPhoneSvgIcon size={20} className="w-5 h-5" />}
              title={dict.calls.emptyTitle}
              description={
                filterTab === 'missed' ? dict.calls.emptyMissedDesc : dict.calls.emptyDesc
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-[var(--tami-divider)]">
            {filteredCalls.map((item) => {
              const outgoing = item.callerId === currentUser.id;
              const peerId = outgoing ? item.calleeId : item.callerId;
              const rawPeerName = outgoing ? item.calleeName : item.callerName;
              const peerName = resolveDisplayName(peerId, rawPeerName);
              const peerAvatar = outgoing ? item.calleeAvatar : item.callerAvatar;
              const isMissed = item.status === 'missed' || item.status === 'rejected';
              const verified = peerId ? verifiedUsersMap[peerId] : undefined;
              const timeStr = new Date(item.startedAtMs).toLocaleString(locale, {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              });

              return (
                <div
                  key={item.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[var(--tami-glass-subtle)] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => peerId && openUserProfile(peerId)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <Avatar src={peerAvatar} name={peerName} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[var(--tami-text-primary)] truncate inline-flex items-center gap-1 max-w-full">
                        <span className="truncate">{peerName}</span>
                        {verified?.verificationStatus === 'verified' && (
                          <VerifiedGradientBadge
                            type={verified.verificationType || 'personal'}
                            size={13}
                            businessName={verified.businessLegalName}
                          />
                        )}
                      </p>
                      <p
                        className={`text-xs flex items-center gap-1.5 mt-0.5 ${
                          isMissed
                            ? 'text-red-400 font-semibold'
                            : 'text-[var(--tami-text-muted)]'
                        }`}
                      >
                        {isMissed ? (
                          <PhoneMissed strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0" />
                        ) : outgoing ? (
                          <PhoneOutgoing strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                        ) : (
                          <PhoneIncoming strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                        )}
                        <span className="truncate tabular-nums">
                          {isMissed
                            ? item.status === 'rejected'
                              ? dict.calls.rejected
                              : dict.calls.missed
                            : item.durationSeconds > 0
                              ? formatCallDuration(item.durationSeconds)
                              : dict.calls.endedMsg}{' '}
                          · {timeStr}
                        </span>
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={callingPeerId !== null}
                      onClick={() =>
                        void handleStartCall(
                          peerId,
                          peerName,
                          false,
                          item.conversationId,
                          peerAvatar
                        )
                      }
                      aria-label={dict.calls.voiceCall}
                      title={dict.calls.voiceCall}
                      className="p-1.5 bg-transparent border-0 rounded-none flex items-center justify-center text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] transition-transform active:scale-90 disabled:opacity-50"
                    >
                      <SolidPhoneSvgIcon size={18} />
                    </button>
                    <button
                      type="button"
                      disabled={callingPeerId !== null}
                      onClick={() =>
                        void handleStartCall(
                          peerId,
                          peerName,
                          true,
                          item.conversationId,
                          peerAvatar
                        )
                      }
                      aria-label={dict.calls.videoCall}
                      title={dict.calls.videoCall}
                      className="p-1.5 bg-transparent border-0 rounded-none flex items-center justify-center text-[var(--tami-text-secondary)] hover:text-[#4ADE80] transition-transform active:scale-90 disabled:opacity-50"
                    >
                      <SolidVideoSvgIcon size={20} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>
    </motion.div>
  );
}
