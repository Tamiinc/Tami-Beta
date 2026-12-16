import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';

export interface ProfileProtectedMediaModalProps {
  open: boolean;
  onClose: () => void;
  imageUrl?: string | null;
  mediaType: 'avatar' | 'cover';
  displayName: string;
  isProtected: boolean;
  onCaptureBlockedNotice?: (msg: string) => void;
}

/**
 * Custom Soft Rounded Padlock SVG
 * Smooth rounded shackle, soft squircle body, gentle indigo-blue gradient & rounded keyhole.
 */
function SoftRoundedPadlockIcon({ size = 34 }: { size?: number }) {
  const uid = useId().replace(/:/g, '');
  const bodyGradId = `tami-lock-body-${uid}`;
  const shackleGradId = `tami-lock-shackle-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0 drop-shadow-[0_4px_12px_rgba(22,163,74,0.32)]"
    >
      <defs>
        <linearGradient id={shackleGradId} x1="12" y1="4" x2="28" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4ADE80" />
          <stop offset="100%" stopColor="#22C55E" />
        </linearGradient>
        <linearGradient id={bodyGradId} x1="8" y1="15" x2="32" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#16A34A" />
          <stop offset="52%" stopColor="#22C55E" />
          <stop offset="100%" stopColor="#DC2626" />
        </linearGradient>
      </defs>

      {/* Soft rounded lock shackle */}
      <path
        d="M13.5 16.5V12.75C13.5 9.02 16.41 6 20 6C23.59 6 26.5 9.02 26.5 12.75V16.5"
        stroke={`url(#${shackleGradId})`}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Soft rounded squircle lock body */}
      <rect
        x="8"
        y="15.5"
        width="24"
        height="19.5"
        rx="7.5"
        fill={`url(#${bodyGradId})`}
      />

      {/* Subtle top specular glass reflection inside lock */}
      <rect
        x="10.5"
        y="17.2"
        width="19"
        height="5.5"
        rx="2.75"
        fill="white"
        fillOpacity="0.22"
      />

      {/* Soft rounded keyhole */}
      <circle cx="20" cy="23.6" r="2.4" fill="white" />
      <path
        d="M20 25.2V28.6"
        stroke="white"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ProfileProtectedMediaModal({
  open,
  onClose,
  imageUrl,
  mediaType,
  displayName,
  isProtected,
  onCaptureBlockedNotice,
}: ProfileProtectedMediaModalProps) {
  const [shieldReason, setShieldReason] = useState<string | null>(null);
  const [canvasReady, setCanvasReady] = useState(false);
  const [canvasFailed, setCanvasFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const shieldTimerRef = useRef<number | null>(null);

  const triggerShield = useCallback(
    (reason: string, notify = false) => {
      if (!isProtected) return;
      setShieldReason(reason);
      if (shieldTimerRef.current !== null) {
        window.clearTimeout(shieldTimerRef.current);
      }
      if (notify && onCaptureBlockedNotice) {
        onCaptureBlockedNotice('Hình ảnh đã được mã hóa — không thể chụp ảnh hoặc quay màn hình.');
      }
    },
    [isProtected, onCaptureBlockedNotice]
  );

  // Close cleanly on Escape
  useEffect(() => {
    if (!open) {
      setShieldReason(null);
      return;
    }

    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [open, onClose]);

  // Multi-layer anti-screenshot, anti-screen-recording & Android FLAG_SECURE bridge
  useEffect(() => {
    if (!open || !isProtected) return;

    // Optional native Android WebView / TWA FLAG_SECURE bridge hook
    try {
      (window as any).AndroidBridge?.setSecureFlag?.(true);
    } catch {}

    const onVisibilityChange = () => {
      if (document.hidden) {
        triggerShield('Đã khóa hiển thị khi chuyển ứng dụng để chống chụp & quay màn hình.');
      }
    };

    const onWindowBlur = () => {
      triggerShield('Đã khóa hiển thị khi rời cửa sổ để bảo vệ ảnh mã hóa.');
    };

    const onBeforePrint = () => {
      triggerShield('Không thể in hoặc xuất PDF hình ảnh đã được mã hóa.', true);
    };

    const onKeyDownOrUp = (e: KeyboardEvent) => {
      const key = (e.key || '').toLowerCase();
      const isPrintScreen = key === 'printscreen' || e.keyCode === 44;
      const isMacShot = e.metaKey && e.shiftKey && ['3', '4', '5', '6', 's'].includes(key);
      const isWinSnip = (e.metaKey || e.ctrlKey) && e.shiftKey && key === 's';
      const isPrintOrSave = (e.ctrlKey || e.metaKey) && ['p', 's', 'u'].includes(key);

      if (isPrintScreen || isMacShot || isWinSnip || isPrintOrSave) {
        try {
          e.preventDefault();
          e.stopPropagation();
        } catch {}

        if (isPrintScreen && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText('').catch(() => {});
        }
        triggerShield('Hình ảnh đã được mã hóa — không thể chụp hoặc sao chép màn hình.', true);
      }
    };

    // Guard browser-initiated screen capture (`getDisplayMedia`) while viewer is open
    const mediaDevices = navigator.mediaDevices as MediaDevices | undefined;
    const origGetDisplayMedia = mediaDevices?.getDisplayMedia?.bind(mediaDevices);
    if (mediaDevices && origGetDisplayMedia) {
      try {
        (mediaDevices as any).getDisplayMedia = async (...args: any[]) => {
          triggerShield('Không thể quay màn hình khi đang xem ảnh đã được mã hóa.', true);
          throw new DOMException('Encrypted profile media prevents screen capture.', 'NotAllowedError');
        };
      } catch {}
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('keydown', onKeyDownOrUp, true);
    window.addEventListener('keyup', onKeyDownOrUp, true);

    return () => {
      try {
        (window as any).AndroidBridge?.setSecureFlag?.(false);
      } catch {}
      if (mediaDevices && origGetDisplayMedia) {
        try {
          (mediaDevices as any).getDisplayMedia = origGetDisplayMedia;
        } catch {}
      }
      if (shieldTimerRef.current !== null) {
        window.clearTimeout(shieldTimerRef.current);
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('keydown', onKeyDownOrUp, true);
      window.removeEventListener('keyup', onKeyDownOrUp, true);
    };
  }, [open, isProtected, triggerShield]);

  // Render protected photo to HTML5 <canvas> when CORS allows, isolating raw image URL from drag/save
  useEffect(() => {
    setCanvasReady(false);
    setCanvasFailed(false);
    if (!open || !imageUrl || !isProtected) return;

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';

    img.onload = () => {
      if (cancelled || !canvasRef.current) return;
      try {
        const canvas = canvasRef.current;
        const size = mediaType === 'avatar' ? 720 : 880;
        const targetH = mediaType === 'avatar' ? 720 : 660;
        canvas.width = size;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setCanvasFailed(true);
          return;
        }
        ctx.clearRect(0, 0, size, targetH);

        if (mediaType === 'avatar') {
          // Cover-fit into square canvas
          const scale = Math.max(size / img.width, targetH / img.height);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          ctx.drawImage(img, (size - drawW) / 2, (targetH - drawH) / 2, drawW, drawH);
        } else {
          // Ambient blurred backdrop + crisp full uncropped cover image centered
          ctx.save();
          ctx.filter = 'blur(26px) brightness(0.65)';
          const bgScale = Math.max(size / img.width, targetH / img.height);
          ctx.drawImage(
            img,
            (size - img.width * bgScale) / 2,
            (targetH - img.height * bgScale) / 2,
            img.width * bgScale,
            img.height * bgScale
          );
          ctx.restore();

          const fgScale = Math.min(size / img.width, targetH / img.height);
          const drawW = img.width * fgScale;
          const drawH = img.height * fgScale;
          ctx.drawImage(img, (size - drawW) / 2, (targetH - drawH) / 2, drawW, drawH);
        }

        setCanvasReady(true);
      } catch {
        setCanvasFailed(true);
      }
    };

    img.onerror = () => {
      if (!cancelled) setCanvasFailed(true);
    };

    img.src = imageUrl;

    return () => {
      cancelled = true;
    };
  }, [open, imageUrl, mediaType, isProtected]);

  if (typeof document === 'undefined') return null;

  const mediaTitle = mediaType === 'avatar' ? 'Ảnh đại diện' : 'Ảnh bìa';

  return createPortal(
    <AnimatePresence>
      {open && imageUrl && (
        <motion.div
          key="tami-profile-media-viewer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          role="dialog"
          aria-modal="true"
          aria-label={`${mediaTitle} của ${displayName}`}
          className="fixed inset-0 z-[130] flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-md select-none"
          onClick={onClose}
          onContextMenu={(e) => {
            if (isProtected) e.preventDefault();
          }}
        >
          {/* Floating Close Button */}
          <LiquidGlassCloseButton
            size="md"
            tone="dark"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            ariaLabel="Đóng"
            className="!fixed top-[calc(16px+env(safe-area-inset-top,0px))] right-4 sm:right-6 z-30"
          />

          {isProtected ? (
            /* WHITE ROUNDED SQUARE FRAME + ENCRYPTED PADLOCK FOOTER */
            <motion.div
              initial={{ opacity: 0, scale: 0.93, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 6 }}
              transition={{ type: 'spring', stiffness: 420, damping: 28 }}
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
              onDragStart={(e) => e.preventDefault()}
              onCopy={(e) => e.preventDefault()}
              style={{ WebkitTouchCallout: 'none', userSelect: 'none' }}
              className="relative w-[min(90vw,390px)] rounded-[36px] bg-white text-slate-900 p-4 sm:p-5 shadow-[0_32px_90px_-18px_rgba(0,0,0,0.72)] border border-white/80 select-none"
            >
              {/* Inner Rounded Square Image Container */}
              <div
                className={`relative w-full overflow-hidden rounded-[26px] bg-slate-100 shadow-inner ${
                  mediaType === 'avatar' ? 'aspect-square' : 'aspect-[4/3]'
                }`}
              >
                {/* Protected Stage (hidden automatically on @media print) */}
                <div className="tami-protected-media-stage relative w-full h-full">
                  {/* Canvas isolation layer */}
                  <canvas
                    ref={canvasRef}
                    aria-label={`${mediaTitle} của ${displayName}`}
                    className={`w-full h-full object-cover pointer-events-none select-none transition-opacity duration-150 ${
                      canvasReady && !canvasFailed ? 'opacity-100' : 'opacity-0 absolute inset-0'
                    }`}
                  />

                  {/* Fallback locked rendering if third-party image blocks CORS canvas draw */}
                  {(!canvasReady || canvasFailed) && (
                    <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
                      {mediaType === 'cover' && (
                        <img
                          src={imageUrl}
                          alt=""
                          aria-hidden="true"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          className="absolute inset-0 w-full h-full object-cover blur-2xl scale-110 brightness-75 pointer-events-none select-none"
                        />
                      )}
                      <img
                        src={imageUrl}
                        alt={`${mediaTitle} của ${displayName}`}
                        referrerPolicy="no-referrer"
                        draggable={false}
                        className={`relative z-10 w-full h-full pointer-events-none select-none ${
                          mediaType === 'avatar' ? 'object-cover' : 'object-contain'
                        }`}
                        style={{ WebkitUserDrag: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties}
                      />
                    </div>
                  )}

                  {/* Full Transparent Anti-Interaction / Anti-Drag Shield */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 z-20"
                    onContextMenu={(e) => e.preventDefault()}
                    onDragStart={(e) => e.preventDefault()}
                    onMouseDown={(e) => {
                      if (e.button === 2) e.preventDefault();
                    }}
                  />
                </div>

                {/* Blackout Privacy Curtain triggered on Capture / Focus Loss / PrintScreen */}
                {shieldReason && (
                  <div className="absolute inset-0 z-30 bg-[#0B0D14] text-white flex flex-col items-center justify-center p-6 text-center space-y-3">
                    <SoftRoundedPadlockIcon size={44} />
                    <p className="text-sm font-bold leading-snug text-white">
                      {shieldReason}
                    </p>
                    <button
                      type="button"
                      onClick={() => setShieldReason(null)}
                      className="mt-1 min-h-[38px] px-4 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-bold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Chạm để xem lại</span>
                    </button>
                  </div>
                )}

                {/* Print / PDF Export Fallback Inside Frame */}
                <div className="tami-protected-media-print-fallback absolute inset-0 bg-[#0B0D14] text-white flex-col items-center justify-center p-6 text-center">
                  <p className="text-sm font-bold">Hình ảnh đã được mã hóa</p>
                  <p className="text-xs text-white/75 mt-1">Không thể chụp hoặc in màn hình.</p>
                </div>
              </div>

              {/* Below the Image: Soft Rounded Padlock Icon & Encrypted Text */}
              <div className="pt-4 pb-1 px-2 flex flex-col items-center text-center space-y-1.5">
                <SoftRoundedPadlockIcon size={36} />
                <div className="space-y-0.5">
                  <p className="text-[15px] font-extrabold text-slate-900 tracking-tight">
                    Hình ảnh đã được mã hóa
                  </p>
                  <p className="text-xs font-medium text-slate-500 leading-relaxed">
                    Không thể chụp ảnh và quay màn hình
                  </p>
                </div>
              </div>
            </motion.div>
          ) : (
            /* STANDARD UNPROTECTED PREVIEW WHEN OWNER DISABLED PROTECTION IN SETTINGS */
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 6 }}
              transition={{ type: 'spring', stiffness: 420, damping: 28 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-[min(92vw,520px)] rounded-[30px] bg-[#161923] border border-white/15 p-3 sm:p-4 shadow-2xl overflow-hidden"
            >
              <div
                className={`w-full overflow-hidden rounded-[22px] bg-black/40 ${
                  mediaType === 'avatar' ? 'aspect-square' : 'aspect-video'
                }`}
              >
                <img
                  src={imageUrl}
                  alt={`${mediaTitle} của ${displayName}`}
                  referrerPolicy="no-referrer"
                  className={`w-full h-full ${mediaType === 'avatar' ? 'object-cover' : 'object-contain'}`}
                />
              </div>
              <div className="pt-3 pb-1 px-2 flex items-center justify-between gap-2 text-xs text-white/80">
                <span className="font-bold text-white truncate">{displayName}</span>
                <span className="text-white/60 shrink-0">{mediaTitle}</span>
              </div>
            </motion.div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
