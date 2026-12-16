import React, { useEffect, useState } from 'react';
import { Fingerprint, KeyRound, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import {
  isPlatformBiometricSupported,
  verifyChatLockBiometric,
  verifySaltedPin,
  type ChatLockSecurityConfig,
} from '@/src/lib/security/chatLock';

export type ChatLockModalMode = 'setup_and_lock' | 'unlock' | 'remove_lock' | 'setup_only';

interface ChatLockModalProps {
  open: boolean;
  mode: ChatLockModalMode;
  conversationName?: string;
  securityConfig: ChatLockSecurityConfig | null;
  onClose: () => void;
  onSavePin: (pin: string, enableBiometric: boolean) => Promise<void>;
  onVerified: () => Promise<void>;
}

export function ChatLockModal({
  open,
  mode,
  conversationName,
  securityConfig,
  onClose,
  onSavePin,
  onVerified,
}: ChatLockModalProps) {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [enableBiometric, setEnableBiometric] = useState(false);
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isSetup = mode === 'setup_and_lock' || mode === 'setup_only' || !securityConfig?.hasPin;

  useEffect(() => {
    if (!open) return;
    setPin('');
    setConfirmPin('');
    setError('');
    setBusy(false);
    isPlatformBiometricSupported().then((supported) => {
      setBiometricSupported(supported);
      setEnableBiometric(supported);
    });
  }, [open, mode]);

  const handleBiometricVerify = async () => {
    if (!securityConfig?.webAuthnEnabled || !securityConfig.webAuthnCredentialId) return;
    setError('');
    setBusy(true);
    try {
      const ok = await verifyChatLockBiometric(securityConfig.webAuthnCredentialId);
      if (ok) {
        await onVerified();
        onClose();
      } else {
        setError('Xác thực sinh trắc học không thành công.');
      }
    } catch {
      setError('Không thể xác thực sinh trắc học lúc này. Vui lòng nhập mã PIN.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanPin = pin.trim();

    if (isSetup) {
      if (!/^\d{4,8}$/.test(cleanPin)) {
        setError('Mã PIN phải gồm 4 đến 8 chữ số.');
        return;
      }
      if (cleanPin !== confirmPin.trim()) {
        setError('Mã PIN xác nhận chưa khớp.');
        return;
      }

      setBusy(true);
      try {
        await onSavePin(cleanPin, enableBiometric && biometricSupported);
        onClose();
      } catch (err: any) {
        setError(err?.message || 'Không thể lưu khóa bảo mật đoạn chat.');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!cleanPin) {
      setError('Vui lòng nhập mã PIN để xác thực.');
      return;
    }

    setBusy(true);
    try {
      const valid = await verifySaltedPin(cleanPin, securityConfig);
      if (!valid) {
        setError('Mã PIN không chính xác.');
        setBusy(false);
        return;
      }
      await onVerified();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Xác thực thất bại.');
    } finally {
      setBusy(false);
    }
  };

  const title = isSetup
    ? 'Thiết lập khóa đoạn chat'
    : mode === 'remove_lock'
      ? 'Xác thực để gỡ khóa đoạn chat'
      : 'Mở khóa đoạn chat';

  return (
    <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-md" darkSurface>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="p-3.5 rounded-2xl tami-glass-subtle flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl tami-gradient-soft flex items-center justify-center text-[#4ADE80] shrink-0">
            {mode === 'remove_lock' ? (
              <Unlock strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
            ) : (
              <Lock strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0 text-xs space-y-1">
            <p className="font-bold text-[var(--tami-text-primary)]">
              {conversationName ? `Hội thoại: ${conversationName}` : 'Bảo vệ cuộc trò chuyện riêng tư'}
            </p>
            <p className="text-[var(--tami-text-secondary)] leading-relaxed">
              {isSetup
                ? 'Tạo mã PIN 4–8 chữ số (được băm PBKDF2-SHA256 kèm salt) để ẩn xem trước và khóa mở đoạn chat.'
                : mode === 'remove_lock'
                  ? 'Sau khi xác thực thành công, đoạn chat sẽ quay về danh sách thường và giữ nguyên toàn bộ lịch sử.'
                  : 'Cuộc trò chuyện này đã bị khóa. Nhập mã PIN hoặc xác thực thiết bị để đọc tin nhắn.'}
            </p>
          </div>
        </div>

        {!isSetup && securityConfig?.webAuthnEnabled && securityConfig.webAuthnCredentialId && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleBiometricVerify()}
            className="w-full min-h-[46px] px-4 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-400 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Fingerprint strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
            <span>Xác thực bằng Sinh trắc học / Khóa thiết bị</span>
          </button>
        )}

        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[var(--tami-text-secondary)]">
              {isSetup ? 'Mã PIN mới (4–8 chữ số)' : 'Nhập mã PIN'}
            </label>
            <div className="relative">
              <KeyRound
                strokeWidth={TAMI_ICON_STROKE}
                className="w-4 h-4 text-[var(--tami-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
              />
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                placeholder="••••"
                className="w-full min-h-[42px] pl-10 pr-4 rounded-xl tami-glass-subtle text-sm tracking-widest text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
              />
            </div>
          </div>

          {isSetup && (
            <>
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[var(--tami-text-secondary)]">
                  Xác nhận lại mã PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={8}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  className="w-full min-h-[42px] px-4 rounded-xl tami-glass-subtle text-sm tracking-widest text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
              </div>

              {biometricSupported && (
                <label className="flex items-center justify-between gap-3 p-3 rounded-xl tami-glass-subtle cursor-pointer text-xs">
                  <span className="flex items-center gap-2 font-semibold text-[var(--tami-text-primary)]">
                    <Fingerprint strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-500" />
                    <span>Kích hoạt thêm mở khóa sinh trắc học trên thiết bị này</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={enableBiometric}
                    onChange={(e) => setEnableBiometric(e.target.checked)}
                    className="w-4 h-4 accent-[#16A34A]"
                  />
                </label>
              )}
            </>
          )}
        </div>

        {error && (
          <p className="text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
          >
            Hủy
          </button>
          <GradientButton type="submit" size="sm" disabled={busy}>
            <ShieldCheck strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            <span>
              {busy
                ? 'Đang xử lý...'
                : isSetup
                  ? 'Lưu PIN & Khóa chat'
                  : mode === 'remove_lock'
                    ? 'Xác nhận gỡ khóa'
                    : 'Mở khóa'}
            </span>
          </GradientButton>
        </div>
      </form>
    </Modal>
  );
}
