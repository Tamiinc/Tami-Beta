import React, { useEffect, useState } from 'react';
import { Delete, KeyRound, Lock, RotateCcw } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { useLanguage } from '@/src/context/LanguageContext';

export type HiddenChatPinMode = 'create' | 'unlock' | 'change';

interface HiddenChatPinModalProps {
  open: boolean;
  mode: HiddenChatPinMode;
  onClose: () => void;
  onCreatePin: (pin: string) => Promise<void>;
  onVerifyPin: (pin: string) => Promise<boolean>;
  onChangePin?: (newPin: string) => Promise<void>;
}

const KEYPAD_ROWS: Array<Array<{ key: string; sub?: string; type: 'digit' | 'clear' | 'backspace' }>> = [
  [
    { key: '1', type: 'digit' },
    { key: '2', sub: 'ABC', type: 'digit' },
    { key: '3', sub: 'DEF', type: 'digit' },
  ],
  [
    { key: '4', sub: 'GHI', type: 'digit' },
    { key: '5', sub: 'JKL', type: 'digit' },
    { key: '6', sub: 'MNO', type: 'digit' },
  ],
  [
    { key: '7', sub: 'PQRS', type: 'digit' },
    { key: '8', sub: 'TUV', type: 'digit' },
    { key: '9', sub: 'WXYZ', type: 'digit' },
  ],
  [
    { key: 'C', type: 'clear' },
    { key: '0', type: 'digit' },
    { key: 'DEL', type: 'backspace' },
  ],
];

