'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { Activity, Play, Zap } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { CloudMark } from '@/components/ui/cloud-mark';
import { useToast } from '@/components/ui/toaster';
import {
  applyOpenCodeConfig,
  checkAllKeys,
  checkProxy,
  openOpenCode,
  isTauri,
  legacyStatus,
  removeLegacy,
  startProxy,
  stopProxy,
  updateSettings,
  type LegacyStatus,
} from '@/lib/api';
import { refreshAll, refreshProxyStatus, useAppInfo, useProxyStatus } from '@/lib/hooks';
import { failedChecks } from '@/lib/checks';

type ConnectPhase = 'idle' | 'setup' | 'route' | 'check' | 'stopping' | 'success' | 'error';

interface KeyCheckProgress {
  done: number;
  total: number;
}

export function HomeView(_props: { onNavigate?: (id: string) => void }) {
  const { addToast } = useToast();
  const proxyState = useProxyStatus();
  const info = useAppInfo();
  const [legacy, setLegacy] = useState<LegacyStatus | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [phase, setPhase] = useState<ConnectPhase>('idle');
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connectDetail, setConnectDetail] = useState<string | null>(null);
  const [keyProgress, setKeyProgress] = useState<KeyCheckProgress | null>(null);

  // The 1.13.x build may still be installed; check once per mount, quietly.
  useEffect(() => {
    if (!isTauri()) return;
    legacyStatus()
      .then(setLegacy)
      .catch(() => setLegacy(null));
  }, []);

  // Parallel key check reports progress through a Tauri event while the setup phase runs.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<KeyCheckProgress>('key-check-progress', (event) =>
          setKeyProgress({ done: event.payload.done, total: event.payload.total })
        )
      )
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, []);

  const proxy = proxyState.data;
  const error = proxyState.error || info.error;
  const loading = proxyState.loading || info.loading;

  const reloadAll = () => {
    proxyState.reload();
    info.reload();
    refreshAll();
  };

  const running = proxy?.running ?? false;
  const busy = phase === 'setup' || phase === 'route' || phase === 'check' || phase === 'stopping';
  const active = phase === 'success' || (phase === 'idle' && running && !!proxy?.usePool);
  const totalKeys = proxy?.keys.length ?? 0;
  const availableKeys = proxy?.keys.filter((k) => k.available).length ?? 0;

  const handleSetup = async () => {
    try {
      await applyOpenCodeConfig();
      setKeyProgress({ done: 0, total: totalKeys });
      const results = await checkAllKeys();
      const ok = results.filter((r) => r.status === 'ok').length;
      const failed = results.filter((r) => r.status === 'error');
      const unchecked = results.filter((r) => r.status === 'warn');
      const description = failed.length
        ? `Работают ${ok} из ${results.length} · проблемы: ${failed.map((r) => r.name).join(', ')}`
        : unchecked.length
          ? `Работают ${ok} из ${results.length} · не проверено: ${unchecked.length}`
          : `Работают ${ok} из ${results.length} ключей`;
      addToast({
        title: failed.length || unchecked.length ? 'Настройка завершена с замечаниями' : 'Настройка завершена',
        description,
        type: failed.length || unchecked.length ? 'warning' : 'success',
      });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Настройка не удалась', description: (err as Error).message, type: 'error' });
    } finally {
      setKeyProgress(null);
    }
  };

  const handleCheckAll = async () => {
    try {
      const results = await checkProxy();
      const failed = results.filter((r) => r.status === 'error').length;
      addToast({
        title: failed ? 'Есть проблемы' : 'Всё в порядке',
        description: failed ? failedChecks(results) : 'Все проверки пройдены',
        type: failed ? 'warning' : 'success',
      });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Проверка не удалась', description: (err as Error).message, type: 'error' });
    }
  };

  const handleOpenCode = async () => {
    try {
      await openOpenCode();
      addToast({ title: 'OpenCode запущен', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось открыть OpenCode', description: (err as Error).message, type: 'error' });
    }
  };

  /**
   * The one button: click while off runs «Настроить всё» → «Включить маршрут» → проверка прокси;
   * click while on turns the route off again. Any failure stops the chain in a clear error state.
   */
  const handleToggle = async () => {
    if (busy) return;
    setConnectError(null);
    setConnectDetail(null);

    if (active) {
      try {
        setPhase('stopping');
        await stopProxy();
        await updateSettings({ UsePool: false });
        await refreshProxyStatus().catch(() => undefined);
        setPhase('idle');
        addToast({ title: 'Подключение выключено', description: 'Запросы идут напрямую', type: 'success' });
        reloadAll();
      } catch (err) {
        const message = (err as Error).message || 'Неизвестная ошибка';
        setConnectError('Не удалось выключить подключение.');
        setConnectDetail(message);
        setPhase('error');
        addToast({ title: 'Не удалось выключить', description: message, type: 'error' });
        reloadAll();
      }
      return;
    }

    let stage: 'setup' | 'route' | 'check' = 'setup';
    try {
      setPhase('setup');
      await applyOpenCodeConfig();
      await checkAllKeys();

      stage = 'route';
      setPhase('route');
      await startProxy();
      await updateSettings({ UsePool: true });

      stage = 'check';
      setPhase('check');
      const results = await checkProxy();
      const failed = results.filter((r) => r.status === 'error');
      if (failed.length > 0) {
        const detail = failedChecks(results);
        setConnectError('Нет подключения к прокси. Проверьте интернет и подключение — затем нажмите кнопку ещё раз.');
        setConnectDetail(detail);
        setPhase('error');
        addToast({ title: 'Нет подключения к прокси', description: detail, type: 'error' });
        reloadAll();
        return;
      }

      setPhase('success');
      addToast({ title: 'Всё готово', description: 'Маршрут включён, прокси отвечает', type: 'success' });
      reloadAll();
    } catch (err) {
      const message = (err as Error).message || 'Неизвестная ошибка';
      setConnectError(
        stage === 'setup'
          ? 'Не удалось применить настройки.'
          : stage === 'route'
            ? 'Не удалось включить маршрут. Проверьте подключение и интернет.'
            : 'Не удалось проверить прокси. Проверьте подключение и интернет.'
      );
      setConnectDetail(message);
      setPhase('error');
      addToast({ title: 'Не удалось подключиться', description: message, type: 'error' });
      reloadAll();
    }
  };

  const handleRemoveLegacy = async () => {
    setCleaning(true);
    try {
      const heldPort = legacy?.service ?? false;
      const next = await removeLegacy();
      setLegacy(next);
      const left = next.present || next.service;
      // The old service owns 8477, so the proxy had to sit on another port; give it back and
      // rewrite the route, otherwise OpenCode keeps the port that is gone.
      if (!left && heldPort) {
        await stopProxy().catch(() => undefined);
        await startProxy().catch(() => undefined);
        await applyOpenCodeConfig().catch(() => undefined);
      }
      addToast({
        title: left ? 'Старая версия удалена не полностью' : 'Старая версия удалена',
        description: left
          ? 'Часть файлов занята: закройте TokenHub 1.13.8 и нажмите ещё раз'
          : 'Ключи, настройки и память остались на месте',
        type: left ? 'warning' : 'success',
      });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Не удалось убрать старую версию', description: (err as Error).message, type: 'error' });
    } finally {
      setCleaning(false);
    }
  };

  const status = (() => {
    if (loading && !proxy) return { title: 'Проверяю…', desc: 'Загружаю состояние подключения' };
    if (phase === 'setup')
      return {
        title: 'Настраиваю…',
        desc: keyProgress
          ? `Применяю конфиг и проверяю лимиты: ${keyProgress.done} из ${keyProgress.total}`
          : 'Применяю конфиг и проверяю ключи',
      };
    if (phase === 'route') return { title: 'Включаю маршрут…', desc: 'Запускаю защищённое подключение' };
    if (phase === 'check') return { title: 'Проверяю прокси…', desc: 'Смотрю, отвечает ли подключение' };
    if (phase === 'stopping') return { title: 'Отключаю…', desc: 'Останавливаю маршрут' };
    if (phase === 'error') return { title: 'Не подключено', desc: connectError ?? 'Проверьте подключение и попробуйте ещё раз' };
    if (active) return { title: 'Работает', desc: 'Всё готово — можно пользоваться' };
    return { title: 'Не подключено', desc: 'Нажмите, чтобы всё настроить и включить' };
  })();

  const QUICK_ACTIONS = [
    { id: 'setup', label: 'Настроить', icon: Zap, description: 'Применит конфиг и проверит ключи', action: handleSetup },
    { id: 'check', label: 'Проверить', icon: Activity, description: 'Полная диагностика системы', action: handleCheckAll },
    { id: 'opencode', label: 'OpenCode', icon: Play, description: 'Запустить OpenCode', action: handleOpenCode },
  ];

  return (
    <div className="flex min-h-[calc(100vh-6.5rem)] flex-col gap-4">
      {error && (
        <Card className="border-[var(--danger-bd)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[13px] text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reloadAll}>
              Повторить
            </Button>
          </div>
        </Card>
      )}

      {legacy && (legacy.present || legacy.service) && (
        <Card>
          <div className="flex items-start justify-between gap-6">
            <div className="min-w-0">
              <h3 className="text-[13px] font-medium">Осталась старая версия 1.13.8</h3>
              <p className="mt-1 text-[13px] text-[var(--text-2)]">
                {legacy.service
                  ? 'Её служба присутствует — OpenCode ходит в неё, а не в эту сборку.'
                  : 'Она больше не нужна: файлы и ярлыки можно убрать.'}{' '}
                Ключи, настройки и память останутся на месте.
              </p>
              <Tooltip label={legacy.path} side="top">
                <p className="mono mt-1 max-w-full truncate text-xs text-[var(--muted)]">
                  {legacy.path}
                </p>
              </Tooltip>
            </div>
            <Button
              variant="outline"
              className="shrink-0"
              loading={cleaning}
              disabled={cleaning}
              onClick={handleRemoveLegacy}
            >
              Убрать старую версию
            </Button>
          </div>
        </Card>
      )}

      {/* The one big cloud button, no card behind it */}
      <div className="flex flex-1 flex-col items-center justify-center">
        <div className="relative flex size-[300px] items-center justify-center">
          <span
            aria-hidden
            className={cn('cloud-halo absolute inset-[8px] rounded-full', active && 'is-on')}
          />
          {active && (
            <>
              <span aria-hidden className="cloud-pulse absolute inset-[24px] rounded-full" />
              <span aria-hidden className="cloud-pulse absolute inset-[24px] rounded-full" />
            </>
          )}
          {busy && <span aria-hidden className="cloud-busy-ring absolute inset-[30px] rounded-full" />}

          <button
            type="button"
            onClick={handleToggle}
            disabled={busy}
            aria-label={active ? 'Выключить подключение' : 'Подключиться'}
            aria-busy={busy}
            className={cn(
              'cloud-button relative z-10 flex size-[204px] items-center justify-center rounded-full',
              'border transition-[border-color,box-shadow,transform] duration-200 ease-out',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-4 focus-visible:ring-offset-[var(--bg)]',
              'disabled:cursor-default',
              active && 'is-on',
              phase === 'error' && 'is-error',
              !busy && 'active:scale-[0.97]'
            )}
          >
            <CloudMark
              className={cn(
                'h-[126px] w-auto text-[var(--text-2)] transition-colors duration-300',
                active && 'cloud-mark-on text-[var(--ok)]',
                phase === 'error' && 'cloud-mark-error text-[var(--danger)]',
                busy && 'cloud-mark-busy text-[var(--accent)]',
                !active && !busy && phase !== 'error' && 'cloud-mark-idle'
              )}
            />
          </button>
        </div>

        <motion.div
          key={status.title}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
          className="mt-7 text-center"
        >
          <p
            className={cn(
              'text-[20px] font-semibold',
              active && 'text-[var(--ok)]',
              phase === 'error' && 'text-[var(--danger)]'
            )}
          >
            {status.title}
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-[13px] text-[var(--muted)]">{status.desc}</p>
          {phase === 'error' && connectDetail && (
            <p className="mono mx-auto mt-2 max-w-md break-words text-[11px] text-[var(--muted)]">{connectDetail}</p>
          )}
          {!loading && proxy && (
            <p className="mono mt-1.5 text-[11px] text-[var(--muted)] tabular-nums">
              {availableKeys} из {totalKeys} ключей доступно
            </p>
          )}
        </motion.div>
      </div>

      {/* Quick actions pinned to the bottom of the window */}
      <div className="mx-auto w-full max-w-md pb-1">
        <div className="grid grid-cols-3 gap-2">
          {QUICK_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              onClick={action.action}
              title={action.description}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium',
                'border border-[var(--hairline)] bg-[var(--bg-subtle)] text-[var(--text-2)]',
                'transition-colors duration-150 ease-out hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
                'active:translate-y-px'
              )}
            >
              <action.icon className="size-3.5 shrink-0" strokeWidth={1.5} />
              <span className="truncate">{action.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
