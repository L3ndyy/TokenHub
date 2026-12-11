'use client';

import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { ButtonHTMLAttributes, forwardRef } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'outline' | 'ghost' | 'secondary' | 'destructive';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'md', loading, disabled, children, ...props }, ref) => {
    const baseStyles = 'inline-flex items-center justify-center font-medium transition-all duration-200 ease-out rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] disabled:opacity-50 disabled:pointer-events-none press select-none';

    const variants = {
      default: 'text-white [background-image:linear-gradient(180deg,rgba(255,255,255,.22),rgba(255,255,255,0)_46%)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] [box-shadow:inset_0_1px_0_rgba(255,255,255,.28),0_1px_1px_rgba(0,0,0,.45),0_8px_20px_-8px_var(--accent-ring)] hover:[box-shadow:inset_0_1px_0_rgba(255,255,255,.3),0_2px_3px_rgba(0,0,0,.45),0_12px_26px_-8px_var(--accent-ring)]',
      outline: 'border border-[var(--border)] bg-[var(--card)] [background-image:var(--plate-bg)] [box-shadow:var(--raise-shadow)] hover:border-[var(--border-strong)] hover:[box-shadow:var(--raise-shadow-hover)]',
      ghost: 'bg-transparent text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
      secondary: 'bg-[var(--card)] border border-[var(--border)] [background-image:var(--plate-bg)] [box-shadow:var(--raise-shadow)] hover:[box-shadow:var(--raise-shadow-hover)]',
      destructive: 'text-white [background-image:linear-gradient(180deg,rgba(255,255,255,.2),rgba(255,255,255,0)_46%)] bg-[var(--danger)] [box-shadow:inset_0_1px_0_rgba(255,255,255,.25),0_1px_1px_rgba(0,0,0,.45)] hover:brightness-105',
    };

    const sizes = {
      sm: 'h-8 px-3 text-xs',
      md: 'h-10 px-4 py-2 text-sm',
      lg: 'h-12 px-6 text-base',
      icon: 'h-10 w-10',
    };

    return (
      <button
        ref={ref}
        className={cn(baseStyles, variants[variant], sizes[size], className)}
        disabled={disabled || loading}
        {...props}
      >
        {loading && (
          <svg className="mr-2 h-4 w-4 animate-spin" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" fill="none" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';