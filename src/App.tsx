import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { Volume2, VolumeX } from 'lucide-react';
import { ThemeProvider } from '@/src/context/ThemeContext';
import { LanguageProvider } from '@/src/context/LanguageContext';
import { LiquidGlassProvider } from '@/src/context/LiquidGlassContext';
import { AppStateProvider, useAppState } from '@/src/context/AppStateContext';
import { AppShell } from '@/src/components/layout/AppShell';
import { ToastContainer } from '@/src/components/ui/ToastContainer';
import { CapabilityNoticeModal } from '@/src/components/ui/CapabilityNoticeModal';
import { TamiScrollbar } from '@/src/components/ui/TamiScrollbar';
import { OfflineIndicator } from '@/src/components/ui/OfflineIndicator';
import { TamiGlobalLoader } from '@/src/components/ui/TamiGlobalLoader';
import { ChristmasSnowfall } from '@/src/components/ui/ChristmasSnowfall';
import { ErrorBoundary } from '@/src/components/ui/ErrorBoundary';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { AccountLifecycleGateModal } from '@/src/components/auth/AccountLifecycleGateModal';
import { DeviceLostLockScreen } from '@/src/components/device/DeviceLostLockScreen';
import { detectPlatform } from '@/src/lib/platform/platformDetection';
import { ChatPage } from '@/src/pages/ChatPage';

const loadLocationPage = () =>
  import('@/src/pages/LocationPage').then((m) => ({ default: m.LocationPage }));
const loadCallsPage = () => import('@/src/pages/CallsPage').then((m) => ({ default: m.CallsPage }));
const loadSettingsPage = () =>
  import('@/src/pages/SettingsPage').then((m) => ({ default: m.SettingsPage }));
const loadProfilePage = () =>
  import('@/src/pages/ProfilePage').then((m) => ({ default: m.ProfilePage }));
