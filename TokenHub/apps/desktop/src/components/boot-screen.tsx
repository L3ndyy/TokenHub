'use client';

import { CloudMark } from '@/components/ui/cloud-mark';

/** First frame of the app: shown while the backend decides whether a key is entered. */
export function BootScreen({ version }: { version?: string }) {
  return (
    <div className="boot-screen flex min-h-screen items-center justify-center bg-[var(--bg)] px-6">
      <div className="flex w-full max-w-xs flex-col items-center text-center">
        <div className="boot-mark">
          <CloudMark className="h-12 w-auto" />
        </div>
        <p className="mt-5 text-[15px] font-semibold tracking-[-0.01em]">TokenHub</p>
        <p className="mt-1 text-xs text-[var(--muted)]">Готовим локальный пул ключей…</p>
        <div className="boot-track mt-5 h-1 w-32 overflow-hidden rounded-full">
          <div className="boot-bar h-full w-1/2 rounded-full bg-[var(--accent)]" />
        </div>
        {version && <p className="mono mt-6 text-[11px] text-[var(--muted)]">v{version}</p>}
      </div>
    </div>
  );
}
