'use client';

import { useEffect, useRef, useState } from 'react';
import { Reorder } from 'framer-motion';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip } from '@/components/ui/tooltip';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Search, MoreHorizontal, RotateCcw, Trash2, Edit, Clock, CheckCircle } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import {
  addKey,
  applyOpenCodeConfig,
  checkAllKeys,
  checkKeyQuota,
  isTauri,
  panelSync,
  removeKey,
  reorderKeys,
  resetCooldowns,
  setFailover,
  setKeyStrategy,
  toggleKey,
  updateKey,
  type KeyStatus,
  type SettingsView,
} from '@/lib/api';
import { useKeys, useSettings } from '@/lib/hooks';
import { pluralize, daysLeft, shortDate } from '@/lib/plural';
import { useConfirm } from '@/components/ui/confirm-dialog';

type KeyState = 'active' | 'paused' | 'error' | 'disabled';

const STATUS_CONFIG: Record<KeyState, { label: string; dot: string }> = {
  active: { label: 'Работает', dot: 'bg-[var(--ok)]' },
  paused: { label: 'Лимит исчерпан', dot: 'bg-[var(--warn)]' },
  error: { label: 'Недействителен', dot: 'bg-[var(--danger)]' },
  disabled: { label: 'Выключен', dot: 'bg-[var(--muted)]' },
};

interface CheckProgress {
  done: number;
  total: number;
  name: string;
  status: string;
  detail: string;
}

function keyState(key: KeyStatus): KeyState {
  const exhausted = !!key.exhaustedUntilUtc && new Date(key.exhaustedUntilUtc).getTime() > Date.now();
  if (!key.enabled) return 'disabled';
  if (exhausted) return 'paused';
  if (key.invalid) return 'error';
  return 'active';
}

function formatUntil(utc: string | null): string | null {
  if (!utc) return null;
  const date = new Date(utc);
  if (Number.isNaN(date.getTime())) return null;
  // A cooldown that already ended is history, not state — do not show it next to «Работает».
  if (date.getTime() <= Date.now()) return null;
  // More than a day away is a weekly limit reset, not a short pause.
  if (date.getTime() - Date.now() > 86_400_000) {
    const day = shortDate(utc);
    const left = daysLeft(utc);
    return `лимит исчерпан до ${day ?? '—'}${left ? ` · ${left}` : ''}`;
  }
  return `лимит исчерпан до ${new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(date)}`;
}

