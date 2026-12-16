import React, { useEffect, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

const INTRO_FADE_START_MS = 4520;
const INTRO_TOTAL_DURATION_MS = 5000;

export function TamiGlobalLoader({ onComplete }: { onComplete?: () => void } = {}) {
  const [playing, setPlaying] = useState(false);
  const [introPhase, setIntroPhase] = useState<'brand' | 'fading' | 'done'>('brand');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
    };
  }, []);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setIntroPhase('done');
      onComplete?.();
      return;
    }

    const tStart = window.setTimeout(() => {
      setPlaying(true);
    }, 120);

    const tFade = window.setTimeout(() => {
      setIntroPhase('fading');
    }, INTRO_FADE_START_MS);

    const tDone = window.setTimeout(() => {
      setIntroPhase('done');
      onComplete?.();
    }, INTRO_TOTAL_DURATION_MS);

    return () => {
      window.clearTimeout(tStart);
      window.clearTimeout(tFade);
      window.clearTimeout(tDone);
    };
  }, [onComplete]);

  const handleToggleFullscreen = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Ignore fullscreen browser restrictions
    }
  };

  if (introPhase === 'done') return null;

  const viewportClasses = [
    'tami-intro-viewport',
    playing ? 'play' : '',
    introPhase === 'fading' ? 'is-fading-out' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      id="tamiGlobalLoader"
      role="status"
      aria-live="polite"
      aria-label="Đang khởi động Tami Intelligence"
      className={viewportClasses}
    >
      <button
        id="fsBtn"
        type="button"
        onClick={handleToggleFullscreen}
        aria-label={isFullscreen ? 'Thoát toàn màn hình' : 'Mở toàn màn hình'}
        title={isFullscreen ? 'Thu nhỏ' : 'Toàn màn hình'}
        className="fixed top-[calc(14px+env(safe-area-inset-top,0px))] right-16 z-[75] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold text-white bg-slate-900/60 hover:bg-slate-800/80 border border-white/15 backdrop-blur-md transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer pointer-events-auto"
      >
        {isFullscreen ? (
          <Minimize2 className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Maximize2 className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{isFullscreen ? 'Thu nhỏ' : 'Toàn màn hình'}</span>
      </button>

      {/* Quầng sáng dưới đáy */}
      <div className="tami-intro-bottom-glow" aria-hidden="true" />

      {/* Viền hào quang chuyển màu */}
      <div className="tami-intro-border-aura" aria-hidden="true">
        <svg className="tami-intro-aura-svg tami-intro-aura-wide" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id="tamiLiveGradWide" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#16A34A" />
              <stop offset="36%" stopColor="#22C55E" />
              <stop offset="72%" stopColor="#EF4444" />
              <stop offset="100%" stopColor="#DC2626" />
            </linearGradient>
          </defs>
          <rect
            x="0"
            y="0"
            width="100"
            height="100"
            rx="4"
            ry="3"
            fill="none"
            stroke="url(#tamiLiveGradWide)"
            vectorEffect="non-scaling-stroke"
            style={{ strokeWidth: '10px' }}
          />
        </svg>
        <svg className="tami-intro-aura-svg tami-intro-aura-mid" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id="tamiLiveGradMid" x1="100%" y1="100%" x2="0%" y2="0%">
              <stop offset="0%" stopColor="#22C55E" />
              <stop offset="38%" stopColor="#4ADE80" />
              <stop offset="72%" stopColor="#EF4444" />
              <stop offset="100%" stopColor="#16A34A" />
            </linearGradient>
          </defs>
          <rect
            x="0"
            y="0"
            width="100"
            height="100"
            rx="3"
            ry="2"
            fill="none"
            stroke="url(#tamiLiveGradMid)"
            vectorEffect="non-scaling-stroke"
            style={{ strokeWidth: '4px' }}
          />
        </svg>
      </div>

      {/* Ngôi sao rơi từ trên trời xuống */}
      <div className="tami-intro-drop-stage" aria-hidden="true">
        <img
          className="tami-intro-star-big"
          src="/assets/tami-star-big.png"
          alt=""
          referrerPolicy="no-referrer"
        />
        <img
          className="tami-intro-star-small"
          src="/assets/tami-star-small.png"
          alt=""
          referrerPolicy="no-referrer"
        />
      </div>

      {/* Logo & Tên Tami Intelligence bung ra rồi vào thẳng trang web */}
      <div className="tami-intro-brand-lockup">
        <div className="tami-intro-brand-row">
          <div className="tami-intro-logo-box" aria-hidden="true">
            <img
              className="tami-intro-logo-star-big"
              src="/assets/tami-star-big.png"
              alt=""
              referrerPolicy="no-referrer"
            />
            <img
              className="tami-intro-logo-star-small"
              src="/assets/tami-star-small.png"
              alt=""
              referrerPolicy="no-referrer"
            />
          </div>
          <div className="tami-intro-brand-name-wrap">
            <div className="tami-intro-brand-name">Tami Intelligence</div>
          </div>
        </div>
      </div>
    </div>
  );
}
