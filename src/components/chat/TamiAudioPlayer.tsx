import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Forward,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { FileFormatSvgIcon } from '@/src/components/chat/FileFormatSvgIcon';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { formatFileSize, getFileCategoryMeta } from '@/src/lib/firebase/storageService';

export interface TamiAudioPlayerProps {
  src: string;
  title?: string;
  artist?: string;
  mimeType?: string;
  fileSize?: number;
  initialDurationSec?: number;
  autoPlay?: boolean;
  variant?: 'bubble' | 'viewer';
  isVoiceMessage?: boolean;
  onDownload?: () => void;
  isDownloading?: boolean;
  onForward?: () => void;
  onOpenViewer?: () => void;
  onRetrySource?: () => void;
}

const BUBBLE_BAR_COUNT = 30;
const VIEWER_BAR_COUNT = 44;
const waveformCache = new Map<string, number[]>();

let pauseCurrentlyPlayingAudio: (() => void) | null = null;

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function generateDeterministicWaveform(seedKey: string, count: number): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedKey.length; i++) {
    hash ^= seedKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    hash ^= (i + 1) * 374761393;
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
    const rand = ((hash >>> 0) % 1000) / 1000;
    const edgeTaper =
      i < 3 || i > count - 4 ? 0.52 : i < 6 || i > count - 7 ? 0.78 : 1;
    const speechEnvelope = 0.42 + 0.58 * Math.abs(Math.sin((i + 1) * 0.68 + rand * 1.4));
    const amp = Math.max(0.18, Math.min(1, (0.24 + rand * 0.76) * speechEnvelope * edgeTaper));
    bars.push(Number(amp.toFixed(3)));
  }
  return bars;
}

