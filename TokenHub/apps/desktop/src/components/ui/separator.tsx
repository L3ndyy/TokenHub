'use client';

import { clsx } from 'clsx';
import { cn } from '@/lib/utils';

interface SeparatorProps {
  orientation?: 'horizontal' | 'vertical';
  className?: string;
  decorative?: boolean;
}

export function Separator({ orientation = 'horizontal', className, decorative = true }: SeparatorProps) {
  return (
    <hr
      role={decorative ? 'none' : 'separator'}
      aria-orientation={orientation}
      className={cn(
        'bg-[var(--border)] border-0',
        orientation === 'horizontal' ? 'w-full h-px' : 'h-full w-px',
        className
      )}
    />
  );
}