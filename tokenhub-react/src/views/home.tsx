'use client';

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

const QUICK_ACTIONS = [
  { id: 'setup', label: 'Настроить всё', icon: Zap, variant: 'default' as const, description: 'Проверит ключи, подключение и OpenCode' },
  { id: 'check', label: 'Проверить всё', icon: Activity, variant: 'outline' as const, description: 'Полная диагностика системы' },
  { id: 'journal', label: 'Журнал событий', icon: Clock, variant: 'outline' as const, description: 'История всех операций' },
];

const MODELS = [
  { id: 'deepseek-v4.1-flash:free', name: 'DeepSeek V4.1 Flash', desc: 'Быстрая и дешёвая — хороша для кода и повседневных задач', selected: true },
  { id: 'deepseek-v4-flash:free', name: 'DeepSeek V4 Flash', desc: 'Полная модель для сложных задач и длинного кода', selected: false },
];

const STATS = [
  { label: 'сэкономлено за неделю', value: '17 248 ₽', delta: '+662% к прошлой неделе', icon: DollarSign, color: 'text-[var(--ok)]' },
  { label: 'запросов за неделю', value: '3 247', delta: null, icon: Activity, color: 'text-[var(--accent)]' },
  { label: 'токенов за неделю', value: '632,48 млн', delta: null, icon: Database, color: 'text-[var(--info)]' },
  { label: 'переключений ключей', value: '50', delta: null, icon: ZapIcon, color: 'text-[var(--warn)]' },
];

const CHART_DATA = [
  { day: 'Пн', value: 14 },
  { day: 'Вт', value: 30 },
  { day: 'Ср', value: 118 },
  { day: 'Чт', value: 40 },
  { day: 'Пт', value: 165 },
  { day: 'Сб', value: 22 },
  { day: 'Вс', value: 14 },
];

export function HomeView() {
  const { addToast } = useToast();

  const handleAction = (action: typeof QUICK_ACTIONS[0]) => {
    addToast({
      title: `Запуск: ${action.label}`,
      description: action.description,
      type: 'info',
    });
  };

  const maxValue = Math.max(...CHART_DATA.map(d => d.value));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Главная</h1>
        <p className="text-[var(--muted)]">Состояние сервисов и быстрый запуск</p>
      </div>

      {/* Hero status card */}
      <Card className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-purple-500/10 to-transparent" />
        <div className="relative flex items-center justify-between gap-4">
          <div className="flex-1">
            <div className="flex items-center gap-3 mb-2">
              <motion.div
                animate={{ scale: [1, 1.1, 1] }}
                transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
                className="w-3 h-3 rounded-full bg-[var(--ok)]"
              />
              <h2 className="text-xl font-semibold">Всё работает</h2>
            </div>
            <p className="text-[var(--text-2)]">
              OpenCode запущен, подключение активно, 8 ключей в пуле
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Button variant="default" size="lg" onClick={() => addToast({ title: 'Открываю OpenCode...', type: 'info' })}>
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
              onClick={() => handleAction(action)}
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
            <h3 className="font-medium">Динамика токенов за 30 дней</h3>
            <span className="text-xs text-[var(--muted)]">макс. 165 млн в день</span>
          </div>
          <div className="h-48 flex items-end gap-2">
            {CHART_DATA.map((d, i) => (
              <motion.div
                key={d.day}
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
                <span className="text-xs font-medium text-[var(--text)]">{d.value}М</span>
              </motion.div>
            ))}
          </div>
        </Card>

        <Card className="lg:sticky lg:top-20">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-medium">Модели Token Hub</h3>
            <Badge variant="secondary">включены в тариф</Badge>
          </div>
          <div className="space-y-3">
            {MODELS.map((model) => (
              <motion.button
                key={model.id}
                whileHover={{ x: 4 }}
                whileTap={{ scale: 0.98 }}
                className={clsx(
                  'w-full p-3 rounded-xl border transition-all text-left',
                  model.selected
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                    : 'bg-[var(--card)] border-[var(--border)] hover:bg-[var(--card-hover)]'
                )}
              >
                <div className="flex items-start gap-3">
                  <div className={clsx(
                    'w-10 h-10 rounded-lg flex items-center justify-center font-bold text-lg flex-shrink-0',
                    model.selected
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-2)]'
                  )}>
                    D
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-medium">{model.name}</p>
                      {model.selected && <Badge variant="default" className="text-[10px] px-1.5 py-0">выбрана</Badge>}
                    </div>
                    <p className="text-sm text-[var(--muted)] mt-0.5">{model.desc}</p>
                  </div>
                  {!model.selected && (
                    <span className="mt-1 shrink-0 text-xs font-medium text-[var(--accent)] px-2.5 py-1.5 rounded-md bg-[var(--accent-soft)]">Выбрать</span>
                  )}
                </div>
              </motion.button>
            ))}
          </div>
          <p className="text-xs text-[var(--muted)] mt-4 text-center">
            Ключ доступа и срок подписки — в разделе <span className="text-[var(--accent)] underline cursor-pointer">Профиль</span>.
          </p>
        </Card>
      </div>
    </div>
  );
}