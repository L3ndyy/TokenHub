'use client';

import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { CloudMark } from '@/components/ui/cloud-mark';
import { Button } from '@/components/ui/button';
import { panelActivate } from '@/lib/api';
import { refreshAll } from '@/lib/hooks';

/** Stands in front of the whole app until a panel key is entered: without it there is no pool. */
export function ActivationGate() {
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState<string | null>(null);

  const activate = async () => {
    if (busy || connected) return;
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
        // Show which account the key belongs to (never the key itself), then open the app.
        setConnected(result.label?.trim() || 'Панель подключена');
        window.setTimeout(() => refreshAll(), 900);
      } else {
        setError(result.error || 'Не удалось активировать ключ');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (connected) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-6">
        <div className="w-full max-w-md plate rounded-2xl p-8 text-center">
          <CloudMark className="mx-auto h-10 w-auto" />
          <CheckCircle2 className="mx-auto mt-5 size-8 text-[var(--ok)]" strokeWidth={1.5} />
          <h1 className="mt-3 text-[22px] font-semibold tracking-[-0.2px]">Аккаунт подключён</h1>
          <p className="mt-2 text-[13px] text-[var(--text-2)]">{connected}</p>
          <p className="mt-4 text-xs text-[var(--muted)]">Открываю приложение…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-6">
      <div className="w-full max-w-md plate rounded-2xl p-8">
        <CloudMark className="h-10 w-auto" />
        <h1 className="mt-5 text-[22px] font-semibold tracking-[-0.2px]">Вставьте ключ доступа</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--muted)]">
          Ключ выдаёт бот панели в Telegram. Напишите ему <span className="mono text-[var(--text-2)]">/start</span>,
          скопируйте ключ из ответа и вставьте сюда — он привяжет приложение к вашему аккаунту.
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

        <p className="mt-4 text-xs leading-relaxed text-[var(--muted)]">
          Ключ хранится только на этом компьютере в зашифрованном виде. Его можно ввести
          и позже в профиле, рядом с кнопкой «Отключить панель».
        </p>
      </div>
    </div>
  );
}
