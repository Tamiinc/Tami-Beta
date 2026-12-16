import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  MailCheck,
  PauseCircle,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { Modal } from '@/src/components/ui/Modal';
import { useAppState } from '@/src/context/AppStateContext';
import { auth } from '@/src/lib/firebase/config';
import {
  reloadCurrentAuthUser,
  sendVerificationEmailToCurrentUser,
} from '@/src/lib/firebase/authService';
import {
  confirmDeactivateAccount,
  confirmPermanentDeleteAccount,
  sendAccountOtp,
} from '@/src/lib/firebase/accountLifecycleService';

const EXACT_DELETION_WARNING =
  'Tài khoản của bạn sẽ được lên lịch xóa vĩnh viễn sau 30 ngày. Trong thời gian này, bạn vẫn có thể khôi phục tài khoản bằng cách xác thực email. Sau khi thời hạn kết thúc và quá trình xóa được hoàn tất, tài khoản sẽ không thể khôi phục.';

function maskEmailPreview(email?: string | null): string {
  const clean = (email || '').trim();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return clean || 'Chưa có email';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const maskedLocal =
    local.length <= 2 ? `${local[0] || '*'}*` : `${local.slice(0, 2)}${'*'.repeat(Math.min(5, local.length - 2))}`;
  return `${maskedLocal}@${domain}`;
}

type ActiveFlowMode = 'deactivate' | 'delete' | null;
type FlowStep = 'review' | 'otp';

