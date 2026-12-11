'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Wifi, WifiOff, CheckCircle, XCircle, AlertTriangle, RotateCcw, Shield, ExternalLink } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { checkProxy, startProxy, stopProxy, updateSettings, type CheckResult, type SettingsView } from '@/lib/api';
import { useProxyStatus, useSettings } from '@/lib/hooks';

/** Nothing local ever reaches the screen — no address, no port. */
function sanitize(value: string): string {
  return value
    .replace(/127\.0\.0\.1:\d+/g, 'локальный адрес')
    .replace(/127\.0\.0\.1/g, 'локальный адрес')
    .replace(/localhost:\d+/g, 'локальный адрес');
}

function statusVariant(status: string): 'success' | 'warning' | 'danger' {
  if (status === 'ok') return 'success';
  if (status === 'warn') return 'warning';
  return 'danger';
}

export function NetworkView() {
  const [checking, setChecking] = useState(false);
  const [results, setResults] = useState<CheckResult[] | null>(null);
  const [lastCheck, setLastCheck] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const { addToast } = useToast();

  const proxyState = useProxyStatus();
  const settingsState = useSettings();

  useEffect(() => {
    if (settingsState.data) setSettings(settingsState.data);
  }, [settingsState.data]);

  const proxy = proxyState.data;
  const running = proxy?.running ?? false;
  const usePool = settings?.usePool ?? proxy?.usePool ?? false;
  const totalKeys = proxy?.keys.length ?? 0;
  const availableKeys = proxy?.keys.filter((k) => k.available).length ?? 0;

  const runChecks = async (focus?: string) => {
    setChecking(true);
    addToast({ title: 'Запускаю проверки...', type: 'info' });
    try {
      const next = await checkProxy();
      setResults(next);
      setLastCheck(new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }));
      const failed = next.filter((r) => r.status === 'error').length;
      if (focus) {
        const found = next.find((r) => r.name === focus);
        if (found) addToast({ title: `${found.name}: ${sanitize(found.detail)}`, type: found.status === 'error' ? 'error' : found.status === 'warn' ? 'warning' : 'success' });
      } else {
        addToast({
          title: failed ? 'Есть проблемы' : 'Проверки завершены',
          description: failed ? `Не прошли: ${failed}` : undefined,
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
    try {
      if (enable) {
        await startProxy();
        const next = await updateSettings({ UsePool: true });
        setSettings(next);
        addToast({ title: 'Защищённый маршрут включён', type: 'success' });
      } else {
        await stopProxy();
        const next = await updateSettings({ UsePool: false });
        setSettings(next);
        addToast({ title: 'Прямое подключение', type: 'success' });
      }
      proxyState.reload();
    } catch (err) {
      addToast({ title: 'Не удалось изменить маршрут', description: (err as Error).message, type: 'error' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Подключение</h1>
          <p className="text-[var(--muted)]">Маршрут запросов</p>
        </div>
        <Badge variant={running ? 'success' : 'warning'}>{running ? 'включено' : 'выключено'}</Badge>
      </div>

      {/* Connection status */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-medium">{usePool ? 'Защищённый маршрут' : 'Прямое подключение'}</h3>
            <p className="text-sm text-[var(--muted)]">
              {usePool ? 'выбирается автоматически' : 'запросы идут напрямую'}
            </p>
          </div>
          <Badge variant={usePool ? 'success' : 'warning'}>{usePool ? 'работает' : 'напрямую'}</Badge>
        </div>

        <p className="text-sm text-[var(--text-2)] mb-4">
          Адрес и секрет зашиты в приложение и лежат на компьютере в зашифрованном виде.
          Посмотреть или скопировать их нельзя — и не нужно.
        </p>

        <p className="text-sm text-[var(--text-2)] mb-4">
          Ключи: {availableKeys} из {totalKeys} доступны.
        </p>

        <div className="flex flex-wrap gap-3">
          <Button onClick={() => runChecks()} disabled={checking}>
            <Wifi className={clsx('size-4 mr-2', checking && 'animate-pulse')} />
            Проверить подключение
          </Button>
          {usePool ? (
            <Button variant="outline" onClick={() => toggleProxy(false)}>
              <WifiOff className="size-4 mr-2" />
              Вернуть напрямую
            </Button>
          ) : (
            <Button variant="outline" onClick={() => toggleProxy(true)}>
              <Wifi className="size-4 mr-2" />
              Включить маршрут
            </Button>
          )}
        </div>
      </Card>

      {/* Checks */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-medium">Проверки</h3>
          {lastCheck && (
            <span className="text-sm text-[var(--muted)]">последний запуск {lastCheck}</span>
          )}
        </div>

        <div className="flex flex-wrap gap-3 mb-4">
          <Button onClick={() => runChecks('Подключение')} disabled={checking}>
            <RotateCcw className={clsx('size-4 mr-2', checking && 'animate-spin')} />
            {checking ? 'Проверяю...' : 'Подключение'}
          </Button>
          <Button variant="outline" onClick={() => runChecks('Модели')} disabled={checking}>
            Модели
          </Button>
          <Button variant="ghost" onClick={() => runChecks('Напрямую')} disabled={checking}>
            Напрямую
          </Button>
        </div>

        <div className="space-y-3">
          {results && results.map((check, i) => (
            <motion.div
              key={check.name}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.1 }}
              className={cn(
                'flex items-center gap-4 p-4 rounded-lg border transition-colors',
                check.status === 'ok'
                  ? 'bg-[var(--ok-bg)] border-[var(--ok-bd)]'
                  : check.status === 'warn'
                  ? 'bg-[var(--warn-bg)] border-[var(--warn-bd)]'
                  : 'bg-[var(--danger-bg)] border-[var(--danger-bd)]'
              )}
            >
              {check.status === 'ok' && <CheckCircle className="size-5 flex-shrink-0 text-[var(--ok)]" />}
              {check.status === 'warn' && <AlertTriangle className="size-5 flex-shrink-0 text-[var(--warn)]" />}
              {check.status === 'error' && <XCircle className="size-5 flex-shrink-0 text-[var(--danger)]" />}

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-medium">{check.name}</p>
                  <Badge variant={statusVariant(check.status)}>
                    {check.status === 'ok' ? '✓' : check.status === 'warn' ? '⚠' : '✕'}
                  </Badge>
                </div>
                <p className="text-sm text-[var(--text-2)] mt-1">{sanitize(check.detail)}</p>
                <p className="text-xs text-[var(--muted)] mt-0.5">{check.ms} мс</p>
              </div>
            </motion.div>
          ))}

          {!results && (
            <div className="p-8 text-center text-[var(--muted)]">
              <Shield className="size-12 mx-auto mb-4 opacity-50" />
              <p>{checking ? 'Идёт проверка…' : 'Проверки ещё не запускались'}</p>
            </div>
          )}
        </div>
      </Card>

      {/* Info */}
      <Card className="border-[var(--accent)] bg-[var(--accent-soft)]">
        <div className="flex items-start gap-3">
          <Shield className="size-5 text-[var(--accent)] mt-0.5" />
          <div>
            <p className="font-medium">Ничего настраивать не нужно</p>
            <p className="text-sm text-[var(--muted)] mt-1">
              Приложение само выбирает маршрут и незаметно переключает ключи.
              Адрес по-прежнему нигде не показан.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
