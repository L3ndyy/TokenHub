'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Calendar, Key, Shield, RefreshCw, LogOut } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { openPath, panelActivate, panelForget, isTauri, type PanelMessage } from '@/lib/api';
import { refreshAll, useAppInfo, useKeys, usePanel, useSkills } from '@/lib/hooks';
import { pluralize, daysLeft, shortDate } from '@/lib/plural';
import { useConfirm } from '@/components/ui/confirm-dialog';

const DAY_MS = 86_400_000;

/** Updates are handled here: api.ts is owned by another task. */
async function invokeLocal<T>(name: string): Promise<T> {
  if (!isTauri()) throw new Error('Приложение запущено вне Tauri');
  return await invoke<T>(name);
}

/** `check_updates` also returns tag, url, notes, publishedAt, assetName, assetUrl, assetSize. */
interface UpdateInfo {
  current: string;
  latest: string;
  newer: boolean;
}

type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'none' }
  | { kind: 'available'; latest: string }
  | { kind: 'installing'; latest: string }
  | { kind: 'error'; message: string };

/** One letter for the avatar: «Никита — домашний ПК» → «Н» (punctuation is skipped). */
function initialsOf(label: string): string {
  const firstLetter = (label || '')
    .split(/\s+/)
    .map((part) => part.replace(/[^\p{L}\p{N}]/gu, ''))
    .find((part) => part.length > 0);
  if (!firstLetter) return 'Т';
  return firstLetter.charAt(0).toUpperCase();
}

