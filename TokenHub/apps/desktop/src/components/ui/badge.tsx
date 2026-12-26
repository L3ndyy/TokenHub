'use client';

import { clsx } from 'clsx';
import { cn } from '@/lib/utils';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'default' | 'secondary' | 'outline' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
  className?: string;
}

export function Badge({ children, variant = 'default', className }: BadgeProps) {
  const variants = {
    // Quiet by default: a badge labels something, it does not glow. The accent appears
    // only when the variant is chosen deliberately.
    default: 'bg-[var(--card-hover)] text-[var(--text-2)] border-[var(--border)]',
    secondary: 'bg-[var(--card)] text-[var(--text-2)] border-[var(--border)]',
    outline: 'bg-transparent text-[var(--muted)] border-[var(--border)]',
    accent: 'bg-transparent text-[var(--accent)] border-[var(--accent-ring)]',
    success: 'bg-transparent text-[var(--ok)] border-[var(--ok-bd)]',
    warning: 'bg-transparent text-[var(--warn)] border-[var(--warn-bd)]',
    danger: 'bg-transparent text-[var(--danger)] border-[var(--danger-bd)]',
    info: 'bg-transparent text-[var(--info)] border-[var(--info-bd)]',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border',
        'transition-colors duration-150',
        variants[variant],
        className
      )}
    >
      {children}
    </span>
  );
}