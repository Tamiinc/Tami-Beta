import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface LiquidGlassCloseButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  tone?: 'auto' | 'dark' | 'light';
  accent?: 'neutral' | 'danger';
  icon?: React.ReactNode;
  ariaLabel?: string;
}

function rubberBandOffset(dx: number, dy: number, maxPull: number) {
  const dist = Math.hypot(dx, dy);
  if (dist < 0.001) return { x: 0, y: 0 };
  const damped = maxPull * Math.tanh(dist / (maxPull * 1.6));
  return {
    x: (dx / dist) * damped,
    y: (dy / dist) * damped,
  };
}

export function LiquidGlassCloseButton({
  size = 'md',
  tone = 'auto',
  accent = 'neutral',
  icon,
  ariaLabel = 'Đóng',
  className = '',
  onClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  style,
  ...rest
}: LiquidGlassCloseButtonProps) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [isHeld, setIsHeld] = useState(false);

  const springRef = useRef({
    x: 0,
    y: 0,
    targetX: 0,
    targetY: 0,
    vx: 0,
    vy: 0,
    morph: 0,
    targetMorph: 0,
    velMorph: 0,
    active: false,
    pointerId: -1,
    centerX: 0,
    centerY: 0,
    rafId: null as number | null,
    lastTime: 0,
  });

  const applyTransform = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const s = springRef.current;
    const scale = 1 + s.morph * 0.11;
    el.style.transform = `translate3d(${s.x.toFixed(2)}px, ${s.y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    el.style.setProperty('--lg-btn-morph', s.morph.toFixed(3));
  }, []);

  const stopLoop = useCallback(() => {
    if (springRef.current.rafId !== null) {
      window.cancelAnimationFrame(springRef.current.rafId);
      springRef.current.rafId = null;
      springRef.current.lastTime = 0;
    }
  }, []);

  const runLoop = useCallback(() => {
    if (springRef.current.rafId !== null) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const tick = (now: number) => {
      const s = springRef.current;
      if (!s.lastTime) s.lastTime = now;
      const dt = Math.min(0.032, Math.max(0.004, (now - s.lastTime) / 1000));
      s.lastTime = now;

      if (reduced) {
        s.x = s.targetX;
        s.y = s.targetY;
        s.morph = s.targetMorph;
        applyTransform();
        s.rafId = null;
        s.lastTime = 0;
        return;
      }

      const step = dt * 60;
      const sK = s.active ? 0.30 : 0.18;
      const sD = s.active ? 0.38 : 0.48;
      s.vx = (s.vx + (s.targetX - s.x) * sK * step) * Math.pow(sD, step);
      s.vy = (s.vy + (s.targetY - s.y) * sK * step) * Math.pow(sD, step);
      s.x += s.vx * step;
      s.y += s.vy * step;

      const mK = s.targetMorph > s.morph ? 0.28 : 0.14;
      s.velMorph = (s.velMorph + (s.targetMorph - s.morph) * mK * step) * Math.pow(0.50, step);
      s.morph = Math.max(0, Math.min(1, s.morph + s.velMorph * step));

      applyTransform();

      const done =
        !s.active &&
        Math.abs(s.targetX - s.x) < 0.05 &&
        Math.abs(s.targetY - s.y) < 0.05 &&
        Math.abs(s.vx) < 0.05 &&
        Math.abs(s.vy) < 0.05 &&
        Math.abs(s.targetMorph - s.morph) < 0.005;

      if (done) {
        s.x = s.targetX;
        s.y = s.targetY;
        s.morph = s.targetMorph;
        s.vx = 0;
        s.vy = 0;
        s.velMorph = 0;
        applyTransform();
        s.rafId = null;
        s.lastTime = 0;
      } else {
        s.rafId = window.requestAnimationFrame(tick);
      }
    };
    springRef.current.rafId = window.requestAnimationFrame(tick);
  }, [applyTransform]);

  useEffect(() => () => stopLoop(), [stopLoop]);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    onPointerDown?.(e);
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const s = springRef.current;
    s.active = true;
    s.pointerId = e.pointerId;
    s.centerX = rect.left + rect.width * 0.5;
    s.centerY = rect.top + rect.height * 0.5;
    s.targetMorph = 1;
    const rb = rubberBandOffset(e.clientX - s.centerX, e.clientY - s.centerY, 4.5);
    s.targetX = rb.x;
    s.targetY = rb.y;
    setIsHeld(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    runLoop();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    onPointerMove?.(e);
    const s = springRef.current;
    if (!s.active || s.pointerId !== e.pointerId) return;
    const rb = rubberBandOffset(e.clientX - s.centerX, e.clientY - s.centerY, 5);
    s.targetX = rb.x;
    s.targetY = rb.y;
    runLoop();
  };

  const release = (e: React.PointerEvent<HTMLButtonElement>) => {
    const s = springRef.current;
    if (!s.active || s.pointerId !== e.pointerId) return;
    s.active = false;
    s.pointerId = -1;
    s.targetX = 0;
    s.targetY = 0;
    s.targetMorph = 0;
    setIsHeld(false);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
    runLoop();
  };

  const sizeClass =
    size === 'xs'
      ? 'w-7 h-7'
      : size === 'sm'
        ? 'w-8 h-8'
        : size === 'lg'
          ? 'w-11 h-11'
          : 'w-10 h-10';

  const iconSizeClass =
    size === 'xs'
      ? 'w-3.5 h-3.5'
      : size === 'sm'
        ? 'w-4 h-4'
        : size === 'lg'
          ? 'w-5 h-5'
          : 'w-[18px] h-[18px]';

  const toneClass =
    tone === 'dark' ? 'is-tone-dark' : tone === 'light' ? 'is-tone-light' : '';

  const accentClass = accent === 'danger' ? 'is-accent-danger' : '';

  return (
    <button
      ref={btnRef}
      type="button"
      data-swipe-ignore="true"
      aria-label={rest['aria-label'] || ariaLabel}
      onClick={onClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => {
        onPointerUp?.(e);
        release(e);
      }}
      onPointerCancel={(e) => {
        onPointerCancel?.(e);
        release(e);
      }}
      style={style}
      className={`tami-liquid-close-btn ${sizeClass} ${toneClass} ${accentClass} ${
        isHeld ? 'is-held' : ''
      } ${className}`}
      {...rest}
    >
      <span className="tami-liquid-close-sheen" aria-hidden="true" />
      <span className="relative z-10 flex items-center justify-center">
        {icon || <X className={iconSizeClass} strokeWidth={2.2} />}
      </span>
    </button>
  );
}