const loadNotificationsPage = () =>
  import('@/src/pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage }));
const loadLoginPage = () => import('@/src/pages/AuthPages').then((m) => ({ default: m.LoginPage }));
const loadRegisterPage = () =>
  import('@/src/pages/AuthPages').then((m) => ({ default: m.RegisterPage }));

const LocationPage = lazy(loadLocationPage);
const CallsPage = lazy(loadCallsPage);
const SettingsPage = lazy(loadSettingsPage);
const ProfilePage = lazy(loadProfilePage);
const NotificationsPage = lazy(loadNotificationsPage);
const LoginPage = lazy(loadLoginPage);
const RegisterPage = lazy(loadRegisterPage);

function RouteSkeletonFallback() {
  return (
    <div className="w-full min-h-[240px] flex items-center justify-center py-12">
      <div className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-full tami-glass-subtle">
        <TamiGradientSpinner size={16} />
      </div>
    </div>
  );
}

function TamiRouter() {
  const { route, isAuthenticated, isAuthLoading } = useAppState();

  // Warm secondary route chunks only after user is authenticated
  useEffect(() => {
    if (!isAuthenticated) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const prefetch = () => {
      void loadLocationPage();
      void loadSettingsPage();
      void loadCallsPage();
      void loadProfilePage();
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(prefetch, { timeout: 1400 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(prefetch, 600);
    return () => window.clearTimeout(timer);
  }, [isAuthenticated]);

  // Update window title on desktop computers when navigating secondary routes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isDesktop = detectPlatform().isDesktop;
    if (!isDesktop) return;
    const effectiveRoute = !isAuthenticated && route !== 'register' ? 'login' : route;
    const routeTitles: Record<string, string> = {
      location: 'Định vị · Tami PC',
      calls: 'Cuộc gọi · Tami PC',
      settings: 'Cài đặt · Tami PC',
      profile: 'Hồ sơ · Tami PC',
      notifications: 'Thông báo · Tami PC',
      login: 'Đăng nhập · Tami PC',
      register: 'Đăng ký · Tami PC',
    };
    if (effectiveRoute !== 'chat' && routeTitles[effectiveRoute]) {
      document.title = routeTitles[effectiveRoute];
    }
  }, [route, isAuthenticated]);

  if (isAuthLoading) {
    return <RouteSkeletonFallback />;
  }

  let page: React.ReactNode;
  if (!isAuthenticated) {
    page = route === 'register' ? <RegisterPage /> : <LoginPage />;
  } else {
    switch (route) {
      case 'location':
        page = <LocationPage />;
        break;
      case 'calls':
        page = <CallsPage />;
        break;
      case 'profile':
        page = <ProfilePage />;
        break;
      case 'notifications':
        page = <NotificationsPage />;
        break;
      case 'settings':
        page = <SettingsPage />;
        break;
      case 'login':
      case 'register':
      case 'chat':
      default:
        page = <ChatPage />;
        break;
    }
  }

  const effectiveResetKey = !isAuthenticated ? (route === 'register' ? 'register' : 'login') : route;

  return (
    <ErrorBoundary scope="route" resetKey={effectiveResetKey}>
      <Suspense fallback={<RouteSkeletonFallback />}>{page}</Suspense>
    </ErrorBoundary>
  );
}

function AccountLifecycleOverlay() {
  const { accountLifecycleGate, restoreAfterLifecycleGate, logoutSession } = useAppState();
  if (!accountLifecycleGate) return null;
  return (
    <AccountLifecycleGateModal
      lifecycle={accountLifecycleGate}
      onRestored={restoreAfterLifecycleGate}
      onSignOut={logoutSession}
    />
  );
}

function DeviceLockOverlay() {
  const { deviceLockTombstone, refreshCurrentDeviceLockStatus } = useAppState();
  if (!deviceLockTombstone) return null;
  return (
    <DeviceLostLockScreen
      tombstone={deviceLockTombstone}
      onCheckStatus={refreshCurrentDeviceLockStatus}
    />
  );
}

function formatAlarmCountdown(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function RemoteSoundOverlay() {
  const {
    remoteAlarmState,
    currentDeviceId,
    requestRemoteAudioPermission,
    stopRemoteDeviceSound,
  } = useAppState();

  if (!remoteAlarmState.active) return null;

  return (
    <div
      className="fixed inset-x-0 top-4 z-[100020] px-4 flex justify-center pointer-events-none"
      role="alert"
      aria-live="assertive"
    >
      <div className="pointer-events-auto w-full max-w-xl rounded-3xl border border-red-400/50 bg-[#0b1312]/95 backdrop-blur-2xl shadow-2xl shadow-red-950/60 p-4 sm:p-5 text-white space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#DC2626] to-[#16A34A] flex items-center justify-center shrink-0 animate-pulse shadow-lg shadow-red-600/35">
              <Volume2 className="w-6 h-6 text-white" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm sm:text-base font-extrabold tracking-tight text-white">
                Đang phát âm thanh tìm thiết bị (Mức to nhất)
              </p>
              <p className="text-xs text-white/75">
                Âm chờ cuộc gọi đang phát tối đa trong 5 phút · Còn lại{' '}
                <span className="font-mono font-bold text-[#4ADE80]">
                  {formatAlarmCountdown(remoteAlarmState.remainingSec)}
                </span>
              </p>
              {remoteAlarmState.triggeredByDeviceName && (
                <p className="text-[11px] text-white/60 truncate">
                  Kích hoạt từ thiết bị: {remoteAlarmState.triggeredByDeviceName}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void stopRemoteDeviceSound(currentDeviceId)}
            className="shrink-0 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white inline-flex items-center gap-1.5 transition-colors"
          >
            <VolumeX className="w-4 h-4 text-red-300" />
            <span>Tắt chuông</span>
          </button>
        </div>

        {remoteAlarmState.blockedByBrowser && (
          <button
            type="button"
            onClick={() => void requestRemoteAudioPermission()}
            className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-[#DC2626] via-[#EF4444] to-[#16A34A] text-white text-xs sm:text-sm font-extrabold shadow-lg shadow-red-600/35 hover:opacity-95 active:scale-[0.99] transition-all flex items-center justify-center gap-2 animate-pulse"
          >
            <Volume2 className="w-4 h-4" />
            <span>Bấm vào đây để phát chuông to nhất ngay</span>
          </button>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const [introLoaded, setIntroLoaded] = useState(false);
  const handleIntroComplete = useCallback(() => {
    setIntroLoaded(true);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <LanguageProvider>
          <LiquidGlassProvider>
            <AppStateProvider>
              <div className="tami-ambient-canvas" aria-hidden="true">
                <div className="tami-ambient-orb-1" />
                <div className="tami-ambient-orb-2" />
              </div>
              <AppShell>
                <TamiRouter />
              </AppShell>
              <AccountLifecycleOverlay />
              <DeviceLockOverlay />
              <RemoteSoundOverlay />
              <TamiScrollbar />
              <TamiGlobalLoader onComplete={handleIntroComplete} />
              <ChristmasSnowfall active={introLoaded} />
              <OfflineIndicator />
              <ToastContainer />
              <CapabilityNoticeModal />
            </AppStateProvider>
          </LiquidGlassProvider>
        </LanguageProvider>
      </ThemeProvider>
    </MotionConfig>
  );
}
