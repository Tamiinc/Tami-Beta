import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidthClass?: string;
  darkSurface?: boolean;
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidthClass = 'max-w-lg',
  darkSurface = false,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${darkSurface ? 'dark [color-scheme:dark]' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 bg-black/72 backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className={`relative z-10 w-full ${maxWidthClass} rounded-3xl p-6 ${
              darkSurface
                ? 'bg-[#161923]/96 backdrop-blur-2xl border border-white/[0.10] text-[#F4F6FB] shadow-[0_24px_64px_rgba(0,0,0,0.68)]'
                : 'tami-glass-strong text-[var(--tami-text-primary)]'
            }`}
          >
            <div
              className={`flex items-center justify-between gap-4 pb-4 border-b ${
                darkSurface ? 'border-white/[0.08]' : 'border-[var(--tami-divider)]'
              }`}
            >
              <h2 className="text-lg font-bold tracking-tight">{title}</h2>
              <LiquidGlassCloseButton
                onClick={onClose}
                ariaLabel="Đóng"
                size="md"
                tone={darkSurface ? 'dark' : 'auto'}
              />
            </div>
            <div className="pt-4">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
