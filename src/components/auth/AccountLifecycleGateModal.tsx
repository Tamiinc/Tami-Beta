import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  LogOut,
  MailCheck,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { auth } from '@/src/lib/firebase/config';
import {
  reloadCurrentAuthUser,
  sendVerificationEmailToCurrentUser,
} from '@/src/lib/firebase/authService';
import {
  reactivateAccount,
  recoverAccountDeletion,
  sendAccountOtp,
} from '@/src/lib/firebase/accountLifecycleService';
import type { AccountLifecycleState } from '@/src/types/tami';

interface AccountLifecycleGateModalProps {
  lifecycle: AccountLifecycleState;
  onRestored: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function AccountLifecycleGateModal({
  lifecycle,
  onRestored,
  onSignOut,
}: AccountLifecycleGateModalProps) {
  const [emailInput, setEmailInput] = useState(() => auth.currentUser?.email || '');
  const [otpInput, setOtpInput] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [maskedEmail, setMaskedEmail] = useState(lifecycle.maskedEmail || '');
  const [cooldownSec, setCooldownSec] = useState(0);
  const [emailVerified, setEmailVerified] = useState<boolean>(() =>
    Boolean(lifecycle.emailVerified || auth.currentUser?.emailVerified)
  );
  const [isSendingVerify, setIsSendingVerify] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [infoText, setInfoText] = useState('');

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setInterval(() => {
      setCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [cooldownSec]);

  const status = lifecycle.account_status;
  const isDeactivated = status === 'deactivated';
  const isDeletionPending = status === 'deletion_pending';
  const isIrreversible = status === 'deletion_processing' || status === 'deleted';
  const recoveryEligible = isDeletionPending && lifecycle.recoveryEligible !== false;

  const daysRemaining = lifecycle.recovery_deadline
    ? Math.max(
        0,
        Math.ceil((Date.parse(lifecycle.recovery_deadline) - Date.now()) / (24 * 60 * 60 * 1000))
      )
    : 0;

  const formatDate = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const handleSendVerifyEmail = async () => {
    setErrorText('');
    setInfoText('');
    setIsSendingVerify(true);
    try {
      await sendVerificationEmailToCurrentUser();
      setInfoText('Đã gửi email xác minh. Sau khi xác minh, hãy bấm "Kiểm tra lại".');
    } catch (err: any) {
      setErrorText(err?.message || 'Không thể gửi email xác minh.');
    } finally {
      setIsSendingVerify(false);
    }
  };

  const handleRecheckVerify = async () => {
    setErrorText('');
    setInfoText('');
    setIsBusy(true);
    try {
      const res = await reloadCurrentAuthUser();
      setEmailVerified(res.emailVerified);
      if (res.emailVerified) {
        setInfoText('Email đã được xác minh! Bạn có thể yêu cầu mã OTP ngay.');
      } else {
        setErrorText('Email vẫn chưa xác minh. Hãy kiểm tra hộp thư đến hoặc thư rác.');
      }
    } catch (err: any) {
      setErrorText(err?.message || 'Không thể kiểm tra lại xác minh email.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendOtp = async () => {
    setErrorText('');
    setInfoText('');
    if (!emailVerified) {
      setErrorText('Email chưa được xác minh. Vui lòng xác minh email trước.');
      return;
    }
    const cleanEmail = emailInput.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorText('Vui lòng nhập email đã đăng ký của tài khoản để nhận mã OTP.');
      return;
    }

    setIsBusy(true);
    try {
      const purpose = isDeactivated ? 'reactivate' : 'recover_delete';
      const res = await sendAccountOtp({ purpose, email: cleanEmail });
      setMaskedEmail(res.maskedEmail);
      setOtpSent(true);
      setCooldownSec(res.cooldownSeconds || 60);
      setInfoText(`Đã gửi mã OTP 6 chữ số tới ${res.maskedEmail}.`);
    } catch (err: any) {
      if (typeof err?.retryAfterSeconds === 'number') {
        setCooldownSec(err.retryAfterSeconds);
      }
      setErrorText(err?.message || 'Không thể gửi mã OTP khôi phục.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleVerifyAndRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText('');
    setInfoText('');
    const cleanOtp = otpInput.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorText('Mã OTP phải gồm đúng 6 chữ số.');
      return;
    }
    setIsBusy(true);
    try {
      const cleanEmail = emailInput.trim();
      if (isDeactivated) {
        await reactivateAccount({ otp: cleanOtp, email: cleanEmail });
      } else {
        await recoverAccountDeletion({ otp: cleanOtp, email: cleanEmail });
      }
      await onRestored();
    } catch (err: any) {
      setErrorText(err?.message || 'Xác minh OTP không thành công.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-[var(--tami-canvas)]/95 backdrop-blur-2xl flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-md rounded-[32px] tami-glass-strong border border-[var(--tami-glass-border)] shadow-2xl p-6 sm:p-7 space-y-5 my-auto">
        <div className="flex items-start gap-3">
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
              isDeactivated
                ? 'bg-amber-500/15 text-amber-500'
                : 'bg-red-500/15 text-red-500'
            }`}
          >
            {isDeactivated ? (
              <RotateCcw className="w-5 h-5" />
            ) : isDeletionPending ? (
              <Clock className="w-5 h-5" />
            ) : (
              <ShieldAlert className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold text-[var(--tami-text-primary)] leading-snug">
              {isDeactivated
                ? 'Tài khoản đang bị vô hiệu hóa'
                : isDeletionPending
                  ? 'Tài khoản đang chờ xóa vĩnh viễn'
                  : 'Tài khoản đã bị xóa vĩnh viễn'}
            </h1>
            <p className="text-xs text-[var(--tami-text-secondary)] mt-1 leading-relaxed">
              {isDeactivated
                ? 'Hồ sơ và dữ liệu của bạn vẫn được giữ nguyên. Xác thực email bằng OTP để kích hoạt lại và tiếp tục dùng Tami Chat.'
                : isDeletionPending
                  ? 'Bạn vẫn có thể hủy yêu cầu xóa và khôi phục toàn bộ dữ liệu trước khi hết thời hạn 30 ngày.'
                  : 'Quá trình xóa vĩnh viễn đã bắt đầu hoặc hoàn tất. Tài khoản này không thể khôi phục.'}
            </p>
          </div>
        </div>

        {isDeletionPending && (
          <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--tami-text-muted)]">Yêu cầu xóa lúc:</span>
              <span className="font-bold text-[var(--tami-text-primary)]">
                {formatDate(lifecycle.deletion_requested_at)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--tami-text-muted)]">Xóa vĩnh viễn dự kiến:</span>
              <span className="font-bold text-red-500">
                {formatDate(lifecycle.deletion_scheduled_at)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-red-500/20">
              <span className="text-[var(--tami-text-muted)]">Thời gian khôi phục còn lại:</span>
              <span className="font-extrabold text-amber-500 tabular-nums">
                {recoveryEligible ? `${daysRemaining} ngày` : 'Đã hết hạn'}
              </span>
            </div>
          </div>
        )}

        {(isIrreversible || (isDeletionPending && !recoveryEligible)) ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/35 flex items-start gap-2.5 text-xs text-red-400">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Thời hạn khôi phục 30 ngày đã kết thúc hoặc hệ thống đang/đã hoàn tất xóa dữ liệu vĩnh viễn.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="w-full min-h-[44px] rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" />
              <span>Đăng xuất</span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleVerifyAndRestore} className="space-y-3.5">
            {!emailVerified && (
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 space-y-2 text-xs">
                <p className="font-bold text-amber-500 flex items-center gap-1.5">
                  <MailCheck className="w-4 h-4" />
                  <span>Cần xác minh email trước khi nhận OTP</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isSendingVerify}
                    onClick={handleSendVerifyEmail}
                    className="min-h-[34px] px-3 rounded-full bg-amber-500 text-black font-bold"
                  >
                    {isSendingVerify ? 'Đang gửi...' : 'Gửi email xác minh'}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleRecheckVerify}
                    className="min-h-[34px] px-3 rounded-full tami-glass-subtle font-bold inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Kiểm tra lại</span>
                  </button>
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="tamiRestoreEmail"
                className="block text-[11px] font-extrabold uppercase tracking-wider text-[var(--tami-text-muted)] mb-1.5"
              >
                Email đã đăng ký ({maskedEmail || 'Xác nhận email'})
              </label>
              <input
                id="tamiRestoreEmail"
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="email@cuaban.com"
                className="w-full px-4 py-2.5 rounded-full bg-black/30 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] focus:outline-none focus:border-[#22C55E]"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={isBusy || !emailVerified || cooldownSec > 0}
                onClick={handleSendOtp}
                className="min-h-[38px] px-4 rounded-full tami-glass-subtle border border-[var(--tami-glass-border)] text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#22C55E]" />
                <span>
                  {cooldownSec > 0
                    ? `Gửi lại OTP (${cooldownSec}s)`
                    : otpSent
                      ? 'Gửi lại mã OTP'
                      : 'Gửi mã OTP về email'}
                </span>
              </button>
              {otpSent && (
                <span className="text-[11px] font-bold text-emerald-500 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Đã gửi</span>
                </span>
              )}
            </div>

            {otpSent && (
              <div>
                <label
                  htmlFor="tamiRestoreOtp"
                  className="block text-[11px] font-extrabold uppercase tracking-wider text-[var(--tami-text-muted)] mb-1.5"
                >
                  Nhập mã OTP 6 chữ số
                </label>
                <input
                  id="tamiRestoreOtp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-4 py-3 rounded-2xl bg-black/30 border border-[var(--tami-glass-border)] text-center text-lg font-black tracking-[0.45em] text-[var(--tami-text-primary)] focus:outline-none focus:border-[#22C55E]"
                />
              </div>
            )}

            {errorText && (
              <p role="alert" className="text-xs font-bold text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-2xl">
                {errorText}
              </p>
            )}
            {infoText && (
              <p role="status" className="text-xs font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 rounded-2xl">
                {infoText}
              </p>
            )}

            <div className="pt-1 space-y-2.5">
              {otpSent && (
                <button
                  type="submit"
                  disabled={isBusy || otpInput.length !== 6}
                  className="w-full min-h-[44px] rounded-full tami-gradient text-white text-xs font-extrabold shadow-lg disabled:opacity-50"
                >
                  {isBusy
                    ? 'Đang xác minh OTP...'
                    : isDeactivated
                      ? 'Kích hoạt lại tài khoản'
                      : 'Khôi phục tài khoản & Hủy xóa'}
                </button>
              )}

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onSignOut()}
                className="w-full min-h-[40px] rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] inline-flex items-center justify-center gap-2"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Đăng xuất / Dùng tài khoản khác</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
