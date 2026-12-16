'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, CheckCircle2, KeyRound, Play, ShieldCheck, Sparkles, Wifi, X } from 'lucide-react';
import { CloudMark } from '@/components/ui/cloud-mark';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/toaster';
import {
  addKey,
  applyOpenCodeConfig,
  getOpenCodeStatus,
  openOpenCode,
  openUrl,
  startProxy,
  updateSettings,
  type OpenCodeStatus,
} from '@/lib/api';
import { refreshAll, useKeys, usePanel, useProxyStatus, useSettings } from '@/lib/hooks';

const STEPS = [
  { id: 0, title: 'Знакомство', icon: Sparkles },
  { id: 1, title: 'Ключи провайдера', icon: KeyRound },
  { id: 2, title: 'Локальный пул', icon: Wifi },
  { id: 3, title: 'Проверка OpenCode', icon: ShieldCheck },
];

/** First-run setup: three short steps, each with one clear action and a live result. */
export function Onboarding({ onDone }: { onDone: () => void }) {
  const { addToast } = useToast();
  const keysState = useKeys();
  const proxyState = useProxyStatus();
  const settingsState = useSettings();
  const panelState = usePanel();

  const [step, setStep] = useState(0);
  const [label, setLabel] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [usePool, setUsePool] = useState<boolean | null>(() => null);
  const [opencode, setOpencode] = useState<OpenCodeStatus | null>(null);
  const [configPath, setConfigPath] = useState<string | null>(null);

  const keys = keysState.data ?? [];
  const proxy = proxyState.data;
  const poolEnabled = usePool ?? proxy?.usePool ?? settingsState.data?.usePool ?? false;
  const bot = panelState.data?.bot?.trim();

  useEffect(() => {
    if (!proxy) return;
    if (usePool === null) setUsePool(proxy.usePool);
  }, [proxy, usePool]);

  useEffect(() => {
    if (step !== 3) return;
    let alive = true;
    getOpenCodeStatus()
      .then((status) => alive && setOpencode(status))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [step]);

  const finish = async () => {
    setBusy('finish');
    try {
      await updateSettings({ FirstRunDone: true, IntroSeen: true });
      refreshAll();
      onDone();
    } catch (err) {
      addToast({ title: 'Не удалось завершить настройку', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const skip = async () => {
    setBusy('skip');
    try {
      await updateSettings({ FirstRunDone: true, IntroSeen: true });
      refreshAll();
      onDone();
    } catch {
      onDone();
    } finally {
      setBusy(null);
    }
  };

  const handleAddKey = async () => {
    if (!key.trim()) {
      addToast({ title: 'Вставьте ключ доступа', type: 'warning' });
      return;
    }
    setBusy('key');
    try {
      await addKey(label.trim() || 'Ключ', key.trim());
      setLabel('');
      setKey('');
      keysState.reload();
      addToast({ title: 'Ключ добавлен', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось добавить ключ', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handlePoolToggle = async (value: boolean) => {
    setUsePool(value);
    try {
      await updateSettings({ UsePool: value });
      if (value) await startProxy();
      proxyState.reload();
      settingsState.reload();
    } catch (err) {
      setUsePool(!value);
      addToast({ title: 'Не удалось переключить пул', description: (err as Error).message, type: 'error' });
    }
  };

  const handleStartPool = async () => {
    setBusy('pool');
    try {
      await updateSettings({ UsePool: true });
      setUsePool(true);
      await startProxy();
      proxyState.reload();
      addToast({ title: 'Локальный пул запущен', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось запустить пул', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleApply = async () => {
    setBusy('apply');
    try {
      const path = await applyOpenCodeConfig();
      setConfigPath(path);
      addToast({ title: 'Настройки OpenCode записаны', type: 'success' });
      const status = await getOpenCodeStatus();
      setOpencode(status);
    } catch (err) {
      addToast({ title: 'Не удалось записать конфиг', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const current = STEPS[step];
  const available = keys.filter((item) => item.available).length;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--bg)] px-6 py-8"
      role="dialog"
      aria-modal="true"
      aria-label="Первый запуск TokenHub"
    >
      <div className="pointer-events-none absolute inset-0 opacity-70" aria-hidden>
        <div className="absolute left-1/2 top-0 h-72 w-[min(720px,90vw)] -translate-x-1/2 rounded-full bg-[var(--accent)] opacity-[0.07] blur-3xl" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
        className="relative w-full max-w-2xl plate rounded-2xl p-8"
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <CloudMark className="h-8 w-auto" />
            <div>
              <p className="text-[15px] font-semibold">TokenHub</p>
              <p className="text-xs text-[var(--muted)]">Первый запуск</p>
            </div>
          </div>
          <button
            type="button"
            onClick={skip}
            disabled={busy !== null}
            className="rounded-lg p-2 text-[var(--muted)] transition-colors hover:bg-[var(--card-hover)] hover:text-[var(--text)] disabled:opacity-50"
            aria-label="Пропустить настройку"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Step rail */}
        <ol className="mt-7 grid grid-cols-4 gap-2" aria-label="Шаги настройки">
          {STEPS.map((item) => {
            const done = step > item.id;
            const active = step === item.id;
            return (
              <li key={item.id} className="min-w-0">
                <div
                  className={
                    'h-1 rounded-full transition-colors duration-300 ' +
                    (done ? 'bg-[var(--ok)]' : active ? 'bg-[var(--accent)]' : 'bg-[var(--border)]')
                  }
                />
                <p
                  className={
                    'mt-2 truncate text-[11px] ' +
                    (active ? 'text-[var(--text)]' : 'text-[var(--muted)]')
                  }
                >
                  {item.title}
                </p>
              </li>
            );
          })}
        </ol>

        <div className="mt-6 min-h-[236px]">
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            >
              {step === 0 && (
                <div>
                  <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Добро пожаловать в TokenHub</h1>
                  <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-[var(--text-2)]">
                    TokenHub держит ваши ключи в одном локальном пуле и сам переключает их, когда один
                    упирается в лимит. Настроим три вещи — это займёт меньше минуты.
                  </p>
                  <ul className="mt-5 space-y-3 text-[13px]">
                    {[
                      ['Добавьте ключи провайдера', 'Они хранятся на этом компьютере в зашифрованном виде.'],
                      ['Включите локальный пул', 'Запросы OpenCode пойдут через резервные ключи с автопереключением.'],
                      ['Проверьте OpenCode', 'Одна кнопка запишет конфиг и запустит клиент.'],
                    ].map(([title, text], index) => (
                      <li key={title} className="flex gap-3">
                        <span className="mono mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] text-[11px] text-[var(--text-2)]">
                          {index + 1}
                        </span>
                        <span>
                          <span className="font-medium">{title}</span>
                          <span className="block text-[var(--muted)]">{text}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {step === 1 && (
                <div>
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Ключи провайдера</h1>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-2)]">
                    Вставьте ключ доступа — метка нужна только чтобы различать ключи в пуле.
                    Уже добавлено: <span className="font-medium text-[var(--text)]">{keys.length}</span>
                    {keys.length > 0 && (
                      <span className="text-[var(--muted)]"> · доступны: {available}</span>
                    )}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Input
                      value={label}
                      onChange={(event) => setLabel(event.target.value)}
                      placeholder="Название (необязательно)"
                      className="max-w-48"
                      aria-label="Название ключа"
                    />
                    <Input
                      value={key}
                      onChange={(event) => setKey(event.target.value)}
                      onKeyDown={(event) => event.key === 'Enter' && handleAddKey()}
                      placeholder="Ключ доступа"
                      className="min-w-48 flex-1"
                      aria-label="Ключ доступа"
                    />
                    <Button onClick={handleAddKey} loading={busy === 'key'}>
                      Добавить
                    </Button>
                  </div>
                  {keys.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {keys.slice(0, 6).map((item) => (
                        <span
                          key={item.id}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-2)]"
                        >
                          <span
                            className={
                              'led size-1.5 rounded-full ' +
                              (item.available ? 'bg-[var(--ok)]' : item.enabled ? 'bg-[var(--warn)]' : 'bg-[var(--muted)]')
                            }
                            aria-hidden
                          />
                          {item.label}
                          <span className="mono text-[var(--muted)]">{item.masked}</span>
                        </span>
                      ))}
                      {keys.length > 6 && (
                        <span className="text-[11px] text-[var(--muted)]">и ещё {keys.length - 6}</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {step === 2 && (
                <div>
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Локальный пул</h1>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-2)]">
                    Когда пул включён, OpenCode отправляет запросы в TokenHub, а TokenHub сам выбирает
                    рабочий ключ. Если один ключ недоступен, запрос уходит на следующий.
                  </p>
                  <div className="mt-5 flex items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                    <div>
                      <p className="text-[13px] font-medium">Использовать локальный пул</p>
                      <p className="mt-0.5 text-xs text-[var(--muted)]">
                        {proxy?.running ? 'Прокси запущен и слушает этот компьютер' : 'Прокси ещё не запущен'}
                      </p>
                    </div>
                    <Switch checked={poolEnabled} onCheckedChange={handlePoolToggle} aria-label="Использовать локальный пул" />
                  </div>
                  {!proxy?.running && (
                    <Button className="mt-4" variant="outline" onClick={handleStartPool} loading={busy === 'pool'}>
                      <Play className="mr-2 size-4" strokeWidth={1.5} />
                      Запустить пул сейчас
                    </Button>
                  )}
                  {proxy?.running && (
                    <p className="mt-4 flex items-center gap-2 text-[13px] text-[var(--ok)]">
                      <CheckCircle2 className="size-4" strokeWidth={1.5} />
                      Пул работает — можно переходить дальше
                    </p>
                  )}
                </div>
              )}

              {step === 3 && (
                <div>
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Проверка OpenCode</h1>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-2)]">
                    Запишем провайдера в <span className="mono text-[var(--text-2)]">opencode.json</span> и
                    убедимся, что OpenCode готов принимать запросы через TokenHub.
                  </p>
                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                      <p className="text-xs text-[var(--muted)]">Конфигурация</p>
                      <p className="mt-1 text-[13px] font-medium">
                        {configPath || opencode?.configPath ? 'opencode.json найден' : 'Файл ещё не записан'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                      <p className="text-xs text-[var(--muted)]">OpenCode</p>
                      <p className="mt-1 flex items-center gap-2 text-[13px] font-medium">
                        <span
                          className={'led size-1.5 rounded-full ' + (opencode?.running ? 'bg-[var(--ok)]' : 'bg-[var(--warn)]')}
                          aria-hidden
                        />
                        {opencode ? (opencode.running ? 'Запущен' : 'Не запущен') : 'Проверяем…'}
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button onClick={handleApply} loading={busy === 'apply'}>
                      Записать конфиг OpenCode
                    </Button>
                    <Button variant="outline" onClick={() => openOpenCode().catch(() => undefined)}>
                      <Play className="mr-2 size-4" strokeWidth={1.5} />
                      Открыть OpenCode
                    </Button>
                    {bot && (
                      <Button
                        variant="ghost"
                        onClick={() =>
                          openUrl(bot.startsWith('http') ? bot : `https://t.me/${bot.replace(/^@/, '')}`).catch(
                            () => undefined
                          )
                        }
                      >
                        Открыть бота
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="mt-6 flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-5">
          <button
            type="button"
            onClick={skip}
            disabled={busy !== null}
            className="text-xs text-[var(--muted)] transition-colors hover:text-[var(--text)] disabled:opacity-50"
          >
            Пропустить и перейти в приложение
          </button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <Button variant="ghost" onClick={() => setStep((value) => value - 1)} disabled={busy !== null}>
                Назад
              </Button>
            )}
            {step < 3 ? (
              <Button onClick={() => setStep((value) => value + 1)} disabled={step === 1 && keys.length === 0}>
                Далее
                <ArrowRight className="ml-2 size-4" strokeWidth={1.5} />
              </Button>
            ) : (
              <Button onClick={finish} loading={busy === 'finish'}>
                Готово
              </Button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
