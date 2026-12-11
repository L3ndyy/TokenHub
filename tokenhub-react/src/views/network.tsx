'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Wifi, WifiOff, CheckCircle, XCircle, AlertTriangle, RotateCcw, Shield, ExternalLink } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';

const CHECK_RESULTS = [
  { name: 'Подключение', status: 'success', detail: '38 мс', description: 'Релей отвечает нормально' },
  { name: 'Модели', status: 'success', detail: 'DeepSeek V4.1 Flash, DeepSeek V4', description: 'Список получен успешно' },
  { name: 'Напрямую', status: 'error', detail: 'недоступно', description: 'Ожидаемо — workers.dev заблокирован в РФ' },
];

export function NetworkView() {
  const [checking, setChecking] = useState(false);
  const [lastCheck, setLastCheck] = useState<string | null>('14:31');
  const { addToast } = useToast();

  const runChecks = async () => {
    setChecking(true);
    addToast({ title: 'Запускаю проверки...', type: 'info' });
    await new Promise(r => setTimeout(r, 2000));
    setChecking(false);
    setLastCheck(new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }));
    addToast({ title: 'Проверки завершены', type: 'success' });
  };

  const toggleProxy = (enable: boolean) => {
    addToast({
      title: enable ? 'Включаю защищённый маршрут...' : 'Возвращаю прямое подключение...',
      type: 'info',
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Подключение</h1>
          <p className="text-[var(--muted)]">Маршрут запросов</p>
        </div>
        <Badge variant="success">включено</Badge>
      </div>

      {/* Connection status */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-medium">Защищённый маршрут</h3>
            <p className="text-sm text-[var(--muted)]">выбирается автоматически</p>
          </div>
          <Badge variant="success">работает</Badge>
        </div>

        <p className="text-sm text-[var(--text-2)] mb-4">
          Адрес и секрет зашиты в приложение и лежат на компьютере в зашифрованном виде.
          Посмотреть или скопировать их нельзя — и не нужно.
        </p>

        <div className="flex flex-wrap gap-3">
          <Button onClick={() => toggleProxy(true)}>
            <Wifi className="size-4 mr-2" />
            Проверить подключение
          </Button>
          <Button variant="outline" onClick={() => toggleProxy(false)}>
            <WifiOff className="size-4 mr-2" />
            Вернуть напрямую
          </Button>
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
          <Button onClick={runChecks} disabled={checking}>
            <RotateCcw className={clsx('size-4 mr-2', checking && 'animate-spin')} />
            {checking ? 'Проверяю...' : 'Подключение'}
          </Button>
          <Button variant="outline" onClick={() => addToast({ title: 'Проверяю модели...', type: 'info' })} disabled={checking}>
            Модели
          </Button>
          <Button variant="ghost" onClick={() => addToast({ title: 'Проверяю прямое подключение...', type: 'info' })} disabled={checking}>
            Напрямую
          </Button>
        </div>

        <div className="space-y-3">
          {CHECK_RESULTS.map((check, i) => (
            <motion.div
              key={check.name}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.1 }}
              className={cn(
                'flex items-center gap-4 p-4 rounded-lg border transition-colors',
                check.status === 'success'
                  ? 'bg-[var(--ok-bg)] border-[var(--ok-bd)]'
                  : check.status === 'warning'
                  ? 'bg-[var(--warn-bg)] border-[var(--warn-bd)]'
                  : 'bg-[var(--danger-bg)] border-[var(--danger-bd)]'
              )}
            >
              {check.status === 'success' && <CheckCircle className="size-5 flex-shrink-0 text-[var(--ok)]" />}
              {check.status === 'warning' && <AlertTriangle className="size-5 flex-shrink-0 text-[var(--warn)]" />}
              {check.status === 'error' && <XCircle className="size-5 flex-shrink-0 text-[var(--danger)]" />}

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-medium">{check.name}</p>
                  <Badge variant={check.status === 'success' ? 'success' : check.status === 'warning' ? 'warning' : 'danger'}>
                    {check.status === 'success' ? '✓' : check.status === 'warning' ? '⚠' : '✕'}
                  </Badge>
                </div>
                <p className="text-sm text-[var(--text-2)] mt-1">{check.detail}</p>
                <p className="text-xs text-[var(--muted)] mt-0.5">{check.description}</p>
              </div>
            </motion.div>
          ))}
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