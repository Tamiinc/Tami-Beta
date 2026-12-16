import React, { useEffect, useMemo, useState } from 'react';
import { useLiquidGlass } from '@/src/context/LiquidGlassContext';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Generates a high-precision sRGB normal displacement PNG for rounded-rect / squircle glass cards.
 * R channel = X displacement (128 = 0), G channel = Y displacement (128 = 0).
 * Edge meniscus bends passing background objects smoothly inward along the curved rim.
 */
function buildCardDisplacementMapUrl(): string {
  if (typeof document === 'undefined') return '';
  const size = 192;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const cornerR = 0.28;
  const halfCore = 1 - cornerR;
  const rimBand = 0.36;

  for (let py = 0; py < size; py++) {
    const my = ((py + 0.5) / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const mx = ((px + 0.5) / size) * 2 - 1;
      const sx = mx >= 0 ? 1 : -1;
      const sy = my >= 0 ? 1 : -1;
      const qx = Math.abs(mx) - halfCore;
      const qy = Math.abs(my) - halfCore;

      const outDist =
        Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
      const distFromEdge = cornerR - outDist;

      let nx = 0;
      let ny = 0;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy) || 1;
        nx = (sx * qx) / len;
        ny = (sy * qy) / len;
      } else if (qy >= qx) {
        ny = sy;
      } else {
        nx = sx;
      }

      const rimFactor = smoothstep(rimBand, 0, Math.max(0, distFromEdge));
      const meniscus = Math.pow(rimFactor, 1.55);

      const dispX = Math.max(-1, Math.min(1, -nx * meniscus * 0.92 - mx * 0.07));
      const dispY = Math.max(-1, Math.min(1, -ny * meniscus * 0.92 - my * 0.07));

      const idx = (py * size + px) * 4;
      data[idx] = Math.round(128 + dispX * 127);
      data[idx + 1] = Math.round(128 + dispY * 127);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Generates an sRGB normal displacement PNG for capsule pills (dock, segmented bars, close circle).
 */
function buildPillDisplacementMapUrl(): string {
  if (typeof document === 'undefined') return '';
  const width = 240;
  const height = 96;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(width, height);
  const data = img.data;
  const aspect = width / height;
  const capHalf = Math.max(aspect - 1, 0);

  for (let py = 0; py < height; py++) {
    const my = ((py + 0.5) / height) * 2 - 1;
    for (let px = 0; px < width; px++) {
      const mx = ((px + 0.5) / width) * 2 - 1;
      const pX = mx * aspect;
      const pY = my;
      const clampedX = Math.max(-capHalf, Math.min(capHalf, pX));
      const ax = pX - clampedX;
      const ay = pY;
      const dist = Math.min(1, Math.hypot(ax, ay));

      const nx = dist > 0.001 ? ax / dist : 0;
      const ny = dist > 0.001 ? ay / dist : 0;

      const rimFactor = smoothstep(0.26, 0.995, dist);
      const meniscus = Math.pow(rimFactor, 1.45);

      const dispX = Math.max(-1, Math.min(1, -nx * meniscus * 0.94 - mx * 0.06));
      const dispY = Math.max(-1, Math.min(1, -ny * meniscus * 0.94 - my * 0.06));

      const idx = (py * width + px) * 4;
      data[idx] = Math.round(128 + dispX * 127);
      data[idx + 1] = Math.round(128 + dispY * 127);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

export function LiquidGlassOpticsSvg() {
  const { settings } = useLiquidGlass();
  const [maps, setMaps] = useState<{ card: string; pill: string }>({ card: '', pill: '' });

  useEffect(() => {
    setMaps({
      card: buildCardDisplacementMapUrl(),
      pill: buildPillDisplacementMapUrl(),
    });
  }, []);

  const scales = useMemo(() => {
    const sysRef = settings.system.refraction / 100;
    const dockRef = settings.dock.glassIntensity / 100;
    return {
      card: Math.round(14 + sysRef * 28),
      pill: Math.round(18 + dockRef * 24),
      pillActive: Math.round(24 + dockRef * 28),
    };
  }, [settings.system.refraction, settings.dock.glassIntensity]);

  if (!maps.card || !maps.pill) return null;

  return (
    <svg
      aria-hidden="true"
      style={{
        position: 'fixed',
        width: 0,
        height: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
      <defs>
        <filter
          id="tami-glass-optics-card"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={maps.card}
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="dispMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="dispMap"
            scale={scales.card}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>

        <filter
          id="tami-glass-optics-pill"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={maps.pill}
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="dispMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="dispMap"
            scale={scales.pill}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>

        <filter
          id="tami-glass-optics-pill-hold"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={maps.pill}
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="dispMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="dispMap"
            scale={scales.pillActive}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}
