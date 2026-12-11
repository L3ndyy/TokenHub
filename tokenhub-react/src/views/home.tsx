'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import {
  Play,
  RotateCcw,
  Terminal,
  Settings,
  TrendingUp,
  DollarSign,
  Activity,
  Zap,
  CheckCircle,
  AlertCircle,
  Clock,
  Database,
  Brain,
  Wifi,
  Zap as ZapIcon,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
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

function formatMillions(value: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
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
    { label: 'запросов за неделю', value: new Intl.NumberFormat('ru-RU').format(weekResponses), delta: deltaOf(week.map((d) => d.responses)), icon: Activity, color: 'text-[var(--accent)]' },
    { label: 'токенов за неделю', value: `${formatMillions(weekTokens / 1_000_000)} млн`, delta: '—', icon: Database, color: 'text-[var(--info)]' },
    { label: 'токенов за сегодня', value: `${formatMillions(tokensToday / 1_000_000)} млн`, delta: '—', icon: ZapIcon, color: 'text-[var(--warn)]' },
    { label: 'запросов к пулу', value: new Intl.NumberFormat('ru-RU').format(usage?.poolRequests ?? 0), delta: '—', icon: DollarSign, color: 'text-[var(--ok)]' },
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
    { id: 'setup', label: 'Настроить всё', icon: Zap, variant: 'default' as const, description: 'Применит конфиг и проверит ключи', action: handleSetup },
    { id: 'check', label: 'Проверить всё', icon: Activity, variant: 'outline' as const, description: 'Полная диагностика системы', action: handleCheckAll },
    { id: 'journal', label: 'Журнал событий', icon: Clock, variant: 'outline' as const, description: 'История всех операций', action: handleEvents },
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
        <h1 className="text-2xl font-semibold">Главная</h1>
        <p className="text-[var(--muted)]">Состояние сервисов и быстрый запуск</p>
      </div>

      {error && (
        <Card className="border-[var(--danger)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reloadAll}>
              Повторить
            </Button>
          </div>
        </Card>
      )}

      {/* Hero status card */}
      <Card className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-purple-500/10 to-transparent" />
        <div className="relative flex items-center justify-between gap-4">
          <div className="flex-1">
            <div className="flex items-center gap-3 mb-2">
              <motion.div
                animate={{ scale: [1, 1.1, 1] }}
                transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
                className={clsx('w-3 h-3 rounded-full', running ? 'bg-[var(--ok)]' : 'bg-[var(--danger)]')}
              />
              <h2 className="text-xl font-semibold">{loading ? 'Проверяю…' : running ? 'Всё работает' : 'Остановлено'}</h2>
            </div>
            <p className="text-[var(--text-2)]">
              {loading
                ? 'Загрузка…'
                : `OpenCode ${app?.opencodeRunning ? 'запущен' : 'остановлен'}, подключение ${running ? 'активно' : 'не активно'}, ${availableKeys} из ${totalKeys} ключей доступно`}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Button variant="default" size="lg" onClick={handleOpenOpenCode}>
              <Play className="size-4 mr-2" />
              Открыть OpenCode
            </Button>
          </div>
        </div>
      </Card>

      {/* Quick Actions */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-medium">Быстрые действия</h3>
          <Badge variant="secondary">если не знаете, с чего начать</Badge>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {QUICK_ACTIONS.map((action) => (
            <motion.button
              key={action.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={action.action}
              className={clsx(
                'relative p-4 rounded-xl border transition-all elev',
                'text-left group',
                action.variant === 'default'
                  ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                  : 'bg-[var(--card)] border-[var(--border)] hover:bg-[var(--card-hover)]'
              )}
            >
              <action.icon className="size-5 mb-2" />
              <span className="font-medium block mb-1">{action.label}</span>
              <p className="text-sm text-[var(--muted)]">{action.description}</p>
              <span className="absolute bottom-3 right-3 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--muted)]">
                →
              </span>
            </motion.button>
          ))}
        </div>
      </Card>

      {/* Stats row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {STATS.map((stat, i) => (
          <motion.div
            key={stat.label}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.1, duration: 0.4 }}
            className={clsx('p-4 rounded-xl bg-[var(--card)] border border-[var(--border)] elev')}
          >
            <div className="flex items-center justify-between mb-2">
              <stat.icon className={clsx('size-5', stat.color)} />
              <Badge variant="outline" className="text-xs">{stat.delta || '—'}</Badge>
            </div>
            <p className="text-2xl font-bold tabular-nums">{stat.value}</p>
            <p className="text-xs text-[var(--muted)] mt-1">{stat.label}</p>
          </motion.div>
        ))}
      </div>

      {/* Charts and models */}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px] xl:grid-cols-[1fr_380px] items-start">
        <Card>
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-medium">Динамика токенов за неделю</h3>
            <span className="text-xs text-[var(--muted)]">макс. {formatMillions(maxValue)} млн в день</span>
          </div>
          {chart.length > 0 ? (
            <div className="h-48 flex items-end gap-2">
              {chart.map((d, i) => (
                <motion.div
                  key={d.date}
                  initial={{ height: 0 }}
                  animate={{ height: (d.value / maxValue) * 100 + '%' }}
                  transition={{ delay: i * 0.05, duration: 0.5, ease: [0.23, 1, 0.32, 1] }}
                  className="flex-1 flex flex-col items-center gap-1"
                  style={{ maxHeight: '100%' }}
                >
                  <div
                    className="w-full rounded-t bg-gradient-to-t from-[var(--accent)] to-[var(--accent-hover)]"
                    style={{ height: `${(d.value / maxValue) * 100}%` }}
                  />
                  <span className="text-xs text-[var(--muted)]">{d.day}</span>
                  <span className="text-xs font-medium text-[var(--text)]">{formatMillions(d.value)}М</span>
                </motion.div>
              ))}
            </div>
          ) : (
            <div className="h-48 flex flex-col items-center justify-center text-[var(--muted)]">
              <Database className="size-12 mb-3 opacity-50" />
              <p>{loading ? 'Загрузка…' : 'Пока нет данных о токенах'}</p>
            </div>
          )}
        </Card>

        <Card className="lg:sticky lg:top-20">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-medium">Модели Token Hub</h3>
            <Badge variant="secondary">включены в тариф</Badge>
          </div>
          <div className="space-y-3">
            {FREE_MODELS.map((model) => {
              const selected = selectedModel === model.id;
              return (
                <motion.button
                  key={model.id}
                  whileHover={{ x: 4 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => !selected && selectModel(model.id, model.name)}
                  className={clsx(
                    'w-full p-3 rounded-xl border transition-all text-left',
                    selected
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                      : 'bg-[var(--card)] border-[var(--border)] hover:bg-[var(--card-hover)]'
                  )}
                >
                  <div className="flex items-start gap-3">
                    <div className={clsx(
                      'w-10 h-10 rounded-lg flex items-center justify-center font-bold text-lg flex-shrink-0',
                      selected
                        ? 'bg-[var(--accent)] text-white'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-2)]'
                    )}>
                      D
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium">{model.name}</p>
                        {selected && <Badge variant="default" className="text-[10px] px-1.5 py-0">выбрана</Badge>}
                      </div>
                      <p className="text-sm text-[var(--muted)] mt-0.5">{model.desc}</p>
                    </div>
                    {!selected && (
                      <span className="mt-1 shrink-0 text-xs font-medium text-[var(--accent)] px-2.5 py-1.5 rounded-md bg-[var(--accent-soft)]">Выбрать</span>
                    )}
                  </div>
                </motion.button>
              );
            })}
          </div>
          <p className="text-xs text-[var(--muted)] mt-4 text-center">
            Ключ доступа и срок подписки — в разделе{' '}
            <button type="button" onClick={() => onNavigate?.('profile')} className="text-[var(--accent)] underline">
              Профиль
            </button>
            .
          </p>
        </Card>
      </div>
    </div>
  );
}
