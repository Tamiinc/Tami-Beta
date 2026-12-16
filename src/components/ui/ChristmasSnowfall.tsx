import React, { useEffect, useRef, useState } from 'react';

interface ChristmasSnowfallProps {
  active: boolean;
}

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  vy: number;
  vx: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  opacity: number;
  rotation: number;
  vr: number;
  isCrystal: boolean;
}

function createTopSnowflake(width: number, staggerOffset = 0): Snowflake {
  const isCrystal = Math.random() < 0.24;
  const radius = isCrystal ? 3.2 + Math.random() * 3.4 : 1.3 + Math.random() * 2.5;
  return {
    x: Math.random() * (width + 40) - 20,
    y: -12 - Math.random() * 28 - staggerOffset,
    radius,
    vy: isCrystal ? 46 + Math.random() * 36 : 36 + Math.random() * 48,
    vx: (Math.random() - 0.5) * 10,
    swayAmp: 8 + Math.random() * 16,
    swayFreq: 0.6 + Math.random() * 1.1,
    swayPhase: Math.random() * Math.PI * 2,
    opacity: isCrystal ? 0.62 + Math.random() * 0.34 : 0.42 + Math.random() * 0.46,
    rotation: Math.random() * Math.PI * 2,
    vr: (Math.random() - 0.5) * 0.7,
    isCrystal,
  };
}

function drawCrystal(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.moveTo(0, 0);
    ctx.lineTo(cos * r, sin * r);

    const branchDist = r * 0.58;
    const branchLen = r * 0.32;
    const bx = cos * branchDist;
    const by = sin * branchDist;
    ctx.moveTo(bx, by);
    ctx.lineTo(
      bx + Math.cos(angle + 0.55) * branchLen,
      by + Math.sin(angle + 0.55) * branchLen
    );
    ctx.moveTo(bx, by);
    ctx.lineTo(
      bx + Math.cos(angle - 0.55) * branchLen,
      by + Math.sin(angle - 0.55) * branchLen
    );
  }
  ctx.stroke();
}

function createDotSprite(): HTMLCanvasElement {
  const size = 20;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.55, 'rgba(240, 249, 255, 0.85)');
    grad.addColorStop(1, 'rgba(224, 242, 254, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  return c;
}

function createCrystalSprite(): HTMLCanvasElement {
  const size = 28;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (g) {
    g.translate(size / 2, size / 2);
    g.strokeStyle = 'rgba(240, 249, 255, 0.96)';
    g.lineWidth = 1.6;
    g.lineCap = 'round';
    drawCrystal(g, 11);
  }
  return c;
}

export function ChristmasSnowfall({ active }: ChristmasSnowfallProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    if (!active || reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dotSprite = createDotSprite();
    const crystalSprite = createCrystalSprite();

    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width));
      canvas.height = Math.max(1, Math.floor(height));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    resize();

    const targetCount = Math.min(28, Math.max(18, Math.floor(width / 54)));
    const flakes: Snowflake[] = Array.from({ length: targetCount }, (_, i) =>
      createTopSnowflake(width, i * (height / Math.max(16, targetCount * 0.72)))
    );

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const tick = (now: number) => {
      if (document.hidden) {
        lastTime = now;
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      if (now - lastTime < 30) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const dt = Math.min(0.06, Math.max(0.008, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.vy * dt;
        const swayX = Math.sin(elapsed * f.swayFreq + f.swayPhase) * f.swayAmp;
        f.x += f.vx * dt + swayX * dt * 0.5;
        f.rotation += f.vr * dt;

        if (f.x < -30) f.x = width + 25;
        if (f.x > width + 30) f.x = -25;
        if (f.y > height + 24) {
          flakes[i] = createTopSnowflake(width, 0);
          continue;
        }

        if (f.y < -18) continue;

        ctx.globalAlpha = f.opacity;
        if (f.isCrystal) {
          const drawSize = f.radius * 2.5;
          ctx.save();
          ctx.translate(f.x, f.y);
          ctx.rotate(f.rotation);
          ctx.drawImage(crystalSprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
          ctx.restore();
        } else {
          const drawSize = f.radius * 3.4;
          ctx.drawImage(dotSprite, f.x - drawSize / 2, f.y - drawSize / 2, drawSize, drawSize);
        }
      }
      ctx.globalAlpha = 1;

      rafId = window.requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      if (!document.hidden) {
        lastTime = performance.now();
      }
    };

    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [active, reducedMotion]);

  if (!active || reducedMotion) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-[55] pointer-events-none select-none"
    />
  );
}
