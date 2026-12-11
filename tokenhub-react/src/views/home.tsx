'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { Play, Zap, Activity, Clock } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toaster';
import {
  applyOpenCodeConfig,
  checkAllKeys,
  checkProxy,
  getEvents,
  getUsage,
  openOpenCode,
  updateSettings,
  type SettingsView,
} from '@/lib/api';
import { useAppInfo, useLoader, useProxyStatus, useSettings } from '@/lib/hooks';

const FREE_MODELS = [
  { id: 'deepseek-v4.1-flash:free', name: 'DeepSeek V4.1 Flash', desc: 'Быстрая и дешёвая — хороша для кода и повседневных задач' },
  { id: 'deepseek-v4-flash:free', name: 'DeepSeek V4 Flash', desc: 'Полная модель для сложных задач и длинного кода' },
];

/** One number format everywhere: space-separated thousands, at most one decimal. */
function formatMillions(value: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value);
}

function shortDay(date: string): string {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return date;
  const label = new Intl.DateTimeFormat('ru-RU', { weekday: 'short' }).format(parsed).replace('.', '');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function deltaOf(values: number[]): string {
  if (values.length < 2) return '—';
  const previous = values[values.length - 2];
  const last = values[values.length - 1];
  if (!previous) return '—';
  const percent = Math.round(((last - previous) / previous) * 100);
  return `${percent >= 0 ? '+' : ''}${percent}% к вчера`;
}

export function HomeView({ onNavigate }: { onNavigate?: (id: string) => void } = {}) {
  const { addToast } = useToast();
  const proxyState = useProxyStatus();
  const info = useAppInfo();
  const usageState = useLoader({ key: 'usage', loader: getUsage, ttl: 5000 });
  const settingsState = useSettings();

  const [settings, setSettings] = useState<SettingsView | null>(null);
  useEffect(() => {
    if (settingsState.data) setSettings(settingsState.data);
  }, [settingsState.data]);

  const proxy = proxyState.data;
  const usage = usageState.data;
  const app = info.data;

  const error = proxyState.error || usageState.error || info.error;
  const loading = proxyState.loading || usageState.loading || info.loading;

  const reloadAll = () => {
    proxyState.reload();
    usageState.reload();
    info.reload();
  };

  const running = proxy?.running ?? false;
  const totalKeys = usage?.keys ?? proxy?.keys.length ?? 0;
  const availableKeys = usage?.availableKeys ?? proxy?.keys.filter((k) => k.available).length ?? 0;
  const enabledKeys = usage?.enabledKeys ?? proxy?.keys.filter((k) => k.enabled).length ?? 0;

  const week = usage?.week ?? [];
  const chart = week.map((day) => ({
    day: shortDay(day.date),
    date: day.date,
    value: (day.promptTokens + day.completionTokens) / 1_000_000,
  }));
  const maxValue = Math.max(1, ...chart.map((d) => d.value));
  const weekResponses = week.reduce((sum, day) => sum + day.responses, 0);
  const weekTokens = week.reduce((sum, day) => sum + day.promptTokens + day.completionTokens, 0);
  const tokensToday = (usage?.promptTokensToday ?? 0) + (usage?.completionTokensToday ?? 0);

  const STATS = [
    { label: 'Запросов за неделю', value: new Intl.NumberFormat('ru-RU').format(weekResponses), delta: deltaOf(week.map((d) => d.responses)) },
    { label: 'Токенов за неделю', value: `${formatMillions(weekTokens / 1_000_000)} млн`, delta: '—' },
    { label: 'Токенов сегодня', value: `${formatMillions(tokensToday / 1_000_000)} млн`, delta: '—' },
    { label: 'Запросов к пулу', value: new Intl.NumberFormat('ru-RU').format(usage?.poolRequests ?? 0), delta: '—' },
  ];

  const selectedModel = (settings?.defaultModel ?? '').replace(/^tokenharbor\//, '');

  const handleOpenOpenCode = async () => {
    try {
      await openOpenCode();
      addToast({ title: 'OpenCode запущен', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось открыть OpenCode', description: (err as Error).message, type: 'error' });
    }
  };

  const handleSetup = async () => {
    try {
      await applyOpenCodeConfig();
      const results = await checkAllKeys();
      const ok = results.filter((r) => r.status === 'ok').length;
      addToast({ title: 'Настройка завершена', description: `Работают ${ok} из ${results.length} ключей`, type: 'success' });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Настройка не удалась', description: (err as Error).message, type: 'error' });
    }
  };

  const handleCheckAll = async () => {
    try {
      const results = await checkProxy();
      const failed = results.filter((r) => r.status === 'error').length;
      addToast({
        title: failed ? 'Есть проблемы' : 'Всё в порядке',
        description: failed ? `Не прошли: ${failed}` : 'Все проверки пройдены',
        type: failed ? 'warning' : 'success',
      });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Проверка не удалась', description: (err as Error).message, type: 'error' });
    }
  };

  const handleEvents = async () => {
    try {
      const events = await getEvents();
      if (events.length === 0) {
        addToast({ title: 'Журнал событий пуст', type: 'info' });
        return;
      }
      events.slice(0, 3).forEach((event) => addToast({ title: event.text, type: 'info' }));
    } catch (err) {
      addToast({ title: 'Не удалось получить события', description: (err as Error).message, type: 'error' });
    }
  };

  const QUICK_ACTIONS = [
    { id: 'setup', label: 'Настроить всё', icon: Zap, description: 'Применит конфиг и проверит ключи', action: handleSetup },
    { id: 'check', label: 'Проверить всё', icon: Activity, description: 'Полная диагностика системы', action: handleCheckAll },
    { id: 'journal', label: 'Журнал событий', icon: Clock, description: 'История всех операций', action: handleEvents },
  ];

  const selectModel = async (id: string, name: string) => {
    try {
      const next = await updateSettings({ DefaultModel: `tokenharbor/${id}` });
      setSettings(next);
      await applyOpenCodeConfig();
      addToast({ title: `Модель: ${name}`, type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось сменить модель', description: (err as Error).message, type: 'error' });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[22px] font-semibold engrave">Главная</h1>
        <p className="text-[13px] text-[var(--muted)]">Состояние сервисов и быстрый запуск</p>
      </div>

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

      {/* Hero status card */}
      <Card>
        <div className="flex items-center justify-between gap-6">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2">
              <motion.span
                animate={running ? { opacity: [1, 0.5, 1] } : { opacity: 1 }}
                transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                className={cn('led size-2 rounded-full', running ? 'bg-[var(--ok)]' : 'bg-[var(--danger)]')}
                aria-hidden
              />
              <h2 className="text-base font-medium">{loading ? 'Проверяю…' : running ? 'Всё работает' : 'Остановлено'}</h2>
            </div>
            <p className="text-[13px] text-[var(--text-2)]">
              {loading
                ? 'Загрузка…'
                : `OpenCode ${app?.opencodeRunning ? 'запущен' : 'остановлен'}, подключение ${running ? 'активно' : 'не активно'}, ${availableKeys} из ${totalKeys} ключей доступно`}
            </p>
          </div>
          <Button variant="default" onClick={handleOpenOpenCode} className="shrink-0">
            <Play className="mr-2 size-4" strokeWidth={1.5} />
            Открыть OpenCode
          </Button>
        </div>
      </Card>

      {/* Quick Actions */}
      <Card>
        <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Быстрые действия</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          {QUICK_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              onClick={action.action}
              className={cn(
                'flex flex-col items-start gap-2 rounded-lg p-4 text-left',
                'border border-[var(--hairline)] bg-[var(--card)]',
                'transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)] active:translate-y-px'
              )}
            >
              <action.icon className="size-[18px] text-[var(--text-2)]" strokeWidth={1.5} />
              <span className="font-medium">{action.label}</span>
              <p className="text-[13px] text-[var(--muted)]">{action.description}</p>
            </button>
          ))}
        </div>
      </Card>

      {/* Stats row */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {STATS.map((stat) => (
          <div key={stat.label} className="rounded-xl border border-[var(--hairline)] bg-[var(--card)] p-4">
            <p className="text-xs text-[var(--muted)]">{stat.label}</p>
            <p className="mono mt-1 text-xl font-medium tabular-nums">{stat.value}</p>
            <p className="mono mt-1 text-xs text-[var(--muted)] tabular-nums">{stat.delta}</p>
          </div>
        ))}
      </div>

      {/* Charts and models */}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <div className="mb-6 flex items-baseline justify-between gap-4">
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Динамика токенов за неделю</h3>
            <span className="mono text-xs text-[var(--muted)]">макс. {formatMillions(maxValue)} млн в день</span>
          </div>
          {chart.length > 0 ? (
            <div className="relative h-48">
              <div className="absolute inset-0 flex flex-col justify-between" aria-hidden>
                {[0, 1, 2, 3].map((line) => (
                  <span key={line} className="block h-px w-full bg-[var(--hairline)]" />
                ))}
              </div>
              <div className="relative flex h-full items-end gap-3">
                {chart.map((d, i) => {
                  const latest = i === chart.length - 1;
                  return (
                    <div key={d.date} className="flex h-full flex-1 flex-col items-center gap-2">
                      <span className="mono text-xs text-[var(--muted)] tabular-nums">{formatMillions(d.value)}</span>
                      <div className="flex w-full flex-1 items-end">
                        <div
                          className={cn(
                            'w-full rounded-t',
                            latest ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]',
                            'transition-opacity duration-[120ms] ease-out hover:opacity-80'
                          )}
                          style={{ height: `${(d.value / maxValue) * 100}%` }}
                        />
                      </div>
                      <span className="mono text-xs text-[var(--muted)]">{d.day}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="flex h-48 items-center justify-center">
              <p className="text-[13px] text-[var(--muted)]">{loading ? 'Загрузка…' : 'Пока нет данных о токенах'}</p>
            </div>
          )}
        </Card>

        <Card className="lg:sticky lg:top-20">
          <div className="mb-4 flex items-baseline justify-between gap-4">
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Модели Token Hub</h3>
            <span className="mono text-xs text-[var(--muted)]">включены в тариф</span>
          </div>
          <div className="space-y-2">
            {FREE_MODELS.map((model) => {
              const selected = selectedModel === model.id;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => !selected && selectModel(model.id, model.name)}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-lg border p-3 text-left',
                    'transition-colors duration-[120ms] ease-out active:translate-y-px',
                    selected
                      ? 'row-active border-[var(--border-strong)]'
                      : 'border-[var(--hairline)] bg-[var(--card)] hover:bg-[var(--card-hover)]'
                  )}
                >
                  <span
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-md text-xs font-medium',
                      selected ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-subtle)] text-[var(--text-2)]'
                    )}
                  >
                    D
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="font-medium">{model.name}</span>
                      {selected && <span className="led size-1.5 rounded-full bg-[var(--accent)]" aria-hidden />}
                    </span>
                    <span className="mt-0.5 block text-[13px] text-[var(--muted)]">{model.desc}</span>
                  </span>
                  {!selected && <span className="shrink-0 text-xs text-[var(--muted)]">Выбрать</span>}
                </button>
              );
            })}
          </div>
          <p className="mt-4 text-xs text-[var(--muted)]">
            Ключ доступа и срок подписки — в разделе{' '}
            <button
              type="button"
              onClick={() => onNavigate?.('profile')}
              className="text-[var(--text-2)] underline hover:text-[var(--text)]"
            >
              Профиль
            </button>
          </p>
        </Card>
      </div>
    </div>
  );
}
