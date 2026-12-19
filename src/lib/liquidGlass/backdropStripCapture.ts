export interface StripMetrics {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CapturedStrip {
  canvas: HTMLCanvasElement;
  rect: StripMetrics;
  version: number;
}

type StripListener = (captured: CapturedStrip) => void;

const listeners = new Set<StripListener>();
let offscreenCanvas: HTMLCanvasElement | null = null;
let currentCaptured: CapturedStrip | null = null;
let versionCounter = 0;
let rafPending = false;
let throttleTimerId: number | null = null;
let lastCaptureMs = 0;
let observer: MutationObserver | null = null;
let activeSubscriptions = 0;

function parseCssRadius(raw: string, w: number, h: number): number {
  const num = parseFloat(raw) || 0;
  if (raw.includes('%')) {
    return Math.min(w, h) * (num / 100);
  }
  return Math.min(num, Math.min(w, h) / 2);
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function parseGradientStops(bgImage: string): string[] | null {
  if (!bgImage || !bgImage.includes('gradient')) return null;
  const matches = bgImage.match(/rgba?\([^)]+\)|#[0-9a-fA-F]{3,8}/g);
  return matches && matches.length >= 2 ? matches : null;
}

function isOpaqueOrVisibleColor(color: string): boolean {
  if (!color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)') return false;
  const rgbaMatch = color.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/);
  if (rgbaMatch && parseFloat(rgbaMatch[1]) <= 0.01) return false;
  return true;
}

function paintAmbientOrbs(
  ctx: CanvasRenderingContext2D,
  strip: StripMetrics,
  isDark: boolean
) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  // Ambient orb 1 (top-right warm glow)
  const orb1X = vw * 0.92 - strip.left;
  const orb1Y = vh * 0.08 - strip.top;
  const g1 = ctx.createRadialGradient(orb1X, orb1Y, 10, orb1X, orb1Y, 520);
  g1.addColorStop(0, isDark ? 'rgba(255, 179, 0, 0.14)' : 'rgba(255, 179, 0, 0.16)');
  g1.addColorStop(0.5, isDark ? 'rgba(255, 101, 0, 0.05)' : 'rgba(255, 101, 0, 0.06)');
  g1.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, strip.width, strip.height);

  // Ambient orb 2 (bottom-left red-orange glow directly behind Dock)
  const orb2X = vw * 0.12 - strip.left;
  const orb2Y = vh * 0.94 - strip.top;
  const g2 = ctx.createRadialGradient(orb2X, orb2Y, 10, orb2X, orb2Y, 540);
  g2.addColorStop(0, isDark ? 'rgba(255, 101, 0, 0.16)' : 'rgba(255, 101, 0, 0.12)');
  g2.addColorStop(0.5, isDark ? 'rgba(255, 22, 0, 0.06)' : 'rgba(255, 22, 0, 0.04)');
  g2.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, strip.width, strip.height);
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  radius: number
) {
  if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (iw - sw) / 2;
  const sy = (ih - sh) / 2;

  ctx.save();
  if (radius > 0) {
    drawRoundedRectPath(ctx, dx, dy, dw, dh, radius);
    ctx.clip();
  }
  try {
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  } catch {
    // Ignore CORS-tainted external images
  }
  ctx.restore();
}