/** Keeps a paused key's last reason to one line; the full text stays in the tooltip. */
function truncate(value: string, max = 40): string {
  const text = value ?? '';
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

export function KeysView() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | KeyState>('all');
  const [sort, setSort] = useState('manual');
  const [items, setItems] = useState<KeyStatus[]>([]);
  const [newLabel, setNewLabel] = useState('');
  const [newKey, setNewKey] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editKey, setEditKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [applying, setApplying] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [progress, setProgress] = useState<CheckProgress | null>(null);
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const newKeyRef = useRef<HTMLInputElement>(null);

  const { data: keys, loading, error, reload } = useKeys();
  const settingsState = useSettings();
  const { addToast } = useToast();
  const { confirm: keyRemoveConfirm, dialog: confirmDialog } = useConfirm();

  useEffect(() => {
    if (keys) setItems(keys);
  }, [keys]);

  useEffect(() => {
    if (settingsState.data) setSettings(settingsState.data);
  }, [settingsState.data]);

  // Parallel quota check reports each finished key through a Tauri event.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<CheckProgress>('key-check-progress', (event) => setProgress(event.payload))
      )
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, []);

  // Close the bulk-actions popover on any click outside it.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const failover = settings?.autoFailover ?? true;
  const strategy = settings?.keyStrategy ?? 'ordered';

  const canReorder = sort === 'manual' && !search && statusFilter === 'all';

  const filteredKeys = items
    .filter((key) => {
      const state = keyState(key);
      if (statusFilter !== 'all' && state !== statusFilter) return false;
      const needle = search.toLowerCase();
      if (!needle) return true;
      return (
        key.label.toLowerCase().includes(needle) ||
        key.masked.toLowerCase().includes(needle) ||
        key.lastStatus.toLowerCase().includes(needle) ||
        state.includes(needle)
      );
    })
    .sort((a, b) => {
      if (sort === 'name') return a.label.localeCompare(b.label, 'ru');
      if (sort === 'status') return keyState(a).localeCompare(keyState(b));
      return a.order - b.order;
    });

  const total = items.length;
  const working = items.filter((key) => key.available).length;
  const problemKeys = items.filter((key) => {
    const state = keyState(key);
    return state === 'paused' || state === 'error' || (state === 'active' && /недоступн/i.test(key.lastStatus));
  });

  const handleAddKey = async () => {
    if (adding) return;
    if (!newKey.trim()) {
      addToast({ title: 'Вставьте ключ доступа', type: 'warning' });
      return;
    }
    setAdding(true);
    try {
      await addKey(newLabel.trim() || 'Ключ', newKey.trim());
      setNewLabel('');
      setNewKey('');
      addToast({ title: 'Ключ добавлен', type: 'success' });
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось добавить ключ', description: (err as Error).message, type: 'error' });
    } finally {
      setAdding(false);
    }
  };

  const handleCheckAll = async () => {
    setBusy(true);
    setProgress({ done: 0, total: items.length, name: '', status: '', detail: '' });
    try {
      const results = await checkAllKeys();
      const failed = results.filter((r) => r.status === 'error');
      const unchecked = results.filter((r) => r.status === 'warn');
      await panelSync().catch(() => undefined);
      reload();
      addToast({
        title: failed.length
          ? 'Есть проблемные ключи'
          : unchecked.length
            ? 'Проверка завершена не полностью'
            : 'Все ключи работают',
        description: failed.length
          ? failed.map((r) => `${r.name}: ${r.detail}`).join(' · ')
          : unchecked.length
            ? `Не проверено: ${unchecked.map((r) => r.name).join(', ')}`
            : undefined,
        type: failed.length || unchecked.length ? 'warning' : 'success',
      });
    } catch (err) {
      addToast({ title: 'Проверка не удалась', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleApply = async () => {
    if (applying) return;
    setApplying(true);
    try {
      const path = await applyOpenCodeConfig();
      addToast({ title: 'Применено в OpenCode', description: path, type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось применить', description: (err as Error).message, type: 'error' });
    } finally {
      setApplying(false);
    }
  };

  const handleResetCooldowns = async () => {
    setMenuOpen(false);
    try {
      await resetCooldowns();
      addToast({ title: 'Паузы сброшены', type: 'success' });
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось сбросить паузы', description: (err as Error).message, type: 'error' });
    }
  };

  /** Bulk enable/disable: sequential `toggle_key`, then one reload. */
  const handleBulkToggle = async (enable: boolean) => {
    setMenuOpen(false);
    const targets = items.filter((key) => key.enabled !== enable);
    if (targets.length === 0) {
      addToast({ title: enable ? 'Все ключи уже включены' : 'Все ключи уже выключены', type: 'info' });
      return;
    }
    setBusy(true);
    let ok = 0;
    for (const key of targets) {
      try {
        await toggleKey(key.id);
        ok += 1;
      } catch {
        /* продолжаем со следующим */
      }
    }
    setBusy(false);
    addToast({
      title: enable ? 'Ключи включены' : 'Ключи выключены',
      description: `${ok} из ${targets.length}`,
      type: ok === targets.length ? 'success' : 'warning',
    });
    reload();
  };

  const handleCheck = async (id: string) => {
    try {
      const status = await checkKeyQuota(id);
      const problem = /недействителен|исчерпан|недоступн/i.test(status);
      const unchecked = /не проверено/i.test(status);
      addToast({
        title: status,
        type: problem ? 'warning' : unchecked ? 'info' : 'success',
      });
      reload();
    } catch (err) {
      addToast({ title: 'Проверка не удалась', description: (err as Error).message, type: 'error' });
    }
  };

  const handleToggle = async (id: string) => {
    if (togglingId) return;
    setTogglingId(id);
    try {
      const enabled = await toggleKey(id);
      addToast({ title: enabled ? 'Ключ включён' : 'Ключ выключен', type: 'info' });
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось переключить', description: (err as Error).message, type: 'error' });
    } finally {
      setTogglingId(null);
    }
  };

  const handleRemove = async (key: KeyStatus) => {
    const ok = await keyRemoveConfirm({
      title: 'Удалить ключ',
      description: `Удалить ключ «${key.label}»?`,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
    });
    if (!ok) return;
    try {
      await removeKey(key.id);
      addToast({ title: 'Ключ удалён', type: 'success' });
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось удалить', description: (err as Error).message, type: 'error' });
    }
  };

  const startEdit = (key: KeyStatus) => {
    setEditingId(key.id);
    setEditLabel(key.label);
    setEditKey('');
  };

  const handleSaveEdit = async (id: string) => {
    try {
      await updateKey({ id, label: editLabel, key: editKey.trim() ? editKey.trim() : undefined });
      setEditingId(null);
      addToast({ title: 'Ключ обновлён', type: 'success' });
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось обновить', description: (err as Error).message, type: 'error' });
    }
  };

  const handleReorder = (next: KeyStatus[]) => {
    // The list is re-sorted by `order` on every render, so the new positions must be
    // written into `order` — otherwise the dropped row snaps back to its old place.
    const ordered = next.map((key, index) => ({ ...key, order: index + 1 }));
    const previous = items;
    setItems(ordered);
    if (!canReorder) return;
    reorderKeys(ordered.map((key) => key.id)).catch((err) => {
      setItems(previous);
      addToast({ title: 'Не удалось сохранить порядок', description: (err as Error).message, type: 'error' });
    });
  };

  const handleFailover = async (value: boolean) => {
    try {
      await setFailover(value);
      setSettings((prev) => (prev ? { ...prev, autoFailover: value } : prev));
    } catch (err) {
      addToast({ title: 'Не удалось изменить автопереключение', description: (err as Error).message, type: 'error' });
    }
  };

  const handleStrategy = async (value: string) => {
    try {
      await setKeyStrategy(value);
      setSettings((prev) => (prev ? { ...prev, keyStrategy: value } : prev));
    } catch (err) {
      addToast({ title: 'Не удалось изменить стратегию', description: (err as Error).message, type: 'error' });
    }
  };

  const renderRow = (key: KeyStatus) => {
    const state = keyState(key);
    const config = STATUS_CONFIG[state];
    const until = state === 'paused' ? formatUntil(key.limitResetAtUtc ?? key.exhaustedUntilUtc) : null;
    const activeNote =
      state === 'active' && /лимит не проверен|недоступн/i.test(key.lastStatus) ? key.lastStatus : null;
    const editing = editingId === key.id;

    return (
      <>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {editing ? (
              <Input value={editLabel} onChange={(e) => setEditLabel(e.target.value)} className="h-8 max-w-56" />
            ) : (
              <p className="truncate font-medium">{key.label}</p>
            )}
            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-2)]">
              <span className={cn('led size-1.5 rounded-full', config.dot)} aria-hidden />
              {config.label}
            </span>
            {key.primary && <span className="mono text-xs text-[var(--muted)]">главный</span>}
            {key.managed && <span className="mono text-xs text-[var(--muted)]">из панели</span>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
            <code className="mono text-[var(--text-2)]">{key.masked}</code>
            {/* `lastStatus` is the last recorded reason, so it must not contradict the state:
                a working key shows none, a switched-off one says so, a paused one says why. */}
            {state === 'active' && activeNote && (
              <Tooltip label={activeNote}>
                <span className="text-[var(--text-2)]">{activeNote}</span>
              </Tooltip>
            )}
            {state === 'disabled' && (
              <Tooltip label={key.lastStatus || 'причина не записана'}>
                <span className="text-[var(--text-2)]">
                  {/панел/i.test(key.lastStatus) ? 'выключен в панели' : 'выключен вручную'}
                </span>
              </Tooltip>
            )}
            {(state === 'paused' || state === 'error') && (
              <Tooltip label={key.lastStatus || 'причина не записана'}>
                <span className="text-[var(--text-2)]">{truncate(key.lastStatus || 'причина не записана')}</span>
              </Tooltip>
            )}
            <span className="mono tabular-nums">{pluralize(key.requests, ['запрос', 'запроса', 'запросов'])}</span>
            <span className="mono tabular-nums">{pluralize(key.failures, ['ошибка', 'ошибки', 'ошибок'])}</span>
            {key.avgMs > 0 && <span className="mono tabular-nums">ср. {key.avgMs} мс</span>}
            {until && <span className="mono">{until}</span>}
          </div>
          {editing && (
            <div className="mt-3 flex gap-2">
              <Input
                value={editKey}
                onChange={(e) => setEditKey(e.target.value)}
                placeholder="Новый ключ (необязательно)"
                type="password"
                autoComplete="off"
                spellCheck={false}
                className="h-8 max-w-80 flex-1"
              />
              <Button size="sm" onClick={() => handleSaveEdit(key.id)}>Сохранить</Button>
              <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>Отмена</Button>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" size="icon" onClick={() => (editing ? setEditingId(null) : startEdit(key))} aria-label="Изменить">
            <Edit className="size-4" strokeWidth={1.5} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => handleToggle(key.id)}
            disabled={togglingId !== null}
            aria-busy={togglingId === key.id}
            aria-label={key.enabled ? 'Выключить' : 'Включить'}
          >
            {key.enabled ? <Clock className="size-4" strokeWidth={1.5} /> : <CheckCircle className="size-4" strokeWidth={1.5} />}
          </Button>
          <Button variant="ghost" size="icon" onClick={() => handleCheck(key.id)} aria-label="Проверить ключ">
            <RotateCcw className="size-4" strokeWidth={1.5} />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => handleRemove(key)} aria-label="Удалить">
            <Trash2 className="size-4" strokeWidth={1.5} />
          </Button>
        </div>
      </>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold engrave">Резервные ключи</h1>
          <p className="text-[13px] text-[var(--muted)]">Пул с автопереключением</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-2 text-xs text-[var(--text-2)]">
          <span className={cn('led size-1.5 rounded-full', total > 0 && working === total ? 'bg-[var(--ok)]' : 'bg-[var(--warn)]')} aria-hidden />
          {loading ? 'загрузка…' : total === 0 ? 'нет ключей' : `${pluralize(total, ['ключ', 'ключа', 'ключей'])} · работают ${working}`}
        </span>
      </div>

      {error && (
        <Card className="border-[var(--danger-bd)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[13px] text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reload}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* Pool Status */}
      <Card>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Локальное подключение</h3>
            <p className="text-[13px] text-[var(--muted)]">
              {settings?.relayConfigured ? 'маршрут настроен' : 'маршрут не настроен'}
              {' · '}
              {settings?.panelBlocked ? 'панель ограничила доступ' : 'доступ активен'}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-2 text-xs text-[var(--text-2)]">
            <span className={cn('led size-1.5 rounded-full', working > 0 ? 'bg-[var(--ok)]' : 'bg-[var(--warn)]')} aria-hidden />
            {working > 0 ? 'работает' : 'нет доступных'}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={handleApply} loading={applying} disabled={applying}>
            <CheckCircle className="mr-2 size-4" strokeWidth={1.5} />
            Применить в OpenCode
          </Button>
          <Button
            variant="outline"
            onClick={handleCheckAll}
            loading={busy}
            disabled={busy}
            title="Проверяет реальную генерацию по каждому ключу — тратит 1 токен на ключ"
          >
            <RotateCcw className={cn('mr-2 size-4', busy && 'animate-spin')} strokeWidth={1.5} />
            Проверить лимиты
          </Button>
          <div className="relative" ref={menuRef}>
            <Tooltip label="Ещё действия">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setMenuOpen((value) => !value)}
                aria-label="Ещё действия"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
              >
                <MoreHorizontal className="size-[18px]" strokeWidth={1.5} />
              </Button>
            </Tooltip>
            {menuOpen && (
              <div role="menu" className="plate absolute right-0 top-full z-20 mt-1 w-52 rounded-lg p-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleResetCooldowns}
                  className="w-full rounded-md px-3 py-2 text-left text-[13px] text-[var(--text-2)] transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)] hover:text-[var(--text)]"
                >
                  Сбросить паузы
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleBulkToggle(true)}
                  className="w-full rounded-md px-3 py-2 text-left text-[13px] text-[var(--text-2)] transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)] hover:text-[var(--text)]"
                >
                  Включить все
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleBulkToggle(false)}
                  className="w-full rounded-md px-3 py-2 text-left text-[13px] text-[var(--text-2)] transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)] hover:text-[var(--text)]"
                >
                  Выключить все
                </button>
              </div>
            )}
          </div>
        </div>
        {busy && progress && (
          <div className="mt-4" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-4 text-xs text-[var(--muted)]">
              <span className="truncate">
                Проверяю лимиты: {progress.done} из {progress.total || items.length}
                {progress.name ? ` · ${progress.name}` : ''}
              </span>
              <span className="mono shrink-0 tabular-nums">
                {progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200"
                style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
              />
            </div>
          </div>
        )}
      </Card>

      {/* Problem keys */}
      {!loading && problemKeys.length > 0 && (
        <Card>
          <div className="mb-3 flex items-center justify-between gap-4">
            <div>
              <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Проблемные ключи</h3>
              <p className="text-[13px] text-[var(--muted)]">Пул не использует их, пока проблема не исчезнет</p>
            </div>
            <span className="mono shrink-0 text-xs text-[var(--muted)]">{problemKeys.length}</span>
          </div>
          <div className="divide-y divide-[var(--hairline)]">
            {problemKeys.map((key) => {
              const state = keyState(key);
              const until = state === 'paused' ? formatUntil(key.limitResetAtUtc ?? key.exhaustedUntilUtc) : null;
              return (
                <div key={key.id} className="flex items-start justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium">{key.label}</p>
                    <p className="mt-0.5 text-xs text-[var(--text-2)]">
                      {key.lastStatus || (state === 'paused' ? 'лимит исчерпан' : 'недействителен')}
                    </p>
                  </div>
                  {until && <span className="mono shrink-0 text-xs text-[var(--warn)]">{until}</span>}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Failover toggle */}
      <Card>
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Автопереключение</h3>
            <p className="text-[13px] text-[var(--muted)]">Запрос уйдёт на следующий ключ, если этот исчерпан</p>
          </div>
          <label className="relative inline-flex shrink-0 cursor-pointer items-center">
            <input
              type="checkbox"
              checked={failover}
              onChange={(e) => handleFailover(e.target.checked)}
              aria-label="Автопереключение ключей"
              className="peer sr-only"
            />
            <div className="peer h-6 w-11 rounded-full bg-[var(--border)] after:absolute after:start-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:border-[var(--border-strong)] after:bg-[var(--text)] after:content-[''] after:transition-transform peer-checked:bg-[var(--accent)] peer-checked:after:translate-x-full peer-focus:ring-2 peer-focus:ring-[var(--accent)] rtl:peer-checked:after:-translate-x-full"></div>
          </label>
        </div>
      </Card>

      {/* Search and sort */}
      <Card padding="none">
        <div className="border-b border-[var(--hairline)] p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" strokeWidth={1.5} />
              <Input
                placeholder="Поиск по названию, статусу или маске"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | KeyState)}>
              <SelectTrigger className="w-40">
                <SelectValue placeholder="Статус" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Все статусы</SelectItem>
                <SelectItem value="active">Работает</SelectItem>
                <SelectItem value="paused">Лимит исчерпан</SelectItem>
                <SelectItem value="error">Недействителен</SelectItem>
                <SelectItem value="disabled">Выключен</SelectItem>
              </SelectContent>
            </Select>
            <Select value={strategy} onValueChange={handleStrategy}>
              <SelectTrigger className="w-56">
                <span className="flex min-w-0 items-center gap-1">
                  <span className="shrink-0 text-[var(--muted)]">Стратегия</span>
                  <SelectValue className="truncate" />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ordered">По порядку</SelectItem>
                <SelectItem value="roundRobin">По кругу</SelectItem>
                <SelectItem value="leastUsed">Меньше всего запросов</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="w-56">
                <span className="flex min-w-0 items-center gap-1">
                  <span className="shrink-0 text-[var(--muted)]">Сортировка</span>
                  <SelectValue className="truncate" />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">По порядку пула</SelectItem>
                <SelectItem value="status">По статусу</SelectItem>
                <SelectItem value="name">По названию</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Add key form */}
        <div className="flex flex-wrap gap-2 border-b border-[var(--hairline)] p-4">
          <Input
            placeholder="Название (необязательно)"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            className="max-w-56"
          />
          <Input
            ref={newKeyRef}
            placeholder="Вставьте новый ключ доступа"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="flex-1"
          />
          <Button variant="outline" onClick={handleAddKey} loading={adding} disabled={adding}>
            <Plus className="mr-2 size-4" strokeWidth={1.5} />
            Добавить
          </Button>
        </div>

        {/* Keys list */}
        {loading && items.length === 0 ? (
          <RowsSkeleton rows={3} />
        ) : canReorder && filteredKeys.length > 0 ? (
          <Reorder.Group
            as="div"
            axis="y"
            values={filteredKeys}
            onReorder={handleReorder}
            className="divide-y divide-[var(--hairline)]"
          >
            {filteredKeys.map((key) => (
              <Reorder.Item
                as="div"
                key={key.id}
                value={key}
                className="flex cursor-grab items-center gap-4 p-4 transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)] active:cursor-grabbing"
              >
                {renderRow(key)}
              </Reorder.Item>
            ))}
          </Reorder.Group>
        ) : (
          <div className="divide-y divide-[var(--hairline)]">
            {filteredKeys.map((key) => (
              <div
                key={key.id}
                className="flex items-center gap-4 p-4 transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)]"
              >
                {renderRow(key)}
              </div>
            ))}

            {filteredKeys.length === 0 && (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p className="text-[13px] text-[var(--muted)]">
                  {items.length === 0 ? 'Пока нет ключей — добавьте первый, чтобы пул заработал' : 'Ключи не найдены'}
                </p>
                {items.length === 0 ? (
                  <Button variant="outline" size="sm" onClick={() => newKeyRef.current?.focus()}>
                    <Plus className="mr-2 size-4" strokeWidth={1.5} />
                    Добавить ключ
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setStatusFilter('all');
                    }}
                  >
                    Сбросить поиск и фильтр
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </Card>

      <p className="text-xs text-[var(--muted)]">
        Строки сортируются по приоритету, первый ключ — главный.
        {canReorder ? ' Перетащите, чтобы изменить порядок.' : ' Очистите поиск и фильтры, чтобы менять порядок.'}
      </p>
      {confirmDialog}
    </div>
  );
}
