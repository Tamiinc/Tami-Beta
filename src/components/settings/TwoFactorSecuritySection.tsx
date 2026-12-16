import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Smartphone,
} from 'lucide-react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { Modal } from '@/src/components/ui/Modal';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { useAppState } from '@/src/context/AppStateContext';
import {
  getCurrentAuthProviderIds,
  reauthenticateCurrentUser,
} from '@/src/lib/firebase/authService';
import {
  cancelTwoFactorSetup,
  disableTwoFactor,
  fetchTwoFactorSessions,
  regenerateTwoFactorRecoveryCodes,
  revokeTwoFactorSession,
  startTwoFactorSetup,
  TwoFactorApiError,
  verifyTwoFactorSetup,
} from '@/src/lib/firebase/twoFactorService';
import type {
  TwoFactorDeviceSession,
  TwoFactorSetupPayload,
  TwoFactorStatus,
} from '@/src/types/tami';

type ActiveModalMode =
  | null
  | 'setup'
  | 'relink'
  | 'recovery_display'
  | 'regenerate_codes'
  | 'disable';

type PendingReauthAction =
  | { kind: 'setup'; mode: 'enable' | 'relink' }
  | { kind: 'regenerate_codes'; otp: string }
  | { kind: 'disable'; otp?: string; recoveryCode?: string };

function formatDateTimeVi(ms?: number | null): string {
  if (!ms || !Number.isFinite(ms)) return 'Chưa có';
  try {
    return new Date(ms).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return 'Vừa xong';
  }
}

