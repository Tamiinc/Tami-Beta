import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Clock,
  Eye,
  EyeOff,
  Github,
  KeyRound,
  Moon,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sun,
  User,
} from 'lucide-react';
import { motion } from 'motion/react';
import { TAMI_OFFICIAL_LOGO_URL } from '@/src/components/ui/TamiLogo';
import { TamiLiquidDots } from '@/src/components/ui/TamiLiquidDots';
import { PolicyModal } from '@/src/components/legal/PolicyModal';
import type { PolicyDocumentId } from '@/src/data/policies';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';
import { useTheme } from '@/src/context/ThemeContext';
import {
  changeUserPassword,
  clampName,
  getAuthErrorMessage,
  normalizeUsername,
} from '@/src/lib/firebase/authService';
import {
  getTwoFactorAuthHeaders,
  TwoFactorApiError,
} from '@/src/lib/firebase/twoFactorService';
import { auth } from '@/src/lib/firebase/config';

type AuthPanelMode = 'login' | 'register' | 'forgot' | 'change' | 'activation';
type LoginMethod = 'account' | 'qr';

const QR_LIFETIME_SEC = 300;

function GoogleColorIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.13 0-5.78-2.11-6.73-4.96H1.18v3.15C3.15 21.32 7.18 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.24c-.25-.72-.38-1.49-.38-2.24s.13-1.52.38-2.24V6.61H1.18C.43 8.12 0 9.81 0 12s.43 3.88 1.18 5.39l4.09-3.15z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.18 0 3.15 2.68 1.18 6.61l4.09 3.15c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