async function extractWaveformPeaks(
  src: string,
  count: number,
  signal: AbortSignal
): Promise<number[] | null> {
  const cacheKey = `${src}::${count}`;
  const cached = waveformCache.get(cacheKey);
  if (cached) return cached;

  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  try {
    const res = await fetch(src, { signal });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    if (signal.aborted || arr.byteLength === 0 || arr.byteLength > 15 * 1024 * 1024) {
      return null;
    }
    const ctx = new AudioCtx();
    try {
      const audioBuffer = await ctx.decodeAudioData(arr);
      const channel = audioBuffer.getChannelData(0);
      if (!channel || channel.length === 0) return null;

      const blockSize = Math.max(1, Math.floor(channel.length / count));
      const rawPeaks: number[] = [];
      let maxPeak = 0.001;
      for (let i = 0; i < count; i++) {
        const start = i * blockSize;
        const end = Math.min(channel.length, start + blockSize);
        let sumSq = 0;
        for (let j = start; j < end; j++) {
          const v = channel[j];
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, end - start));
        rawPeaks.push(rms);
        if (rms > maxPeak) maxPeak = rms;
      }

      const normalized = rawPeaks.map((v) =>
        Number(Math.max(0.16, Math.min(1, v / maxPeak)).toFixed(3))
      );
      waveformCache.set(cacheKey, normalized);
      return normalized;
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

export function TamiAudioPlayer({
  src,
  title,
  artist,
  mimeType = 'audio/mpeg',
  fileSize,
  initialDurationSec = 0,
  autoPlay = false,
  variant = 'bubble',
  isVoiceMessage = false,
  onDownload,
  isDownloading = false,
  onForward,
  onOpenViewer,
  onRetrySource,
}: TamiAudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformTrackRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDurationSec > 0 ? initialDurationSec : 0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const barCount = variant === 'viewer' ? VIEWER_BAR_COUNT : BUBBLE_BAR_COUNT;
  const fallbackBars = useMemo(
    () => generateDeterministicWaveform(`${title || ''}|${initialDurationSec}|${src}`, barCount),
    [title, initialDurationSec, src, barCount]
  );
  const [decodedBars, setDecodedBars] = useState<number[] | null>(null);

  const fileMeta = getFileCategoryMeta(title, mimeType);
  const isVoiceNote = Boolean(
    isVoiceMessage ||
      (title && (title.startsWith('voice-note-') || title.startsWith('voice-'))) ||
      mimeType.includes('webm') ||
      mimeType.includes('ogg')
  );
  const displayTitle = isVoiceNote ? 'Tin nhắn thoại' : title || 'Tệp âm thanh';

  useEffect(() => {
    setHasError(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setIsPlaying(false);
    setDecodedBars(null);
    if (initialDurationSec > 0) setDuration(initialDurationSec);
  }, [src, initialDurationSec, reloadNonce]);

  useEffect(() => {
    if (!src) return;
    const cacheKey = `${src}::${barCount}`;
    const cached = waveformCache.get(cacheKey);
    if (cached) {
      setDecodedBars(cached);
      return;
    }
    const controller = new AbortController();
    void extractWaveformPeaks(src, barCount, controller.signal).then((peaks) => {
      if (peaks && !controller.signal.aborted) {
        setDecodedBars(peaks);
      }
    });
    return () => controller.abort();
  }, [src, barCount]);

  const pauseSelf = useCallback(() => {
    const el = audioRef.current;
    if (el && !el.paused) {
      el.pause();
    }
    setIsPlaying(false);
    setIsBuffering(false);
  }, []);

  useEffect(() => {
    return () => {
      if (pauseCurrentlyPlayingAudio === pauseSelf) {
        pauseCurrentlyPlayingAudio = null;
      }
      const el = audioRef.current;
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
  }, [pauseSelf]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || hasError) return;
    if (el.paused || el.ended) {
      if (pauseCurrentlyPlayingAudio && pauseCurrentlyPlayingAudio !== pauseSelf) {
        pauseCurrentlyPlayingAudio();
      }
      pauseCurrentlyPlayingAudio = pauseSelf;
      setIsBuffering(true);
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          setIsPlaying(false);
          setIsBuffering(false);
        });
      }
    } else {
      el.pause();
    }
  };

  const seekByClientX = useCallback(
    (clientX: number) => {
      const track = waveformTrackRef.current;
      const el = audioRef.current;
      if (!track || !el) return;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const maxDur =
        Number.isFinite(el.duration) && el.duration > 0
          ? el.duration
          : duration > 0
            ? duration
            : 0;
      if (maxDur <= 0) return;
      const nextTime = ratio * maxDur;
      el.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [duration]
  );

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = audioRef.current;
    if (!el) return;
    const nextVol = Math.max(0, Math.min(1, Number(e.target.value)));
    el.volume = nextVol;
    el.muted = nextVol === 0;
    setVolume(nextVol);
    setIsMuted(nextVol === 0);
  };

  const toggleMute = () => {
    const el = audioRef.current;
    if (!el) return;
    const nextMuted = !isMuted;
    el.muted = nextMuted;
    if (!nextMuted && volume === 0) {
      el.volume = 0.85;
      setVolume(0.85);
    }
    setIsMuted(nextMuted);
  };

  const toggleLoop = () => {
    const el = audioRef.current;
    const next = !isLooping;
    if (el) el.loop = next;
    setIsLooping(next);
  };

  const handleRetry = () => {
    setHasError(false);
    setIsBuffering(false);
    setReloadNonce((n) => n + 1);
    onRetrySource?.();
    if (audioRef.current) {
      audioRef.current.load();
    }
  };

  const bars = decodedBars || fallbackBars;
  const effectiveDuration = duration > 0 ? duration : 0;
  const progressRatio =
    effectiveDuration > 0 ? Math.min(1, Math.max(0, currentTime / effectiveDuration)) : 0;
  const shownTimeText =
    isPlaying || currentTime > 0
      ? formatAudioTime(currentTime)
      : formatAudioTime(effectiveDuration);

  const audioElement = (
    <audio
      key={`${src}-${reloadNonce}`}
      ref={audioRef}
      src={src}
      preload="metadata"
      autoPlay={autoPlay}
      loop={isLooping}
      onLoadedMetadata={(e) => {
        const el = e.currentTarget;
        if (Number.isFinite(el.duration) && el.duration > 0) {
          setDuration(el.duration);
        }
        el.volume = volume;
        el.muted = isMuted;
        el.loop = isLooping;
        setIsBuffering(false);
      }}
      onCanPlay={() => setIsBuffering(false)}
      onWaiting={() => {
        if (audioRef.current && !audioRef.current.paused) {
          setIsBuffering(true);
        }
      }}
      onPlaying={() => {
        if (pauseCurrentlyPlayingAudio && pauseCurrentlyPlayingAudio !== pauseSelf) {
          pauseCurrentlyPlayingAudio();
        }
        pauseCurrentlyPlayingAudio = pauseSelf;
        setIsBuffering(false);
        setIsPlaying(true);
      }}
      onPause={() => {
        setIsBuffering(false);
        setIsPlaying(false);
      }}
      onEnded={() => {
        setIsBuffering(false);
        setIsPlaying(false);
        setCurrentTime(0);
      }}
      onTimeUpdate={(e) => {
        if (!isScrubbingRef.current) {
          setCurrentTime(e.currentTarget.currentTime || 0);
        }
      }}
      onError={() => {
        setIsBuffering(false);
        setIsPlaying(false);
        setHasError(true);
      }}
    />
  );

  const renderWaveformScrubber = (maxHeightPx: number) => (
    <div
      ref={waveformTrackRef}
      role="slider"
      tabIndex={0}
      aria-label="Tua tiến độ tin nhắn thoại"
      aria-valuemin={0}
      aria-valuemax={Math.round(effectiveDuration)}
      aria-valuenow={Math.round(currentTime)}
      onPointerDown={(e) => {
        e.stopPropagation();
        isScrubbingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekByClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!isScrubbingRef.current) return;
        seekByClientX(e.clientX);
      }}
      onPointerUp={(e) => {
        if (isScrubbingRef.current) {
          isScrubbingRef.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }
      }}
      onPointerCancel={() => {
        isScrubbingRef.current = false;
      }}
      onKeyDown={(e) => {
        const el = audioRef.current;
        if (!el || effectiveDuration <= 0) return;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const next = Math.min(effectiveDuration, el.currentTime + 2);
          el.currentTime = next;
          setCurrentTime(next);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const next = Math.max(0, el.currentTime - 2);
          el.currentTime = next;
          setCurrentTime(next);
        }
      }}
      className="flex-1 min-w-[128px] sm:min-w-[172px] h-8 flex items-center justify-between gap-[2.5px] cursor-pointer touch-none select-none focus:outline-none"
    >
      {bars.map((amp, idx) => {
        const barRatio = (idx + 0.5) / bars.length;
        const isActiveBar = progressRatio > 0 && barRatio <= progressRatio;
        const heightPx = Math.max(4, Math.round(amp * maxHeightPx));
        return (
          <span
            key={idx}
            aria-hidden="true"
            style={{ height: `${heightPx}px` }}
            className={`w-[2.5px] rounded-full shrink-0 transition-colors duration-75 ${
              isActiveBar ? 'bg-white' : 'bg-white/38'
            }`}
          />
        );
      })}
    </div>
  );

  // Compact Voice Message Bubble (exact style across the whole system)
  if (variant === 'bubble' && isVoiceNote) {
    return (
      <div className="min-w-[216px] sm:min-w-[252px] max-w-[320px] py-0.5">
        {audioElement}
        {hasError ? (
          <div className="flex items-center justify-between gap-2 py-1 text-xs">
            <span className="inline-flex items-center gap-1.5 text-red-300 truncate">
              <AlertCircle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
              <span>Không thể phát thoại</span>
            </span>
            <button
              type="button"
              onClick={handleRetry}
              className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-[#4ADE80] inline-flex items-center gap-1 shrink-0"
            >
              <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
              <span>Thử lại</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              aria-label={isPlaying ? 'Tạm dừng tin nhắn thoại' : 'Phát tin nhắn thoại'}
              className="w-8 h-8 -ml-1 bg-transparent border-0 rounded-full text-white hover:text-white/85 flex items-center justify-center shrink-0 transition-transform active:scale-90"
            >
              {isBuffering ? (
                <TamiGradientSpinner size={16} />
              ) : isPlaying ? (
                <Pause strokeWidth={TAMI_ICON_STROKE} className="w-[18px] h-[18px] fill-current" />
              ) : (
                <Play strokeWidth={TAMI_ICON_STROKE} className="w-[18px] h-[18px] fill-current ml-0.5" />
              )}
            </button>

            {renderWaveformScrubber(22)}

            <span className="text-[12px] font-semibold tabular-nums text-white/95 shrink-0 min-w-[34px] text-right">
              {shownTimeText}
            </span>
          </div>
        )}
      </div>
    );
  }

  // Named audio file bubble OR Fullscreen Viewer
  return (
    <div
      className={`rounded-2xl transition-colors ${
        variant === 'viewer'
          ? 'w-full max-w-xl mx-auto p-5 bg-[#1B1E2A]/95 border border-white/12 backdrop-blur-xl shadow-2xl space-y-4'
          : 'w-full min-w-[236px] sm:min-w-[280px] max-w-[340px] py-1 space-y-2'
      }`}
    >
      {audioElement}

      {/* Track Info Row */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => onOpenViewer?.()}
          disabled={!onOpenViewer}
          className={`shrink-0 rounded-xl overflow-hidden flex items-center justify-center bg-white/[0.08] border border-white/10 ${
            variant === 'viewer' ? 'w-14 h-14' : 'w-10 h-10'
          } ${onOpenViewer ? 'cursor-pointer hover:bg-white/[0.14]' : 'cursor-default'}`}
        >
          <FileFormatSvgIcon
            fileName={title || 'audio.mp3'}
            mimeType={mimeType}
            size={variant === 'viewer' ? 38 : 26}
          />
        </button>

        <div className="min-w-0 flex-1">
          <p
            onClick={() => onOpenViewer?.()}
            className={`${
              variant === 'viewer' ? 'text-sm' : 'text-xs'
            } font-bold text-[#F4F6FB] line-clamp-1 break-words [overflow-wrap:anywhere] leading-snug ${
              onOpenViewer ? 'cursor-pointer hover:underline' : ''
            }`}
            title={displayTitle}
          >
            {displayTitle}
          </p>
          <p className="text-[11px] text-white/65 truncate mt-0.5 tabular-nums">
            {artist ? `${artist} · ` : ''}
            {fileMeta.label}
            {fileSize ? ` · ${formatFileSize(fileSize)}` : ''}
          </p>
        </div>

        {(onDownload || onForward) && variant === 'bubble' && (
          <div className="flex items-center gap-0.5 shrink-0">
            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                disabled={isDownloading}
                title="Tải âm thanh"
                aria-label="Tải âm thanh"
                className="p-1.5 bg-transparent border-0 rounded-none text-white/75 hover:text-white flex items-center justify-center transition-transform active:scale-90 disabled:opacity-50"
              >
                {isDownloading ? (
                  <TamiGradientSpinner size={14} />
                ) : (
                  <Download strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                )}
              </button>
            )}
            {onForward && (
              <button
                type="button"
                onClick={onForward}
                title="Chuyển tiếp âm thanh"
                aria-label="Chuyển tiếp âm thanh"
                className="p-1.5 bg-transparent border-0 rounded-none text-white/75 hover:text-white flex items-center justify-center transition-transform active:scale-90"
              >
                <Forward strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {hasError ? (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-red-500/15 border border-red-500/30 text-xs">
          <div className="flex items-center gap-2 text-red-300 min-w-0">
            <AlertCircle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0" />
            <span className="truncate">Không thể phát tệp âm thanh.</span>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-[#4ADE80] inline-flex items-center gap-1 shrink-0"
          >
            <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
            <span>Thử lại</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* Play + Interactive Waveform Scrubber + Time */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
              className="w-8 h-8 bg-transparent border-0 rounded-full text-white hover:text-white/85 flex items-center justify-center shrink-0 transition-transform active:scale-90"
            >
              {isBuffering ? (
                <TamiGradientSpinner size={18} />
              ) : isPlaying ? (
                <Pause
                  strokeWidth={TAMI_ICON_STROKE}
                  className={variant === 'viewer' ? 'w-6 h-6 fill-current' : 'w-5 h-5 fill-current'}
                />
              ) : (
                <Play
                  strokeWidth={TAMI_ICON_STROKE}
                  className={
                    variant === 'viewer'
                      ? 'w-6 h-6 fill-current ml-0.5'
                      : 'w-5 h-5 fill-current ml-0.5'
                  }
                />
              )}
            </button>

            {renderWaveformScrubber(variant === 'viewer' ? 28 : 22)}

            <span className="text-[12px] font-semibold text-white/90 tabular-nums shrink-0 min-w-[36px] text-right">
              {variant === 'viewer' && effectiveDuration > 0
                ? `${formatAudioTime(currentTime)} / ${formatAudioTime(effectiveDuration)}`
                : shownTimeText}
            </span>
          </div>

          {/* Volume & Loop Controls inside Fullscreen Viewer */}
          {variant === 'viewer' && (
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Bật tiếng' : 'Tắt tiếng'}
                  className="p-1.5 bg-transparent border-0 rounded-none text-[var(--tami-text-secondary)] hover:text-white flex items-center justify-center"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  ) : (
                    <Volume2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  aria-label="Âm lượng"
                  className="w-24 accent-[#22C55E] cursor-pointer h-1"
                />
              </div>

              <button
                type="button"
                onClick={toggleLoop}
                aria-label={isLooping ? 'Tắt lặp lại' : 'Bật lặp lại'}
                title={isLooping ? 'Đang bật lặp lại' : 'Lặp lại'}
                className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                  isLooping
                    ? 'bg-[#16A34A]/25 text-[#4ADE80] border border-[#22C55E]/45'
                    : 'bg-white/5 hover:bg-white/15 text-[var(--tami-text-muted)]'
                }`}
              >
                <Repeat strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                <span>Lặp lại</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