function formatCountdown(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatLocationLabel(session: TwoFactorDeviceSession): string {
  const geo = [session.city, session.country].filter(Boolean).join(', ');
  if (geo && session.ipAddress) return `${geo} · ${session.ipAddress}`;
  if (geo) return geo;
  if (session.ipAddress) return `IP ${session.ipAddress}`;
  return 'Chưa xác định vị trí IP';
}

export function TwoFactorSecuritySection() {
  const {
    isAuthenticated,
    currentUser,
    twoFactorStatus,
    refreshTwoFactorStatus,
    refreshCurrentUserProfile,
    logoutSession,
    pushToast,
  } = useAppState();

  const [status, setStatus] = useState<TwoFactorStatus | null>(twoFactorStatus);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [sessions, setSessions] = useState<TwoFactorDeviceSession[]>([]);
  const [currentDeviceId, setCurrentDeviceId] = useState<string>('');
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [revokingTarget, setRevokingTarget] = useState<string | null>(null);

  // Modals & Flow State
  const [modalMode, setModalMode] = useState<ActiveModalMode>(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  // Setup / Relink State
  const [setupPayload, setSetupPayload] = useState<TwoFactorSetupPayload | null>(null);
  const [setupVerifyOtp, setSetupVerifyOtp] = useState('');
  const [setupExpiresSec, setSetupExpiresSec] = useState(0);
  const [relinkAuthMode, setRelinkAuthMode] = useState<'otp' | 'recovery'>('otp');
  const [relinkCurrentOtp, setRelinkCurrentOtp] = useState('');
  const [relinkRecoveryCode, setRelinkRecoveryCode] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Recovery Codes One-Time Display State
  const [displayRecoveryCodes, setDisplayRecoveryCodes] = useState<string[]>([]);
  const [recoverySavedAck, setRecoverySavedAck] = useState(false);

  // Regenerate / Disable Inputs
  const [actionOtpInput, setActionOtpInput] = useState('');
  const [disableUseRecovery, setDisableUseRecovery] = useState(false);
  const [disableRecoveryInput, setDisableRecoveryInput] = useState('');

  // Re-authentication sub-prompt
  const [reauthNeededFor, setReauthNeededFor] = useState<PendingReauthAction | null>(null);
  const [reauthPassword, setReauthPassword] = useState('');

  const providerIds = getCurrentAuthProviderIds();
  const hasPasswordProvider = providerIds.includes('password') || (!providerIds.includes('google.com') && !providerIds.includes('github.com'));

  const isGuestAccount = !isAuthenticated || !currentUser.id || currentUser.id.startsWith('user-');

  useEffect(() => {
    if (twoFactorStatus) {
      setStatus(twoFactorStatus);
    }
  }, [twoFactorStatus]);

  const loadAll = useCallback(async () => {
    if (isGuestAccount) return;
    setLoadingStatus(true);
    setLoadingSessions(true);
    try {
      const nextStatus = await refreshTwoFactorStatus();
      if (nextStatus) setStatus(nextStatus);
      const sessRes = await fetchTwoFactorSessions().catch(() => null);
      if (sessRes) {
        setSessions(sessRes.sessions);
        setCurrentDeviceId(sessRes.currentDeviceId);
      }
    } finally {
      setLoadingStatus(false);
      setLoadingSessions(false);
    }
  }, [isGuestAccount, refreshTwoFactorStatus]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!setupPayload?.expiresAtMs) {
      setSetupExpiresSec(0);
      return;
    }
    const tick = () => {
      setSetupExpiresSec(Math.max(0, Math.ceil((setupPayload.expiresAtMs - Date.now()) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [setupPayload?.expiresAtMs]);

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      window.setTimeout(() => setCopiedField((prev) => (prev === label ? null : prev)), 2000);
    } catch {
      pushToast('Không thể sao chép vào clipboard.', 'warning');
    }
  };

  const downloadRecoveryCodesTxt = (codes: string[]) => {
    const content = [
      'TAMI CHAT 27 — MÃ KHÔI PHỤC XÁC MINH HAI BƯỚC (2FA)',
      `Tài khoản: ${currentUser.email || currentUser.username || currentUser.id}`,
      `Thời gian tạo: ${new Date().toLocaleString('vi-VN')}`,
      '------------------------------------------------------',
      'Mỗi mã chỉ sử dụng được ĐÚNG 1 LẦN khi mất thiết bị Authenticator.',
      'Hãy bảo quản tệp này ở nơi an toàn và không chia sẻ cho bất kỳ ai.',
      '',
      ...codes.map((c, idx) => `${String(idx + 1).padStart(2, '0')}. ${c}`),
      '',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tami-chat-2fa-recovery-codes.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    pushToast('Đã tải xuống tệp mã khôi phục 2FA.', 'success');
  };

  const openSetupEnableFlow = async () => {
    setModalMode('setup');
    setModalError('');
    setSetupPayload(null);
    setSetupVerifyOtp('');
    setReauthNeededFor(null);
    setReauthPassword('');
    setBusy(true);
    try {
      const payload = await startTwoFactorSetup({ mode: 'enable', forceRefreshToken: true });
      setSetupPayload(payload);
    } catch (err: any) {
      if (err instanceof TwoFactorApiError && err.code === 'REAUTH_REQUIRED') {
        setReauthNeededFor({ kind: 'setup', mode: 'enable' });
      } else {
        setModalError(err?.message || 'Không thể khởi tạo thiết lập 2FA.');
      }
    } finally {
      setBusy(false);
    }
  };

  const openRelinkFlow = () => {
    setModalMode('relink');
    setModalError('');
    setSetupPayload(null);
    setSetupVerifyOtp('');
    setRelinkAuthMode('otp');
    setRelinkCurrentOtp('');
    setRelinkRecoveryCode('');
    setReauthNeededFor(null);
    setReauthPassword('');
  };

  const handleStartRelinkWithProof = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    if (relinkAuthMode === 'otp' && relinkCurrentOtp.replace(/\D/g, '').length !== 6) {
      setModalError('Vui lòng nhập mã OTP 6 chữ số từ ứng dụng Authenticator hiện tại.');
      return;
    }
    if (relinkAuthMode === 'recovery' && relinkRecoveryCode.trim().length < 8) {
      setModalError('Vui lòng nhập mã khôi phục dự phòng hợp lệ.');
      return;
    }
    setBusy(true);
    try {
      const payload = await startTwoFactorSetup({
        mode: 'relink',
        ...(relinkAuthMode === 'otp'
          ? { currentOtp: relinkCurrentOtp.replace(/\D/g, '').slice(0, 6) }
          : { recoveryCode: relinkRecoveryCode.trim().toUpperCase() }),
      });
      setSetupPayload(payload);
    } catch (err: any) {
      if (err instanceof TwoFactorApiError && err.code === 'REAUTH_REQUIRED') {
        setReauthNeededFor({ kind: 'setup', mode: 'relink' });
      } else {
        setModalError(err?.message || 'Không thể bắt đầu đổi Authenticator.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifySetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = setupVerifyOtp.replace(/\D/g, '').slice(0, 6);
    if (digits.length !== 6) {
      setModalError('Vui lòng nhập đủ 6 chữ số từ ứng dụng Google / Microsoft Authenticator.');
      return;
    }
    setModalError('');
    setBusy(true);
    try {
      const res = await verifyTwoFactorSetup({
        otp: digits,
        regenerateRecoveryCodes: setupPayload?.mode === 'enable',
      });
      await loadAll();
      await refreshCurrentUserProfile();
      if (Array.isArray(res.recoveryCodes) && res.recoveryCodes.length > 0) {
        setDisplayRecoveryCodes(res.recoveryCodes);
        setRecoverySavedAck(false);
        setModalMode('recovery_display');
      } else {
        setModalMode(null);
      }
      setSetupPayload(null);
      setSetupVerifyOtp('');
      pushToast(
        res.relinked
          ? 'Đã liên kết Authenticator mới và thu hồi các thiết bị cũ.'
          : 'Đã kích hoạt xác minh hai bước (2FA) thành công.',
        'success'
      );
    } catch (err: any) {
      setModalError(err?.message || 'Mã OTP 6 chữ số không đúng. Hãy thử mã mới nhất trên ứng dụng.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelIncompleteSetup = async () => {
    setBusy(true);
    try {
      await cancelTwoFactorSetup().catch(() => {});
      setSetupPayload(null);
      setSetupVerifyOtp('');
      setModalMode(null);
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateCodesSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = actionOtpInput.replace(/\D/g, '').slice(0, 6);
    if (digits.length !== 6) {
      setModalError('Vui lòng nhập mã OTP 6 chữ số từ ứng dụng Authenticator để xác nhận.');
      return;
    }
    setModalError('');
    setBusy(true);
    try {
      const res = await regenerateTwoFactorRecoveryCodes({
        otp: digits,
        forceRefreshToken: true,
      });
      setDisplayRecoveryCodes(res.recoveryCodes);
      setRecoverySavedAck(false);
      setActionOtpInput('');
      setModalMode('recovery_display');
      await loadAll();
      pushToast('Đã tạo bộ 10 mã khôi phục mới. Các mã cũ đã bị hủy.', 'success');
    } catch (err: any) {
      if (err instanceof TwoFactorApiError && err.code === 'REAUTH_REQUIRED') {
        setReauthNeededFor({ kind: 'regenerate_codes', otp: digits });
      } else {
        setModalError(err?.message || 'Không thể tạo lại mã khôi phục.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDisableTwoFactorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    const otpDigits = actionOtpInput.replace(/\D/g, '').slice(0, 6);
    const recovery = disableRecoveryInput.trim().toUpperCase();

    if (!disableUseRecovery && otpDigits.length !== 6) {
      setModalError('Vui lòng nhập đủ 6 chữ số từ ứng dụng Authenticator.');
      return;
    }
    if (disableUseRecovery && recovery.length < 8) {
      setModalError('Vui lòng nhập mã khôi phục hợp lệ.');
      return;
    }

    setBusy(true);
    try {
      await disableTwoFactor({
        ...(disableUseRecovery ? { recoveryCode: recovery } : { otp: otpDigits }),
        forceRefreshToken: true,
      });
      setModalMode(null);
      setActionOtpInput('');
      setDisableRecoveryInput('');
      await loadAll();
      await refreshCurrentUserProfile();
      pushToast('Đã tắt xác minh hai bước (2FA) cho tài khoản.', 'info');
    } catch (err: any) {
      if (err instanceof TwoFactorApiError && err.code === 'REAUTH_REQUIRED') {
        setReauthNeededFor({
          kind: 'disable',
          ...(disableUseRecovery ? { recoveryCode: recovery } : { otp: otpDigits }),
        });
      } else {
        setModalError(err?.message || 'Không thể tắt xác minh hai bước.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReauthSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!reauthNeededFor) return;
    if (hasPasswordProvider && !reauthPassword) {
      setModalError('Vui lòng nhập mật khẩu tài khoản để xác minh danh tính.');
      return;
    }
    setModalError('');
    setBusy(true);
    try {
      await reauthenticateCurrentUser(hasPasswordProvider ? { password: reauthPassword } : undefined);
      const pending = reauthNeededFor;
      setReauthNeededFor(null);
      setReauthPassword('');

      if (pending.kind === 'setup') {
        const payload = await startTwoFactorSetup({
          mode: pending.mode,
          forceRefreshToken: true,
        });
        setSetupPayload(payload);
      } else if (pending.kind === 'regenerate_codes') {
        const res = await regenerateTwoFactorRecoveryCodes({
          otp: pending.otp,
          forceRefreshToken: true,
        });
        setDisplayRecoveryCodes(res.recoveryCodes);
        setRecoverySavedAck(false);
        setActionOtpInput('');
        setModalMode('recovery_display');
        await loadAll();
        pushToast('Đã tạo bộ 10 mã khôi phục mới.', 'success');
      } else if (pending.kind === 'disable') {
        await disableTwoFactor({
          otp: pending.otp,
          recoveryCode: pending.recoveryCode,
          forceRefreshToken: true,
        });
        setModalMode(null);
        setActionOtpInput('');
        setDisableRecoveryInput('');
        await loadAll();
        await refreshCurrentUserProfile();
        pushToast('Đã tắt xác minh hai bước (2FA).', 'info');
      }
    } catch (err: any) {
      setModalError(
        err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential'
          ? 'Mật khẩu không chính xác. Vui lòng thử lại.'
          : err?.message || 'Xác minh lại danh tính thất bại.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSession = async (params: {
    scope: 'device' | 'all_other' | 'all';
    deviceId?: string;
    sessionId?: string;
    label?: string;
  }) => {
    const key =
      params.scope === 'device'
        ? `device:${params.deviceId || params.sessionId}`
        : `scope:${params.scope}`;
    setRevokingTarget(key);
    try {
      const res = await revokeTwoFactorSession({
        scope: params.scope,
        deviceId: params.deviceId,
        sessionId: params.sessionId,
      });
      if (params.scope === 'all' || res.revokedSelf) {
        pushToast('Phiên đăng nhập đã được thu hồi. Đang đăng xuất...', 'info');
        await logoutSession();
        return;
      }
      await loadAll();
      pushToast(
        params.scope === 'all_other'
          ? 'Đã đăng xuất toàn bộ các thiết bị khác.'
          : `Đã đăng xuất thiết bị ${params.label || ''}.`,
        'success'
      );
    } catch (err: any) {
      pushToast(err?.message || 'Không thể thu hồi phiên đăng nhập.', 'error');
    } finally {
      setRevokingTarget(null);
    }
  };

  if (isGuestAccount) {
    return null;
  }

  const enabled = Boolean(status?.enabled);
  const recoveryRemaining = status?.recoveryCodesRemaining ?? 0;

  return (
    <>
      <GlassCard padding="md" className="space-y-4">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[var(--tami-divider)] pb-3">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--tami-accent-text)]">
              Tài khoản và bảo mật
            </p>
            <h2 className="text-base font-bold text-[var(--tami-text-primary)] flex items-center gap-2 mt-0.5">
              <ShieldCheck className="w-4 h-4 text-[var(--tami-accent-text)]" strokeWidth={TAMI_ICON_STROKE} />
              <span>Xác minh hai bước (2FA)</span>
            </h2>
            <p className="text-xs text-[var(--tami-text-secondary)] mt-1 leading-relaxed">
              Bảo vệ tài khoản Tami Chat bằng mã OTP 6 chữ số từ Google Authenticator, Microsoft Authenticator hoặc ứng dụng TOTP chuẩn RFC 6238.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-3 py-1 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 ${
                enabled
                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/35'
                  : 'bg-amber-500/12 text-amber-400 border border-amber-500/30'
              }`}
            >
              {enabled ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Đang bật 2FA</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Chưa bật 2FA</span>
                </>
              )}
            </span>

            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loadingStatus}
              aria-label="Làm mới trạng thái 2FA"
              className="w-9 h-9 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] flex items-center justify-center text-[var(--tami-text-secondary)] disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loadingStatus ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Security Status Summary Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] space-y-1">
            <p className="text-[11px] font-bold text-[var(--tami-text-muted)]">Trạng thái Authenticator</p>
            <p className="text-sm font-bold text-[var(--tami-text-primary)]">
              {enabled ? 'Đã liên kết TOTP' : 'Chưa liên kết'}
            </p>
            <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
              {enabled && status?.maskedSecret
                ? `Khóa: ${status.maskedSecret}`
                : 'Google / Microsoft Authenticator'}
            </p>
          </div>

          <div className="p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] space-y-1">
            <p className="text-[11px] font-bold text-[var(--tami-text-muted)]">Mã khôi phục dự phòng</p>
            <p className="text-sm font-bold text-[var(--tami-text-primary)]">
              {enabled ? `${recoveryRemaining} / 10 mã còn lại` : 'Chưa tạo'}
            </p>
            <p className="text-[11px] text-[var(--tami-text-muted)]">
              {enabled && status?.authenticatorLinkedAtMs
                ? `Liên kết: ${formatDateTimeVi(status.authenticatorLinkedAtMs)}`
                : 'Tự động tạo 10 mã khi bật'}
            </p>
          </div>

          <div className="p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] space-y-1">
            <p className="text-[11px] font-bold text-[var(--tami-text-muted)]">Phiên thiết bị tin cậy</p>
            <p className="text-sm font-bold text-[var(--tami-text-primary)]">
              {sessions.length || status?.activeSessionsCount || 1} thiết bị
            </p>
            <p className="text-[11px] text-emerald-400 font-semibold truncate">
              {status?.sessionVerified ? 'Phiên này đã xác thực' : 'Đang bảo vệ toàn phiên'}
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {!enabled ? (
            <button
              type="button"
              onClick={() => void openSetupEnableFlow()}
              className="min-h-[42px] px-5 rounded-full tami-gradient text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-md hover:brightness-105 transition-all"
            >
              <QrCode className="w-4 h-4" />
              <span>Bật xác minh hai bước & Quét mã QR</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={openRelinkFlow}
                className="min-h-[40px] px-4 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 transition-colors"
              >
                <QrCode className="w-3.5 h-3.5 text-[var(--tami-accent-text)]" />
                <span>Liên kết lại Authenticator</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setModalMode('regenerate_codes');
                  setModalError('');
                  setActionOtpInput('');
                  setReauthNeededFor(null);
                  setReauthPassword('');
                }}
                className="min-h-[40px] px-4 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5 text-[var(--tami-accent-text)]" />
                <span>Tạo lại mã khôi phục</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setModalMode('disable');
                  setModalError('');
                  setActionOtpInput('');
                  setDisableUseRecovery(false);
                  setDisableRecoveryInput('');
                  setReauthNeededFor(null);
                  setReauthPassword('');
                }}
                className="min-h-[40px] px-4 rounded-full bg-red-500/12 hover:bg-red-500/20 border border-red-500/30 text-xs font-bold text-red-500 inline-flex items-center gap-1.5 transition-colors"
              >
                <ShieldOff className="w-3.5 h-3.5" />
                <span>Tắt xác minh hai bước</span>
              </button>
            </>
          )}
        </div>

        {/* Device & Session Management */}
        <div className="pt-4 border-t border-[var(--tami-divider)] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h3 className="text-sm font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                <Laptop className="w-4 h-4 text-[var(--tami-accent-text)]" />
                <span>Quản lý thiết bị và phiên đăng nhập ({sessions.length})</span>
              </h3>
              <p className="text-xs text-[var(--tami-text-muted)] mt-0.5">
                Theo dõi toàn bộ thiết bị đang đăng nhập, địa chỉ IP, trình duyệt và đăng xuất từ xa ngay lập tức.
              </p>
            </div>

            {sessions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {sessions.some((s) => !s.isCurrentDevice && s.deviceId !== currentDeviceId) && (
                  <button
                    type="button"
                    disabled={revokingTarget !== null}
                    onClick={() => void handleRevokeSession({ scope: 'all_other' })}
                    className="min-h-[34px] px-3.5 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {revokingTarget === 'scope:all_other' && (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    )}
                    <span>Đăng xuất các thiết bị khác</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={revokingTarget !== null}
                  onClick={() => void handleRevokeSession({ scope: 'all' })}
                  className="min-h-[34px] px-3.5 rounded-full bg-red-500/12 hover:bg-red-500/20 border border-red-500/30 text-xs font-bold text-red-500 inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {revokingTarget === 'scope:all' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <LogOut className="w-3 h-3" />
                  )}
                  <span>Đăng xuất tất cả</span>
                </button>
              </div>
            )}
          </div>

          {loadingSessions && sessions.length === 0 ? (
            <div className="py-5 flex items-center justify-center text-xs text-[var(--tami-text-muted)] gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--tami-accent-text)]" />
              <span>Đang tải danh sách thiết bị & phiên đăng nhập...</span>
            </div>
          ) : sessions.length === 0 ? (
            <p className="text-xs text-[var(--tami-text-muted)] italic py-1">
              Chưa ghi nhận phiên đăng nhập nào trên thiết bị khác.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {sessions.map((sess) => {
                const isSelf = sess.isCurrentDevice || sess.deviceId === currentDeviceId;
                const itemKey = `device:${sess.deviceId || sess.sessionId}`;
                const isMobile = /android|ios|iphone|ipad|mobile/i.test(
                  `${sess.platform} ${sess.os}`
                );
                return (
                  <div
                    key={sess.sessionId || sess.deviceId}
                    className="p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                          isSelf
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/35'
                            : 'bg-white/5 text-[var(--tami-text-secondary)] border border-white/10'
                        }`}
                      >
                        {isMobile ? (
                          <Smartphone className="w-5 h-5" />
                        ) : (
                          <Laptop className="w-5 h-5" />
                        )}
                      </div>

                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-xs font-bold text-[var(--tami-text-primary)] truncate">
                            {sess.deviceName}
                          </p>
                          {isSelf && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-extrabold">
                              Thiết bị này
                            </span>
                          )}
                          {sess.twoFactorVerified && (
                            <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 text-[10px] font-bold">
                              Đã xác minh 2FA
                            </span>
                          )}
                          {sess.isOnline && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              Đang hoạt động
                            </span>
                          )}
                        </div>

                        <p className="text-[11px] text-[var(--tami-text-secondary)] truncate">
                          {sess.browser} · {sess.os}
                        </p>

                        <p className="text-[11px] text-[var(--tami-text-muted)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="inline-flex items-center gap-1">
                            <Globe className="w-3 h-3" />
                            <span>{formatLocationLabel(sess)}</span>
                          </span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <span>Hoạt động: {formatDateTimeVi(sess.lastSeenAtMs)}</span>
                          </span>
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={revokingTarget !== null}
                      onClick={() =>
                        void handleRevokeSession({
                          scope: 'device',
                          deviceId: sess.deviceId,
                          sessionId: sess.sessionId,
                          label: sess.deviceName,
                        })
                      }
                      className="min-h-[34px] px-3.5 rounded-full bg-red-500/12 hover:bg-red-500/20 text-red-500 text-xs font-bold shrink-0 inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      {revokingTarget === itemKey ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <LogOut className="w-3 h-3" />
                      )}
                      <span>{isSelf ? 'Đăng xuất' : 'Thu hồi phiên'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </GlassCard>

      {/* SETUP & RELINK MODAL */}
      <Modal
        open={modalMode === 'setup' || modalMode === 'relink'}
        onClose={() => {
          if (!busy) {
            if (setupPayload) {
              void handleCancelIncompleteSetup();
            } else {
              setModalMode(null);
            }
          }
        }}
        title={
          modalMode === 'relink'
            ? 'Liên kết lại ứng dụng Authenticator'
            : 'Thiết lập xác minh hai bước (2FA)'
        }
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          {reauthNeededFor?.kind === 'setup' ? (
            <form onSubmit={(e) => void handleReauthSubmit(e)} className="space-y-3.5">
              <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 text-xs text-[var(--tami-text-primary)] space-y-1">
                <p className="font-bold flex items-center gap-1.5 text-amber-400">
                  <ShieldAlert className="w-4 h-4" />
                  <span>Xác nhận lại danh tính</span>
                </p>
                <p className="text-[var(--tami-text-secondary)] leading-relaxed">
                  Vì lý do bảo mật, bạn cần xác nhận lại{' '}
                  {hasPasswordProvider ? 'mật khẩu tài khoản' : 'tài khoản liên kết'} trước khi thay đổi cài đặt 2FA.
                </p>
              </div>

              {hasPasswordProvider && (
                <div>
                  <label className="block text-xs font-bold text-[var(--tami-text-secondary)] mb-1.5">
                    Mật khẩu hiện tại
                  </label>
                  <input
                    type="password"
                    autoFocus
                    value={reauthPassword}
                    onChange={(e) => setReauthPassword(e.target.value)}
                    placeholder="Nhập mật khẩu Tami ID..."
                    className="w-full px-4 py-2.5 rounded-2xl bg-black/25 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] focus:outline-none focus:border-emerald-400"
                  />
                </div>
              )}

              {modalError && (
                <p className="text-xs font-semibold text-red-400 bg-red-500/12 border border-red-500/30 rounded-2xl px-3 py-2">
                  {modalError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setModalMode(null)}
                  className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[40px] px-5 rounded-full tami-gradient text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{hasPasswordProvider ? 'Xác nhận & Tiếp tục' : 'Xác minh qua Google / GitHub'}</span>
                </button>
              </div>
            </form>
          ) : modalMode === 'relink' && !setupPayload ? (
            <form onSubmit={handleStartRelinkWithProof} className="space-y-3.5">
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-[var(--tami-text-secondary)] leading-relaxed">
                Khi liên kết ứng dụng Authenticator mới, khóa bí mật cũ và các phiên 2FA trên thiết bị khác sẽ bị thu hồi ngay sau khi bạn xác nhận mã 6 số mới.
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRelinkAuthMode('otp');
                    setModalError('');
                  }}
                  className={`py-2 px-3 rounded-2xl text-xs font-bold border transition ${
                    relinkAuthMode === 'otp'
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                      : 'tami-glass-subtle text-[var(--tami-text-secondary)] border-[var(--tami-glass-border)]'
                  }`}
                >
                  Dùng mã OTP hiện tại
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRelinkAuthMode('recovery');
                    setModalError('');
                  }}
                  className={`py-2 px-3 rounded-2xl text-xs font-bold border transition ${
                    relinkAuthMode === 'recovery'
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                      : 'tami-glass-subtle text-[var(--tami-text-secondary)] border-[var(--tami-glass-border)]'
                  }`}
                >
                  Dùng mã khôi phục
                </button>
              </div>

              {relinkAuthMode === 'otp' ? (
                <div>
                  <label className="block text-xs font-bold text-[var(--tami-text-secondary)] mb-1.5">
                    Mã OTP 6 chữ số từ Authenticator hiện tại
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    autoFocus
                    value={relinkCurrentOtp}
                    onChange={(e) => setRelinkCurrentOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full px-4 py-2.5 rounded-2xl bg-black/25 border border-[var(--tami-glass-border)] text-center text-lg font-mono font-black tracking-[0.35em] text-[var(--tami-text-primary)] focus:outline-none focus:border-emerald-400"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-bold text-[var(--tami-text-secondary)] mb-1.5">
                    Mã khôi phục dự phòng
                  </label>
                  <input
                    type="text"
                    autoFocus
                    value={relinkRecoveryCode}
                    onChange={(e) => setRelinkRecoveryCode(e.target.value.toUpperCase())}
                    placeholder="XXXX-XXXX-XXXX"
                    className="w-full px-4 py-2.5 rounded-2xl bg-black/25 border border-[var(--tami-glass-border)] text-center text-sm font-mono font-bold tracking-widest text-emerald-400 focus:outline-none focus:border-emerald-400"
                  />
                </div>
              )}

              {modalError && (
                <p className="text-xs font-semibold text-red-400 bg-red-500/12 border border-red-500/30 rounded-2xl px-3 py-2">
                  {modalError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setModalMode(null)}
                  className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[40px] px-5 rounded-full tami-gradient text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Tạo mã QR liên kết mới</span>
                </button>
              </div>
            </form>
          ) : !setupPayload ? (
            <div className="py-8 flex flex-col items-center justify-center gap-2.5 text-center">
              {busy ? (
                <>
                  <Loader2 className="w-6 h-6 animate-spin text-[var(--tami-accent-text)]" />
                  <p className="text-xs text-[var(--tami-text-secondary)]">
                    Đang tạo khóa bảo mật TOTP và mã QR...
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xs text-red-400 font-semibold">
                    {modalError || 'Không thể khởi tạo mã QR 2FA.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void openSetupEnableFlow()}
                    className="px-4 py-2 rounded-full tami-glass-subtle text-xs font-bold"
                  >
                    Thử lại
                  </button>
                </>
              )}
            </div>
          ) : (
            <form onSubmit={handleVerifySetupSubmit} className="space-y-4">
              <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-[var(--tami-text-secondary)] leading-relaxed">
                <strong className="text-emerald-400">Bước 1:</strong> Mở{' '}
                <strong className="text-[var(--tami-text-primary)]">Google Authenticator</strong> hoặc{' '}
                <strong className="text-[var(--tami-text-primary)]">Microsoft Authenticator</strong>, chọn thêm tài khoản mới và quét mã QR dưới đây.
              </div>

              <div className="flex flex-col items-center gap-2.5">
                <div className="p-3 rounded-3xl bg-white border-2 border-emerald-500/60 shadow-lg">
                  <img
                    src={setupPayload.qrDataUrl}
                    alt="QR liên kết Authenticator 2FA"
                    className="w-44 h-44 block rounded-xl"
                  />
                </div>
                {setupExpiresSec > 0 && (
                  <p className="text-[11px] text-[var(--tami-text-muted)]">
                    Mã thiết lập hết hạn sau{' '}
                    <span className="font-mono font-bold text-emerald-400">
                      {formatCountdown(setupExpiresSec)}
                    </span>
                  </p>
                )}
              </div>

              <div className="p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[var(--tami-text-muted)]">
                    Hoặc nhập khóa thủ công (Base32 · SHA1 · 30s)
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText('manualKey', setupPayload.manualEntryKey)}
                    className="text-[11px] font-bold text-emerald-400 hover:underline inline-flex items-center gap-1"
                  >
                    {copiedField === 'manualKey' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Đã chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Sao chép khóa</span>
                      </>
                    )}
                  </button>
                </div>
                <code className="block text-xs font-mono font-bold text-[var(--tami-text-primary)] break-all select-all">
                  {setupPayload.manualEntryKey}
                </code>
              </div>

              <div>
                <label
                  htmlFor="tamiSetupOtpInput"
                  className="block text-xs font-bold text-[var(--tami-text-primary)] mb-1.5"
                >
                  Bước 2: Nhập mã OTP gồm 6 chữ số từ ứng dụng Authenticator
                </label>
                <input
                  id="tamiSetupOtpInput"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  value={setupVerifyOtp}
                  onChange={(e) => {
                    setSetupVerifyOtp(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (modalError) setModalError('');
                  }}
                  placeholder="• • • • • •"
                  className="w-full px-4 py-3 rounded-2xl bg-black/30 border border-[var(--tami-glass-border)] text-center text-2xl font-mono font-black tracking-[0.4em] text-[var(--tami-text-primary)] focus:outline-none focus:border-emerald-400"
                />
                <p className="text-[11px] text-[var(--tami-text-muted)] mt-1">
                  2FA chỉ được kích hoạt sau khi bạn xác minh thành công mã OTP đầu tiên này.
                </p>
              </div>

              {modalError && (
                <p className="text-xs font-semibold text-red-400 bg-red-500/12 border border-red-500/30 rounded-2xl px-3 py-2">
                  {modalError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCancelIncompleteSetup()}
                  className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
                >
                  Hủy thiết lập
                </button>
                <button
                  type="submit"
                  disabled={busy || setupVerifyOtp.length !== 6}
                  className="min-h-[40px] px-5 rounded-full tami-gradient text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {setupPayload.mode === 'relink'
                      ? 'Xác nhận đổi Authenticator'
                      : 'Xác minh & Kích hoạt 2FA'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </Modal>

      {/* ONE-TIME RECOVERY CODES MODAL */}
      <Modal
        open={modalMode === 'recovery_display'}
        onClose={() => {
          if (recoverySavedAck) {
            setModalMode(null);
            setDisplayRecoveryCodes([]);
          } else {
            pushToast('Vui lòng lưu lại mã khôi phục và đánh dấu xác nhận trước khi đóng.', 'warning');
          }
        }}
        title="Lưu mã khôi phục dự phòng (Hiển thị 1 lần)"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-[var(--tami-text-primary)] space-y-1 leading-relaxed">
              <p className="font-bold">Hãy lưu lại 10 mã này ở nơi an toàn ngay bây giờ</p>
              <p className="text-[var(--tami-text-secondary)]">
                Mỗi mã chỉ sử dụng được một lần khi bạn mất điện thoại hoặc ứng dụng Authenticator. Hệ thống sẽ không hiển thị lại các mã này sau khi bạn đóng cửa sổ.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)]">
            {displayRecoveryCodes.map((code, idx) => (
              <div
                key={code}
                className="px-3 py-2 rounded-xl bg-black/25 border border-white/10 flex items-center justify-between gap-2"
              >
                <span className="text-[10px] text-[var(--tami-text-muted)] font-mono">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <code className="text-xs font-mono font-bold text-emerald-400 tracking-wider select-all">
                  {code}
                </code>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText('allCodes', displayRecoveryCodes.join('\n'))}
              className="flex-1 min-h-[40px] px-4 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center justify-center gap-1.5"
            >
              {copiedField === 'allCodes' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Đã sao chép tất cả</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Sao chép tất cả</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => downloadRecoveryCodesTxt(displayRecoveryCodes)}
              className="flex-1 min-h-[40px] px-4 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-[var(--tami-accent-text)]" />
              <span>Tải tệp (.txt)</span>
            </button>
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-2xl tami-glass-subtle cursor-pointer select-none">
            <input
              type="checkbox"
              checked={recoverySavedAck}
              onChange={(e) => setRecoverySavedAck(e.target.checked)}
              className="mt-0.5 rounded border-white/30 text-emerald-500 focus:ring-emerald-500"
            />
            <span className="text-xs text-[var(--tami-text-primary)] font-semibold leading-relaxed">
              Tôi đã sao lưu bộ mã khôi phục này ở nơi an toàn.
            </span>
          </label>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={!recoverySavedAck}
              onClick={() => {
                setModalMode(null);
                setDisplayRecoveryCodes([]);
              }}
              className="min-h-[40px] px-5 rounded-full tami-gradient text-white text-xs font-bold disabled:opacity-45"
            >
              Hoàn tất
            </button>
          </div>
        </div>
      </Modal>

      {/* REGENERATE RECOVERY CODES MODAL */}
      <Modal
        open={modalMode === 'regenerate_codes'}
        onClose={() => {
          if (!busy) setModalMode(null);
        }}
        title="Tạo lại bộ mã khôi phục mới"
        maxWidthClass="max-w-md"
      >
        {reauthNeededFor?.kind === 'regenerate_codes' ? (
          <form onSubmit={(e) => void handleReauthSubmit(e)} className="space-y-3.5">
            <p className="text-xs text-[var(--tami-text-secondary)] leading-relaxed">
              Vui lòng xác nhận lại {hasPasswordProvider ? 'mật khẩu tài khoản' : 'danh tính'} để hoàn tất việc tạo lại mã khôi phục.
            </p>
            {hasPasswordProvider && (
              <input
                type="password"
                autoFocus
                value={reauthPassword}
                onChange={(e) => setReauthPassword(e.target.value)}
                placeholder="Nhập mật khẩu Tami ID..."
                className="w-full px-4 py-2.5 rounded-2xl bg-black/25 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] focus:outline-none focus:border-emerald-400"
              />
            )}
            {modalError && (
              <p className="text-xs font-semibold text-red-400 bg-red-500/12 border border-red-500/30 rounded-2xl px-3 py-2">
                {modalError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalMode(null)}
                className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] px-5 rounded-full tami-gradient text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xác nhận</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleRegenerateCodesSubmit} className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-[var(--tami-text-secondary)] leading-relaxed">
              Thao tác này sẽ <strong className="text-[var(--tami-text-primary)]">vô hiệu hóa toàn bộ mã khôi phục cũ</strong> và cấp 10 mã dự phòng mới.
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--tami-text-secondary)] mb-1.5">
                Nhập mã OTP 6 chữ số từ Authenticator để xác nhận
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                autoFocus
                value={actionOtpInput}
                onChange={(e) => {
                  setActionOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                  if (modalError) setModalError('');
                }}
                placeholder="000000"
                className="w-full px-4 py-2.5 rounded-2xl bg-black/25 border border-[var(--tami-glass-border)] text-center text-xl font-mono font-black tracking-[0.35em] text-[var(--tami-text-primary)] focus:outline-none focus:border-emerald-400"
              />
            </div>

            {modalError && (
              <p className="text-xs font-semibold text-red-400 bg-red-500/12 border border-red-500/30 rounded-2xl px-3 py-2">
                {modalError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalMode(null)}
                className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busy || actionOtpInput.length !== 6}
                className="min-h-[40px] px-5 rounded-full tami-gradient text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Tạo 10 mã mới</span>
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* DISABLE 2FA MODAL */}
      <Modal
        open={modalMode === 'disable'}
        onClose={() => {
          if (!busy) setModalMode(null);
        }}
        title="Tắt xác minh hai bước (2FA)"
        maxWidthClass="max-w-md"
      >
        {reauthNeededFor?.kind === 'disable' ? (
          <form onSubmit={(e) => void handleReauthSubmit(e)} className="space-y-3.5">
            <p className="text-xs text-[var(--tami-text-secondary)] leading-relaxed">
              Vui lòng xác nhận lại {hasPasswordProvider ? 'mật khẩu tài khoản' : 'danh tính'} trước khi tắt bảo mật hai lớp.
            </p>
            {hasPasswordProvider && (
              <input
                type="password"
                autoFocus
                value={reauthPassword}
                onChange={(e) => setReauthPassword(e.target.value)}
                placeholder="Nhập mật khẩu Tami ID..."
                className="w-full px-4 py-2.5 rounded-2xl bg-black/25 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] focus:outline-none focus:border-emerald-400"
              />
            )}
            {modalError && (
              <p className="text-xs font-semibold text-red-400 bg-red-500/12 border border-red-500/30 rounded-2xl px-3 py-2">
                {modalError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalMode(null)}
                className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] px-5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xác nhận tắt 2FA</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleDisableTwoFactorSubmit} className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-start gap-2.5 text-xs text-[var(--tami-text-secondary)] leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>
                Sau khi tắt 2FA, tài khoản chỉ còn bảo vệ bằng mật khẩu / phương thức đăng nhập chính.
              </span>
            </div>

            {!disableUseRecovery ? (
              <div>
                <label className="block text-xs font-bold text-[var(--tami-text-secondary)] mb-1.5">
                  Nhập mã OTP 6 chữ số từ ứng dụng Authenticator
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoFocus
                  value={actionOtpInput}
                  onChange={(e) => {
                    setActionOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (modalError) setModalError('');
                  }}
                  placeholder="000000"
                  className="w-full px-4 py-2.5 rounded-2xl bg-black/25 border border-[var(--tami-glass-border)] text-center text-xl font-mono font-black tracking-[0.35em] text-[var(--tami-text-primary)] focus:outline-none focus:border-emerald-400"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-bold text-[var(--tami-text-secondary)] mb-1.5">
                  Nhập mã khôi phục dự phòng
                </label>
                <input
                  type="text"
                  autoFocus
                  value={disableRecoveryInput}
                  onChange={(e) => {
                    setDisableRecoveryInput(e.target.value.toUpperCase());
                    if (modalError) setModalError('');
                  }}
                  placeholder="XXXX-XXXX-XXXX"
                  className="w-full px-4 py-2.5 rounded-2xl bg-black/25 border border-[var(--tami-glass-border)] text-center text-sm font-mono font-bold tracking-widest text-emerald-400 focus:outline-none focus:border-emerald-400"
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setDisableUseRecovery((p) => !p);
                setModalError('');
              }}
              className="text-xs font-bold text-[var(--tami-accent-text)] hover:underline"
            >
              {disableUseRecovery
                ? 'Dùng mã OTP 6 chữ số thay thế'
                : 'Không có Authenticator? Dùng mã khôi phục dự phòng'}
            </button>

            {modalError && (
              <p className="text-xs font-semibold text-red-400 bg-red-500/12 border border-red-500/30 rounded-2xl px-3 py-2">
                {modalError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalMode(null)}
                className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] px-5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xác nhận tắt 2FA</span>
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
