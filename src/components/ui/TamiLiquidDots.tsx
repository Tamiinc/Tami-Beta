import React, { useEffect, useRef } from 'react';

interface TamiLiquidDotsProps {
  size?: number;
  transparent?: boolean;
  className?: string;
}

interface LoaderDot {
  idx: number;
  c0: [number, number, number];
  c1: [number, number, number];
  phi: number;
}

const LOADER_ALPHA = 0.88;
const LOADER_DOTS: LoaderDot[] = [
  { idx: 1, c0: [22, 163, 74], c1: [34, 197, 94], phi: 0 },
  { idx: 0, c0: [21, 128, 61], c1: [74, 222, 128], phi: -100 },
  { idx: 2, c0: [220, 38, 38], c1: [248, 113, 113], phi: 95 },
  { idx: 3, c0: [185, 28, 28], c1: [239, 68, 68], phi: 0 },
];

const LOADER_KEYS: Array<[number, number, number]> = [
  [0, 12.6, 20.5],
  [3, 10.2, 22.9],
  [7, 9.2, 25.4],
  [11, 8.3, 29.9],
  [15, 9.4, 33],
  [19, 17.9, 30.7],
  [23, 31, 26],
  [27, 42.6, 21.7],
  [31, 47, 21.4],
  [35, 51.4, 20.4],
  [39, 54.3, 19.7],
  [43, 55.5, 19.2],
  [47, 57.4, 18.6],
  [63, 57.6, 18.6],
  [79, 56.8, 18.6],
  [87, 54.2, 18.6],
  [91, 52, 18.6],
  [95, 49.7, 18.6],
  [99, 46, 18.6],
  [102, 42.5, 18.6],
  [108, 34.7, 18.8],
  [114, 23.4, 19],
  [120, 15.3, 19.5],
];

const LOADER_N = LOADER_KEYS.length;
const LOADER_CYCLE = 126;
const LOADER_SPIN = 0.366;
const LOADER_START = 119;
const LOADER_SCALE = 0.72;

function toRgb(a: [number, number, number]): string {
  return `rgb(${a[0] | 0},${a[1] | 0},${a[2] | 0})`;
}

function loaderKey(i: number): [number, number, number] {
  const k = ((i % LOADER_N) + LOADER_N) % LOADER_N;
  const w = Math.floor(i / LOADER_N) * LOADER_CYCLE;
  return [LOADER_KEYS[k][0] + w, LOADER_KEYS[k][1], LOADER_KEYS[k][2]];
}

function loaderCurve(f: number): [number, number] {
  const normalized = ((f % LOADER_CYCLE) + LOADER_CYCLE) % LOADER_CYCLE;
  let i = 0;
  while (i < LOADER_N - 1 && LOADER_KEYS[i + 1][0] <= normalized) i++;
  const p0 = loaderKey(i - 1);
  const p1 = loaderKey(i);
  const p2 = loaderKey(i + 1);
  const p3 = loaderKey(i + 2);
  const h = p2[0] - p1[0];
  const u = (normalized - p1[0]) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  const out: number[] = [];
  for (let j = 1; j <= 2; j++) {
    const m1 = ((p2[j] - p0[j]) / (p2[0] - p0[0])) * h;
    const m2 = ((p3[j] - p1[j]) / (p3[0] - p1[0])) * h;
    out.push(h00 * p1[j] + h10 * m1 + h01 * p2[j] + h11 * m2);
  }
  return [out[0], out[1]];
}

export function TamiLiquidDots({
  size = 168,
  transparent = true,
  className = '',
}: TamiLiquidDotsProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: transparent });
    if (!ctx) return;

    const dpr = Math.max(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;

    let rafId = 0;
    let startTs: number | null = null;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const drawFrame = (ms: number) => {
      if (!transparent) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }

      const factor = transparent ? 0.96 : 0.72;
      const u = (Math.min(canvas.width, canvas.height) / 260) * factor * LOADER_SCALE;
      const cx = canvas.width / 2;
      const cy = canvas.height / 2;
      const [r, R] = loaderCurve(ms * 0.06);
      const base = LOADER_START + ms * LOADER_SPIN;

      ctx.globalAlpha = LOADER_ALPHA;
      for (const d of LOADER_DOTS) {
        const a = ((base + d.idx * 90) * Math.PI) / 180;
        const px = cx + Math.cos(a) * r * u;
        const py = cy + Math.sin(a) * r * u;
        const g = ((d.phi + base + d.idx * 90) * Math.PI) / 180;
        const dx = Math.cos(g) * R * u;
        const dy = Math.sin(g) * R * u;
        const grad = ctx.createLinearGradient(px - dx, py - dy, px + dx, py + dy);
        grad.addColorStop(0, toRgb(d.c0));
        grad.addColorStop(1, toRgb(d.c1));
        ctx.beginPath();
        ctx.arc(px, py, R * u, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const tick = (ts: number) => {
      if (startTs === null) startTs = ts;
      const elapsed = prefersReduced ? 320 : ts - startTs;
      drawFrame(elapsed);
      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [size, transparent]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: `${size}px`, height: `${size}px` }}
      aria-label="Đang tải Tami Chat"
      className={`block select-none pointer-events-none ${className}`}
    />
  );
}
