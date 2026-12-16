import React from 'react';
import { GlassCard } from '@/src/components/ui/GlassCard';

export function PostSkeletonList({ count = 2 }: { count?: number }) {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }).map((_, idx) => (
        <GlassCard key={idx} padding="md" className="animate-pulse space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[var(--tami-glass-subtle)]" />
            <div className="space-y-2 flex-1">
              <div className="h-3.5 w-36 rounded-md bg-[var(--tami-glass-subtle)]" />
              <div className="h-2.5 w-24 rounded-md bg-[var(--tami-glass-subtle)]" />
            </div>
          </div>
          <div className="space-y-2">
            <div className="h-3.5 w-full rounded-md bg-[var(--tami-glass-subtle)]" />
            <div className="h-3.5 w-4/5 rounded-md bg-[var(--tami-glass-subtle)]" />
          </div>
          <div className="h-44 w-full rounded-xl bg-[var(--tami-glass-subtle)]" />
        </GlassCard>
      ))}
    </div>
  );
}
