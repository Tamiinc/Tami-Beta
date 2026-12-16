import React, { useRef, useState } from 'react';
import { motion, useMotionValue, useSpring } from 'motion/react';
import { Plus } from 'lucide-react';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';

interface LiquidPlusButtonProps {
  onClick: () => void;
  title?: string;
  ariaLabel?: string;
}

/**
 * Restored Liquid Glass Interactive Plus Button
 * Features Christmas green-red gradient (#16A34A -> #22C55E -> #DC2626), optical specular sheen,
 * and tactile elastic drag-and-snap spring physics on touch/drag.
 */
export function LiquidPlusButton({
  onClick,
  title = 'Tạo cuộc trò chuyện mới',
  ariaLabel = 'Tạo cuộc trò chuyện mới',
}: LiquidPlusButtonProps) {
  const [isPressing, setIsPressing] = useState(false);
  const startPos = useRef({ x: 0, y: 0 });
  const didDragRef = useRef(false);

  // Tactile elastic drag displacement that springs smoothly back to origin
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);

  const springConfig = { stiffness: 380, damping: 16 };
  const springX = useSpring(rawX, springConfig);
  const springY = useSpring(rawY, springConfig);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    setIsPressing(true);
    didDragRef.current = false;
    startPos.current = { x: e.clientX, y: e.clientY };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isPressing) return;
    const dx = e.clientX - startPos.current.x;
    const dy = e.clientY - startPos.current.y;
    if (Math.hypot(dx, dy) > 10) {
      didDragRef.current = true;
    }
    const clampDist = 20;
    rawX.set(Math.max(-clampDist, Math.min(clampDist, dx * 0.45)));
    rawY.set(Math.max(-clampDist, Math.min(clampDist, dy * 0.45)));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (isPressing) {
      setIsPressing(false);
      rawX.set(0);
      rawY.set(0);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }
  };

  const handleClick = () => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    onClick();
  };

  return (
    <motion.button
      type="button"
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{
        x: springX,
        y: springY,
      }}
      animate={{
        scale: isPressing ? 0.92 : 1,
      }}
      whileHover={{ scale: 1.05 }}
      transition={{
        type: 'spring',
        stiffness: 480,
        damping: 20,
      }}
      aria-label={ariaLabel}
      title={title}
      className="relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-grab active:cursor-grabbing select-none touch-none overflow-hidden shadow-[0_8px_22px_-4px_rgba(22,163,74,0.55),0_2px_6px_rgba(0,0,0,0.22)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80]"
    >
      {/* Saturated Brand Gradient Layer */}
      <span
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-[#16A34A] via-[#22C55E] to-[#DC2626]"
      />
      {/* Optical Top Liquid Glass Specular Reflection */}
      <span
        aria-hidden="true"
        className="absolute top-[2px] left-[4px] right-[4px] h-[16px] rounded-full bg-gradient-to-b from-white/55 via-white/20 to-transparent pointer-events-none"
      />
      {/* Crisp Liquid Glass Edge Rim */}
      <span
        aria-hidden="true"
        className="absolute inset-0 rounded-full border border-white/40 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.65),inset_0_-2px_4px_rgba(185,28,28,0.38)] pointer-events-none"
      />
      {/* Crisp White Plus Icon */}
      <Plus
        strokeWidth={TAMI_ICON_STROKE + 0.55}
        className="relative z-10 w-5 h-5 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.3)] pointer-events-none"
      />
    </motion.button>
  );
}
