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
      <div className="relative h-2 w-full overflow-hidden rounded-full well">
        <div
          className="h-full rounded-full bg-[var(--accent)] [background-image:linear-gradient(180deg,rgba(255,255,255,.35),rgba(255,255,255,0)_55%)] [box-shadow:0_0_10px_-2px_var(--accent-ring)] transition-all duration-500 ease-out"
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