'use client';

import { clsx } from 'clsx';
import { cn } from '@/lib/utils';

interface ProgressProps {
  value: number;
  max?: number;
  className?: string;
  showLabel?: boolean;
  label?: string;
}

export function Progress({ value, max = 100, className, showLabel, label }: ProgressProps) {
  const percentage = Math.min(Math.max((value / max) * 100, 0), 100);

  return (
    <div className={cn('w-full', className)}>
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)] border border-[var(--border)]">
        <div
          className="h-full bg-gradient-to-r from-[var(--accent)] to-[var(--accent-hover)] rounded-full transition-all duration-500 ease-out"
          style={{ width: `${percentage}%` }}
        />
      </div>
      {(showLabel || label) && (
        <div className="flex items-center justify-between mt-1.5">
          <span className="text-xs text-[var(--muted)]">{label || `${Math.round(percentage)}%`}</span>
          <span className="text-xs font-medium tabular-nums text-[var(--text)]">{Math.round(percentage)}%</span>
        </div>
      )}
    </div>
  );
}