function formatCountdown(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function TamiIdPortal({ initialMode }: { initialMode: 'login' | 'register' }) {
  const {
    isAuthenticated,
    currentUser,
    pendingTwoFactorChallenge,
    verifyLoginWithTotp,
    verifyLoginWithRecovery,
    cancelPendingTwoFactorLogin,
    loginWithEmail,
    registerWithEmail,
    loginWithGoogle,
    loginWithGithub,
    sendPasswordReset,
    refreshCurrentUserProfile,
    pushToast,
    navigate,
  } = useAppState();
  const { language, toggleLanguage, dict } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  const [mode, setMode] = useState<AuthPanelMode>(initialMode);
  const [loginMethod, setLoginMethod] = useState<LoginMethod>('account');
  const [logoSrc, setLogoSrc] = useState(TAMI_OFFICIAL_LOGO_URL);

  // Fields
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(true);
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [policyTab, setPolicyTab] = useState<PolicyDocumentId>('terms');

  const [isLoading, setIsLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState('Đang xác thực Tami ID™...');
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  // Two-Factor Authentication challenge state
  const [tfaUseRecovery, setTfaUseRecovery] = useState(false);
  const [tfaOtpInput, setTfaOtpInput] = useState('');
  const [tfaRecoveryInput, setTfaRecoveryInput] = useState('');
  const [tfaLockoutUntilMs, setTfaLockoutUntilMs] = useState<number | null>(null);
  const [tfaLockoutRemainingSec, setTfaLockoutRemainingSec] = useState(0);
  const [tfaAttemptsRemaining, setTfaAttemptsRemaining] = useState<number | null>(null);

  // QR state
  const [qrSessionId, setQrSessionId] = useState(
    () => `tami_${Math.random().toString(36).slice(2, 10)}`
  );
  const [qrRemainingSec, setQrRemainingSec] = useState(QR_LIFETIME_SEC);
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Activation state & on-screen QR generator
  const [activationCodeInput, setActivationCodeInput] = useState('');
  const [activationTypeInput, setActivationTypeInput] = useState<'personal' | 'enterprise'>('personal');
  const [generatedActivationCode, setGeneratedActivationCode] = useState('');
  const [generatedQrPayload, setGeneratedQrPayload] = useState('');
  const activationCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (mode !== 'activation' || !generatedQrPayload || !activationCanvasRef.current) return;
    void QRCode.toCanvas(activationCanvasRef.current, generatedQrPayload, {
      width: 172,
      margin: 1,
      color: { dark: '#09090b', light: '#ffffff' },
      errorCorrectionLevel: 'H',
    }).catch(() => {});
  }, [mode, generatedQrPayload]);

  const handleGenerateActivationCode = async () => {
    setIsLoading(true);
    setLoadingLabel('Đang tạo mã kích hoạt & QR trên hệ thống...');
    setError('');
    setStatusMessage('');
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) {
        throw new Error('Vui lòng đăng nhập tài khoản quản trị Tami trước khi tạo mã.');
      }
      const res = await fetch('/api/verification/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
        },
        body: JSON.stringify({
          verification_type: activationTypeInput === 'enterprise' ? 'business' : 'personal',
          expires_in_minutes: 60,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok !== true) {
        throw new Error(data?.message || data?.error || 'Không thể tạo mã kích hoạt.');
      }
      setGeneratedActivationCode(data.activation_code);
      setActivationCodeInput(data.activation_code);
      setGeneratedQrPayload(data.qr_payload || JSON.stringify(data));
      setStatusMessage('Đã tạo mã kích hoạt và mã QR thành công trên hệ thống.');
    } catch (err: any) {
      setError(err?.message || 'Lỗi tạo mã kích hoạt.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyActivation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activationCodeInput.trim()) {
      setError('Vui lòng nhập mã kích hoạt.');
      return;
    }
    setIsLoading(true);
    setLoadingLabel('Đang xác thực mã kích hoạt trực tiếp...');
    setError('');
    setStatusMessage('');
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) {
        throw new Error('Vui lòng đăng nhập tài khoản Tami trước khi nhập mã kích hoạt.');
      }
      const res = await fetch('/api/verification/activate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
        },
        body: JSON.stringify({
          activation_code: activationCodeInput.trim().toUpperCase(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok !== true) {
        throw new Error(data?.message || data?.error || 'Xác thực mã kích hoạt thất bại.');
      }
      await refreshCurrentUserProfile();
      setStatusMessage(
        data.message || 'Xác thực mã kích hoạt thành công! Đang chuyển hướng...'
      );
      pushToast(data.message || 'Kích hoạt tài khoản thành công.', 'success');
      window.setTimeout(() => {
        navigate('chat');
      }, 1200);
    } catch (err: any) {
      setError(err?.message || 'Xác thực mã kích hoạt thất bại.');
    } finally {
      setIsLoading(false);
    }
  };

  // Mouse-tracking glow orbs
  const orb1Ref = useRef<HTMLDivElement | null>(null);
  const orb2Ref = useRef<HTMLDivElement | null>(null);
  const orb3Ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setError('');
    setStatusMessage('');
  }, [initialMode]);

  useEffect(() => {
    if (isAuthenticated && currentUser.email && mode === 'change') {
      setEmail(currentUser.email);
    }
  }, [isAuthenticated, currentUser.email, mode]);

  useEffect(() => {
    if (!pendingTwoFactorChallenge) {
      setTfaOtpInput('');
      setTfaRecoveryInput('');
      setTfaUseRecovery(false);
      setTfaLockoutUntilMs(null);
      setTfaLockoutRemainingSec(0);
      setTfaAttemptsRemaining(null);
      return;
    }
    setIsLoading(false);
    setError('');
    setStatusMessage('');
    setTfaLockoutUntilMs(pendingTwoFactorChallenge.lockoutUntilMs ?? null);
    if (typeof pendingTwoFactorChallenge.failedAttempts === 'number' && pendingTwoFactorChallenge.failedAttempts > 0) {
      setTfaAttemptsRemaining(Math.max(0, 5 - pendingTwoFactorChallenge.failedAttempts));
    } else {
      setTfaAttemptsRemaining(null);
    }
  }, [pendingTwoFactorChallenge]);

  useEffect(() => {
    if (!tfaLockoutUntilMs || tfaLockoutUntilMs <= Date.now()) {
      setTfaLockoutRemainingSec(0);
      return;
    }
    const updateTick = () => {
      const rem = Math.max(0, Math.ceil((tfaLockoutUntilMs - Date.now()) / 1000));
      setTfaLockoutRemainingSec(rem);
    };
    updateTick();
    const timer = window.setInterval(updateTick, 1000);
    return () => window.clearInterval(timer);
  }, [tfaLockoutUntilMs]);

  // Smooth mouse-tracking radial orbs
  useEffect(() => {
    let mouseX = window.innerWidth / 2;
    let mouseY = window.innerHeight / 2;
    let o1x = mouseX;
    let o1y = mouseY;
    let o2x = mouseX;
    let o2y = mouseY;
    let o3x = mouseX;
    let o3y = mouseY;
    let raf = 0;

    const onMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
    };
    window.addEventListener('mousemove', onMove, { passive: true });

    const loop = () => {
      o1x += (mouseX - o1x) * 0.08;
      o1y += (mouseY - o1y) * 0.08;
      o2x += (mouseX - o2x) * 0.05;
      o2y += (mouseY - o2y) * 0.05;
      o3x += (mouseX - o3x) * 0.06;
      o3y += (mouseY - o3y) * 0.06;

      if (orb1Ref.current) {
        orb1Ref.current.style.transform = `translate3d(${o1x - window.innerWidth * 0.25}px, ${o1y - window.innerHeight * 0.25}px, 0)`;
      }
      if (orb2Ref.current) {
        orb2Ref.current.style.transform = `translate3d(${o2x - window.innerWidth * 0.75}px, ${o2y - window.innerHeight * 0.45}px, 0)`;
      }
      if (orb3Ref.current) {
        orb3Ref.current.style.transform = `translate3d(${o3x - window.innerWidth * 0.5}px, ${o3y - window.innerHeight * 0.75}px, 0)`;
      }
      raf = window.requestAnimationFrame(loop);
    };

    raf = window.requestAnimationFrame(loop);
    return () => {
      window.removeEventListener('mousemove', onMove);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  // Render real QR code onto canvas when QR tab is visible
  useEffect(() => {
    if (mode !== 'login' || loginMethod !== 'qr' || !qrCanvasRef.current) return;
    const qrUrl = `${window.location.origin}/#/login?session=${encodeURIComponent(qrSessionId)}&logo=tami`;
    void QRCode.toCanvas(qrCanvasRef.current, qrUrl, {
      width: 184,
      margin: 1,
      color: {
        dark: '#09090b',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'H',
    }).catch(() => {});
  }, [mode, loginMethod, qrSessionId]);

  useEffect(() => {
    if (mode !== 'login' || loginMethod !== 'qr' || qrRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      setQrRemainingSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mode, loginMethod, qrRemainingSec]);

  const refreshQr = () => {
    setQrSessionId(`tami_${Math.random().toString(36).slice(2, 10)}`);
    setQrRemainingSec(QR_LIFETIME_SEC);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    if (!termsAccepted) {
      setError('Vui lòng đồng ý Điều khoản & Chính sách của Tami ID™.');
      return;
    }
    if (!email.includes('@')) {
      setError(dict.auth.errInvalidEmail);
      return;
    }
    if (password.length < 6) {
      setError(dict.auth.errPasswordLength);
      return;
    }

    setLoadingLabel('Đang đăng nhập Tami ID™...');
    setIsLoading(true);
    try {
      await loginWithEmail(email.trim(), password);
    } catch (err: any) {
      const code = err?.code || (err instanceof Error ? err.message : '');
      setError(getAuthErrorMessage(code, language));
    } finally {
      setIsLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    if (!termsAccepted) {
      setError('Vui lòng đồng ý Điều khoản & Chính sách của Tami ID™.');
      return;
    }
    if (!name.trim()) {
      setError(dict.auth.errNameRequired);
      return;
    }
    const effectiveUsername =
      username.trim() ||
      normalizeUsername(name, email.trim().split('@')[0] || 'member');
    if (!effectiveUsername || /\s/.test(effectiveUsername)) {
      setError(dict.auth.errUsernameRequired);
      return;
    }
    if (!email.includes('@')) {
      setError(dict.auth.errInvalidEmail);
      return;
    }
    if (password.length < 6) {
      setError(dict.auth.errPasswordLength);
      return;
    }
    if (confirmPassword && password !== confirmPassword) {
      setError(dict.auth.errPasswordMismatch);
      return;
    }

    setLoadingLabel('Đang khởi tạo tài khoản Tami ID™...');
    setIsLoading(true);
    try {
      await registerWithEmail({
        name: clampName(name, email.trim().split('@')[0] || 'member'),
        username: normalizeUsername(effectiveUsername, email.trim().split('@')[0] || 'member'),
        email: email.trim(),
        pass: password,
      });
    } catch (err: any) {
      const code = err?.code || (err instanceof Error ? err.message : '');
      setError(getAuthErrorMessage(code, language));
      setIsLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');
    if (!email.includes('@')) {
      setError(dict.auth.errInvalidEmail);
      return;
    }
    setLoadingLabel('Đang gửi email khôi phục mật khẩu...');
    setIsLoading(true);
    try {
      await sendPasswordReset(email.trim());
      setStatusMessage(
        language === 'vi'
          ? 'Đã gửi email đặt lại mật khẩu. Vui lòng kiểm tra hộp thư (kể cả Spam).'
          : 'Password reset email sent. Please check your inbox.'
      );
    } catch (err: any) {
      const code = err?.code || (err instanceof Error ? err.message : '');
      setError(getAuthErrorMessage(code, language));
    } finally {
      setIsLoading(false);
    }
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    if (!isAuthenticated) {
      setError(
        'Bạn cần đăng nhập phiên hiện tại để đổi mật khẩu trực tiếp, hoặc sử dụng mục Quên mật khẩu.'
      );
      return;
    }
    if (!oldPassword) {
      setError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (newPassword.length < 6) {
      setError(dict.auth.errPasswordLength);
      return;
    }

    setLoadingLabel('Đang cập nhật mật khẩu bảo mật...');
    setIsLoading(true);
    try {
      await changeUserPassword(oldPassword, newPassword);
      setOldPassword('');
      setNewPassword('');
      setStatusMessage('Đã đổi mật khẩu thành công.');
      pushToast('Đã cập nhật mật khẩu Tami ID™.', 'success');
    } catch (err: any) {
      const code = err?.code || (err instanceof Error ? err.message : '');
      if (code === 'NO_EMAIL_SESSION') {
        setError('Tài khoản đăng nhập bằng Google/GitHub quản lý mật khẩu trực tiếp qua nhà cung cấp.');
      } else {
        setError(getAuthErrorMessage(code, language));
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError('');
    setStatusMessage('');
    setLoadingLabel('Đang kết nối Google Auth...');
    setIsLoading(true);
    try {
      await loginWithGoogle();
    } catch (err: any) {
      const code = err?.code || (err instanceof Error ? err.message : '');
      setError(getAuthErrorMessage(code, language));
    } finally {
      setIsLoading(false);
    }
  };

  const handleGithub = async () => {
    setError('');
    setStatusMessage('');
    setLoadingLabel('Đang kết nối GitHub Auth...');
    setIsLoading(true);
    try {
      await loginWithGithub();
    } catch (err: any) {
      const code = err?.code || (err instanceof Error ? err.message : '');
      setError(getAuthErrorMessage(code, language));
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyTwoFactorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingTwoFactorChallenge) return;
    if (tfaLockoutRemainingSec > 0) {
      setError(`Tài khoản đang tạm khóa thử mã 2FA. Vui lòng chờ ${formatCountdown(tfaLockoutRemainingSec)}.`);
      return;
    }
    setError('');
    setStatusMessage('');

    if (tfaUseRecovery) {
      const cleaned = tfaRecoveryInput.trim().toUpperCase();
      if (cleaned.replace(/[^A-Z0-9]/g, '').length < 8) {
        setError('Vui lòng nhập đầy đủ mã khôi phục hợp lệ (VD: XXXX-XXXX-XXXX).');
        return;
      }
      setLoadingLabel('Đang xác minh mã khôi phục...');
      setIsLoading(true);
      try {
        await verifyLoginWithRecovery(cleaned);
      } catch (err: any) {
        if (err instanceof TwoFactorApiError) {
          if (err.lockoutUntilMs) setTfaLockoutUntilMs(err.lockoutUntilMs);
          if (typeof err.attemptsRemaining === 'number') {
            setTfaAttemptsRemaining(err.attemptsRemaining);
          }
        }
        setError(err?.message || 'Mã khôi phục không hợp lệ hoặc đã được sử dụng.');
      } finally {
        setIsLoading(false);
      }
      return;
    }

    const digits = tfaOtpInput.replace(/\D/g, '').slice(0, 6);
    if (digits.length !== 6) {
      setError('Vui lòng nhập đủ 6 chữ số từ ứng dụng Authenticator.');
      return;
    }

    setLoadingLabel('Đang xác minh mã Authenticator (2FA)...');
    setIsLoading(true);
    try {
      await verifyLoginWithTotp(digits);
    } catch (err: any) {
      if (err instanceof TwoFactorApiError) {
        if (err.lockoutUntilMs) setTfaLockoutUntilMs(err.lockoutUntilMs);
        if (typeof err.attemptsRemaining === 'number') {
          setTfaAttemptsRemaining(err.attemptsRemaining);
        }
      }
      setError(err?.message || 'Mã xác minh 6 chữ số không đúng hoặc đã hết hạn.');
    } finally {
      setIsLoading(false);
    }
  };

  const renderPassCountBadge = (len: number) => (
    <span
      className={`text-[11px] font-extrabold tabular-nums ${
        len >= 12
          ? 'text-emerald-400'
          : len >= 6
            ? 'text-amber-400'
            : 'text-[var(--tami-text-muted)]'
      }`}
    >
      {len} / 12 ký tự
    </span>
  );

  return (
    <div className="relative w-full min-h-[calc(100dvh-3rem)] flex items-center justify-center">
      {/* 3 Mouse-Tracking Radial Glow Orbs */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none z-0" aria-hidden="true">
        <div
          ref={orb1Ref}
          className="absolute w-[480px] h-[480px] -top-24 -left-24 rounded-full blur-[90px] opacity-60"
          style={{
            background:
              'radial-gradient(circle, rgba(22, 163, 74, 0.42) 0%, rgba(22, 163, 74, 0.12) 50%, transparent 80%)',
          }}
        />
        <div
          ref={orb2Ref}
          className="absolute w-[430px] h-[430px] top-1/2 -right-24 rounded-full blur-[90px] opacity-55"
          style={{
            background:
              'radial-gradient(circle, rgba(220, 38, 38, 0.38) 0%, rgba(220, 38, 38, 0.1) 50%, transparent 80%)',
          }}
        />
        <div
          ref={orb3Ref}
          className="absolute w-[390px] h-[390px] -bottom-24 left-1/4 rounded-full blur-[90px] opacity-50"
          style={{
            background:
              'radial-gradient(circle, rgba(34, 197, 94, 0.34) 0%, rgba(239, 68, 68, 0.1) 50%, transparent 80%)',
          }}
        />
      </div>

      {/* Main 3D Liquid Glass Floating Card */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 w-full max-w-[490px] rounded-[36px] tami-glass-strong border border-white/25 border-t-white/45 border-l-emerald-500/40 shadow-[0_32px_70px_-15px_rgba(0,0,0,0.65),0_0_40px_rgba(22,163,74,0.16)] backdrop-blur-2xl p-6 sm:p-8 overflow-hidden"
      >
        {/* In-Card Liquid Dots Loader Overlay */}
        {isLoading && (
          <div className="absolute inset-0 z-50 rounded-[36px] bg-black/90 backdrop-blur-xl flex flex-col items-center justify-center gap-2 px-6 text-center">
            <TamiLiquidDots size={156} transparent={true} />
            <p className="text-xs font-extrabold bg-gradient-to-r from-[#4ADE80] via-[#22C55E] to-[#EF4444] bg-clip-text text-transparent">
              {loadingLabel}
            </p>
          </div>
        )}

        {/* Header: Official Logo + Tami ID™ + TimeSO™ v27.0 + Quick Toggles */}
        <div className="flex items-center justify-between gap-2 pb-4 mb-5 border-b border-[var(--tami-divider)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-black/35 border border-emerald-500/35 p-1.5 flex items-center justify-center shrink-0">
              <img
                src={logoSrc}
                alt="Tami ID Logo"
                referrerPolicy="no-referrer"
                onError={() => {
                  if (logoSrc !== '/assets/tami-logo.png') {
                    setLogoSrc('/assets/tami-logo.png');
                  }
                }}
                className="w-full h-full object-contain"
                draggable={false}
              />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-black bg-gradient-to-r from-[#4ADE80] via-[#22C55E] to-[#EF4444] bg-clip-text text-transparent tracking-tight leading-none">
                Tami ID™
              </h1>
              <span className="text-[10px] font-semibold text-[var(--tami-text-muted)]">
                E2EE Zero-Knowledge
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden xs:flex sm:flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/35 border border-emerald-500/35 text-[10px] text-emerald-400 font-extrabold">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>TimeSO™ v27.0</span>
            </div>
            <button
              type="button"
              onClick={toggleLanguage}
              aria-label={dict.common.languageLabel}
              className="w-8 h-8 rounded-full tami-glass-subtle text-[11px] font-bold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] flex items-center justify-center"
            >
              {language.toUpperCase()}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === 'dark' ? dict.common.switchToLight : dict.common.switchToDark
              }
              className="w-8 h-8 rounded-full tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] flex items-center justify-center"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* TWO-FACTOR AUTHENTICATION CHALLENGE VIEW */}
        {pendingTwoFactorChallenge ? (
          <div className="space-y-4">
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-black/30 border border-emerald-500/25">
              {pendingTwoFactorChallenge.photoURL ? (
                <img
                  src={pendingTwoFactorChallenge.photoURL}
                  alt={pendingTwoFactorChallenge.displayName}
                  className="w-10 h-10 rounded-full object-cover border border-emerald-400/40 shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#16A34A] to-[#DC2626] flex items-center justify-center text-white font-black text-sm shrink-0">
                  {(pendingTwoFactorChallenge.displayName || 'T').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-[var(--tami-text-primary)] truncate">
                  {pendingTwoFactorChallenge.displayName}
                </p>
                <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                  {pendingTwoFactorChallenge.email || pendingTwoFactorChallenge.uid}
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 text-[10px] font-extrabold shrink-0">
                2FA Bắt buộc
              </span>
            </div>

            <div className="text-center space-y-1">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400 mb-2">
                {tfaUseRecovery ? <KeyRound className="w-6 h-6" /> : <Smartphone className="w-6 h-6" />}
              </div>
              <h2 className="text-xl font-black text-[var(--tami-text-primary)] tracking-tight">
                {tfaUseRecovery ? 'Nhập Mã Khôi Phục 2FA' : 'Xác Minh Hai Bước'}
              </h2>
              <p className="text-xs text-[var(--tami-text-secondary)] leading-relaxed">
                {tfaUseRecovery
                  ? 'Nhập một trong các mã khôi phục dự phòng đã lưu (mỗi mã chỉ dùng được 1 lần).'
                  : 'Mở Google Authenticator hoặc Microsoft Authenticator và nhập mã OTP gồm 6 chữ số cho tài khoản Tami Chat.'}
              </p>
            </div>

            {tfaLockoutRemainingSec > 0 && (
              <div className="p-3 rounded-2xl bg-red-500/15 border border-red-500/40 flex items-center gap-2.5 text-xs text-red-300 font-semibold">
                <Clock className="w-4 h-4 shrink-0 text-red-400" />
                <span>
                  Đã nhập sai quá nhiều lần. Vui lòng thử lại sau{' '}
                  <strong className="font-mono text-white">{formatCountdown(tfaLockoutRemainingSec)}</strong>.
                </span>
              </div>
            )}

            <form onSubmit={handleVerifyTwoFactorSubmit} className="space-y-3.5" noValidate>
              {!tfaUseRecovery ? (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="tami2faOtpInput"
                      className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400"
                    >
                      Mã OTP Authenticator (6 số)
                    </label>
                    {typeof tfaAttemptsRemaining === 'number' && tfaLockoutRemainingSec <= 0 && (
                      <span className="text-[11px] font-bold text-amber-400">
                        Còn {tfaAttemptsRemaining} lượt thử
                      </span>
                    )}
                  </div>
                  <input
                    id="tami2faOtpInput"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={6}
                    value={tfaOtpInput}
                    onChange={(e) => {
                      const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                      setTfaOtpInput(next);
                      if (error) setError('');
                    }}
                    placeholder="• • • • • •"
                    className="w-full px-4 py-3 rounded-full bg-black/40 border border-[var(--tami-glass-border)] text-center text-2xl font-black font-mono tracking-[0.4em] text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] placeholder:tracking-[0.25em] focus:outline-none focus:border-emerald-400 transition"
                  />
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="tami2faRecoveryInput"
                    className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1.5"
                  >
                    Mã khôi phục dự phòng
                  </label>
                  <input
                    id="tami2faRecoveryInput"
                    type="text"
                    autoComplete="off"
                    autoFocus
                    value={tfaRecoveryInput}
                    onChange={(e) => {
                      setTfaRecoveryInput(e.target.value.toUpperCase());
                      if (error) setError('');
                    }}
                    placeholder="VD: AB12-CD34-EF56"
                    className="w-full px-4 py-3 rounded-full bg-black/40 border border-[var(--tami-glass-border)] text-center text-base font-black font-mono tracking-widest text-emerald-400 placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                  />
                </div>
              )}

              {error && <AuthAlert tone="error" text={error} />}
              {statusMessage && <AuthAlert tone="success" text={statusMessage} />}

              <button
                type="submit"
                disabled={
                  isLoading ||
                  tfaLockoutRemainingSec > 0 ||
                  (!tfaUseRecovery ? tfaOtpInput.length !== 6 : tfaRecoveryInput.trim().length < 8)
                }
                className="w-full py-3 rounded-full bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] hover:brightness-110 text-white font-black text-sm shadow-xl shadow-emerald-600/25 transition active:scale-[0.99] disabled:opacity-50"
              >
                {tfaUseRecovery ? 'Xác Minh Mã Khôi Phục' : 'Xác Minh & Đăng Nhập'}
              </button>
            </form>

            <div className="pt-3 border-t border-[var(--tami-divider)] flex flex-col gap-2.5 text-center text-xs">
              <button
                type="button"
                onClick={() => {
                  setTfaUseRecovery((p) => !p);
                  setError('');
                }}
                className="text-emerald-400 hover:text-emerald-300 font-extrabold hover:underline inline-flex items-center justify-center gap-1.5"
              >
                {tfaUseRecovery ? (
                  <>
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Dùng mã 6 chữ số từ ứng dụng Authenticator</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Mất thiết bị Authenticator? Dùng mã khôi phục dự phòng</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={isLoading}
                onClick={() => void cancelPendingTwoFactorLogin()}
                className="text-[var(--tami-text-secondary)] hover:text-red-400 font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Hủy và đăng nhập bằng tài khoản khác</span>
              </button>
            </div>
          </div>
        ) : (
        <>
        {/* LOGIN VIEW */}
        {mode === 'login' && (
          <div className="space-y-4">
            {/* Sliding Method Pill: Account vs QR */}
            <div className="relative flex p-1 rounded-full bg-black/35 border border-white/10 select-none">
              <div
                className="absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-gradient-to-r from-[#16A34A] to-[#DC2626] shadow-md transition-transform duration-300 ease-out pointer-events-none"
                style={{
                  transform:
                    loginMethod === 'qr'
                      ? 'translate3d(100%, 0, 0)'
                      : 'translate3d(0, 0, 0)',
                }}
              />
              <button
                type="button"
                onClick={() => {
                  setLoginMethod('account');
                  setError('');
                }}
                className={`relative z-10 w-1/2 py-2 px-2 rounded-full font-extrabold text-xs flex items-center justify-center gap-1.5 transition-colors ${
                  loginMethod === 'account' ? 'text-white' : 'text-[var(--tami-text-muted)]'
                }`}
              >
                <User className="w-3.5 h-3.5 shrink-0" />
                <span>Tài khoản</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginMethod('qr');
                  setError('');
                }}
                className={`relative z-10 w-1/2 py-2 px-2 rounded-full font-extrabold text-xs flex items-center justify-center gap-1.5 transition-colors ${
                  loginMethod === 'qr' ? 'text-white' : 'text-[var(--tami-text-muted)]'
                }`}
              >
                <QrCode className="w-3.5 h-3.5 shrink-0" />
                <span>Mã QR Tami ID™</span>
              </button>
            </div>

            {loginMethod === 'qr' ? (
              <div className="flex flex-col items-center text-center py-1 space-y-3">
                <div>
                  <h2 className="text-lg font-black text-[var(--tami-text-primary)]">
                    Đăng Nhập QR Tami ID™
                  </h2>
                  <p className="text-xs text-[var(--tami-text-secondary)] mt-0.5">
                    Mã phiên định danh an toàn kết hợp TimeSO™ E2EE
                  </p>
                </div>

                <div className="p-4 rounded-[28px] bg-black/30 border border-emerald-500/30 flex flex-col items-center gap-3 w-full max-w-[300px]">
                  <div className="relative p-3 rounded-3xl bg-white border-2 border-emerald-500/70 shadow-xl">
                    <canvas ref={qrCanvasRef} className="block rounded-xl" />
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="w-9 h-9 rounded-xl bg-white/95 p-1 shadow-md flex items-center justify-center">
                        <img
                          src={logoSrc}
                          alt="Tami"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    </div>
                    {qrRemainingSec <= 0 && (
                      <div className="absolute inset-0 bg-black/85 rounded-3xl flex flex-col items-center justify-center p-3 gap-2">
                        <p className="text-xs font-bold text-white">Mã QR đã hết hạn</p>
                        <button
                          type="button"
                          onClick={refreshQr}
                          className="px-4 py-1.5 rounded-full bg-gradient-to-r from-[#16A34A] to-[#DC2626] text-white text-xs font-bold"
                        >
                          Tạo mã mới
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between w-full text-[11px] text-[var(--tami-text-muted)] pt-2 border-t border-white/10">
                    <span>
                      Phiên:{' '}
                      <code className="text-emerald-400 font-bold">
                        {qrSessionId.slice(-6).toUpperCase()}
                      </code>
                    </span>
                    <span className="font-black text-emerald-400 tabular-nums">
                      {formatCountdown(qrRemainingSec)}
                    </span>
                    <button
                      type="button"
                      onClick={refreshQr}
                      className="font-bold text-emerald-400 hover:underline inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Đổi mã</span>
                    </button>
                  </div>
                </div>

                <p className="text-[11px] text-[var(--tami-text-muted)] max-w-xs leading-relaxed">
                  Tính năng ghép phiên QR liên thiết bị cần máy chủ phiên QR trực tuyến. Vui lòng dùng tab{' '}
                  <button
                    type="button"
                    onClick={() => setLoginMethod('account')}
                    className="text-emerald-400 font-bold hover:underline"
                  >
                    Tài khoản
                  </button>{' '}
                  hoặc Google / GitHub để đăng nhập ngay.
                </p>
              </div>
            ) : (
              <>
                {/* Social Buttons */}
                <div className="flex flex-col items-center gap-2.5">
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={handleGoogle}
                    className="w-full max-w-[300px] h-[42px] rounded-full bg-white hover:bg-slate-100 text-black font-extrabold text-xs flex items-center justify-center gap-2.5 transition active:scale-95 shadow-md disabled:opacity-50"
                  >
                    <GoogleColorIcon />
                    <span>{dict.auth.loginWithGoogle}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={handleGithub}
                    className="w-full max-w-[300px] h-[42px] rounded-full bg-[#161b22] hover:bg-[#21262d] border border-white/20 hover:border-emerald-500/50 text-white font-extrabold text-xs flex items-center justify-center gap-2.5 transition active:scale-95 shadow-md disabled:opacity-50"
                  >
                    <Github className="w-4 h-4 shrink-0" />
                    <span>{dict.auth.loginWithGithub}</span>
                  </button>
                </div>

                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-[var(--tami-divider)]" />
                  <span className="shrink mx-3 text-[10px] font-bold uppercase tracking-wider text-[var(--tami-text-muted)]">
                    {dict.auth.orDivider}
                  </span>
                  <div className="flex-grow border-t border-[var(--tami-divider)]" />
                </div>

                <form onSubmit={handleLoginSubmit} className="space-y-3.5" noValidate>
                  <div>
                    <label
                      htmlFor="tamiLoginEmail"
                      className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1.5"
                    >
                      {dict.auth.emailLabel}
                    </label>
                    <input
                      id="tamiLoginEmail"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={dict.auth.emailPlaceholder}
                      className="w-full px-4 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="tamiLoginPassword"
                        className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400"
                      >
                        {dict.auth.passwordLabel}
                      </label>
                      {renderPassCountBadge(password.length)}
                    </div>
                    <div className="relative">
                      <input
                        id="tamiLoginPassword"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={dict.auth.passwordPlaceholder}
                        className="w-full pl-4 pr-11 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((p) => !p)}
                        aria-label="Hiện/Ẩn mật khẩu"
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-[var(--tami-text-muted)] hover:text-emerald-300"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setError('');
                        setStatusMessage('');
                      }}
                      className="text-emerald-400 hover:underline font-bold"
                    >
                      Quên mật khẩu?
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('change');
                        setError('');
                        setStatusMessage('');
                      }}
                      className="text-emerald-400 hover:underline font-bold"
                    >
                      Đổi mật khẩu?
                    </button>
                  </div>

                  <TermsCheckbox
                    checked={termsAccepted}
                    onChange={setTermsAccepted}
                    onOpenTerms={(tab) => {
                      setPolicyTab(tab);
                      setTermsModalOpen(true);
                    }}
                  />

                  {error && <AuthAlert tone="error" text={error} />}
                  {statusMessage && <AuthAlert tone="success" text={statusMessage} />}

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-3 rounded-full bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] hover:brightness-110 text-white font-black text-sm shadow-xl shadow-emerald-600/25 transition active:scale-[0.99] disabled:opacity-50"
                  >
                    {dict.auth.loginBtn}
                  </button>
                </form>
              </>
            )}

            <div className="pt-3 border-t border-[var(--tami-divider)] text-center text-xs text-[var(--tami-text-secondary)] space-y-2.5">
              <div>
                {dict.auth.noAccount}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError('');
                    setStatusMessage('');
                  }}
                  className="text-emerald-400 hover:text-emerald-300 font-extrabold underline ml-1"
                >
                  {dict.auth.switchToRegister}
                </button>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setMode('activation');
                    setError('');
                    setStatusMessage('');
                  }}
                  className="text-emerald-400 font-extrabold hover:underline"
                >
                  Kích hoạt tài khoản bằng mã QR / Mã kích hoạt
                </button>
              </div>
              <p className="text-[11px] text-[var(--tami-text-muted)] leading-relaxed px-2">
                Tài khoản đã vô hiệu hóa hoặc đang trong thời hạn 30 ngày chờ xóa có thể đăng nhập lại tại đây để xác thực OTP email và kích hoạt/khôi phục.
              </p>
            </div>
          </div>
        )}

        {/* REGISTER VIEW */}
        {mode === 'register' && (
          <div className="space-y-4">
            <div className="text-center">
              <h2 className="text-xl font-black text-[var(--tami-text-primary)] tracking-tight">
                Đăng Ký Tami ID™
              </h2>
              <p className="text-xs text-[var(--tami-text-secondary)] mt-1">
                Tạo tài khoản Firebase Auth & Firestore E2EE
              </p>
            </div>

            <form onSubmit={handleRegisterSubmit} className="space-y-3" noValidate>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="tamiRegName"
                    className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1"
                  >
                    {dict.auth.nameLabel}
                  </label>
                  <input
                    id="tamiRegName"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={dict.auth.namePlaceholder}
                    className="w-full px-4 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tamiRegUsername"
                    className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1"
                  >
                    {dict.auth.usernameLabel}
                  </label>
                  <input
                    id="tamiRegUsername"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={dict.auth.usernamePlaceholder}
                    className="w-full px-4 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="tamiRegEmail"
                  className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1"
                >
                  {dict.auth.emailLabel}
                </label>
                <input
                  id="tamiRegEmail"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={dict.auth.emailPlaceholder}
                  className="w-full px-4 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="tamiRegPassword"
                    className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400"
                  >
                    {dict.auth.passwordLabel}
                  </label>
                  {renderPassCountBadge(password.length)}
                </div>
                <div className="relative">
                  <input
                    id="tamiRegPassword"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={dict.auth.passwordPlaceholder}
                    className="w-full pl-4 pr-11 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label="Hiện/Ẩn mật khẩu"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-[var(--tami-text-muted)] hover:text-emerald-300"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="tamiRegConfirmPassword"
                  className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1"
                >
                  {dict.auth.confirmPasswordLabel}
                </label>
                <input
                  id="tamiRegConfirmPassword"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={dict.auth.passwordPlaceholder}
                  className="w-full px-4 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                />
              </div>

              <TermsCheckbox
                checked={termsAccepted}
                onChange={setTermsAccepted}
                onOpenTerms={(tab) => {
                  setPolicyTab(tab);
                  setTermsModalOpen(true);
                }}
              />

              {error && <AuthAlert tone="error" text={error} />}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 rounded-full bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] hover:brightness-110 text-white font-black text-sm shadow-xl shadow-emerald-600/25 transition active:scale-[0.99] disabled:opacity-50"
              >
                {dict.auth.registerBtn}
              </button>
            </form>

            <div className="pt-3 border-t border-[var(--tami-divider)] text-center text-xs text-[var(--tami-text-secondary)] space-y-2.5">
              <div>
                {dict.auth.hasAccount}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                    setStatusMessage('');
                  }}
                  className="text-emerald-400 hover:text-emerald-300 font-extrabold underline ml-1"
                >
                  {dict.auth.switchToLogin}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* FORGOT PASSWORD VIEW */}
        {mode === 'forgot' && (
          <div className="space-y-4">
            <div className="text-center">
              <h2 className="text-xl font-black text-[var(--tami-text-primary)]">
                Khôi Phục Mật Khẩu
              </h2>
              <p className="text-xs text-[var(--tami-text-secondary)] mt-1">
                Gửi email đặt lại mật khẩu qua Firebase Auth
              </p>
            </div>

            <form onSubmit={handleForgotSubmit} className="space-y-3.5" noValidate>
              <div>
                <label
                  htmlFor="tamiForgotEmail"
                  className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1.5"
                >
                  Email tài khoản
                </label>
                <input
                  id="tamiForgotEmail"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="email@cuaban.com"
                  className="w-full px-4 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                />
              </div>

              {error && <AuthAlert tone="error" text={error} />}
              {statusMessage && <AuthAlert tone="success" text={statusMessage} />}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 rounded-full bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] hover:brightness-110 text-white font-black text-sm shadow-xl shadow-emerald-600/25 transition"
              >
                Gửi Email Khôi Phục
              </button>
            </form>

            <div className="pt-3 border-t border-[var(--tami-divider)] text-center text-xs text-[var(--tami-text-secondary)]">
              Đã nhớ mật khẩu?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setStatusMessage('');
                }}
                className="text-emerald-400 font-extrabold underline ml-1"
              >
                Quay lại đăng nhập
              </button>
            </div>
          </div>
        )}

        {/* CHANGE PASSWORD VIEW */}
        {mode === 'change' && (
          <div className="space-y-4">
            <div className="text-center">
              <h2 className="text-xl font-black text-[var(--tami-text-primary)]">
                Đổi Mật Khẩu
              </h2>
              <p className="text-xs text-[var(--tami-text-secondary)] mt-1">
                Cập nhật mật khẩu bảo mật mới cho Tami ID™
              </p>
            </div>

            <form onSubmit={handleChangePasswordSubmit} className="space-y-3.5" noValidate>
              <div>
                <label
                  htmlFor="tamiOldPassword"
                  className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1.5"
                >
                  Mật khẩu hiện tại
                </label>
                <input
                  id="tamiOldPassword"
                  type="password"
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  placeholder="Nhập mật khẩu cũ..."
                  className="w-full px-4 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="tamiNewPassword"
                    className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400"
                  >
                    Mật khẩu mới
                  </label>
                  {renderPassCountBadge(newPassword.length)}
                </div>
                <div className="relative">
                  <input
                    id="tamiNewPassword"
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Nhập mật khẩu mới..."
                    className="w-full pl-4 pr-11 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label="Hiện/Ẩn mật khẩu"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-[var(--tami-text-muted)] hover:text-emerald-300"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && <AuthAlert tone="error" text={error} />}
              {statusMessage && <AuthAlert tone="success" text={statusMessage} />}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 rounded-full bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] hover:brightness-110 text-white font-black text-sm shadow-xl shadow-emerald-600/25 transition"
              >
                Cập Nhật Mật Khẩu Mới
              </button>
            </form>

            <div className="pt-3 border-t border-[var(--tami-divider)] text-center text-xs text-[var(--tami-text-secondary)]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setStatusMessage('');
                }}
                className="text-emerald-400 font-extrabold underline"
              >
                Trở về đăng nhập
              </button>
            </div>
          </div>
        )}

        {/* ACTIVATION & QR GENERATOR VIEW */}
        {mode === 'activation' && (
          <div className="space-y-4">
            <div className="text-center">
              <h2 className="text-xl font-black text-[var(--tami-text-primary)]">
                Trình Kích Hoạt & Tạo Mã QR
              </h2>
              <p className="text-xs text-[var(--tami-text-secondary)] mt-1">
                Đăng ký kích hoạt tài khoản trực tiếp & tạo mã QR TimeSO™ trên hệ thống
              </p>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1.5">
                  Loại tài khoản kích hoạt
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setActivationTypeInput('personal')}
                    className={`py-2 px-3 rounded-2xl text-xs font-bold border transition ${
                      activationTypeInput === 'personal'
                        ? 'bg-gradient-to-r from-[#16A34A] to-[#DC2626] text-white border-emerald-400 shadow-md'
                        : 'bg-black/35 text-[var(--tami-text-secondary)] border-white/10'
                    }`}
                  >
                    Cá Nhân (Personal)
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivationTypeInput('enterprise')}
                    className={`py-2 px-3 rounded-2xl text-xs font-bold border transition ${
                      activationTypeInput === 'enterprise'
                        ? 'bg-gradient-to-r from-[#16A34A] to-[#DC2626] text-white border-emerald-400 shadow-md'
                        : 'bg-black/35 text-[var(--tami-text-secondary)] border-white/10'
                    }`}
                  >
                    Doanh Nghiệp (Enterprise)
                  </button>
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={handleGenerateActivationCode}
                  className="flex-1 py-2.5 rounded-full bg-black/45 border border-emerald-500/40 hover:bg-black/60 text-emerald-400 font-extrabold text-xs transition shadow-md"
                >
                  Tạo Mã & QR Mới
                </button>
              </div>

              {generatedQrPayload && (
                <div className="flex flex-col items-center justify-center p-4 rounded-3xl bg-black/30 border border-emerald-500/30 gap-3">
                  <div className="p-3 rounded-2xl bg-white border border-emerald-500/50 shadow-lg">
                    <canvas ref={activationCanvasRef} className="block rounded-lg" />
                  </div>
                  <div className="text-center">
                    <span className="text-[10px] text-[var(--tami-text-muted)] block">Mã kích hoạt hệ thống:</span>
                    <code className="text-sm font-black font-mono text-emerald-400 tracking-wider">
                      {generatedActivationCode}
                    </code>
                  </div>
                </div>
              )}

              <form onSubmit={handleVerifyActivation} className="space-y-3">
                <div>
                  <label htmlFor="tamiActivationCode" className="block text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 mb-1.5">
                    Nhập mã kích hoạt xác thực
                  </label>
                  <input
                    id="tamiActivationCode"
                    type="text"
                    value={activationCodeInput}
                    onChange={(e) => setActivationCodeInput(e.target.value.toUpperCase())}
                    placeholder="VD: TAMI-XXXX-XXXX-XXXX-XXXX"
                    className="w-full px-4 py-2.5 rounded-full bg-black/35 dark:bg-black/45 border border-[var(--tami-glass-border)] text-sm font-mono text-emerald-400 font-bold placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:border-emerald-400 transition"
                  />
                </div>

                {error && <AuthAlert tone="error" text={error} />}
                {statusMessage && <AuthAlert tone="success" text={statusMessage} />}

                <button
                  type="submit"
                  disabled={isLoading || !activationCodeInput.trim()}
                  className="w-full py-3 rounded-full bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] hover:brightness-110 text-white font-black text-sm shadow-xl shadow-emerald-600/25 transition disabled:opacity-50"
                >
                  Xác Thực & Kích Hoạt Ngay
                </button>
              </form>
            </div>

            <div className="pt-3 border-t border-[var(--tami-divider)] text-center text-xs text-[var(--tami-text-secondary)]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setStatusMessage('');
                }}
                className="text-emerald-400 font-extrabold underline"
              >
                Trở về đăng nhập
              </button>
            </div>
          </div>
        )}
        </>
        )}
      </motion.div>

      {/* Full Official Terms & Privacy Policy Modal */}
      <PolicyModal
        open={termsModalOpen}
        initialTab={policyTab}
        onClose={() => setTermsModalOpen(false)}
        onAccept={() => setTermsAccepted(true)}
      />
    </div>
  );
}