export function AccountLifecycleSection() {
  const { isAuthenticated, currentUser, logoutSession, navigate, pushToast } = useAppState();

  const [flowMode, setFlowMode] = useState<ActiveFlowMode>(null);
  const [flowStep, setFlowStep] = useState<FlowStep>('review');
  const [deleteWarningChecked, setDeleteWarningChecked] = useState(false);

  const [emailVerified, setEmailVerified] = useState<boolean>(() =>
    Boolean(auth.currentUser?.emailVerified)
  );
  const [isCheckingVerification, setIsCheckingVerification] = useState(false);
  const [isSendingVerificationEmail, setIsSendingVerificationEmail] = useState(false);

  const [otpInput, setOtpInput] = useState('');
  const [maskedEmail, setMaskedEmail] = useState<string>(() =>
    maskEmailPreview(auth.currentUser?.email || currentUser.email)
  );
  const [cooldownSec, setCooldownSec] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [infoText, setInfoText] = useState('');

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setInterval(() => {
      setCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [cooldownSec]);

  const resetModal = (mode: ActiveFlowMode) => {
    setFlowMode(mode);
    setFlowStep('review');
    setDeleteWarningChecked(false);
    setOtpInput('');
    setErrorText('');
    setInfoText('');
    setCooldownSec(0);
    setEmailVerified(Boolean(auth.currentUser?.emailVerified));
    setMaskedEmail(maskEmailPreview(auth.currentUser?.email || currentUser.email));
  };

  const handleSendFirebaseVerification = async () => {
    setErrorText('');
    setInfoText('');
    setIsSendingVerificationEmail(true);
    try {
      await sendVerificationEmailToCurrentUser();
      setInfoText(
        'Đã gửi email xác minh địa chỉ email tới hộp thư của bạn. Hãy mở liên kết trong email rồi bấm "Kiểm tra lại".'
      );
    } catch (err: any) {
      setErrorText(err?.message || 'Không thể gửi email xác minh. Vui lòng thử lại.');
    } finally {
      setIsSendingVerificationEmail(false);
    }
  };

  const handleRecheckVerification = async () => {
    setErrorText('');
    setInfoText('');
    setIsCheckingVerification(true);
    try {
      const res = await reloadCurrentAuthUser();
      setEmailVerified(res.emailVerified);
      if (res.emailVerified) {
        setInfoText('Email đã được xác minh! Bạn có thể tiếp tục gửi mã OTP.');
      } else {
        setErrorText('Email vẫn chưa được xác minh. Vui lòng kiểm tra hộp thư (kể cả mục Spam).');
      }
    } catch (err: any) {
      setErrorText(err?.message || 'Không thể kiểm tra trạng thái xác minh email.');
    } finally {
      setIsCheckingVerification(false);
    }
  };

  const handleRequestOtp = async () => {
    if (!flowMode) return;
    setErrorText('');
    setInfoText('');

    if (!emailVerified) {
      setErrorText('Email tài khoản phải được xác minh trước khi nhận mã OTP.');
      return;
    }
    if (flowMode === 'delete' && !deleteWarningChecked) {
      setErrorText('Vui lòng đánh dấu xác nhận đã đọc kỹ cảnh báo xóa vĩnh viễn sau 30 ngày.');
      return;
    }

    setIsSubmitting(true);
    try {
      const purpose = flowMode === 'deactivate' ? 'deactivate' : 'delete_permanent';
      const res = await sendAccountOtp({
        purpose,
        confirmedWarning: flowMode === 'delete',
      });
      setMaskedEmail(res.maskedEmail);
      setCooldownSec(res.cooldownSeconds || 60);
      setFlowStep('otp');
      setOtpInput('');
      setInfoText(`Mã OTP 6 chữ số đã được gửi tới ${res.maskedEmail} (hiệu lực 10 phút).`);
    } catch (err: any) {
      if (typeof err?.retryAfterSeconds === 'number') {
        setCooldownSec(err.retryAfterSeconds);
      }
      setErrorText(err?.message || 'Không thể gửi mã OTP qua email. Trạng thái tài khoản không thay đổi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmActionWithOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!flowMode) return;
    setErrorText('');
    setInfoText('');

    const cleanOtp = otpInput.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorText('Vui lòng nhập đúng mã OTP gồm 6 chữ số.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (flowMode === 'deactivate') {
        await confirmDeactivateAccount({ otp: cleanOtp });
        setFlowMode(null);
        await logoutSession();
        pushToast(
          'Tài khoản đã được vô hiệu hóa và đăng xuất khỏi tất cả thiết bị. Bạn có thể kích hoạt lại bất cứ lúc nào.',
          'info'
        );
        navigate('login');
      } else {
        const res = await confirmPermanentDeleteAccount({
          otp: cleanOtp,
          confirmedWarning: true,
        });
        const scheduledDate = res.deletion_scheduled_at
          ? new Date(res.deletion_scheduled_at).toLocaleDateString('vi-VN')
          : '30 ngày nữa';
        setFlowMode(null);
        await logoutSession();
        pushToast(
          `Tài khoản đã chuyển sang trạng thái chờ xóa vĩnh viễn (dự kiến ${scheduledDate}) và đã đăng xuất khỏi tất cả thiết bị.`,
          'warning'
        );
        navigate('login');
      }
    } catch (err: any) {
      setErrorText(err?.message || 'Xác minh OTP thất bại. Vui lòng kiểm tra lại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const nowDate = new Date();
  const scheduledDateObj = new Date(nowDate.getTime() + 30 * 24 * 60 * 60 * 1000);
  const startDateLabel = nowDate.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const scheduledDateLabel = scheduledDateObj.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  return (
    <>
      <GlassCard padding="md" className="space-y-4 border border-red-500/20">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--tami-text-muted)]">
            Tài khoản và bảo mật
          </p>
          <h2 className="text-base font-bold text-[var(--tami-text-primary)] flex items-center gap-2 mt-0.5">
            <ShieldAlert className="w-4 h-4 text-red-500 shrink-0" />
            <span>8. Vô hiệu hóa hoặc xóa tài khoản</span>
          </h2>
          <p className="text-xs text-[var(--tami-text-secondary)] mt-1 leading-relaxed">
            Hai tùy chọn dưới đây được tách biệt hoàn toàn. Mọi thao tác đều yêu cầu xác thực OTP qua email đã đăng ký và tự động đăng xuất khỏi toàn bộ thiết bị.
          </p>
        </div>

        {!isAuthenticated || !auth.currentUser ? (
          <div className="p-3.5 rounded-2xl tami-glass-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-[var(--tami-text-secondary)]">
              Vui lòng đăng nhập tài khoản Tami Chat để quản lý vô hiệu hóa hoặc xóa vĩnh viễn tài khoản.
            </p>
            <button
              type="button"
              onClick={() => navigate('login')}
              className="min-h-[38px] px-4 rounded-full tami-gradient text-white text-xs font-bold shrink-0"
            >
              Đăng nhập ngay
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Option 1: Vô hiệu hóa tài khoản */}
            <div className="p-4 rounded-3xl tami-glass-subtle border border-amber-500/30 flex flex-col justify-between gap-3.5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                    <PauseCircle className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-[var(--tami-text-primary)]">
                    1. Vô hiệu hóa tài khoản
                  </h3>
                </div>
                <p className="text-xs text-[var(--tami-text-secondary)] leading-relaxed">
                  Tạm ngưng tài khoản và ẩn hoàn toàn hồ sơ, trạng thái trực tuyến, tin nhắn và cuộc gọi mới. Dữ liệu vẫn được giữ nguyên để kích hoạt lại bất kỳ lúc nào — không xóa sau 30 ngày.
                </p>
              </div>
              <button
                type="button"
                onClick={() => resetModal('deactivate')}
                className="w-full min-h-[42px] px-4 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-500 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                <span>Vô hiệu hóa tài khoản</span>
              </button>
            </div>

            {/* Option 2: Xóa vĩnh viễn tài khoản */}
            <div className="p-4 rounded-3xl bg-red-500/[0.06] border border-red-500/35 flex flex-col justify-between gap-3.5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-2xl bg-red-500/15 text-red-500 flex items-center justify-center shrink-0">
                    <Trash2 className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-red-500">
                    2. Xóa vĩnh viễn tài khoản
                  </h3>
                </div>
                <p className="text-xs text-[var(--tami-text-secondary)] leading-relaxed">
                  Lên lịch xóa vĩnh viễn tài khoản và toàn bộ dữ liệu sau thời hạn chờ 30 ngày. Có thể khôi phục bằng OTP email trong 30 ngày trước khi tiến trình xóa hoàn tất.
                </p>
              </div>
              <button
                type="button"
                onClick={() => resetModal('delete')}
                className="w-full min-h-[42px] px-4 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa vĩnh viễn tài khoản</span>
              </button>
            </div>
          </div>
        )}
      </GlassCard>

      {/* Separate Dedicated Modals for Deactivate vs Permanent Delete */}
      <Modal
        open={flowMode !== null}
        onClose={() => {
          if (!isSubmitting) setFlowMode(null);
        }}
        title={
          flowMode === 'deactivate'
            ? 'Vô hiệu hóa tài khoản (Tạm ngưng)'
            : 'Xóa vĩnh viễn tài khoản'
        }
        maxWidthClass="max-w-lg"
      >
        {flowMode && (
          <div className="space-y-4">
            {/* Email Verification Gate */}
            {!emailVerified && (
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <MailCheck className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <div className="text-xs text-[var(--tami-text-primary)] space-y-1">
                    <p className="font-bold">Email của bạn chưa được xác minh</p>
                    <p className="text-[var(--tami-text-secondary)] leading-relaxed">
                      Để bảo vệ tài khoản và gửi mã OTP chính xác tới {maskedEmail}, bạn cần xác minh địa chỉ email trước.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isSendingVerificationEmail}
                    onClick={handleSendFirebaseVerification}
                    className="min-h-[36px] px-3.5 rounded-full bg-amber-500 text-black text-xs font-bold disabled:opacity-50"
                  >
                    {isSendingVerificationEmail ? 'Đang gửi...' : 'Gửi email xác minh'}
                  </button>
                  <button
                    type="button"
                    disabled={isCheckingVerification}
                    onClick={handleRecheckVerification}
                    className="min-h-[36px] px-3.5 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isCheckingVerification ? 'animate-spin' : ''}`} />
                    <span>Kiểm tra lại</span>
                  </button>
                </div>
              </div>
            )}

            {flowStep === 'review' && flowMode === 'deactivate' && (
              <div className="space-y-4">
                <div className="p-3.5 rounded-2xl tami-glass-subtle border border-amber-500/30 space-y-2 text-xs">
                  <p className="font-bold text-amber-500">Khi vô hiệu hóa tài khoản:</p>
                  <ul className="space-y-1 text-[var(--tami-text-secondary)] list-disc pl-4">
                    <li>Tài khoản chuyển sang trạng thái <strong>&ldquo;deactivated&rdquo;</strong> và tự động đăng xuất khỏi tất cả thiết bị.</li>
                    <li>Hồ sơ, trạng thái trực tuyến và kết quả tìm kiếm sẽ bị ẩn khỏi người dùng khác (kể cả liên kết hồ sơ cũ).</li>
                    <li>Không thể gửi/nhận tin nhắn, cuộc gọi mới, đăng bài, đăng nhật ký hay tương tác.</li>
                    <li>Dữ liệu được giữ nguyên hoàn toàn — <strong>không kích hoạt xóa sau 30 ngày</strong>.</li>
                  </ul>
                </div>

                <div className="p-3 rounded-2xl tami-glass-subtle text-xs flex items-center justify-between gap-2">
                  <span className="text-[var(--tami-text-muted)]">Email nhận mã OTP:</span>
                  <span className="font-bold text-[var(--tami-text-primary)]">{maskedEmail}</span>
                </div>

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

                <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setFlowMode(null)}
                    className="min-h-[42px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)]"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting || !emailVerified}
                    onClick={handleRequestOtp}
                    className="min-h-[42px] px-5 rounded-full bg-amber-500 hover:bg-amber-600 text-black text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{isSubmitting ? 'Đang gửi OTP...' : 'Gửi mã OTP xác thực'}</span>
                  </button>
                </div>
              </div>
            )}

            {flowStep === 'review' && flowMode === 'delete' && (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/40 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                    <p className="text-xs sm:text-[13px] font-bold text-red-400 leading-relaxed">
                      {EXACT_DELETION_WARNING}
                    </p>
                  </div>
                </div>

                {/* Account & Schedule Summary */}
                <div className="p-3.5 rounded-2xl tami-glass-subtle border border-red-500/25 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--tami-text-muted)]">Tài khoản:</span>
                    <span className="font-bold text-[var(--tami-text-primary)] truncate">
                      {currentUser.name} (@{currentUser.username})
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--tami-text-muted)]">Email nhận OTP:</span>
                    <span className="font-bold text-[var(--tami-text-primary)]">{maskedEmail}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--tami-text-muted)]">Ngày bắt đầu chờ xóa:</span>
                    <span className="font-bold text-[var(--tami-text-primary)]">{startDateLabel}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--tami-text-muted)]">Ngày xóa vĩnh viễn dự kiến (+30 ngày):</span>
                    <span className="font-bold text-red-500">{scheduledDateLabel}</span>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 cursor-pointer p-3 rounded-2xl tami-glass-subtle border border-white/10">
                  <input
                    type="checkbox"
                    checked={deleteWarningChecked}
                    onChange={(e) => setDeleteWarningChecked(e.target.checked)}
                    className="mt-0.5 accent-red-600 w-4 h-4 shrink-0"
                  />
                  <span className="text-xs text-[var(--tami-text-secondary)] leading-relaxed">
                    Tôi đã hiểu tài khoản sẽ bị đăng xuất khỏi tất cả thiết bị, tạm ngưng quyền sử dụng trong 30 ngày và sẽ bị xóa vĩnh viễn không thể khôi phục vào ngày {scheduledDateLabel} nếu tôi không khôi phục.
                  </span>
                </label>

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

                <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setFlowMode(null)}
                    className="min-h-[42px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)]"
                  >
                    Quay lại / Hủy
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting || !emailVerified || !deleteWarningChecked}
                    onClick={handleRequestOtp}
                    className="min-h-[42px] px-5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isSubmitting ? 'Đang gửi OTP...' : 'Xác nhận tiếp tục & Gửi OTP'}</span>
                  </button>
                </div>
              </div>
            )}

            {flowStep === 'otp' && (
              <form onSubmit={handleConfirmActionWithOtp} className="space-y-4">
                <div className="p-3.5 rounded-2xl tami-glass-subtle border border-white/10 space-y-1 text-xs">
                  <p className="font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>Nhập mã OTP 6 chữ số đã gửi tới {maskedEmail}</span>
                  </p>
                  <p className="text-[var(--tami-text-muted)]">
                    {flowMode === 'deactivate'
                      ? 'Tài khoản chỉ bị vô hiệu hóa sau khi mã OTP được xác minh hợp lệ.'
                      : 'Thời hạn chờ xóa 30 ngày chỉ bắt đầu sau khi mã OTP được xác minh thành công.'}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="tamiLifecycleOtpInput"
                    className="block text-[11px] font-extrabold uppercase tracking-wider text-[var(--tami-text-muted)] mb-1.5"
                  >
                    Mã xác thực OTP (6 chữ số)
                  </label>
                  <input
                    id="tamiLifecycleOtpInput"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full px-4 py-3 rounded-2xl bg-black/30 border border-[var(--tami-glass-border)] text-center text-lg font-black tracking-[0.45em] text-[var(--tami-text-primary)] focus:outline-none focus:border-[#22C55E]"
                  />
                </div>

                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    disabled={cooldownSec > 0 || isSubmitting}
                    onClick={handleRequestOtp}
                    className="font-bold text-[var(--tami-accent-text)] hover:underline disabled:opacity-50"
                  >
                    {cooldownSec > 0 ? `Gửi lại mã sau ${cooldownSec}s` : 'Gửi lại mã OTP'}
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      setFlowStep('review');
                      setErrorText('');
                    }}
                    className="text-[var(--tami-text-muted)] hover:text-[var(--tami-text-primary)] font-semibold"
                  >
                    Quay lại
                  </button>
                </div>

                {errorText && (
                  <p role="alert" className="text-xs font-bold text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-2xl">
                    {errorText}
                  </p>
                )}

                <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setFlowMode(null)}
                    className="min-h-[42px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)]"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || otpInput.length !== 6}
                    className={`min-h-[42px] px-5 rounded-full text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                      flowMode === 'deactivate'
                        ? 'bg-amber-500 hover:bg-amber-600 text-black'
                        : 'bg-red-600 hover:bg-red-700 text-white'
                    }`}
                  >
                    <span>
                      {isSubmitting
                        ? 'Đang xác minh...'
                        : flowMode === 'deactivate'
                          ? 'Xác nhận vô hiệu hóa tài khoản'
                          : 'Xác nhận lên lịch xóa vĩnh viễn'}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