export function HiddenChatPinModal({
  open,
  mode,
  onClose,
  onCreatePin,
  onVerifyPin,
  onChangePin,
}: HiddenChatPinModalProps) {
  const { dict } = useLanguage();
  const [step, setStep] = useState<'verify_old' | 'enter_new' | 'confirm_new' | 'unlock'>('unlock');
  const [digits, setDigits] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);

  useEffect(() => {
    if (!open) return;
    setDigits('');
    setFirstPin('');
    setErrorMsg('');
    setBusy(false);
    if (mode === 'create') {
      setStep('enter_new');
    } else if (mode === 'change') {
      setStep('verify_old');
    } else {
      setStep('unlock');
    }
  }, [open, mode]);

  const triggerError = (msg: string) => {
    setErrorMsg(msg);
    setDigits('');
    setShakeKey((k) => k + 1);
  };

  const processCompletePin = async (pin: string) => {
    if (busy || pin.length !== 6) return;
    setBusy(true);
    setErrorMsg('');

    try {
      if (step === 'unlock') {
        const ok = await onVerifyPin(pin);
        if (!ok) {
          triggerError(dict.hiddenPin.wrongPinError);
        } else {
          onClose();
        }
      } else if (step === 'verify_old') {
        const ok = await onVerifyPin(pin);
        if (!ok) {
          triggerError(dict.hiddenPin.wrongPinError);
        } else {
          setDigits('');
          setStep('enter_new');
        }
      } else if (step === 'enter_new') {
        setFirstPin(pin);
        setDigits('');
        setStep('confirm_new');
      } else if (step === 'confirm_new') {
        if (pin !== firstPin) {
          setFirstPin('');
          setStep('enter_new');
          triggerError(dict.hiddenPin.mismatchError);
        } else {
          if (mode === 'change' && onChangePin) {
            await onChangePin(pin);
          } else {
            await onCreatePin(pin);
          }
          onClose();
        }
      }
    } catch (err: any) {
      triggerError(err?.message || dict.hiddenPin.wrongPinError);
    } finally {
      setBusy(false);
    }
  };

  const handlePressDigit = (d: string) => {
    if (busy || digits.length >= 6) return;
    const next = digits + d;
    setDigits(next);
    setErrorMsg('');
    if (next.length === 6) {
      window.setTimeout(() => {
        void processCompletePin(next);
      }, 90);
    }
  };

  const handleBackspace = () => {
    if (busy || digits.length === 0) return;
    setDigits((prev) => prev.slice(0, -1));
    setErrorMsg('');
  };

  const handleClear = () => {
    if (busy) return;
    setDigits('');
    setErrorMsg('');
  };

  // Support physical keyboard entry for desktop browsers
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handlePressDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const title =
    step === 'enter_new'
      ? mode === 'change'
        ? dict.hiddenPin.changeTitle
        : dict.hiddenPin.createTitle
      : step === 'confirm_new'
        ? dict.hiddenPin.confirmTitle
        : step === 'verify_old'
          ? dict.hiddenPin.changeTitle
          : dict.hiddenPin.unlockTitle;

  const description =
    step === 'enter_new'
      ? dict.hiddenPin.createDesc
      : step === 'confirm_new'
        ? dict.hiddenPin.confirmDesc
        : dict.hiddenPin.unlockDesc;

  return (
    <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-sm" darkSurface>
      <div className="flex flex-col items-center text-center space-y-5 pt-1 pb-2">
        <div className="w-12 h-12 rounded-full tami-gradient text-white flex items-center justify-center shadow-[0_8px_22px_rgba(22,163,74,0.40)]">
          {step === 'unlock' ? (
            <Lock className="w-5 h-5" />
          ) : (
            <KeyRound className="w-5 h-5" />
          )}
        </div>

        <p className="text-xs sm:text-sm text-[var(--tami-text-secondary)] max-w-[270px] leading-relaxed">
          {description}
        </p>

        {/* 6 Circular PIN Dots */}
        <div
          key={shakeKey}
          className={`flex items-center justify-center gap-3 py-1 ${
            errorMsg ? 'animate-[shake_0.28s_ease-in-out]' : ''
          }`}
          aria-label="PIN progress"
        >
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const filled = idx < digits.length;
            return (
              <span
                key={idx}
                className={`w-4 h-4 rounded-full transition-all duration-150 ${
                  filled
                    ? 'scale-110 bg-gradient-to-br from-[#4ADE80] via-[#22C55E] to-[#DC2626] shadow-[0_0_12px_rgba(34,197,94,0.65)] ring-2 ring-white/30'
                    : 'bg-black/55 border border-white/15 shadow-[inset_0_2px_5px_rgba(0,0,0,0.75)]'
                }`}
              />
            );
          })}
        </div>

        {errorMsg ? (
          <p role="alert" className="text-xs font-bold text-red-400 min-h-[18px]">
            {errorMsg}
          </p>
        ) : (
          <div className="min-h-[18px]" />
        )}

        {/* Tactile Circular Sunken Keypad */}
        <div className="grid grid-cols-3 gap-3.5 sm:gap-4 px-2 select-none">
          {KEYPAD_ROWS.flat().map((btn) => {
            if (btn.type === 'clear') {
              return (
                <button
                  key={btn.key}
                  type="button"
                  disabled={busy}
                  onClick={handleClear}
                  aria-label="Reset PIN input"
                  className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full aspect-square flex flex-col items-center justify-center text-[#B8BFD0] hover:text-white bg-gradient-to-b from-[#0f131d] to-[#1d2232] border border-white/10 shadow-[inset_0_4px_10px_rgba(0,0,0,0.75),inset_0_-1px_2px_rgba(255,255,255,0.14),0_1px_0_rgba(255,255,255,0.08)] active:translate-y-0.5 active:scale-95 active:shadow-[inset_0_7px_16px_rgba(0,0,0,0.9)] transition-all disabled:opacity-45"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              );
            }
            if (btn.type === 'backspace') {
              return (
                <button
                  key={btn.key}
                  type="button"
                  disabled={busy}
                  onClick={handleBackspace}
                  aria-label="Backspace"
                  className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full aspect-square flex flex-col items-center justify-center text-[#B8BFD0] hover:text-white bg-gradient-to-b from-[#0f131d] to-[#1d2232] border border-white/10 shadow-[inset_0_4px_10px_rgba(0,0,0,0.75),inset_0_-1px_2px_rgba(255,255,255,0.14),0_1px_0_rgba(255,255,255,0.08)] active:translate-y-0.5 active:scale-95 active:shadow-[inset_0_7px_16px_rgba(0,0,0,0.9)] transition-all disabled:opacity-45"
                >
                  <Delete className="w-5 h-5" />
                </button>
              );
            }
            return (
              <button
                key={btn.key}
                type="button"
                disabled={busy}
                onClick={() => handlePressDigit(btn.key)}
                className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full aspect-square flex flex-col items-center justify-center text-[#F4F6FB] bg-gradient-to-b from-[#0e121c] to-[#1c2233] hover:brightness-110 border border-white/10 shadow-[inset_0_4px_11px_rgba(0,0,0,0.78),inset_0_-1px_2px_rgba(255,255,255,0.16),0_1px_0_rgba(255,255,255,0.09)] active:translate-y-0.5 active:scale-95 active:shadow-[inset_0_7px_16px_rgba(0,0,0,0.92)] transition-all disabled:opacity-45"
              >
                <span className="text-xl sm:text-2xl font-bold leading-none tabular-nums">
                  {btn.key}
                </span>
                {btn.sub && (
                  <span className="text-[8px] font-bold tracking-[0.14em] text-[var(--tami-text-muted)] mt-0.5">
                    {btn.sub}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="px-5 py-2 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] transition-colors"
        >
          {dict.common.cancel}
        </button>
      </div>
    </Modal>
  );
}
