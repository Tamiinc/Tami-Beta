import React, { useCallback, useEffect, useRef } from 'react';

export interface IOSToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  id?: string;
}

const CW = 220;
const CH = 145;
const CSS_W = 44;
const CSS_H = 29;
const PIXEL_COUNT = CW * CH;

interface LensLut {
  cov: Float32Array;
  shadowAlpha: Float32Array;
  localX: Float32Array;
  localY: Float32Array;
  nx: Float32Array;
  ny: Float32Array;
  edgeDist: Float32Array;
}

let cachedLut: LensLut | null = null;
let sharedAudioCtx: AudioContext | null = null;

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function getLensLut(): LensLut {
  if (cachedLut) return cachedLut;

  const cov = new Float32Array(PIXEL_COUNT);
  const shadowAlpha = new Float32Array(PIXEL_COUNT);
  const localX = new Float32Array(PIXEL_COUNT);
  const localY = new Float32Array(PIXEL_COUNT);
  const nx = new Float32Array(PIXEL_COUNT);
  const ny = new Float32Array(PIXEL_COUNT);
  const edgeDist = new Float32Array(PIXEL_COUNT);

  const halfH = 11.5;
  const spineHalf = 7.5;
  const aaDist = 0.45 / halfH;

  for (let py = 0; py < CH; py++) {
    const cy = (py / (CH - 1) - 0.5) * CSS_H;
    for (let px = 0; px < CW; px++) {
      const cx = (px / (CW - 1) - 0.5) * CSS_W;
      const idx = py * CW + px;
      localX[idx] = cx;
      localY[idx] = cy;

      const clampedX = Math.max(-spineHalf, Math.min(spineHalf, cx));
      const dx = cx - clampedX;
      const dy = cy;
      const dist = Math.hypot(dx, dy) / halfH;
      const c = 1 - smoothstep(1.0 - aaDist, 1.0 + aaDist, dist);
      cov[idx] = c;

      const outPx = Math.max(0, (dist - 1.0) * halfH);
      if (outPx < 2.9) {
        const ss = 1 - smoothstep(0, 2.9, outPx);
        shadowAlpha[idx] = ss * ss * 0.28;
      }

      if (c > 0.001) {
        const cd = Math.min(1.0, dist);
        edgeDist[idx] = cd;
        const len = Math.hypot(dx, dy) || 1;
        const steep = Math.pow(cd, 2.35);
        nx[idx] = (dx / len) * steep;
        ny[idx] = (dy / len) * steep;
      }
    }
  }

  cachedLut = { cov, shadowAlpha, localX, localY, nx, ny, edgeDist };
  return cachedLut;
}

const GRAD_STOPS: [number, number, number][] = [
  [255, 59, 48],
  [255, 138, 0],
  [255, 214, 10],
];

function sampleGradientRgb(wx: number, wy: number): [number, number, number] {
  const u = Math.max(0, Math.min(1, ((wx + 30) / 60) * 0.82 + ((wy + 14) / 28) * 0.18));
  if (u < 0.52) {
    const t = u / 0.52;
    return [
      GRAD_STOPS[0][0] + (GRAD_STOPS[1][0] - GRAD_STOPS[0][0]) * t,
      GRAD_STOPS[0][1] + (GRAD_STOPS[1][1] - GRAD_STOPS[0][1]) * t,
      GRAD_STOPS[0][2] + (GRAD_STOPS[1][2] - GRAD_STOPS[0][2]) * t,
    ];
  }
  const t = (u - 0.52) / 0.48;
  return [
    GRAD_STOPS[1][0] + (GRAD_STOPS[2][0] - GRAD_STOPS[1][0]) * t,
    GRAD_STOPS[1][1] + (GRAD_STOPS[2][1] - GRAD_STOPS[1][1]) * t,
    GRAD_STOPS[1][2] + (GRAD_STOPS[2][2] - GRAD_STOPS[1][2]) * t,
  ];
}

function playSwitchTick(isOn: boolean) {
  try {
    if (!sharedAudioCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    const now = sharedAudioCtx.currentTime;
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isOn ? 520 : 390, now);
    osc.frequency.exponentialRampToValueAtTime(isOn ? 880 : 240, now + 0.032);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.038);
  } catch {
    // Ignore audio errors
  }
}

