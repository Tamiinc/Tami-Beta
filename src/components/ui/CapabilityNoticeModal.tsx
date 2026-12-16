import React from 'react';
import { HardDrive, KeyRound, ShieldAlert } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { SolidPhoneSvgIcon, SolidVideoSvgIcon } from '@/src/components/ui/TamiIcons';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';

export function CapabilityNoticeModal() {
  const { activeCapabilityNotice, closeCapabilityNotice } = useAppState();
  const { dict } = useLanguage();

  if (!activeCapabilityNotice) return null;

  const content = dict.capabilities[activeCapabilityNotice];
  const Icon =
    activeCapabilityNotice === 'e2ee'
      ? ShieldAlert
      : activeCapabilityNotice === 'cloudflare_r2'
        ? HardDrive
        : activeCapabilityNotice === 'voice_call'
          ? SolidPhoneSvgIcon
          : activeCapabilityNotice === 'video_call'
            ? SolidVideoSvgIcon
            : KeyRound;

  return (
    <Modal
      open={Boolean(activeCapabilityNotice)}
      onClose={closeCapabilityNotice}
      title={content.title}
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl tami-gradient-soft border border-[var(--tami-glass-border)] flex items-center justify-center text-[#16A34A] dark:text-[#4ADE80] shrink-0">
            <Icon className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-bold text-[var(--tami-accent-text)]">{dict.capabilities.badge}</p>
            <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
              {content.summary}
            </p>
          </div>
        </div>

        <p className="text-sm text-[var(--tami-text-secondary)] leading-relaxed border-t border-[var(--tami-divider)] pt-4">
          {content.detail}
        </p>

        <div className="flex justify-end pt-2">
          <GradientButton size="sm" onClick={closeCapabilityNotice}>
            {dict.capabilities.closeAction}
          </GradientButton>
        </div>
      </div>
    </Modal>
  );
}
