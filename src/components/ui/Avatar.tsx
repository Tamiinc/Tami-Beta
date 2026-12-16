import React, { useState } from 'react';

interface AvatarProps {
  src?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  showStatus?: boolean;
  isOnline?: boolean;
  isDeactivated?: boolean;
}

const sizeClasses = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-20 h-20 text-2xl',
};

const statusSizeClasses = {
  sm: 'w-2.5 h-2.5 -bottom-0.5 -right-0.5 ring-2',
  md: 'w-3 h-3 -bottom-0.5 -right-0.5 ring-2',
  lg: 'w-3.5 h-3.5 bottom-0 right-0 ring-2',
  xl: 'w-4 h-4 bottom-1 right-1 ring-4',
};

function getInitials(name?: string | null) {
  const safeName = typeof name === 'string' && name.trim() ? name.trim() : 'T';
  const parts = safeName.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase() || 'T';
}

export function Avatar({
  src,
  name,
  size = 'md',
  className = '',
  showStatus = false,
  isOnline = false,
  isDeactivated = false,
}: AvatarProps) {
  const safeName = typeof name === 'string' && name.trim() ? name : 'Tami Chat';
  const [imgError, setImgError] = useState(false);

  const statusDot = showStatus && isOnline ? (
    <span
      className={`absolute rounded-full bg-emerald-400 ring-[var(--tami-canvas)] shadow-md z-20 ${
        statusSizeClasses[size]
      }`}
      aria-label="Đang trực tuyến"
      title="Đang trực tuyến"
    />
  ) : null;

  if (src && !imgError) {
    return (
      <div
        className={`relative inline-block rounded-full select-none tami-avatar-protect shrink-0 ${sizeClasses[size]} ${className}`}
        onContextMenu={(e) => e.preventDefault()}
        onDragStart={(e) => e.preventDefault()}
        style={{ WebkitTouchCallout: 'none', userSelect: 'none' }}
      >
        <img
          src={src}
          alt={safeName}
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setImgError(true)}
          className="w-full h-full rounded-full object-cover shrink-0 border border-[var(--tami-glass-border)] pointer-events-none select-none"
          style={{ WebkitUserDrag: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties}
        />
        {/* Anti-copy shield prevents right-click saving and dragging without affecting UI display */}
        <div
          className="absolute inset-0 rounded-full z-10 pointer-events-auto"
          aria-hidden="true"
          onContextMenu={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
        />
        {statusDot}
      </div>
    );
  }

  return (
    <div
      aria-label={safeName}
      className={`relative rounded-full shrink-0 flex items-center justify-center font-bold text-white tami-gradient border border-white/20 select-none ${sizeClasses[size]} ${className}`}
    >
      {getInitials(safeName)}
      {statusDot}
    </div>
  );
}
