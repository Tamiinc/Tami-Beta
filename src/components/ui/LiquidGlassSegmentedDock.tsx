import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface LiquidGlassSegmentOption<T extends string = string> {
  id: T;
  label: string;
  badge?: number;
  icon?: React.ReactNode;
  disabled?: boolean;
  title?: string;
}

interface LiquidGlassSegmentedDockProps<T extends string = string> {
  options: Array<LiquidGlassSegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  size?: 'xs' | 'sm' | 'md';
  tone?: 'auto' | 'dark' | 'light';
  fullWidth?: boolean;
  equalWidth?: boolean;
  className?: string;
  pillAccent?: 'crystal' | 'brand';
}

interface SlotMetric<T extends string> {
  id: T;
  left: number;
  width: number;
  center: number;
  disabled?: boolean;
}

function rubberBand(delta: number, maxOver: number): number {
  if (Math.abs(delta) < 0.001) return 0;
  return maxOver * Math.tanh(delta / (maxOver * 1.6));
}

export function LiquidGlassSegmentedDock<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  tone = 'auto',
  fullWidth = true,
  equalWidth = true,
  className = '',
  pillAccent = 'crystal',
}: LiquidGlassSegmentedDockProps<T>) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [isHeld, setIsHeld] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [hoverId, setHoverId] = useState<T | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const hasPositionedRef = useRef(false);

  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  valueRef.current = value;
  onChangeRef.current = onChange;

  const dragRef = useRef({
    active: false,
    pointerId: -1,
    startX: 0,
    startLeft: 4,
    downId: null as T | null,
    moved: false,
    minLeft: 4,
    maxLeft: 100,
    slots: [] as Array<SlotMetric<T>>,
  });

  const springRef = useRef({
    left: 4,
    targetLeft: 4,
    velLeft: 0,
    width: 80,
    targetWidth: 80,
    velWidth: 0,
    morph: 0,
    targetMorph: 0,
    velMorph: 0,
    barExpand: 0,
    targetBarExpand: 0,
    velBarExpand: 0,
    sink: 0,
    velSink: 0,
    visible: false,
    rafId: null as number | null,
    lastTime: 0,
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const listener = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, []);

  const measureSlots = useCallback((): Array<SlotMetric<T>> => {
    const trackEl = trackRef.current;
    if (!trackEl) return [];
    const trackRect = trackEl.getBoundingClientRect();
    const borderLeft = trackEl.clientLeft || 0;
    const scrollLeft = trackEl.scrollLeft || 0;
    return options.map((opt) => {
      const btn = itemRefs.current[opt.id];
      if (!btn) {
        return { id: opt.id, left: 4, width: 72, center: 40, disabled: opt.disabled };
      }
      const rect = btn.getBoundingClientRect();
      const left = rect.left - trackRect.left - borderLeft + scrollLeft;
      return {
        id: opt.id,
        left,
        width: rect.width,
        center: left + rect.width * 0.5,
        disabled: opt.disabled,
      };
    });
  }, [options]);

  const applyVisuals = useCallback(() => {
    const s = springRef.current;
    const pillEl = pillRef.current;
    const trackEl = trackRef.current;

    if (trackEl) {
      const expX = 1 + s.barExpand * 0.016;
      const expY = 1 + s.barExpand * 0.028;
      trackEl.style.transform = `scale(${expX.toFixed(4)}, ${expY.toFixed(4)})`;
      trackEl.style.setProperty('--seg-morph', s.morph.toFixed(3));
    }

    if (pillEl) {
      const velStretch = Math.min(0.11, Math.abs(s.velLeft) / 1400);
      const scaleX = 1 + s.morph * 0.055 + s.sink * 0.018 + velStretch;
      const scaleY = 1 + s.morph * 0.085 + s.sink * 0.022 - velStretch * 0.25;
      pillEl.style.opacity = s.visible ? '1' : '0';
      pillEl.style.width = `${Math.max(24, s.width).toFixed(2)}px`;
      pillEl.style.transform = `translate3d(${s.left.toFixed(2)}px, 0, 0) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
      pillEl.style.setProperty('--seg-morph', s.morph.toFixed(3));
      const angle = 115 + (s.velLeft / 900) * 40 + s.left * 0.3;
      pillEl.style.setProperty('--seg-prism-angle', `${angle.toFixed(1)}deg`);
    }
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
    const tick = (now: number) => {
      const s = springRef.current;
      if (!s.lastTime) s.lastTime = now;
      const dt = Math.min(0.032, Math.max(0.004, (now - s.lastTime) / 1000));
      s.lastTime = now;

      if (prefersReducedMotion) {
        s.left = s.targetLeft;
        s.width = s.targetWidth;
        s.morph = s.targetMorph;
        s.barExpand = s.targetBarExpand;
        s.sink = 0;
        s.velLeft = 0;
        s.velWidth = 0;
        s.velMorph = 0;
        s.velBarExpand = 0;
        s.velSink = 0;
        applyVisuals();
        s.rafId = null;
        s.lastTime = 0;
        return;
      }

      const step = dt * 60;
      const kPos = dragRef.current.active ? 0.30 : 0.17;
      const dPos = dragRef.current.active ? 0.36 : 0.48;
      s.velLeft = (s.velLeft + (s.targetLeft - s.left) * kPos * step) * Math.pow(dPos, step);
      s.left += s.velLeft * step;

      s.velWidth = (s.velWidth + (s.targetWidth - s.width) * 0.24 * step) * Math.pow(0.46, step);
      s.width += s.velWidth * step;

      const kMorph = s.targetMorph > s.morph ? 0.34 : 0.12;
      const dMorph = s.targetMorph > s.morph ? 0.42 : 0.52;
      s.velMorph = (s.velMorph + (s.targetMorph - s.morph) * kMorph * step) * Math.pow(dMorph, step);
      s.morph = Math.max(0, Math.min(1, s.morph + s.velMorph * step));

      s.velBarExpand = (s.velBarExpand + (s.targetBarExpand - s.barExpand) * 0.20 * step) * Math.pow(0.48, step);
      s.barExpand = Math.max(0, Math.min(1.1, s.barExpand + s.velBarExpand * step));

      s.velSink = (s.velSink + (0 - s.sink) * 0.16 * step) * Math.pow(0.50, step);
      s.sink += s.velSink * step;

      applyVisuals();

      const done =
        !dragRef.current.active &&
        Math.abs(s.targetLeft - s.left) < 0.08 &&
        Math.abs(s.velLeft) < 0.08 &&
        Math.abs(s.targetWidth - s.width) < 0.08 &&
        Math.abs(s.targetMorph - s.morph) < 0.005 &&
        Math.abs(s.targetBarExpand - s.barExpand) < 0.005 &&
        Math.abs(s.sink) < 0.01 &&
        Math.abs(s.velSink) < 0.02;

      if (done) {
        s.left = s.targetLeft;
        s.width = s.targetWidth;
        s.morph = s.targetMorph;
        s.barExpand = s.targetBarExpand;
        s.sink = 0;
        s.velLeft = 0;
        s.velWidth = 0;
        s.velMorph = 0;
        s.velBarExpand = 0;
        s.velSink = 0;
        applyVisuals();
        s.rafId = null;
        s.lastTime = 0;
      } else {
        s.rafId = window.requestAnimationFrame(tick);
      }
    };
    springRef.current.rafId = window.requestAnimationFrame(tick);
  }, [applyVisuals, prefersReducedMotion]);

  const syncToOption = useCallback(
    (targetId: T, immediate = false) => {
      const slots = measureSlots();
      const s = springRef.current;
      if (slots.length === 0) return;
      const slot = slots.find((item) => item.id === targetId) || slots[0];
      if (!slot) return;

      s.visible = true;
      s.targetLeft = slot.left;
      s.targetWidth = slot.width;
      s.targetMorph = 0;
      s.targetBarExpand = 0;

      if (immediate || prefersReducedMotion) {
        s.left = slot.left;
        s.width = slot.width;
        s.morph = 0;
        s.barExpand = 0;
        s.sink = 0;
        s.velLeft = 0;
        s.velWidth = 0;
        applyVisuals();
      } else {
        runLoop();
      }
    },
    [applyVisuals, measureSlots, prefersReducedMotion, runLoop]
  );

  useLayoutEffect(() => {
    if (!dragRef.current.active) {
      syncToOption(value, !hasPositionedRef.current);
      hasPositionedRef.current = true;
    }
  }, [value, options, syncToOption]);

  useEffect(() => {
    const trackEl = trackRef.current;
    if (!trackEl) return;
    const onResize = () => {
      if (!dragRef.current.active) {
        syncToOption(valueRef.current, true);
      }
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(trackEl);
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [syncToOption]);

  useEffect(() => () => stopLoop(), [stopLoop]);

  const activeId = hoverId ?? value;

  const findNearestSlotAtLeft = (
    slots: Array<SlotMetric<T>>,
    leftPos: number,
    width: number
  ): SlotMetric<T> | null => {
    const enabled = slots.filter((sl) => !sl.disabled);
    const pool = enabled.length > 0 ? enabled : slots;
    if (pool.length === 0) return null;
    const center = leftPos + width * 0.5;
    let best = pool[0];
    let bestDist = Infinity;
    for (const slot of pool) {
      const dist = Math.abs(slot.center - center);
      if (dist < bestDist) {
        bestDist = dist;
        best = slot;
      }
    }
    return best;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const slots = measureSlots();
    if (slots.length === 0) return;

    const targetEl = e.target as HTMLElement | null;
    const btnEl = targetEl?.closest?.('[data-seg-id]') as HTMLElement | null;
    const downId = (btnEl?.getAttribute('data-seg-id') as T | null) ?? null;
    const downSlot = downId ? slots.find((sl) => sl.id === downId) : null;
    if (downSlot?.disabled) return;

    const first = slots[0];
    const last = slots[slots.length - 1];
    const s = springRef.current;

    const currentActiveSlot = slots.find((sl) => sl.id === valueRef.current) ?? first;
    const startLeft = s.visible ? s.left : currentActiveSlot.left;

    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startLeft,
      downId,
      moved: false,
      minLeft: first.left,
      maxLeft: last.left,
      slots,
    };

    setIsHeld(true);
    setIsDragging(false);

    s.visible = true;
    if (downSlot) {
      s.targetLeft = downSlot.left;
      s.targetWidth = downSlot.width;
      setHoverId(downSlot.id);
    }
    s.targetMorph = 1;
    s.targetBarExpand = 1;
    s.velSink = -0.75;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture unsupported
    }

    runLoop();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;

    const dx = e.clientX - d.startX;
    if (Math.abs(dx) > 4 && !d.moved) {
      d.moved = true;
      setIsDragging(true);
    }

    if (d.moved) {
      const trackEl = trackRef.current;
      const trackRect = trackEl?.getBoundingClientRect();
      const s = springRef.current;

      let nextLeft = d.startLeft + dx;
      if (trackRect) {
        const localX = e.clientX - trackRect.left + (trackEl?.scrollLeft || 0);
        const fingerTargetLeft = localX - s.width * 0.5;
        nextLeft = fingerTargetLeft;
      }

      if (nextLeft < d.minLeft) {
        nextLeft = d.minLeft + rubberBand(nextLeft - d.minLeft, 8);
      } else if (nextLeft > d.maxLeft) {
        nextLeft = d.maxLeft + rubberBand(nextLeft - d.maxLeft, 8);
      }

      s.targetLeft = nextLeft;
      s.targetMorph = 1;
      s.targetBarExpand = 1;

      const nearest = findNearestSlotAtLeft(d.slots, nextLeft, s.width);
      if (nearest) {
        setHoverId(nearest.id);
        s.targetWidth = nearest.width;
      }
      runLoop();
    }
  };

  const finishInteraction = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;

    const wasMoved = d.moved;
    const downId = d.downId;
    const slots = d.slots;

    d.active = false;
    d.pointerId = -1;
    setIsHeld(false);
    setIsDragging(false);
    setHoverId(null);

    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }

    const s = springRef.current;
    s.targetMorph = 0;
    s.targetBarExpand = 0;
    s.velSink = -0.9;

    if (cancelled) {
      syncToOption(valueRef.current, false);
      return;
    }

    let chosenId: T | null = null;
    if (!wasMoved && downId) {
      const slot = slots.find((sl) => sl.id === downId);
      if (slot && !slot.disabled) {
        chosenId = downId;
      }
    } else {
      const nearest = findNearestSlotAtLeft(slots, s.targetLeft, s.width);
      if (nearest && !nearest.disabled) {
        chosenId = nearest.id;
      }
    }

    const finalId = chosenId ?? valueRef.current;
    const finalSlot = slots.find((sl) => sl.id === finalId);
    if (finalSlot) {
      s.targetLeft = finalSlot.left;
      s.targetWidth = finalSlot.width;
    }

    runLoop();
    if (finalId !== valueRef.current) {
      onChangeRef.current(finalId);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      for (let step = 1; step <= options.length; step++) {
        const idx = (index + dir * step + options.length) % options.length;
        const candidate = options[idx];
        if (candidate && !candidate.disabled) {
          onChange(candidate.id);
          itemRefs.current[candidate.id]?.focus();
          break;
        }
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      const opt = options[index];
      if (opt && !opt.disabled) {
        e.preventDefault();
        onChange(opt.id);
      }
    }
  };

  const sizeClasses =
    size === 'xs'
      ? 'min-h-[34px] p-[3px] text-[11px]'
      : size === 'sm'
        ? 'min-h-[40px] p-[3px] text-xs'
        : 'min-h-[46px] p-[4px] text-xs sm:text-[13px]';

  const itemPadding =
    size === 'xs'
      ? 'min-h-[28px] px-2.5'
      : size === 'sm'
        ? 'min-h-[34px] px-3'
        : 'min-h-[38px] px-3.5';

  const toneClass =
    tone === 'dark' ? 'is-tone-dark' : tone === 'light' ? 'is-tone-light' : '';

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      data-swipe-ignore="true"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishInteraction(e, false)}
      onPointerCancel={(e) => finishInteraction(e, true)}
      className={`tami-liquid-seg-shell ${toneClass} ${sizeClasses} ${
        fullWidth ? 'w-full' : 'w-auto inline-flex'
      } ${isHeld ? 'is-held' : ''} ${isDragging ? 'is-dragging' : ''} ${className}`}
    >
      {/* Floating Optical Liquid Glass Capsule Pill */}
      <div
        ref={pillRef}
        aria-hidden="true"
        className={`tami-liquid-seg-pill ${
          pillAccent === 'brand' ? 'is-accent-brand' : 'is-accent-crystal'
        } ${isHeld ? 'is-morphed' : ''}`}
      >
        <span className="tami-liquid-seg-pill-edge" />
      </div>

      {/* Tab Items */}
      <div
        className={`relative z-10 w-full items-center gap-0.5 ${
          equalWidth ? 'grid' : 'flex'
        }`}
        style={
          equalWidth
            ? { gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))` }
            : undefined
        }
      >
        {options.map((opt, idx) => {
          const isActive = activeId === opt.id;
          return (
            <button
              key={opt.id}
              ref={(el) => {
                itemRefs.current[opt.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={value === opt.id}
              aria-disabled={opt.disabled || undefined}
              disabled={opt.disabled}
              title={opt.title || opt.label}
              data-seg-id={opt.id}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`tami-liquid-seg-item ${itemPadding} ${
                equalWidth ? 'w-full' : 'shrink-0'
              } ${isActive ? 'is-active' : ''} ${
                isActive && isHeld ? 'is-magnified' : ''
              } ${opt.disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
            >
              {opt.icon && <span className="shrink-0 flex items-center">{opt.icon}</span>}
              <span className="truncate whitespace-nowrap">{opt.label}</span>
              {typeof opt.badge === 'number' && opt.badge > 0 && (
                <span
                  className={`shrink-0 min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-bold inline-flex items-center justify-center tabular-nums ${
                    isActive
                      ? 'bg-[#15803D] text-white dark:bg-[#22C55E] dark:text-[#0B1116]'
                      : 'bg-black/10 text-[var(--tami-text-secondary)] dark:bg-white/15 dark:text-white/85'
                  }`}
                >
                  {opt.badge > 99 ? '99+' : opt.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
