'use client';

import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { forwardRef, InputHTMLAttributes } from 'react';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, error, ...props }, ref) => {
    return (
      <input
        ref={ref}
        className={cn(
          'flex h-10 w-full rounded-lg border bg-[var(--bg)] px-3 py-2 text-sm',
          'text-[var(--text)] placeholder:text-[var(--muted)]',
          'border-[var(--border)]',
          'focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:border-transparent',
          'disabled:cursor-not-allowed disabled:opacity-50',
          'transition-colors duration-200',
          error && 'border-[var(--danger)] focus:ring-[var(--danger)]',
          className
        )}
        {...props}
      />
    );
  }
);

Input.displayName = 'Input';