function TermsCheckbox({
  checked,
  onChange,
  onOpenTerms,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  onOpenTerms: (tab: PolicyDocumentId) => void;
}) {
  return (
    <div className="flex items-center gap-3 pt-1">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative w-10 h-[22px] rounded-full transition-all shrink-0 border ${
          checked
            ? 'bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] border-emerald-300/70 shadow-sm shadow-emerald-500/40'
            : 'bg-black/50 border-white/20'
        }`}
      >
        <span
          className={`block w-3.5 h-3.5 rounded-full transition-transform ${
            checked ? 'translate-x-[20px] bg-white' : 'translate-x-[3px] bg-slate-400'
          }`}
        />
      </button>
      <div className="text-[11px] text-[var(--tami-text-secondary)] leading-relaxed">
        Tôi đồng ý với{' '}
        <button
          type="button"
          onClick={() => onOpenTerms('terms')}
          className="text-emerald-400 font-bold underline hover:text-emerald-300"
        >
          Điều khoản dịch vụ
        </button>{' '}
        và{' '}
        <button
          type="button"
          onClick={() => onOpenTerms('privacy')}
          className="text-emerald-400 font-bold underline hover:text-emerald-300"
        >
          Chính sách quyền riêng tư
        </button>{' '}
        của Tami Chat (v27.0).
      </div>
    </div>
  );
}

function AuthAlert({ tone, text }: { tone: 'error' | 'success'; text: string }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={`text-xs font-bold px-3.5 py-2 rounded-2xl border text-center ${
        tone === 'error'
          ? 'text-red-300 bg-red-500/15 border-red-500/40'
          : 'text-emerald-300 bg-emerald-500/15 border-emerald-500/40'
      }`}
    >
      {text}
    </p>
  );
}

export function LoginPage() {
  return <TamiIdPortal initialMode="login" />;
}

export function RegisterPage() {
  return <TamiIdPortal initialMode="register" />;
}