export function IOSToggleSwitch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
  size = 'md',
  id,
}: IOSToggleSwitchProps) {
  const maxTravel = size === 'sm' ? 48 - 28 - 4 : 60 - 36 - 5;

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const trackFillRef = useRef<HTMLDivElement | null>(null);
  const thumbWrapRef = useRef<HTMLDivElement | null>(null);
  const thumbSolidRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const imgDataRef = useRef<ImageData | null>(null);
  const checkedRef = useRef(checked);
  const onChangeRef = useRef(onChange);
  const disabledRef = useRef(disabled);
  checkedRef.current = checked;
  onChangeRef.current = onChange;
  disabledRef.current = disabled;

  const physicsRef = useRef({
    pos: checked ? 1 : 0,
    posVel: 0,
    targetPos: checked ? 1 : 0,
    glass: 0,
    glassVel: 0,
    targetGlass: 0,
    fill: checked ? 1 : 0,
    fillVel: 0,
    targetFill: checked ? 1 : 0,
    isDragging: false,
    pointerDown: false,
    startX: 0,
    startPos: 0,
    holdTimer: null as number | null,
    rafId: null as number | null,
    lastTime: 0,
  });

  const renderFrame = useCallback(() => {
    const p = physicsRef.current;
    const thumbWrap = thumbWrapRef.current;
    const trackFill = trackFillRef.current;
    const thumbSolid = thumbSolidRef.current;
    const canvas = canvasRef.current;
    if (!thumbWrap || !trackFill || !thumbSolid || !canvas) return;

    const g = Math.max(0, Math.min(1.25, p.glass));
    const x = p.pos * maxTravel;
    const velStretch = Math.min(0.1, Math.abs(p.posVel) * 0.014);
    const edgePull = p.pos < 0 ? -p.pos : p.pos > 1 ? p.pos - 1 : 0;
    const pullStretch = Math.min(0.05, edgePull * 0.55);
    const scaleX = 1 + g * 0.85 + velStretch + pullStretch;
    const scaleY = 1 + g * 0.96 - velStretch * 0.35 - pullStretch * 0.3;

    thumbWrap.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;

    const fillOp = Math.max(0, Math.min(1, p.fill));
    trackFill.style.opacity = fillOp.toFixed(3);

    const glassOpacity = Math.max(0, Math.min(1, g * 1.18));
    const solidOpacity = Math.max(0, Math.min(1, 1 - g * 1.12));
    thumbSolid.style.opacity = solidOpacity.toFixed(3);
    canvas.style.opacity = glassOpacity.toFixed(3);

    if (glassOpacity > 0.01) {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (!imgDataRef.current) {
        imgDataRef.current = ctx.createImageData(CW, CH);
      }
      const imgData = imgDataRef.current;
      const data = imgData.data;
      const lut = getLensLut();
      const thumbCenterX = (p.pos - 0.5) * maxTravel;

      const isDark = document.documentElement.classList.contains('dark');
      const offTrackRgb: [number, number, number] = isDark ? [75, 85, 99] : [203, 213, 225];
      const cardBgRgb: [number, number, number] = isDark ? [17, 19, 26] : [244, 245, 248];

      const sampleBackdrop = (wx: number, wy: number): [number, number, number] => {
        const tx = Math.max(-18, Math.min(18, wx));
        const dist = Math.hypot(wx - tx, wy);
        const t = Math.max(0, Math.min(1, 14.5 - dist));
        const gr = sampleGradientRgb(wx, wy);
        const r = offTrackRgb[0] + (gr[0] - offTrackRgb[0]) * fillOp;
        const grVal = offTrackRgb[1] + (gr[1] - offTrackRgb[1]) * fillOp;
        const b = offTrackRgb[2] + (gr[2] - offTrackRgb[2]) * fillOp;
        return [
          cardBgRgb[0] + (r - cardBgRgb[0]) * t,
          cardBgRgb[1] + (grVal - cardBgRgb[1]) * t,
          cardBgRgb[2] + (b - cardBgRgb[2]) * t,
        ];
      };

      for (let i = 0; i < PIXEL_COUNT; i++) {
        const p4 = i * 4;
        const cov = lut.cov[i];
        const shad = lut.shadowAlpha[i];
        if (cov <= 0.001 && shad <= 0.001) {
          data[p4 + 3] = 0;
          continue;
        }
        if (cov <= 0.001) {
          data[p4] = 15;
          data[p4 + 1] = 23;
          data[p4 + 2] = 42;
          data[p4 + 3] = Math.round(shad * 255);
          continue;
        }
        const wx = thumbCenterX + lut.localX[i] * scaleX;
        const wy = lut.localY[i] * scaleY;
        const nX = lut.nx[i];
        const nY = lut.ny[i];
        const ed = lut.edgeDist[i];
        const refrBase = 23.5 * Math.pow(ed, 1.15);
        const rS = sampleBackdrop(wx - nX * (refrBase * 0.8), wy - nY * (refrBase * 0.8));
        const gS = sampleBackdrop(wx - nX * refrBase, wy - nY * refrBase);
        const bS = sampleBackdrop(wx - nX * (refrBase * 1.22), wy - nY * (refrBase * 1.22));
        const lensBoost = 1.12 - ed * 0.1;
        let r = rS[0] * lensBoost;
        let gVal = gS[1] * lensBoost;
        let b = bS[2] * lensBoost;
        const edgeShade = smoothstep(0.76, 0.98, ed) * 0.06;
        r *= 1 - edgeShade;
        gVal *= 1 - edgeShade;
        b *= 1 - edgeShade;
        const fresnel = smoothstep(0.86, 0.995, ed) * (0.24 + Math.max(0, -nY) * 0.18);
        if (fresnel > 0.001) {
          r += (255 - r) * fresnel;
          gVal += (255 - gVal) * fresnel;
          b += (255 - b) * fresnel;
        }
        const topSheen = Math.max(0, 1 - Math.abs(nY + 0.55) * 2.2) * (1 - ed * 0.5) * 0.16;
        r += (255 - r) * topSheen;
        gVal += (255 - gVal) * topSheen;
        b += (255 - b) * topSheen;
        const outAlpha = cov + shad * (1 - cov);
        const mixFactor = cov / outAlpha;
        data[p4] = Math.round(Math.max(0, Math.min(255, r * mixFactor)));
        data[p4 + 1] = Math.round(Math.max(0, Math.min(255, gVal * mixFactor)));
        data[p4 + 2] = Math.round(Math.max(0, Math.min(255, b * mixFactor)));
        data[p4 + 3] = Math.round(outAlpha * 255);
      }
      ctx.putImageData(imgData, 0, 0);
    }
  }, [maxTravel]);

  const startLoop = useCallback(() => {
    const p = physicsRef.current;
    if (p.rafId !== null) return;
    p.lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - p.lastTime) / 1000, 0.04);
      p.lastTime = now;
      const posStiff = p.isDragging ? 540 : 275;
      const posDamp = p.isDragging ? 32 : 22;
      p.posVel += ((p.targetPos - p.pos) * posStiff - p.posVel * posDamp) * dt;
      p.pos += p.posVel * dt;
      p.glassVel += ((p.targetGlass - p.glass) * 380 - p.glassVel * 24) * dt;
      p.glass += p.glassVel * dt;
      p.fillVel += ((p.targetFill - p.fill) * 245 - p.fillVel * 23) * dt;
      p.fill += p.fillVel * dt;
      renderFrame();

      const settled =
        Math.abs(p.targetPos - p.pos) < 0.001 &&
        Math.abs(p.posVel) < 0.002 &&
        Math.abs(p.targetGlass - p.glass) < 0.001 &&
        Math.abs(p.glassVel) < 0.002 &&
        Math.abs(p.targetFill - p.fill) < 0.001 &&
        Math.abs(p.fillVel) < 0.002;

      if (settled && !p.pointerDown) {
        p.pos = p.targetPos;
        p.glass = p.targetGlass;
        p.fill = p.targetFill;
        renderFrame();
        p.rafId = null;
      } else {
        p.rafId = window.requestAnimationFrame(tick);
      }
    };

    p.rafId = window.requestAnimationFrame(tick);
  }, [renderFrame]);

  useEffect(() => {
    const p = physicsRef.current;
    p.targetPos = checked ? 1 : 0;
    p.targetFill = checked ? 1 : 0;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      p.pos = p.targetPos;
      p.fill = p.targetFill;
      p.glass = 0;
      renderFrame();
      return;
    }
    startLoop();
  }, [checked, renderFrame, startLoop]);

  useEffect(() => {
    renderFrame();
    return () => {
      const p = physicsRef.current;
      if (p.rafId !== null) window.cancelAnimationFrame(p.rafId);
      if (p.holdTimer !== null) window.clearTimeout(p.holdTimer);
    };
  }, [renderFrame]);

  const commitToggle = useCallback(
    (next: boolean, fromUser: boolean) => {
      const p = physicsRef.current;
      const changed = checkedRef.current !== next;
      p.targetPos = next ? 1 : 0;
      p.targetFill = next ? 1 : 0;

      if (fromUser && !p.isDragging) {
        p.glass = Math.max(p.glass, 0.42);
        p.targetGlass = 1;
        if (p.holdTimer !== null) window.clearTimeout(p.holdTimer);
        p.holdTimer = window.setTimeout(() => {
          if (!p.pointerDown) {
            p.targetGlass = 0;
            startLoop();
          }
        }, 175);
      } else {
        p.targetGlass = 0;
      }

      if (changed && fromUser) {
        playSwitchTick(next);
      }
      startLoop();
      if (changed) {
        onChangeRef.current(next);
      }
    },
    [startLoop]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabledRef.current) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    const p = physicsRef.current;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture error
    }
    p.pointerDown = true;
    p.isDragging = false;
    p.startX = e.clientX;
    p.startPos = p.pos;
    p.targetGlass = 1;
    startLoop();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const p = physicsRef.current;
    if (!p.pointerDown || disabledRef.current) return;
    const dx = e.clientX - p.startX;
    if (Math.abs(dx) > 3) p.isDragging = true;
    if (p.isDragging) {
      let raw = p.startPos + dx / maxTravel;
      if (raw < -0.28) {
        p.startX = e.clientX - (-0.28 - p.startPos) * maxTravel;
        raw = -0.28;
      } else if (raw > 1.28) {
        p.startX = e.clientX - (1.28 - p.startPos) * maxTravel;
        raw = 1.28;
      }
      if (raw < 0) raw = -0.08 * Math.tanh(-raw / 0.22);
      else if (raw > 1) raw = 1 + 0.08 * Math.tanh((raw - 1) / 0.22);
      p.targetPos = raw;
      p.targetFill = raw >= 0.5 ? 1 : 0;
      startLoop();
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLButtonElement>) => {
    const p = physicsRef.current;
    if (!p.pointerDown) return;
    p.pointerDown = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    if (disabledRef.current) {
      p.isDragging = false;
      p.targetGlass = 0;
      startLoop();
      return;
    }
    if (p.isDragging) commitToggle(p.pos >= 0.5, true);
    else commitToggle(!checkedRef.current, true);
    p.isDragging = false;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      commitToggle(!checked, true);
    } else if (e.key === 'ArrowRight' && !checked) {
      e.preventDefault();
      commitToggle(true, true);
    } else if (e.key === 'ArrowLeft' && checked) {
      e.preventDefault();
      commitToggle(false, true);
    }
  };

  return (
    <button
      ref={buttonRef}
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      data-state={checked ? 'on' : 'off'}
      data-size={size}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onKeyDown={handleKeyDown}
      className={`tami-lg-switch ${size === 'sm' ? 'tami-lg-switch--sm' : ''} ${
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      }`}
    >
      <span className="tami-lg-track" aria-hidden="true">
        <span ref={trackFillRef} className="tami-lg-track-fill" />
      </span>
      <span ref={thumbWrapRef} className="tami-lg-thumb-wrap" aria-hidden="true">
        <span ref={thumbSolidRef} className="tami-lg-thumb-solid" />
        <canvas
          ref={canvasRef}
          width={CW}
          height={CH}
          className="tami-lg-lens-canvas"
        />
      </span>
    </button>
  );
}
