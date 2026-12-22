'use client';

import { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, ClipboardPaste, ExternalLink, Loader2 } from 'lucide-react';
import { CloudMark } from '@/components/ui/cloud-mark';
import { Button } from '@/components/ui/button';
import { openUrl, panelActivate } from '@/lib/api';
import { refreshAll, usePanel } from '@/lib/hooks';

/** Stands in front of the whole app until a panel key is entered: without it there is no pool. */
export function ActivationGate() {
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pasted, setPasted] = useState(false);
  const [connected, setConnected] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelState = usePanel();
  const bot = panelState.data?.bot?.trim();

  const activate = async () => {
    if (busy || connected) return;
    if (!key.trim()) {
      setError('Введите ключ доступа');
      inputRef.current?.focus();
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
        window.setTimeout(() => refreshAll(), 1100);
      } else {
        setError(result.error || 'Не удалось активировать ключ');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pasteFromClipboard = async () => {
    setError(null);
    try {
      const text = await navigator.clipboard.readText();
      const cleaned = text.trim();
      if (!cleaned) {
        setError('В буфере обмена пусто');
        return;
      }
      setKey(cleaned);
      setPasted(true);
      inputRef.current?.focus();
      window.setTimeout(() => setPasted(false), 1600);
    } catch {
      setError('Не удалось прочитать буфер обмена — нажмите Ctrl+V в поле');
      inputRef.current?.focus();
    }
  };

  const openBot = () => {
    if (!bot) return;
    const url = bot.startsWith('http') ? bot : `https://t.me/${bot.replace(/^@/, '')}`;
    openUrl(url).catch((err) => setError((err as Error).message));
  };

  if (connected) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-6">
        <motion.div
          initial={{ opacity: 0, y: 10, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
          className="w-full max-w-md plate rounded-2xl p-8 text-center"
        >
          <CloudMark className="mx-auto h-10 w-auto" />
          <motion.div
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.1, type: 'spring', stiffness: 320, damping: 20 }}
          >
            <CheckCircle2 className="mx-auto mt-5 size-9 text-[var(--ok)]" strokeWidth={1.5} />
          </motion.div>
          <h1 className="mt-3 text-[22px] font-semibold tracking-[-0.2px]">Аккаунт подключён</h1>
          <p className="mt-2 text-[13px] text-[var(--text-2)]">{connected}</p>
          <div className="mx-auto mt-6 h-1 w-44 overflow-hidden rounded-full bg-[var(--border)]" aria-hidden>
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: '0%' }}
              transition={{ duration: 0.9, ease: [0.23, 1, 0.32, 1] }}
              className="h-full w-full rounded-full bg-[var(--accent)]"
            />
          </div>
          <p className="mt-4 text-xs text-[var(--muted)]" role="status">
            Готовим рабочее пространство…
          </p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-6">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
        className="w-full max-w-md plate rounded-2xl p-8"
      >
        <div className="flex items-start justify-between gap-4">
          <CloudMark className="h-10 w-auto" />
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] text-[var(--muted)]">
            <span className="led size-1.5 rounded-full bg-[var(--accent)]" aria-hidden />
            Вход
          </span>
        </div>
        <h1 className="mt-5 text-[22px] font-semibold tracking-[-0.2px]">Вставьте ключ доступа</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--muted)]">
          Ключ выдаёт бот панели в Telegram. Напишите ему{' '}
          <span className="mono text-[var(--text-2)]">/start</span>, скопируйте ключ из ответа и
          вставьте сюда — он привяжет приложение к вашему аккаунту.
        </p>

        <div className="mt-6">
          <div className="relative">
            <input
              ref={inputRef}
              value={key}
              onChange={(event) => {
                setKey(event.target.value);
                if (error) setError(null);
              }}
              onKeyDown={(event) => event.key === 'Enter' && activate()}
              placeholder="Ключ доступа из панели"
              aria-label="Ключ доступа из панели"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'activation-error' : undefined}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              className="h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 pr-28 text-sm outline-none transition-colors placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] disabled:opacity-60"
            />
            <button
              type="button"
              onClick={pasteFromClipboard}
              disabled={busy}
              className="absolute right-1.5 top-1/2 inline-flex h-8 -translate-y-1/2 items-center gap-1.5 rounded-md px-2 text-xs text-[var(--text-2)] transition-colors hover:bg-[var(--card-hover)] hover:text-[var(--text)] disabled:opacity-50"
            >
              {pasted ? (
                <CheckCircle2 className="size-3.5 text-[var(--ok)]" strokeWidth={1.5} />
              ) : (
                <ClipboardPaste className="size-3.5" strokeWidth={1.5} />
              )}
              {pasted ? 'Вставлено' : 'Вставить'}
            </button>
          </div>

          <div className="mt-3 flex gap-2">
            <Button onClick={activate} loading={busy} disabled={busy} className="h-10 flex-1">
              {busy ? 'Проверяем ключ…' : 'Активировать'}
            </Button>
            {bot && (
              <Button variant="outline" className="h-10" onClick={openBot} type="button">
                <ExternalLink className="mr-2 size-4" strokeWidth={1.5} />
                Открыть бота
              </Button>
            )}
          </div>

          {busy && (
            <p className="mt-3 flex items-center gap-2 text-xs text-[var(--text-2)]" role="status">
              <Loader2 className="size-3.5 animate-spin" strokeWidth={1.5} />
              Связываемся с панелью и проверяем ключ…
            </p>
          )}

          {error && (
            <p id="activation-error" role="alert" className="mt-3 text-[13px] leading-relaxed text-[var(--danger)]">
              {error}
            </p>
          )}
        </div>

        <div className="mt-5 grid gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3 text-[11.5px] leading-relaxed text-[var(--muted)]">
          <p>
            TokenHub работает вместе с OpenCode — это отдельное приложение. Если его ещё нет,{' '}
            <button
              type="button"
              onClick={() => openUrl('https://opencode.ai/desktop').catch(() => undefined)}
              className="font-medium text-[var(--accent)] hover:underline"
            >
              скачайте OpenCode
            </button>{' '}
            и установите.
          </p>
          <p>Ключ хранится только на этом компьютере в зашифрованном виде.</p>
          <p>Его можно ввести и позже в профиле, рядом с кнопкой «Отключить панель».</p>
        </div>
      </motion.div>
    </div>
  );
}
