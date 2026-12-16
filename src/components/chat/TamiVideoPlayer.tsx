import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';

export interface TamiVideoPlayerProps {
  src: string;
  poster?: string | null;
  title?: string;
  initialDurationSec?: number;
  autoPlay?: boolean;
  className?: string;
  maxHeightClass?: string;
  onRetrySource?: () => void;
}

const SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 2] as const;

function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function TamiVideoPlayer({
  src,
  poster,
  title,
  initialDurationSec = 0,
  autoPlay = false,
  className = '',
  maxHeightClass = 'max-h-[70dvh]',
  onRetrySource,
}: TamiVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDurationSec > 0 ? initialDurationSec : 0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);

  const scheduleHideControls = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (!isPlaying) return;
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 2800);
  };

  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, []);

  useEffect(() => {
    setHasError(false);
    setIsBuffering(true);
    setCurrentTime(0);
    setBufferedEnd(0);
    setIsPlaying(false);
    if (initialDurationSec > 0) setDuration(initialDurationSec);
  }, [src, initialDurationSec, reloadNonce]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
      const el = videoRef.current;
      if (el) {
        try {
          el.pause();
          el.removeAttribute('src');
          el.load();
        } catch {
          // ignore cleanup errors
        }
      }
    };
  }, []);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el || hasError) return;
    setControlsVisible(true);
    if (el.paused || el.ended) {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          setIsPlaying(false);
        });
      }
    } else {
      el.pause();
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = videoRef.current;
    if (!el) return;
    const next = Number(e.target.value);
    if (!Number.isFinite(next)) return;
    el.currentTime = next;
    setCurrentTime(next);
    setControlsVisible(true);
    scheduleHideControls();
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = videoRef.current;
    if (!el) return;
    const nextVol = Math.max(0, Math.min(1, Number(e.target.value)));
    el.volume = nextVol;
    el.muted = nextVol === 0;
    setVolume(nextVol);
    setIsMuted(nextVol === 0);
    setControlsVisible(true);
    scheduleHideControls();
  };

  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    const nextMuted = !isMuted;
    el.muted = nextMuted;
    if (!nextMuted && volume === 0) {
      el.volume = 0.8;
      setVolume(0.8);
    }
    setIsMuted(nextMuted);
    setControlsVisible(true);
    scheduleHideControls();
  };

  const cyclePlaybackRate = () => {
    const el = videoRef.current;
    if (!el) return;
    const idx = SPEED_OPTIONS.indexOf(playbackRate as (typeof SPEED_OPTIONS)[number]);
    const nextRate = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    el.playbackRate = nextRate;
    setPlaybackRate(nextRate);
    setControlsVisible(true);
    scheduleHideControls();
  };

  const toggleFullscreen = async () => {
    const container = containerRef.current;
    const videoEl = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!container) return;

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (typeof container.requestFullscreen === 'function') {
        await container.requestFullscreen();
      } else if (videoEl && typeof videoEl.webkitEnterFullscreen === 'function') {
        videoEl.webkitEnterFullscreen();
      }
    } catch {
      if (videoEl && typeof videoEl.webkitEnterFullscreen === 'function') {
        try {
          videoEl.webkitEnterFullscreen();
        } catch {
          // ignore
        }
      }
    }
  };

  const handleRetry = () => {
    setHasError(false);
    setIsBuffering(true);
    setReloadNonce((n) => n + 1);
    onRetrySource?.();
    const el = videoRef.current;
    if (el) {
      el.load();
    }
  };

  const effectiveDuration = duration > 0 ? duration : 0;
  const progressPct =
    effectiveDuration > 0 ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100)) : 0;
  const bufferedPct =
    effectiveDuration > 0 ? Math.min(100, Math.max(0, (bufferedEnd / effectiveDuration) * 100)) : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={() => {
        setControlsVisible(true);
        scheduleHideControls();
      }}
      onTouchStart={() => {
        setControlsVisible(true);
        scheduleHideControls();
      }}
      className={`relative rounded-2xl overflow-hidden bg-[#0B0D13] border border-white/10 shadow-2xl select-none group ${
        isFullscreen ? 'w-screen h-screen flex items-center justify-center rounded-none border-0' : ''
      } ${className}`}
    >
      <video
        key={`${src}-${reloadNonce}`}
        ref={videoRef}
        src={src}
        poster={poster || undefined}
        playsInline
        autoPlay={autoPlay}
        preload="metadata"
        onClick={togglePlay}
        onLoadStart={() => setIsBuffering(true)}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          }
          el.playbackRate = playbackRate;
          el.volume = volume;
          el.muted = isMuted;
          setIsBuffering(false);
        }}
        onCanPlay={() => setIsBuffering(false)}
        onWaiting={() => setIsBuffering(true)}
        onPlaying={() => {
          setIsBuffering(false);
          setIsPlaying(true);
          scheduleHideControls();
        }}
        onPause={() => {
          setIsPlaying(false);
          setControlsVisible(true);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setControlsVisible(true);
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          setCurrentTime(el.currentTime || 0);
          if (el.buffered.length > 0) {
            setBufferedEnd(el.buffered.end(el.buffered.length - 1));
          }
        }}
        onProgress={(e) => {
          const el = e.currentTarget;
          if (el.buffered.length > 0) {
            setBufferedEnd(el.buffered.end(el.buffered.length - 1));
          }
        }}
        onError={() => {
          setIsBuffering(false);
          setIsPlaying(false);
          setHasError(true);
        }}
        className={`w-full object-contain bg-black cursor-pointer ${
          isFullscreen ? 'h-full max-h-screen' : maxHeightClass
        }`}
      />

      {/* Buffering Indicator */}
      {isBuffering && !hasError && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/35 pointer-events-none">
          <div className="w-12 h-12 rounded-2xl bg-[#161922]/85 backdrop-blur-md border border-white/15 flex items-center justify-center shadow-lg">
            <TamiGradientSpinner size={24} />
          </div>
        </div>
      )}

      {/* Center Play Overlay when Paused */}
      {!isPlaying && !isBuffering && !hasError && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label="Phát video"
          className="absolute inset-0 m-auto w-14 h-14 rounded-full tami-accent-gradient text-white shadow-[0_8px_28px_rgba(22,163,74,0.48)] flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
        >
          <Play strokeWidth={TAMI_ICON_STROKE} className="w-6 h-6 fill-white ml-0.5" />
        </button>
      )}

      {/* Error State */}
      {hasError && (
        <div className="absolute inset-0 bg-[#11131B]/95 backdrop-blur-md flex flex-col items-center justify-center gap-3 p-4 text-center">
          <div className="w-11 h-11 rounded-2xl bg-red-500/15 border border-red-500/30 text-red-400 flex items-center justify-center">
            <AlertCircle strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
          </div>
          <div className="space-y-1 max-w-xs">
            <p className="text-xs font-bold text-white">Không thể phát video này</p>
            <p className="text-[11px] text-white/65">
              Định dạng hoặc kết nối luồng phát đang gián đoạn. Bạn có thể thử tải lại hoặc tải tệp gốc.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            className="min-h-[38px] px-4 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-[#4ADE80] inline-flex items-center gap-1.5 border border-white/15"
          >
            <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            <span>Thử lại</span>
          </button>
        </div>
      )}

      {/* Custom Controls Bar */}
      {!hasError && (
        <div
          className={`absolute inset-x-0 bottom-0 px-3 pb-2.5 pt-8 bg-gradient-to-t from-black/90 via-black/55 to-transparent transition-opacity duration-200 ${
            controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {title && (
            <p className="text-[11px] font-semibold text-white/80 truncate mb-1.5 px-0.5">
              {title}
            </p>
          )}

          {/* Seek Bar */}
          <div className="relative h-5 flex items-center group/seek">
            <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden relative">
              <div
                className="absolute inset-y-0 left-0 bg-white/30 rounded-full"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] rounded-full"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={effectiveDuration || 100}
              step={0.1}
              value={Math.min(currentTime, effectiveDuration || 100)}
              onChange={handleSeek}
              aria-label="Tua tiến độ video"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>

          <div className="flex items-center justify-between gap-2 mt-1">
            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
                className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0"
              >
                {isPlaying ? (
                  <Pause strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 fill-white" />
                ) : (
                  <Play strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 fill-white ml-0.5" />
                )}
              </button>

              <span className="text-[11px] font-semibold text-white/90 tabular-nums whitespace-nowrap">
                {formatMediaTime(currentTime)} / {formatMediaTime(effectiveDuration)}
              </span>

              <div className="hidden sm:flex items-center gap-1.5 pl-1">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Bật tiếng' : 'Tắt tiếng'}
                  className="w-7 h-7 rounded-lg hover:bg-white/15 text-white/90 flex items-center justify-center"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  ) : (
                    <Volume2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  aria-label="Âm lượng video"
                  className="w-16 accent-[#22C55E] cursor-pointer h-1"
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? 'Bật tiếng' : 'Tắt tiếng'}
                className="sm:hidden w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={cyclePlaybackRate}
                aria-label="Tốc độ phát"
                title="Đổi tốc độ phát"
                className="min-w-[40px] h-8 px-2 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white tabular-nums flex items-center justify-center"
              >
                {playbackRate}x
              </button>

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
              >
                {isFullscreen ? (
                  <Minimize2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
