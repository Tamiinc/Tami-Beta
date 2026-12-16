import React from 'react';

interface TrueLiquidGlassProps {
  children: React.ReactNode;
  className?: string;
  intensity?: 'subtle' | 'medium' | 'strong';
  hoverGlow?: boolean;
}

export function TrueLiquidGlass({
  children,
  className = '',
  intensity = 'medium',
  hoverGlow = true,
}: TrueLiquidGlassProps) {
  const intensityClass =
    intensity === 'strong'
      ? 'tami-glass-strong'
      : intensity === 'subtle'
        ? 'tami-glass-subtle'
        : 'tami-glass';

  return (
    <div
      className={`relative overflow-hidden rounded-[24px] ${intensityClass} ${
        hoverGlow ? 'transition-colors duration-200 hover:border-white/35 dark:hover:border-white/25' : ''
      } ${className}`}
    >
      <div className="relative z-10">{children}</div>
    </div>
  );
}
