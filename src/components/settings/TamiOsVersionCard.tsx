import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { useLanguage } from '@/src/context/LanguageContext';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { detectPlatform } from '@/src/lib/platform/platformDetection';

type UpdateCheckStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'update_available'
  | 'error';

const COUNTRY_STORAGE_KEY = 'tami_os_country_code';

const CLIENT_VERSION =
  typeof __TAMI_APP_VERSION__ !== 'undefined' ? __TAMI_APP_VERSION__ : '27.0';
const CLIENT_GEN =
  typeof __TAMI_BUILD_GENERATION__ !== 'undefined' ? __TAMI_BUILD_GENERATION__ : 'C26';
const DEFAULT_COUNTRY =
  typeof __TAMI_DEFAULT_COUNTRY__ !== 'undefined' ? __TAMI_DEFAULT_COUNTRY__ : 'vn';
const CLIENT_COMMIT =
  typeof __TAMI_CLIENT_COMMIT__ !== 'undefined' ? __TAMI_CLIENT_COMMIT__ : '';
const CLIENT_DEPLOYMENT_ID =
  typeof __TAMI_CLIENT_DEPLOYMENT_ID__ !== 'undefined' ? __TAMI_CLIENT_DEPLOYMENT_ID__ : '';

function sanitizeCountryCode(raw?: string | null): string {
  const cleaned = (raw || DEFAULT_COUNTRY || 'vn')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .slice(0, 2);
  return cleaned.length === 2 ? cleaned : 'vn';
}

