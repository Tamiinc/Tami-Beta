import React, { useState } from 'react';
import { Check, Copy, Send, Share2 } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { Avatar } from '@/src/components/ui/Avatar';
import { TAMI_ICON_STROKE, VerifiedGradientBadge } from '@/src/components/ui/TamiIcons';
import { useAppState } from '@/src/context/AppStateContext';
import type { UserProfile, UserVerificationSummary } from '@/src/types/tami';

interface ProfileShareModalProps {
  open: boolean;
  onClose: () => void;
  profile: UserProfile;
  displayName: string;
  verification?: UserVerificationSummary;
}

export function ProfileShareModal({
  open,
  onClose,
  profile,
  displayName,
  verification,
}: ProfileShareModalProps) {
  const { conversations, sendChatMessage, isAuthenticated, pushToast } = useAppState();
  const [copied, setCopied] = useState(false);
  const [sentConvIds, setSentConvIds] = useState<string[]>([]);

  const profileUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/#/profile?uid=${encodeURIComponent(profile.id)}`
      : `/#/profile?uid=${encodeURIComponent(profile.id)}`;

  const handleCopy = async () => {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(profileUrl).catch(() => {});
    }
    setCopied(true);
    pushToast('Đã sao chép liên kết hồ sơ.', 'success');
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${displayName} (@${profile.username}) trên Tami Chat`,
          text: profile.bio || `Xem hồ sơ của ${displayName} trên Tami Chat`,
          url: profileUrl,
        });
      } catch {
        // User cancelled share sheet
      }
    } else {
      await handleCopy();
    }
  };

  const handleSendToChat = async (convId: string) => {
    if (!isAuthenticated) {
      pushToast('Vui lòng đăng nhập để chia sẻ vào cuộc trò chuyện.', 'warning');
      return;
    }
    try {
      await sendChatMessage(
        convId,
        `Hồ sơ ${displayName} (@${profile.username}): ${profileUrl}`
      );
      setSentConvIds((prev) => [...prev, convId]);
      pushToast('Đã gửi liên kết hồ sơ vào cuộc trò chuyện.', 'success');
    } catch {
      pushToast('Không thể gửi liên kết vào cuộc trò chuyện này.', 'error');
    }
  };

  const shareableConvs = conversations.filter((c) => !c.id.startsWith('conv-')).slice(0, 8);

  return (
    <Modal open={open} onClose={onClose} title="Chia sẻ hồ sơ" maxWidthClass="max-w-md">
      <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1 text-xs">
        <div className="p-3.5 rounded-2xl tami-glass-subtle flex items-center gap-3">
          <Avatar src={profile.avatarUrl} name={displayName} size="md" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5 truncate">
              <span className="truncate">{displayName}</span>
              {verification?.verificationStatus === 'verified' && (
                <VerifiedGradientBadge
                  type={verification.verificationType || 'personal'}
                  size={14}
                  businessName={verification.businessLegalName}
                />
              )}
            </p>
            <p className="text-xs text-[var(--tami-text-muted)] truncate">
              @{profile.username}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <label className="block font-bold text-[var(--tami-text-secondary)]">
            Liên kết trực tiếp
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={profileUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] truncate"
            />
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="min-h-[38px] px-3.5 rounded-xl tami-gradient text-white font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Đã chép' : 'Sao chép'}</span>
            </button>
          </div>

          {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="w-full min-h-[38px] px-4 rounded-xl tami-glass-subtle font-bold text-[var(--tami-text-primary)] hover:bg-[var(--tami-glass)] inline-flex items-center justify-center gap-2"
            >
              <Share2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
              <span>Chia sẻ qua ứng dụng khác</span>
            </button>
          )}
        </div>

        {isAuthenticated && shareableConvs.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[var(--tami-divider)]">
            <p className="font-bold text-[var(--tami-text-secondary)]">
              Gửi nhanh trong tin nhắn
            </p>
            <div className="divide-y divide-[var(--tami-divider)] max-h-48 overflow-y-auto">
              {shareableConvs.map((conv) => {
                const alreadySent = sentConvIds.includes(conv.id);
                return (
                  <div
                    key={conv.id}
                    className="py-2 flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        src={conv.participantAvatar}
                        name={conv.participantName}
                        size="sm"
                      />
                      <span className="font-bold truncate text-[var(--tami-text-primary)]">
                        {conv.participantName}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={alreadySent}
                      onClick={() => void handleSendToChat(conv.id)}
                      className={`min-h-[30px] px-3 rounded-lg font-bold inline-flex items-center gap-1 shrink-0 ${
                        alreadySent
                          ? 'tami-glass-subtle text-emerald-400'
                          : 'tami-glass-btn text-[var(--tami-text-primary)]'
                      }`}
                    >
                      {alreadySent ? <Check className="w-3 h-3" /> : <Send className="w-3 h-3" />}
                      <span>{alreadySent ? 'Đã gửi' : 'Gửi'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