function dateLabel(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

function severityDot(severity: string): string {
  const value = (severity || '').toLowerCase();
  if (value === 'error' || value === 'critical') return 'bg-[var(--danger)]';
  if (value === 'warning' || value === 'warn') return 'bg-[var(--warn)]';
  if (value === 'info') return 'bg-[var(--info)]';
  return 'bg-[var(--muted)]';
}

export function ProfileView() {
  const { addToast } = useToast();
  const { confirm: panelForgetConfirm, dialog: confirmDialog } = useConfirm();
  const panelState = usePanel();
  const info = useAppInfo();
  const keysState = useKeys();
  const skillsState = useSkills();

  const [accessKey, setAccessKey] = useState('');
  const [activateError, setActivateError] = useState<string | null>(null);
  const [activating, setActivating] = useState(false);
  const [update, setUpdate] = useState<UpdateState>({ kind: 'idle' });

  const panel = panelState.data;
  const app = info.data;
  const appName = (app as unknown as { appName?: string } | null)?.appName ?? 'TokenHub';

  const label = panel?.label?.trim() || 'Не подключено';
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
  const active = !!(app?.accessKeySet || panel?.accessKeySet);
  // «Бессрочно» is only true once a key is actually active; before that the date is unknown.
  const expiryValue = expires ? shortDate(expires) ?? '—' : active ? 'бессрочно' : '—';
  const remainingText = leftDays === null ? null : leftDays > 0 ? daysLeft(expires) : 'срок истёк';
  // Accent on «Продлить» only when access actually runs out within a week.
  const expiringSoon = leftDays !== null && leftDays <= 7;

  const panelSkills = panel?.skills.length ?? 0;
  const panelMessages = panel?.messages.length ?? 0;
  const poolKeys = keysState.data?.length ?? null;
  const installedSkills = skillsState.data ? skillsState.data.filter((skill) => skill.installed).length : null;
  // The «План» cell shows the real date, never the bare word «активен».
  const planUntil = panel?.plan.enabled && expires ? shortDate(expires) ?? '—' : '—';

  // Real facts only: rows whose number is unknown are omitted, never printed as 0.
  const factRows: string[] = [];
  if (poolKeys !== null) factRows.push(`${pluralize(poolKeys, ['ключ', 'ключа', 'ключей'])} в пуле`);
  if (installedSkills !== null) factRows.push(`${pluralize(installedSkills, ['скилл', 'скилла', 'скиллов'])} установлено`);
  if (active) factRows.push(`${pluralize(panelMessages, ['сообщение', 'сообщения', 'сообщений'])} панели`);

  const error = panelState.error || info.error;
  const reloadAll = () => {
    // Every screen reads the same panel data: refresh all of them, not just this one, or the
    // header keeps showing «Не подключено» after a successful activation.
    refreshAll();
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
      setActivateError('Введите ключ доступа');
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
        setActivateError(result.error || 'Не удалось активировать ключ');
      }
    } catch (err) {
      setActivateError((err as Error).message);
    } finally {
      setActivating(false);
    }
  };

  const handleForget = async () => {
    const ok = await panelForgetConfirm({
      title: 'Отключить панель',
      description: 'Ключ доступа будет удалён с этого компьютера.',
      confirmLabel: 'Отключить',
      cancelLabel: 'Отмена',
    });
    if (!ok) return;
    try {
      await panelForget();
      addToast({ title: 'Панель отключена', type: 'success' });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Не удалось отключить панель', description: (err as Error).message, type: 'error' });
    }
  };

  const handleCheckUpdates = async () => {
    setUpdate({ kind: 'checking' });
    try {
      const result = await invokeLocal<UpdateInfo>('check_updates');
      setUpdate(result.newer ? { kind: 'available', latest: result.latest } : { kind: 'none' });
    } catch (err) {
      setUpdate({ kind: 'error', message: (err as Error).message });
    }
  };

  const handleInstall = async (latest: string) => {
    setUpdate({ kind: 'installing', latest });
    try {
      const status = await invokeLocal<string>('install_update');
      addToast({ title: status || `Обновление ${latest} загружается`, type: 'success' });
    } catch (err) {
      setUpdate({ kind: 'error', message: (err as Error).message });
      addToast({ title: 'Не удалось установить обновление', description: (err as Error).message, type: 'error' });
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <Card className="border-[var(--danger-bd)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[13px] text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reloadAll}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* Profile Hero */}
      <Card>
        <div className="flex items-start gap-6">
          <div className="relative shrink-0">
            <div className="flex size-20 items-center justify-center rounded-full bg-[var(--accent)]">
              <span className="text-3xl font-medium text-white">{initialsOf(label)}</span>
            </div>
            <span
              className={cn('led absolute -bottom-1 -right-1 size-3 rounded-full border-2 border-[var(--card)]', active ? 'bg-[var(--ok)]' : 'bg-[var(--warn)]')}
              aria-hidden
            />
          </div>
          <div className="flex-1 pt-1">
            <div className="mb-2 flex items-center gap-3">
              <h2 className="text-[22px] font-semibold">{label}</h2>
              {active && (
                <span className="inline-flex items-center gap-2 text-xs text-[var(--text-2)]">
                  <span className="led size-1.5 rounded-full bg-[var(--ok)]" aria-hidden />
                  активен
                </span>
              )}
            </div>
            <p className="text-[13px] text-[var(--muted)]">{sinceText ? `с ${sinceText}` : 'дата активации неизвестна'}</p>
          </div>
        </div>

        <div className="mt-6 space-y-4">
          <div>
            <div className="mb-2 flex items-center justify-between gap-4">
              <span className="text-[13px] text-[var(--muted)]">Срок доступа</span>
              <span className="mono text-[13px] tabular-nums text-[var(--text-2)]">{expiryValue}</span>
            </div>
            {totalDays !== null && <Progress value={elapsedDays ?? 0} max={totalDays} />}
            {remainingText && <p className="mt-1 text-xs text-[var(--muted)]">{remainingText}</p>}
          </div>

          {active ? (
            <div className="space-y-2 text-[13px]">
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--muted)]">Скиллы в панели</span>
                <span className="mono tabular-nums text-[var(--text-2)]">{pluralize(panelSkills, ['скилл', 'скилла', 'скиллов'])}</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--muted)]">Сообщения панели</span>
                <span className="mono tabular-nums text-[var(--text-2)]">{pluralize(panelMessages, ['сообщение', 'сообщения', 'сообщений'])}</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--muted)]">План</span>
                <span className="mono tabular-nums text-[var(--text-2)]">{planUntil}</span>
              </div>
            </div>
          ) : (
            <p className="text-[13px] text-[var(--muted)]">Панель не подключена — данные появятся после активации</p>
          )}
        </div>

        <div className="mt-6 flex flex-wrap gap-2">
          <Button variant={expiringSoon ? 'default' : 'outline'} onClick={openBot}>
            <Calendar className="mr-2 size-4" strokeWidth={1.5} />
            Продлить
          </Button>
          <Button variant="outline" onClick={openBot}>
            <Key className="mr-2 size-4" strokeWidth={1.5} />
            Сменить ключ
          </Button>
          <Button variant="outline" onClick={openBot}>
            <Shield className="mr-2 size-4" strokeWidth={1.5} />
            Поддержка
          </Button>
        </div>
      </Card>

      {/* Access key activation */}
      <Card>
        <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Ключ доступа</h3>
        <div className="flex flex-wrap gap-2">
          <Input
            placeholder="Вставьте ключ доступа из панели"
            value={accessKey}
            onChange={(e) => setAccessKey(e.target.value)}
            className="min-w-60 flex-1"
            type="password"
          />
          <Button variant={expiringSoon ? 'outline' : 'default'} onClick={handleActivate} loading={activating} disabled={activating}>
            Активировать
          </Button>
          <Button variant="outline" onClick={handleForget} disabled={!active}>
            <LogOut className="mr-2 size-4" strokeWidth={1.5} />
            Отключить панель
          </Button>
        </div>
        {activateError && <p className="mt-3 text-[13px] text-[var(--danger)]">{activateError}</p>}
        {!activateError && active && (
          <p className="mt-3 inline-flex items-center gap-2 text-[13px] text-[var(--text-2)]">
            <span className="led size-1.5 rounded-full bg-[var(--ok)]" aria-hidden />
            Ключ активен: {label}
          </p>
        )}
      </Card>

      {/* App info and features */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <div className="mb-4">
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Приложение</h3>
          </div>
          <div className="space-y-3 text-[13px]">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[var(--muted)]">Приложение</span>
              <span className="text-[var(--text-2)]">{appName}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[var(--muted)]">Версия</span>
              <span className="mono tabular-nums text-[var(--text-2)]">{app?.version ?? '—'}</span>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-[var(--muted)]">Обновления</span>
              <Button variant="ghost" size="sm" onClick={handleCheckUpdates} disabled={update.kind === 'checking'}>
                <RefreshCw className={cn('mr-1 size-4', update.kind === 'checking' && 'animate-spin')} strokeWidth={1.5} />
                Проверить обновления
              </Button>
            </div>

            {update.kind === 'none' && (
              <p className="mono text-xs text-[var(--muted)]">обновлений нет</p>
            )}

            {update.kind === 'available' && (
              <div className="flex items-center justify-between gap-4 rounded-lg border border-[var(--hairline)] p-3">
                <div className="min-w-0">
                  <p className="mono tabular-nums text-[var(--text-2)]">доступна {update.latest}</p>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">приложение закрывается, чтобы установить обновление</p>
                </div>
                <Button size="sm" className="shrink-0" onClick={() => handleInstall(update.latest)}>
                  Обновить до {update.latest}
                </Button>
              </div>
            )}

            {update.kind === 'installing' && (
              <p className="mono text-xs text-[var(--muted)] tabular-nums">загружаю обновление {update.latest}</p>
            )}

            {update.kind === 'error' && (
              <p className="text-xs text-[var(--danger)]">{update.message}</p>
            )}
          </div>
        </Card>

        <Card>
          <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Сводка</h3>
          {factRows.length > 0 ? (
            <ul className="space-y-2 text-[13px] text-[var(--text-2)]">
              {factRows.map((row) => (
                <li key={row}>{row}</li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-[var(--muted)]">Данные появятся после подключения панели</p>
          )}
        </Card>
      </div>

      {/* Panel messages */}
      <Card>
        <div className="mb-4 flex items-baseline justify-between gap-4">
          <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Сообщения панели</h3>
          <span className="mono text-xs text-[var(--muted)] tabular-nums">{panel?.messages.length ?? 0}</span>
        </div>
        <div className="space-y-2">
          {(panel?.messages ?? []).map((message: PanelMessage) => (
            <div key={message.id} className="flex items-start gap-3 rounded-lg border border-[var(--hairline)] p-3">
              <span className={cn('led mt-1.5 size-2 shrink-0 rounded-full', severityDot(message.severity))} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-[13px]">{message.title}</p>
                <p className="mt-0.5 text-[13px] text-[var(--muted)]">{message.body}</p>
                {message.createdAt && <p className="mono mt-1 text-xs text-[var(--muted)]">{dateLabel(message.createdAt)}</p>}
              </div>
            </div>
          ))}
          {(panel?.messages.length ?? 0) === 0 && (
            panelState.loading ? (
              <RowsSkeleton rows={2} />
            ) : (
              <div className="py-8 text-center">
                <p className="text-[13px] text-[var(--muted)]">Сообщений пока нет</p>
              </div>
            )
          )}
        </div>
      </Card>

      {/* Key info: only true when a key actually exists on this computer. */}
      {active && (
        <Card>
          <p className="font-medium text-[13px]">Ключ доступа скрыт</p>
          <p className="mt-1 text-[13px] text-[var(--muted)]">Посмотреть или скопировать его нельзя — только заменить на новый через «Сменить ключ».</p>
        </Card>
      )}
      {confirmDialog}
    </div>
  );
}