function compareSemverStrings(a: string, b: string): number {
  const partsA = a.split('.').map((n) => parseInt(n, 10) || 0);
  const partsB = b.split('.').map((n) => parseInt(n, 10) || 0);
  const maxLen = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < maxLen; i += 1) {
    const va = partsA[i] ?? 0;
    const vb = partsB[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function formatTamiBuildId(
  version: string,
  countryCode: string,
  generation = CLIENT_GEN
): string {
  const major = (version || '27.0').split('.')[0]?.replace(/[^0-9]/g, '') || '27';
  const safeCountry = sanitizeCountryCode(countryCode);
  return `${generation}-${major}T${version}-${safeCountry}`;
}

export function TamiOsVersionCard() {
  const { dict } = useLanguage();

  const [countryCode] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(COUNTRY_STORAGE_KEY);
      return sanitizeCountryCode(saved || DEFAULT_COUNTRY);
    } catch {
      return sanitizeCountryCode(DEFAULT_COUNTRY);
    }
  });

  const [status, setStatus] = useState<UpdateCheckStatus>('idle');
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [serverBuildId, setServerBuildId] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);

  const inFlightRef = useRef(false);
  const autoStartedRef = useRef(false);

  const majorVersion = useMemo(
    () => (CLIENT_VERSION || '27.0').split('.')[0]?.replace(/[^0-9]/g, '') || '27',
    []
  );

  const buildId = useMemo(
    () => formatTamiBuildId(CLIENT_VERSION, countryCode, CLIENT_GEN),
    [countryCode]
  );

  const handleCheckForUpdates = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setStatus('checking');
    setServerVersion(null);
    setServerBuildId(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 3500);

    try {
      const [verRes, swHasWaiting] = await Promise.all([
        fetch(`/api/version?t=${Date.now()}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        (async () => {
          if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
          try {
            const regs = await navigator.serviceWorker.getRegistrations();
            for (const reg of regs) {
              await reg.update().catch(() => {});
              if (reg.waiting) return true;
            }
          } catch {}
          return false;
        })(),
      ]);

      if (!verRes || !verRes.ok) {
        setStatus('error');
        return;
      }

      const remoteVersion =
        typeof verRes.version === 'string' ? verRes.version.trim() : CLIENT_VERSION;
      const versionDiff = compareSemverStrings(remoteVersion, CLIENT_VERSION) > 0;
      const remoteBuildIdentity = verRes.deploymentId || verRes.commitSha || '';
      const clientBuildIdentity = CLIENT_DEPLOYMENT_ID || CLIENT_COMMIT || '';
      const productionBundleChanged = Boolean(
        verRes.isProductionDeployment &&
          remoteBuildIdentity &&
          clientBuildIdentity &&
          remoteBuildIdentity !== clientBuildIdentity
      );

      if (
        versionDiff ||
        productionBundleChanged ||
        (verRes.isProductionDeployment && swHasWaiting)
      ) {
        const nextGen = verRes.buildGeneration || CLIENT_GEN;
        setServerVersion(remoteVersion);
        setServerBuildId(formatTamiBuildId(remoteVersion, countryCode, nextGen));
        setStatus('update_available');
      } else {
        setStatus('up_to_date');
      }
    } catch {
      setStatus('error');
    } finally {
      window.clearTimeout(timeoutId);
      inFlightRef.current = false;
    }
  }, [countryCode]);

  useEffect(() => {
    if (autoStartedRef.current) return;
    autoStartedRef.current = true;
    void handleCheckForUpdates();
  }, [handleCheckForUpdates]);

  const handleReloadNow = useCallback(async () => {
    if (reloading) return;
    setReloading(true);
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) {
          if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          await reg.update().catch(() => {});
        }
      }
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((key) => window.caches.delete(key)));
      }
    } catch {
      // Proceed with reload
    } finally {
      window.location.reload();
    }
  }, [reloading]);

  return (
    <section
      aria-label="TamiOS version and update check"
      className="relative overflow-hidden rounded-[30px] border border-white/25 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.68)] px-5 py-7 sm:px-8 sm:py-9 text-center"
    >
      {/* Crisp artwork backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-100 scale-[1.02]"
        style={{
          backgroundImage:
            "url('/assets/aistudio/file_000000002c70820694e13a6751c2720f_40b33671.png')",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/25 via-black/35 to-black/70"
      />

      <div className="relative z-10 flex flex-col items-center space-y-4">
        {/* Top OS Label */}
        <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-black/45 border border-white/20 text-[11px] font-bold tracking-[0.18em] uppercase text-white shadow-sm">
          <ShieldCheck strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#4ADE80]" />
          <span>{detectPlatform().isDesktop ? 'TAMI PC · 27 DESKTOP' : dict.tamiOs.badgeLabel}</span>
        </span>

        {/* Prominent Hero Major Version Number "27" in Christmas Green-Red Gradient */}
        <div className="py-1 select-none drop-shadow-[0_10px_28px_rgba(22,163,74,0.55)]">
          <span className="text-7xl sm:text-8xl font-black tracking-tight leading-none bg-gradient-to-r from-[#4ADE80] via-[#22C55E] to-[#EF4444] bg-clip-text text-transparent">
            {majorVersion}
          </span>
        </div>

        {/* Clean Version & Build Identifier */}
        <p className="text-xs font-semibold tracking-wide text-white/80 tabular-nums">
          Phiên bản {CLIENT_VERSION} · {buildId}
        </p>

        {/* Fast Update Check Status */}
        {status === 'checking' && (
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-black/50 border border-white/20 text-xs font-bold text-white shadow-sm">
            <TamiGradientSpinner size={15} />
            <span>Đang kiểm tra cập nhật...</span>
          </div>
        )}

        {status === 'update_available' && (
          <div className="w-full max-w-md rounded-3xl bg-black/68 border border-emerald-400/50 px-4 py-3.5 text-left space-y-2.5 shadow-xl">
            <div className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-bold text-white">{dict.tamiOs.updateAvailable}</p>
                <p className="text-xs text-white/80 leading-relaxed">
                  {serverBuildId || serverVersion}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleReloadNow()}
              disabled={reloading}
              className="w-full min-h-[40px] px-4 rounded-full bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white text-xs font-bold inline-flex items-center justify-center gap-2 hover:brightness-110 active:scale-[0.99] transition-all disabled:opacity-60 cursor-pointer"
            >
              {reloading ? (
                <TamiGradientSpinner size={14} />
              ) : (
                <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              )}
              <span>{dict.tamiOs.reloadNow}</span>
            </button>
          </div>
        )}

        {status === 'up_to_date' && (
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-500/25 border border-emerald-300/40 text-xs font-bold text-white shadow-sm">
            <CheckCircle2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-300 shrink-0" />
            <span>{dict.tamiOs.upToDate}</span>
          </div>
        )}

        {status === 'error' && (
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-red-500/28 border border-red-300/40 text-xs font-bold text-white shadow-sm">
            <WifiOff strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-red-200 shrink-0" />
            <span>Không thể kiểm tra cập nhật. Nhấn để thử lại.</span>
          </div>
        )}

        {/* Primary Fast Update Trigger Button */}
        <div className="pt-1 w-full max-w-xs">
          <button
            type="button"
            disabled={status === 'checking' || reloading}
            onClick={() => void handleCheckForUpdates()}
            className="w-full min-h-[44px] px-5 rounded-full bg-black/50 hover:bg-black/65 border border-white/25 text-sm font-bold text-white inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer shadow-lg"
          >
            {status === 'checking' ? (
              <>
                <TamiGradientSpinner size={15} />
                <span>Đang kiểm tra cập nhật...</span>
              </>
            ) : (
              <>
                <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
                <span>Kiểm tra cập nhật</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