export function captureBottomDockStrip(): CapturedStrip | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const dockWrap = document.querySelector('.tami-bottom-bar-wrap') as HTMLElement | null;
  const dockRect = dockWrap?.getBoundingClientRect();

  const scale = 0.5;
  const pad = 28;
  const stripLeft = 0;
  const stripTop = Math.max(0, Math.floor((dockRect ? dockRect.top : vh - 76) - pad));
  const stripWidth = Math.max(1, vw);
  const stripHeight = Math.max(64, Math.ceil(vh - stripTop));
  const canvasWidth = Math.max(2, Math.floor(stripWidth * scale));
  const canvasHeight = Math.max(2, Math.floor(stripHeight * scale));

  if (!offscreenCanvas) {
    offscreenCanvas = document.createElement('canvas');
  }
  if (offscreenCanvas.width !== canvasWidth || offscreenCanvas.height !== canvasHeight) {
    offscreenCanvas.width = canvasWidth;
    offscreenCanvas.height = canvasHeight;
  }

  const ctx = offscreenCanvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const isDark = document.documentElement.classList.contains('dark');
  const rootBg = getComputedStyle(document.body).backgroundColor || (isDark ? '#08090d' : '#f4f5f8');

  ctx.fillStyle = rootBg;
  ctx.fillRect(0, 0, stripWidth, stripHeight);

  const strip: StripMetrics = {
    left: stripLeft,
    top: stripTop,
    width: stripWidth,
    height: stripHeight,
  };

  paintAmbientOrbs(ctx, strip, isDark);

  const mainEl = document.querySelector('main') ?? document.body;
  const stripBottom = stripTop + stripHeight;

  try {
    const walker = document.createTreeWalker(
      mainEl,
      NodeFilter.SHOW_ELEMENT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            const el = node as HTMLElement;
            if (
              el.closest('.tami-bottom-bar-wrap') ||
              el.closest('.floating-search-panel') ||
              el.closest('.tami-ambient-canvas') ||
              el.closest('.tami-scrollbar-track')
            ) {
              return NodeFilter.FILTER_REJECT;
            }
            return NodeFilter.FILTER_ACCEPT;
          }
          return NodeFilter.FILTER_REJECT;
        },
      }
    );

  let currentNode = walker.nextNode();
  let visitedNodes = 0;
  const maxVisitedNodes = 260;
  while (currentNode && visitedNodes < maxVisitedNodes) {
    visitedNodes += 1;
    if (currentNode.nodeType === Node.ELEMENT_NODE) {
      const el = currentNode as HTMLElement;
      const rect = el.getBoundingClientRect();

      if (
        rect.width > 0.5 &&
        rect.height > 0.5 &&
        rect.bottom >= stripTop &&
        rect.top <= stripBottom &&
        rect.right >= 0 &&
        rect.left <= vw
      ) {
        const style = window.getComputedStyle(el);
        if (style.display !== 'none' && style.visibility !== 'hidden' && parseFloat(style.opacity) > 0.02) {
          const x = rect.left - stripLeft;
          const y = rect.top - stripTop;
          const radius = parseCssRadius(style.borderRadius, rect.width, rect.height);
          const alpha = parseFloat(style.opacity);

          ctx.save();
          ctx.globalAlpha = alpha;

          const gradStops = parseGradientStops(style.backgroundImage);
          if (gradStops) {
            drawRoundedRectPath(ctx, x, y, rect.width, rect.height, radius);
            const grad = ctx.createLinearGradient(x, y, x + rect.width, y + rect.height);
            gradStops.forEach((stop, idx) => {
              grad.addColorStop(idx / Math.max(1, gradStops.length - 1), stop);
            });
            ctx.fillStyle = grad;
            ctx.fill();
          } else if (isOpaqueOrVisibleColor(style.backgroundColor)) {
            drawRoundedRectPath(ctx, x, y, rect.width, rect.height, radius);
            ctx.fillStyle = style.backgroundColor;
            ctx.fill();
          }

          const borderW = parseFloat(style.borderTopWidth) || 0;
          if (borderW > 0 && isOpaqueOrVisibleColor(style.borderTopColor)) {
            drawRoundedRectPath(ctx, x, y, rect.width, rect.height, radius);
            ctx.lineWidth = borderW;
            ctx.strokeStyle = style.borderTopColor;
            ctx.stroke();
          }

          if (el.tagName === 'IMG') {
            drawImageCover(
              ctx,
              el as HTMLImageElement,
              x,
              y,
              rect.width,
              rect.height,
              radius
            );
          } else if (el.tagName === 'VIDEO') {
            const video = el as HTMLVideoElement;
            if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
              ctx.save();
              if (radius > 0) {
                drawRoundedRectPath(ctx, x, y, rect.width, rect.height, radius);
                ctx.clip();
              }
              try {
                ctx.drawImage(video, x, y, rect.width, rect.height);
              } catch {
                // Ignore cross-origin video frame errors
              }
              ctx.restore();
            }
          } else if (el.childElementCount === 0) {
            const text = el.textContent?.trim();
            if (text && text.length > 0 && isOpaqueOrVisibleColor(style.color)) {
              const fontSize = Math.max(10, Math.min(48, parseFloat(style.fontSize) || 14));
              ctx.save();
              ctx.fillStyle = style.color;
              ctx.globalAlpha = Math.min(1, alpha * 0.92);
              ctx.font = `${style.fontWeight || '500'} ${fontSize}px ${style.fontFamily || 'sans-serif'}`;
              ctx.textBaseline = 'middle';
              const padLeft = parseFloat(style.paddingLeft) || 0;
              ctx.beginPath();
              ctx.rect(x, y, rect.width, rect.height);
              ctx.clip();
              ctx.fillText(text.slice(0, 80), x + padLeft, y + rect.height * 0.5, Math.max(12, rect.width - padLeft));
              ctx.restore();
            }
          }

          ctx.restore();
        }
      }
    }

    currentNode = walker.nextNode();
  }
  } catch {
    // Non-fatal: keep partial canvas strip so dock never crashes render loop
  }

  versionCounter += 1;
  currentCaptured = {
    canvas: offscreenCanvas,
    rect: strip,
    version: versionCounter,
  };
  return currentCaptured;
}

