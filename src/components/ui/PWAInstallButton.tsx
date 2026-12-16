import React, { useState } from 'react';
import { Download, Share, Smartphone } from 'lucide-react';
import { usePWAInstall } from '@/src/hooks/usePWAInstall';
import { useLanguage } from '@/src/context/LanguageContext';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { language } = useLanguage();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  const installLabel =
    language === 'vi'
      ? compact
        ? 'Cài app'
        : 'Cài đặt ứng dụng Tami Chat'
      : compact
        ? 'Install'
        : 'Install Tami Chat App';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`tami-glass-btn min-h-[40px] px-3.5 rounded-xl text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[36px] px-3' : ''
        }`}
      >
        <Download className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0" />
        <span>{installLabel}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`tami-glass-btn min-h-[40px] px-3.5 rounded-xl text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
            compact ? 'min-h-[36px] px-3' : ''
          }`}
        >
          <Smartphone className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0" />
          <span>{installLabel}</span>
        </button>

        <Modal
          open={showIOSGuide}
          onClose={() => setShowIOSGuide(false)}
          title={
            language === 'vi'
              ? 'Cài đặt Tami Chat trên iPhone / iPad'
              : 'Install Tami Chat on iPhone / iPad'
          }
          maxWidthClass="max-w-sm"
        >
          <div className="space-y-4">
            <p className="text-sm text-[var(--tami-text-secondary)] leading-relaxed">
              {language === 'vi'
                ? 'Thêm Tami Chat vào Màn hình chính để mở toàn màn hình như ứng dụng gốc:'
                : 'Add Tami Chat to your Home Screen for a full-screen standalone experience:'}
            </p>
            <ol className="space-y-2.5 text-sm text-[var(--tami-text-primary)]">
              <li className="flex items-start gap-2.5">
                <span className="font-bold text-[var(--tami-accent-text)] tabular-nums">1.</span>
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  {language === 'vi' ? 'Chạm nút Chia sẻ' : 'Tap the Share button'}
                  <Share className="w-4 h-4 text-[var(--tami-accent-text)] inline" />
                  {language === 'vi' ? 'trên thanh Safari.' : 'in the Safari toolbar.'}
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="font-bold text-[var(--tami-accent-text)] tabular-nums">2.</span>
                <span>
                  {language === 'vi'
                    ? 'Cuộn xuống và chọn “Thêm vào MH chính” (Add to Home Screen).'
                    : 'Scroll down and tap “Add to Home Screen”.'}
                </span>
              </li>
            </ol>
            <div className="flex justify-end pt-1">
              <GradientButton size="sm" onClick={() => setShowIOSGuide(false)}>
                {language === 'vi' ? 'Đã hiểu' : 'Got it'}
              </GradientButton>
            </div>
          </div>
        </Modal>
      </>
    );
  }

  return null;
}
