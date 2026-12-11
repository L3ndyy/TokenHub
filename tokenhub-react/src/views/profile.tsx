'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Calendar, User, AlertTriangle, Shield, RefreshCw, LogOut, Key, CheckCircle } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { openPath, panelActivate, panelForget, type PanelMessage } from '@/lib/api';
import { useAppInfo, usePanel } from '@/lib/hooks';

const DAY_MS = 86_400_000;

function initialsOf(label: string): string {
  const parts = (label || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TH';
  const letters = parts.slice(0, 2).map((part) => part.charAt(0).toUpperCase());
  return letters.join('');
}

function dateLabel(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

function severityVariant(severity: string): 'danger' | 'warning' | 'info' | 'secondary' {
  const value = (severity || '').toLowerCase();
  if (value === 'error' || value === 'critical') return 'danger';
  if (value === 'warning' || value === 'warn') return 'warning';
  if (value === 'info') return 'info';
  return 'secondary';
}

export function ProfileView() {
  const { addToast } = useToast();
  const panelState = usePanel();
  const info = useAppInfo();

  const [accessKey, setAccessKey] = useState('');
  const [activateError, setActivateError] = useState<string | null>(null);
  const [activating, setActivating] = useState(false);

  const panel = panelState.data;
  const app = info.data;

  const label = panel?.label?.trim() || 'Token Hub';
  const since = panel?.plan.createdAt ?? app?.accessSince ?? null;
  const expires = panel?.plan.expiresAt ?? app?.planExpiresAt ?? null;

  const createdMs = since ? new Date(since).getTime() : null;
  const expiresMs = expires ? new Date(expires).getTime() : null;
  const totalDays = createdMs && expiresMs ? Math.max(1, Math.round((expiresMs - createdMs) / DAY_MS)) : null;
  const elapsedDays = createdMs && expiresMs
    ? Math.min(totalDays ?? 0, Math.max(0, Math.round((Date.now() - createdMs) / DAY_MS)))
    : null;
  const leftDays = expiresMs ? Math.ceil((expiresMs - Date.now()) / DAY_MS) : null;

  const sinceText = dateLabel(since);
  const expiryText = leftDays === null ? 'срок не ограничен' : leftDays > 0 ? `осталось ${leftDays} дн.` : 'срок истёк';

  const error = panelState.error || info.error;
  const reloadAll = () => {
    panelState.reload();
    info.reload();
  };

  const openBot = async () => {
    const bot = (panel?.bot ?? '').trim();
    if (!bot) {
      addToast({ title: 'Контакт панели не указан', type: 'warning' });
      return;
    }
    try {
      if (/^https?:\/\//i.test(bot)) {
        await openPath(bot);
        return;
      }
      if (bot.startsWith('@') || /^t\.me\//i.test(bot)) {
        const url = bot.startsWith('@') ? `https://t.me/${bot.slice(1)}` : `https://${bot}`;
        await openPath(url);
        return;
      }
      await navigator.clipboard.writeText(bot);
      addToast({ title: 'Контакт скопирован', description: bot, type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось открыть контакт', description: (err as Error).message, type: 'error' });
    }
  };

  const handleActivate = async () => {
    if (!accessKey.trim()) {
      setActivateError('Введите ключ доступа.');
      return;
    }
    setActivating(true);
    setActivateError(null);
    try {
      const result = await panelActivate(accessKey.trim());
      if (result.ok) {
        setAccessKey('');
        addToast({ title: 'Аккаунт активирован', description: result.label || undefined, type: 'success' });
        reloadAll();
      } else {
        setActivateError(result.error || 'Не удалось активировать ключ.');
      }
    } catch (err) {
      setActivateError((err as Error).message);
    } finally {
      setActivating(false);
    }
  };

  const handleForget = async () => {
    if (!window.confirm('Выйти из аккаунта? Ключ доступа будет удалён с этого компьютера.')) return;
    try {
      await panelForget();
      addToast({ title: 'Вы вышли из аккаунта', type: 'success' });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Не удалось выйти', description: (err as Error).message, type: 'error' });
    }
  };

  const handleCheckUpdate = () => {
    addToast({ title: `Текущая версия: ${app?.version ?? '—'}`, description: 'Обновления устанавливаются вместе с приложением', type: 'info' });
  };

  return (
    <div className="space-y-6">
      {error && (
        <Card className="border-[var(--danger)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reloadAll}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* Profile Hero */}
      <Card className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-purple-500/10 to-transparent" />
        <div className="relative flex items-start gap-6">
          <div className="relative flex-shrink-0">
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-purple-500 to-purple-700 flex items-center justify-center">
              <span className="text-3xl font-bold text-white">{initialsOf(label)}</span>
            </div>
            <motion.div
              animate={{ y: [0, -4, 0] }}
              transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
              className={cn(
                'absolute -bottom-2 -right-2 w-5 h-5 rounded-full border-3 border-[var(--bg)] flex items-center justify-center',
                app?.accessKeySet || panel?.accessKeySet ? 'bg-[var(--ok)]' : 'bg-[var(--warn)]'
              )}
            >
              <CheckCircle className="size-3 text-white" />
            </motion.div>
          </div>
          <div className="flex-1 pt-1">
            <div className="flex items-center gap-3 mb-2">
              <h2 className="text-2xl font-semibold">{label}</h2>
              <Badge variant={app?.accessKeySet || panel?.accessKeySet ? 'success' : 'warning'}>
                {app?.accessKeySet || panel?.accessKeySet ? 'активен' : 'не активирован'}
              </Badge>
            </div>
            <p className="text-sm text-[var(--muted)]">{sinceText ? `с ${sinceText}` : 'дата активации неизвестна'}</p>
          </div>
        </div>

        <div className="mt-6 space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-sm text-[var(--muted)]">Срок доступа</span>
              <span className="text-sm font-medium tabular-nums">
                {totalDays !== null ? `${elapsedDays} из ${totalDays} дней` : expiryText}
              </span>
            </div>
            {totalDays !== null && <Progress value={elapsedDays ?? 0} max={totalDays} />}
            <p className="text-xs text-[var(--muted)] mt-1">{expiryText}</p>
          </div>

          <div className="flex flex-wrap gap-6">
            <div>
              <p className="text-sm text-[var(--muted)]">Скиллов в панели</p>
              <p className="text-lg font-semibold tabular-nums">{panel?.skills.length ?? 0}</p>
            </div>
            <div>
              <p className="text-sm text-[var(--muted)]">Сообщений</p>
              <p className="text-lg font-semibold tabular-nums">{panel?.messages.length ?? 0}</p>
            </div>
            <div>
              <p className="text-sm text-[var(--muted)]">План</p>
              <p className="text-lg font-semibold">{panel?.plan.enabled ? 'активен' : '—'}</p>
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={openBot} className="flex-1 sm:flex-none">
            <Calendar className="size-4 mr-2" />
            Продлить
          </Button>
          <Button variant="outline" onClick={openBot} className="flex-1 sm:flex-none">
            <Key className="size-4 mr-2" />
            Сменить ключ
          </Button>
          <Button variant="outline" onClick={openBot} className="flex-1 sm:flex-none">
            <Shield className="size-4 mr-2" />
            Поддержка
          </Button>
        </div>
      </Card>

      {/* Access key activation */}
      <Card>
        <h3 className="font-medium mb-4 flex items-center gap-2">
          <Key className="size-5" />
          Ключ доступа
        </h3>
        <div className="flex flex-wrap gap-3">
          <Input
            placeholder="Вставьте ключ доступа из панели"
            value={accessKey}
            onChange={(e) => setAccessKey(e.target.value)}
            className="flex-1 min-w-[240px]"
            type="password"
          />
          <Button onClick={handleActivate} loading={activating} disabled={activating}>
            Активировать
          </Button>
          <Button variant="outline" onClick={handleForget}>
            <LogOut className="size-4 mr-2" />
            Выйти из аккаунта
          </Button>
        </div>
        {activateError && <p className="text-sm text-[var(--danger)] mt-3">{activateError}</p>}
        {!activateError && (app?.accessKeySet || panel?.accessKeySet) && (
          <p className="text-sm text-[var(--ok)] mt-3">Ключ активен: {label}</p>
        )}
      </Card>

      {/* App info and features */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-medium">Приложение</h3>
            <Badge variant="secondary">v{app?.version ?? '—'}</Badge>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-[var(--muted)]">Версия</span>
              <span className="font-medium">{app?.version ?? '—'}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-[var(--muted)]">Обновлений</span>
              <Button variant="ghost" size="sm" className="h-7 px-3" onClick={handleCheckUpdate}>
                <RefreshCw className="size-3 mr-1" />
                Проверить
              </Button>
            </div>
          </div>
        </Card>

        <Card>
          <h3 className="font-medium mb-4">Что входит</h3>
          <ul className="space-y-2 text-sm text-[var(--text-2)]">
            <li className="flex items-center gap-2"><Key className="size-4 text-[var(--accent)]" /> Ключи из панели и переключение</li>
            <li className="flex items-center gap-2"><AlertTriangle className="size-4 text-[var(--accent)]" /> Каталог скиллов и обновления</li>
            <li className="flex items-center gap-2"><AlertTriangle className="size-4 text-[var(--accent)]" /> Память ассистента между сессиями</li>
            <li className="flex items-center gap-2"><AlertTriangle className="size-4 text-[var(--accent)]" /> Оплата и продление в Telegram</li>
          </ul>
        </Card>
      </div>

      {/* Panel messages */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-medium">Сообщения панели</h3>
          <Badge variant="secondary">{panel?.messages.length ?? 0}</Badge>
        </div>
        <div className="space-y-3">
          {(panel?.messages ?? []).map((message: PanelMessage) => (
            <div key={message.id} className="flex items-start gap-3 p-3 rounded-lg border border-[var(--border)]">
              <Badge variant={severityVariant(message.severity)} className="flex-shrink-0 mt-0.5">
                {message.severity || 'info'}
              </Badge>
              <div className="flex-1 min-w-0">
                <p className="font-medium">{message.title}</p>
                <p className="text-sm text-[var(--muted)] mt-0.5">{message.body}</p>
                {message.createdAt && <p className="text-xs text-[var(--muted)] mt-1">{dateLabel(message.createdAt)}</p>}
              </div>
            </div>
          ))}
          {(panel?.messages.length ?? 0) === 0 && (
            <div className="p-8 text-center text-[var(--muted)]">
              <Shield className="size-12 mx-auto mb-4 opacity-50" />
              <p>{panelState.loading ? 'Загрузка…' : 'Сообщений пока нет'}</p>
            </div>
          )}
        </div>
      </Card>

      {/* Key info */}
      <Card className="border-[var(--accent)] bg-[var(--accent-soft)]">
        <div className="flex items-center gap-3">
          <Shield className="size-5 text-[var(--accent)]" />
          <div>
            <p className="font-medium">Ключ доступа скрыт</p>
            <p className="text-sm text-[var(--muted)]">Посмотреть или скопировать его нельзя — только заменить на новый через «Сменить ключ».</p>
          </div>
        </div>
      </Card>
    </div>
  );
}