export function getLatestCapturedStrip(): CapturedStrip | null {
  return currentCaptured;
}

export function requestStripCapture(cooldownMs = 32) {
  if (typeof window === 'undefined' || rafPending || document.visibilityState === 'hidden') return;

  const now = performance.now();
  const elapsed = now - lastCaptureMs;

  if (elapsed < cooldownMs) {
    if (throttleTimerId === null) {
      throttleTimerId = window.setTimeout(() => {
        throttleTimerId = null;
        requestStripCapture(cooldownMs);
      }, Math.max(16, cooldownMs - elapsed));
    }
    return;
  }

  rafPending = true;
  window.requestAnimationFrame(() => {
    rafPending = false;
    lastCaptureMs = performance.now();
    const captured = captureBottomDockStrip();
    if (captured) {
      listeners.forEach((fn) => fn(captured));
    }
  });
}

function attachGlobalCaptureWatchers() {
  if (typeof window === 'undefined') return;

  const onScrollOrResize = () => requestStripCapture(48);
  const onImmediate = () => requestStripCapture(0);
  // Capture phase so scrolling inside nested containers (Chat list, Calls, Settings) updates refraction live.
  window.addEventListener('scroll', onScrollOrResize, { passive: true, capture: true });
  window.addEventListener('resize', onScrollOrResize, { passive: true });
  window.addEventListener('hashchange', onImmediate);
  window.addEventListener('load', onImmediate, true);
  document.addEventListener('visibilitychange', onImmediate);

  observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      const target = m.target as HTMLElement | null;
      if (
        target &&
        (target.closest?.('.tami-bottom-bar-wrap') ||
          target.closest?.('.floating-search-panel') ||
          target.closest?.('.tami-scrollbar-track') ||
          target.closest?.('.tami-ambient-canvas'))
      ) {
        continue;
      }
      requestStripCapture(280);
      break;
    }
  });

  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'style'],
    childList: true,
    subtree: true,
  });

  if (document.fonts?.ready) {
    document.fonts.ready.then(onImmediate).catch(() => {});
  }

  return () => {
    if (throttleTimerId !== null) {
      window.clearTimeout(throttleTimerId);
      throttleTimerId = null;
    }
    window.removeEventListener('scroll', onScrollOrResize, true);
    window.removeEventListener('resize', onScrollOrResize);
    window.removeEventListener('hashchange', onImmediate);
    window.removeEventListener('load', onImmediate, true);
    document.removeEventListener('visibilitychange', onImmediate);
    observer?.disconnect();
    observer = null;
  };
}

let detachWatchers: (() => void) | undefined;

export function subscribeBackdropStrip(listener: StripListener): () => void {
  listeners.add(listener);
  activeSubscriptions += 1;

  if (activeSubscriptions === 1) {
    detachWatchers = attachGlobalCaptureWatchers();
    requestStripCapture();
  } else if (currentCaptured) {
    listener(currentCaptured);
  }

  return () => {
    listeners.delete(listener);
    activeSubscriptions = Math.max(0, activeSubscriptions - 1);
    if (activeSubscriptions === 0 && detachWatchers) {
      detachWatchers();
      detachWatchers = undefined;
    }
  };
}
