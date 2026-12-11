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
          'flex h-10 w-full rounded-lg px-3 py-2 text-sm',
          'text-[var(--text)] placeholder:text-[var(--muted)]',
          'well',
          'focus:outline-none focus:[box-shadow:var(--well-shadow),0_0_0_2px_var(--accent-ring)]',
          'disabled:cursor-not-allowed disabled:opacity-50',
          'transition-shadow duration-200',
          error && '[box-shadow:var(--well-shadow),0_0_0_1px_var(--danger)]',
          className
        )}
        {...props}
      />
    );
  }
);

Input.displayName = 'Input';