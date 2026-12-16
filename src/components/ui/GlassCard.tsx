import React from 'react';

interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'strong' | 'subtle';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  children: React.ReactNode;
}

const paddingMap = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6 sm:p-7',
};

export function GlassCard({
  variant = 'default',
  padding = 'md',
  className = '',
  children,
  ...rest
}: GlassCardProps) {
  const surfaceClass =
    variant === 'strong'
      ? 'tami-glass-strong'
      : variant === 'subtle'
        ? 'tami-glass-subtle'
        : 'tami-glass';

  return (
    <div
      className={`rounded-[28px] transition-colors duration-200 ${surfaceClass} ${paddingMap[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
