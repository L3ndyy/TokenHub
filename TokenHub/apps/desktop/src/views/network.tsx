'use client';

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Wifi, WifiOff, RotateCcw } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { checkProxy, startProxy, stopProxy, updateSettings, isTauri, type CheckResult, type SettingsView } from '@/lib/api';
import { useProxyStatus, useSettings } from '@/lib/hooks';
import { failedChecks } from '@/lib/checks';

/** Latency is measured here: api.ts is owned by another task. */
async function invokeLocal<T>(name: string): Promise<T> {
  if (!isTauri()) throw new Error('Приложение запущено вне Tauri');
  return await invoke<T>(name);
}

/** Names come from the backend: «Подключение», «Панель», «Прямой апстрим». */
interface LatencyEntry {
  name: string;
  ms: number;
  ok: boolean;
}

function formatMs(value: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(value);
}

/** Nothing local ever reaches the screen — no address, no port. */
function sanitize(value: string): string {
  return value
    .replace(/127\.0\.0\.1:\d+/g, 'локальный адрес')
    .replace(/127\.0\.0\.1/g, 'локальный адрес')
    .replace(/localhost:\d+/g, 'локальный адрес');
}

function statusDot(status: string): string {
  if (status === 'ok') return 'bg-[var(--ok)]';
  if (status === 'warn') return 'bg-[var(--warn)]';
  return 'bg-[var(--danger)]';
}

function statusWord(status: string): string {
  if (status === 'ok') return 'в порядке';
  if (status === 'warn') return 'внимание';
  return 'ошибка';
}

