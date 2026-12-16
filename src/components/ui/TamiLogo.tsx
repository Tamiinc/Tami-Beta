import React, { useState } from 'react';

export const TAMI_OFFICIAL_LOGO_URL = '/assets/aistudio/5630_f5f60a2a.png';

interface TamiLogoProps {
  compact?: boolean;
  size?: 'sm' | 'md' | 'lg';
  onClick?: () => void;
}

const sizeClasses: Record<NonNullable<TamiLogoProps['size']>, string> = {
  sm: 'w-8 h-8',
  md: 'w-9 h-9',
  lg: 'w-12 h-12',
};

export function TamiLogo({ compact = false, size = 'md', onClick }: TamiLogoProps) {
  const [src, setSrc] = useState(TAMI_OFFICIAL_LOGO_URL);

  const content = (
    <span className="inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0">
      <img
        src={src}
        alt="Tami Chat"
        referrerPolicy="no-referrer"
        onError={() => {
          if (src !== '/assets/tami-logo.png') {
            setSrc('/assets/tami-logo.png');
          }
        }}
        className={`${sizeClasses[size]} aspect-square object-contain shrink-0`}
        draggable={false}
      />
      {!compact && (
        <span className="text-lg sm:text-xl font-bold tracking-tight tami-gradient-text whitespace-nowrap">
          Tami Chat
        </span>
      )}
    </span>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C55E] transition-transform active:scale-95"
      >
        {content}
      </button>
    );
  }

  return content;
}
