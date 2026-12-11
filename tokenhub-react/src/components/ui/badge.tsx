'use client';

import { clsx } from 'clsx';
import { cn } from '@/lib/utils';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'danger' | 'info';
  className?: string;
}

export function Badge({ children, variant = 'default', className }: BadgeProps) {
  const variants = {
    default: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]',
    secondary: 'bg-[var(--card)] text-[var(--text)] border-[var(--border)]',
    outline: 'bg-transparent text-[var(--text-2)] border-[var(--border)]',
    success: 'bg-[var(--ok-bg)] text-[var(--ok)] border-[var(--ok-bd)]',
    warning: 'bg-[var(--warn-bg)] text-[var(--warn)] border-[var(--warn-bd)]',
    danger: 'bg-[var(--danger-bg)] text-[var(--danger)] border-[var(--danger-bd)]',
    info: 'bg-[var(--info-bg)] text-[var(--info)] border-[var(--info-bd)]',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border',
        'transition-colors',
        variants[variant],
        className
      )}
    >
      {children}
    </span>
  );
}