export function NetworkView() {
  const [checking, setChecking] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [results, setResults] = useState<CheckResult[] | null>(null);
  const [latency, setLatency] = useState<LatencyEntry[] | null>(null);
  const [lastCheck, setLastCheck] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const { addToast } = useToast();

  const proxyState = useProxyStatus();
  const settingsState = useSettings();

  useEffect(() => {
    if (settingsState.data) setSettings(settingsState.data);
  }, [settingsState.data]);

  // Measure latency once when the page opens, quietly: no toast, failures ignored.
  const measuredOnce = useRef(false);
  useEffect(() => {
    if (measuredOnce.current) return;
    measuredOnce.current = true;
    invokeLocal<LatencyEntry[]>('check_latency')
      .then(setLatency)
      .catch(() => undefined);
  }, []);

  const proxy = proxyState.data;
  const running = proxy?.running ?? false;
  const usePool = settings?.usePool ?? proxy?.usePool ?? false;
  const totalKeys = proxy?.keys.length ?? 0;
  const availableKeys = proxy?.keys.filter((k) => k.available).length ?? 0;

  const runChecks = async (focus?: string) => {
    setChecking(true);
    addToast({ title: 'Запускаю проверки', type: 'info' });
    try {
      const [next, latencies] = await Promise.all([
        checkProxy(),
        invokeLocal<LatencyEntry[]>('check_latency').catch(() => null),
      ]);
      setResults(next);
      if (latencies) setLatency(latencies);
      setLastCheck(new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }));
      const failed = next.filter((r) => r.status === 'error').length;
      if (focus) {
        const found = next.find((r) => r.name === focus);
        if (found) addToast({ title: `${found.name}: ${sanitize(found.detail)}`, type: found.status === 'error' ? 'error' : found.status === 'warn' ? 'warning' : 'success' });
      } else {
        addToast({
          title: failed ? 'Есть проблемы' : 'Проверки завершены',
          description: failed ? failedChecks(next) : undefined,
          type: failed ? 'warning' : 'success',
        });
      }
    } catch (err) {
      addToast({ title: 'Проверка не удалась', description: (err as Error).message, type: 'error' });
    } finally {
      setChecking(false);
      proxyState.reload();
    }
  };

  const toggleProxy = async (enable: boolean) => {
    if (toggling) return;
    setToggling(true);
    try {
      if (enable) {
        await startProxy();
        try {
          const next = await updateSettings({ UsePool: true });
          setSettings(next);
          addToast({ title: 'Защищённый маршрут включён', type: 'success' });
        } catch (err) {
          // Settings were not saved: stop the proxy so the real state matches the UI.
          await stopProxy().catch(() => undefined);
          throw err;
        }
      } else {
        await stopProxy();
        try {
          const next = await updateSettings({ UsePool: false });
          setSettings(next);
          addToast({ title: 'Прямое подключение', type: 'success' });
        } catch (err) {
          // Settings still say pool is enabled: bring the proxy back.
          await startProxy().catch(() => undefined);
          throw err;
        }
      }
    } catch (err) {
      addToast({ title: 'Не удалось изменить маршрут', description: (err as Error).message, type: 'error' });
    } finally {
      setToggling(false);
      proxyState.reload();
      settingsState.reload();
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold engrave">Подключение</h1>
          <p className="text-[13px] text-[var(--muted)]">Маршрут запросов</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-2 text-xs text-[var(--text-2)]">
          <span className={cn('led size-1.5 rounded-full', running ? 'bg-[var(--ok)]' : 'bg-[var(--muted)]')} aria-hidden />
          {running ? 'включено' : 'выключено'}
        </span>
      </div>

      {/* Connection status */}
      <Card>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">{usePool ? 'Защищённый маршрут' : 'Прямое подключение'}</h3>
            <p className="text-[13px] text-[var(--muted)]">
              {usePool ? 'выбирается автоматически' : 'запросы идут напрямую'}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-2 text-xs text-[var(--text-2)]">
            <span className={cn('led size-1.5 rounded-full', usePool ? 'bg-[var(--ok)]' : 'bg-[var(--muted)]')} aria-hidden />
            {usePool ? 'работает' : 'напрямую'}
          </span>
        </div>

        <p className="mb-4 text-[13px] text-[var(--text-2)]">
          Адрес и секрет зашиты в приложение и лежат на компьютере в зашифрованном виде.
          Посмотреть или скопировать их нельзя — и не нужно.
        </p>

        <div className="mb-6 space-y-2 text-[13px]">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--muted)]">Работающих ключей</span>
            <span className="mono tabular-nums text-[var(--text-2)]">{availableKeys} из {totalKeys}</span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => runChecks()} disabled={checking}>
            <Wifi className="mr-2 size-4" strokeWidth={1.5} />
            Проверить подключение
          </Button>
          {usePool ? (
            <Button onClick={() => toggleProxy(false)} loading={toggling} disabled={toggling}>
              <WifiOff className="mr-2 size-4" strokeWidth={1.5} />
              Вернуть напрямую
            </Button>
          ) : (
            <Button onClick={() => toggleProxy(true)} loading={toggling} disabled={toggling}>
              <Wifi className="mr-2 size-4" strokeWidth={1.5} />
              Включить маршрут
            </Button>
          )}
        </div>
      </Card>

      {/* Checks */}
      <Card>
        <div className="mb-4 flex items-baseline justify-between gap-4">
          <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Проверки</h3>
          {lastCheck && <span className="mono text-xs text-[var(--muted)]">последний запуск {lastCheck}</span>}
        </div>

        {/* One quiet line for whatever has not run yet, instead of two stacked placeholders. */}
        {(!latency || !results) && (
          <p className="mb-4 text-xs text-[var(--muted)]">
            {checking
              ? 'Идёт проверка…'
              : !latency && !results
                ? 'Задержка и проверки ещё не запускались'
                : !latency
                  ? 'Задержка ещё не измерялась'
                  : 'Проверки ещё не запускались'}
          </p>
        )}

        <div className="mb-6">
          <h4 className="engrave mb-2 text-[13px] font-medium text-[var(--text-2)]">Задержка</h4>
          <div className="space-y-2">
            {latency && latency.map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-4 rounded-lg border border-[var(--hairline)] px-3 py-2"
              >
                <span className="inline-flex items-center gap-2 text-[13px]">
                  <span
                    className={cn('led size-2 shrink-0 rounded-full', item.ok ? 'bg-[var(--ok)]' : 'bg-[var(--danger)]')}
                    aria-hidden
                  />
                  {item.name}
                </span>
                <span className="mono text-[13px] tabular-nums text-[var(--text-2)]">{formatMs(item.ms)} мс</span>
              </div>
            ))}
          </div>
        </div>

        <div className="mb-6 flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" className="border border-[var(--hairline)]" onClick={() => runChecks('Подключение')} disabled={checking}>
            <RotateCcw className={cn('mr-2 size-4', checking && 'animate-spin')} strokeWidth={1.5} />
            Подключение
          </Button>
          <Button variant="ghost" size="sm" className="border border-[var(--hairline)]" onClick={() => runChecks('Модели')} disabled={checking}>
            Модели
          </Button>
          <Button variant="ghost" size="sm" className="border border-[var(--hairline)]" onClick={() => runChecks('Напрямую')} disabled={checking}>
            Напрямую
          </Button>
        </div>

        <div className="space-y-2">
          {results && results.map((check) => (
            <div
              key={check.name}
              className="flex items-start gap-3 rounded-lg border border-[var(--hairline)] p-4"
            >
              <span className={cn('led mt-1.5 size-2 shrink-0 rounded-full', statusDot(check.status))} aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <p className="font-medium text-[13px]">{check.name}</p>
                  <span className="text-xs text-[var(--muted)]">{statusWord(check.status)}</span>
                </div>
                <p className="mt-1 text-[13px] text-[var(--text-2)]">{sanitize(check.detail)}</p>
                <p className="mono mt-1 text-xs text-[var(--muted)] tabular-nums">{check.ms} мс</p>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Info */}
      <Card>
        <p className="font-medium text-[13px]">Ничего настраивать не нужно</p>
        <p className="mt-1 text-[13px] text-[var(--muted)]">
          Приложение само выбирает маршрут и незаметно переключает ключи.
          Адрес по-прежнему нигде не показан.
        </p>
      </Card>
    </div>
  );
}
