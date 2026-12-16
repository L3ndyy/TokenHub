'use client';

import { useState } from 'react';
import { CloudMark } from '@/components/ui/cloud-mark';
import { Button } from '@/components/ui/button';
import { panelActivate } from '@/lib/api';
import { refreshAll } from '@/lib/hooks';

/** Stands in front of the whole app until a panel key is entered: without it there is no pool. */
export function ActivationGate() {
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activate = async () => {
    if (!key.trim()) {
      setError('Введите ключ доступа');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await panelActivate(key.trim());
      if (result.ok) {
        setKey('');
        refreshAll();
      } else {
        setError(result.error || 'Не удалось активировать ключ');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-6">
      <div className="w-full max-w-md plate rounded-2xl p-8">
        <CloudMark className="h-10 w-auto" />
        <h1 className="mt-5 text-[22px] font-semibold tracking-[-0.2px]">Вставьте ключ доступа</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--muted)]">
          Ключ выдаёт бот панели. Он привязывает приложение к вашему аккаунту и открывает доступ к общим ключам, скиллам и обновлениям.
        </p>

        <div className="mt-6 flex gap-2">
          <input
            value={key}
            onChange={(event) => setKey(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && activate()}
            placeholder="Ключ доступа из панели"
            aria-label="Ключ доступа из панели"
            autoFocus
            className="h-10 flex-1 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 text-sm outline-none focus:border-[var(--border-strong)]"
          />
          <Button onClick={activate} loading={busy} disabled={busy}>
            Активировать
          </Button>
        </div>

        {error && (
          <p role="alert" className="mt-3 text-[13px] text-[var(--danger)]">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
