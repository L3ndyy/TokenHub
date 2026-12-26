'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

function ConfirmDialog({ options, onResolve }: { options: PendingConfirm; onResolve: (ok: boolean) => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onResolve(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onResolve]);

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onResolve(false);
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby={options.description ? 'confirm-dialog-description' : undefined}
        className="plate w-full max-w-sm rounded-xl p-5"
      >
        <h2 id="confirm-dialog-title" className="text-[15px] font-semibold">{options.title}</h2>
        {options.description && (
          <p id="confirm-dialog-description" className="mt-2 text-[13px] text-[var(--muted)]">
            {options.description}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button ref={cancelRef} variant="ghost" size="sm" onClick={() => onResolve(false)}>
            {options.cancelLabel ?? 'Отмена'}
          </Button>
          <Button variant={options.danger ? 'destructive' : 'default'} size="sm" onClick={() => onResolve(true)}>
            {options.confirmLabel ?? 'Подтвердить'}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** In-app replacement for `window.confirm`; render `dialog` once inside the component. */
export function useConfirm() {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const pendingRef = useRef<PendingConfirm | null>(null);

  const confirm = useCallback((options: ConfirmOptions) => {
    pendingRef.current?.resolve(false);
    return new Promise<boolean>((resolve) => {
      const next = { ...options, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }, []);

  const resolve = useCallback((ok: boolean) => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(ok);
  }, []);

  const dialog = pending ? <ConfirmDialog options={pending} onResolve={resolve} /> : null;
  return { confirm, dialog };
}
