'use client';

import { useEffect, useState } from 'react';
import { motion, Reorder } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Search, Filter, MoreHorizontal, RotateCcw, Trash2, Edit, AlertTriangle, CheckCircle, Clock, X } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import {
  addKey,
  applyOpenCodeConfig,
  checkAllKeys,
  checkKey,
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

type KeyState = 'active' | 'paused' | 'error';

const STATUS_CONFIG: Record<KeyState, { label: string; icon: typeof CheckCircle; color: string; bg: string; badge: 'success' | 'warning' | 'danger' }> = {
  active: { label: 'Работает', icon: CheckCircle, color: 'text-[var(--ok)]', bg: 'bg-[var(--ok-bg)]', badge: 'success' },
  paused: { label: 'Пауза', icon: Clock, color: 'text-[var(--warn)]', bg: 'bg-[var(--warn-bg)]', badge: 'warning' },
  error: { label: 'Ошибка', icon: AlertTriangle, color: 'text-[var(--danger)]', bg: 'bg-[var(--danger-bg)]', badge: 'danger' },
};

function keyState(key: KeyStatus): KeyState {
  const exhausted = !!key.exhaustedUntilUtc && new Date(key.exhaustedUntilUtc).getTime() > Date.now();
  if (!key.enabled || exhausted) return 'paused';
  if (key.invalid) return 'error';
  return 'active';
}

function formatUntil(utc: string | null): string | null {
  if (!utc) return null;
  const date = new Date(utc);
  if (Number.isNaN(date.getTime())) return null;
  return `до ${new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(date)}`;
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
  const [settings, setSettings] = useState<SettingsView | null>(null);

  const { data: keys, loading, error, reload } = useKeys();
  const settingsState = useSettings();
  const { addToast } = useToast();

  useEffect(() => {
    if (keys) setItems(keys);
  }, [keys]);

  useEffect(() => {
    if (settingsState.data) setSettings(settingsState.data);
  }, [settingsState.data]);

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

  const handleAddKey = async () => {
    if (!newKey.trim()) {
      addToast({ title: 'Вставьте ключ доступа', type: 'warning' });
      return;
    }
    try {
      await addKey(newLabel.trim() || 'Ключ', newKey.trim());
      setNewLabel('');
      setNewKey('');
      addToast({ title: 'Ключ добавлен', type: 'success' });
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось добавить ключ', description: (err as Error).message, type: 'error' });
    }
  };

  const handleCheckAll = async () => {
    setBusy(true);
    try {
      const results = await checkAllKeys();
      const failed = results.filter((r) => r.status !== 'ok').length;
      await panelSync().catch(() => undefined);
      reload();
      addToast({
        title: failed ? 'Есть проблемные ключи' : 'Все ключи работают',
        description: failed ? `Не прошли: ${failed} из ${results.length}` : undefined,
        type: failed ? 'warning' : 'success',
      });
    } catch (err) {
      addToast({ title: 'Проверка не удалась', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    try {
      const path = await applyOpenCodeConfig();
      addToast({ title: 'Применено в OpenCode', description: path, type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось применить', description: (err as Error).message, type: 'error' });
    }
  };

  const handleResetCooldowns = async () => {
    try {
      await resetCooldowns();
      addToast({ title: 'Паузы сброшены', type: 'success' });
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось сбросить паузы', description: (err as Error).message, type: 'error' });
    }
  };

  const handleCheck = async (id: string) => {
    try {
      const status = await checkKey(id);
      addToast({ title: status, type: 'info' });
      reload();
    } catch (err) {
      addToast({ title: 'Проверка не удалась', description: (err as Error).message, type: 'error' });
    }
  };

  const handleToggle = async (id: string) => {
    try {
      const enabled = await toggleKey(id);
      addToast({ title: enabled ? 'Ключ включён' : 'Ключ выключен', type: 'info' });
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось переключить', description: (err as Error).message, type: 'error' });
    }
  };

  const handleRemove = async (key: KeyStatus) => {
    if (!window.confirm(`Удалить ключ «${key.label}»?`)) return;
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
    setItems(next);
    if (!canReorder) return;
    reorderKeys(next.map((key) => key.id)).catch((err) => {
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
      addToast({ title: 'Не удалось изменить порядок пула', description: (err as Error).message, type: 'error' });
    }
  };

  const renderRow = (key: KeyStatus, i: number) => {
    const state = keyState(key);
    const config = STATUS_CONFIG[state];
    const until = formatUntil(key.exhaustedUntilUtc);
    const editing = editingId === key.id;

    return (
      <>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            {editing ? (
              <Input value={editLabel} onChange={(e) => setEditLabel(e.target.value)} className="h-8 max-w-[220px]" />
            ) : (
              <p className="font-medium truncate">{key.label}</p>
            )}
            <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium', config.badge)}>
              {config.label}
            </span>
            {key.primary && <Badge variant="outline" className="text-xs">главный</Badge>}
            {key.managed && <Badge variant="secondary" className="text-xs">из панели</Badge>}
          </div>
          <div className="flex items-center gap-3 mt-1 text-sm text-[var(--text-2)] flex-wrap">
            <code className="font-mono">{key.masked}</code>
            <span>{key.lastStatus}</span>
            <span>запросов {new Intl.NumberFormat('ru-RU').format(key.requests)}</span>
            <span>ошибок {new Intl.NumberFormat('ru-RU').format(key.failures)}</span>
            {key.avgMs > 0 && <span>ср. {key.avgMs} мс</span>}
            {until && <Badge variant="warning" className="text-xs">{until}</Badge>}
            {key.invalid && <Badge variant="danger" className="text-xs">недействителен</Badge>}
          </div>
          {editing && (
            <div className="mt-2 flex gap-2">
              <Input
                value={editKey}
                onChange={(e) => setEditKey(e.target.value)}
                placeholder="Новый ключ (необязательно)"
                className="h-8 flex-1 max-w-[320px]"
              />
              <Button size="sm" onClick={() => handleSaveEdit(key.id)}>Сохранить</Button>
              <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>Отмена</Button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button variant="ghost" size="icon" onClick={() => (editing ? setEditingId(null) : startEdit(key))} aria-label="Изменить">
            <Edit className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => handleToggle(key.id)} aria-label={key.enabled ? 'Выключить' : 'Включить'}>
            {key.enabled ? <Clock className="size-4" /> : <CheckCircle className="size-4" />}
          </Button>
          <Button variant="ghost" size="icon" onClick={() => handleCheck(key.id)} aria-label="Проверить ключ">
            <RotateCcw className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => handleRemove(key)} aria-label="Удалить">
            <Trash2 className="size-4 text-[var(--danger)]" />
          </Button>
        </div>
      </>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Резервные ключи</h1>
          <p className="text-[var(--muted)]">Пул с автопереключением</p>
        </div>
        <Badge variant={total > 0 && working === total ? 'success' : 'warning'}>
          {loading ? 'Загрузка…' : total === 0 ? 'нет ключей' : `${working} из ${total} работают`}
        </Badge>
      </div>

      {error && (
        <Card className="border-[var(--danger)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reload}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* Pool Status */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-medium">Локальное подключение</h3>
            <p className="text-sm text-[var(--muted)]">
              {settings?.relayConfigured ? 'маршрут настроен' : 'маршрут не настроен'}
              {' · '}
              {settings?.panelBlocked ? 'панель ограничила доступ' : 'доступ активен'}
            </p>
          </div>
          <Badge variant={working > 0 ? 'success' : 'warning'}>{working > 0 ? 'работает' : 'нет доступных'}</Badge>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button onClick={handleApply}>
            <CheckCircle className="size-4 mr-2" />
            Применить в OpenCode
          </Button>
          <Button variant="outline" onClick={handleCheckAll} loading={busy} disabled={busy}>
            <RotateCcw className={clsx('size-4 mr-2', busy && 'animate-spin')} />
            Проверить все
          </Button>
          <Button variant="ghost" onClick={handleResetCooldowns} aria-label="Сбросить паузы">
            <MoreHorizontal className="size-4" />
          </Button>
        </div>
      </Card>

      {/* Failover toggle */}
      <Card>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-medium">Автопереключение</h3>
            <p className="text-sm text-[var(--muted)]">Запрос уйдёт на следующий ключ, если этот исчерпан</p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={failover}
              onChange={(e) => handleFailover(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-[var(--border)] peer-focus:ring-[var(--accent)] peer-focus:ring-2 rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--accent)]"></div>
          </label>
        </div>
      </Card>

      {/* Search and sort */}
      <Card className="p-0">
        <div className="p-4 border-b border-[var(--border)]">
          <div className="flex flex-wrap gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-[var(--muted)]" />
              <Input
                placeholder="Поиск по названию, статусу или маске..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | KeyState)}>
              <SelectTrigger className="w-[150px]">
                <SelectValue placeholder="Статус" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Все статусы</SelectItem>
                <SelectItem value="active">Работает</SelectItem>
                <SelectItem value="paused">Пауза</SelectItem>
                <SelectItem value="error">Ошибка</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Сортировка" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">Порядок пула</SelectItem>
                <SelectItem value="status">По статусу</SelectItem>
                <SelectItem value="name">По названию</SelectItem>
              </SelectContent>
            </Select>
            <Select value={strategy} onValueChange={handleStrategy}>
              <SelectTrigger className="w-[210px]">
                <SelectValue placeholder="Порядок пула" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ordered">По порядку</SelectItem>
                <SelectItem value="roundRobin">По кругу</SelectItem>
                <SelectItem value="leastUsed">Меньше всего запросов</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Add key form */}
        <div className="p-4 border-b border-[var(--border)] flex flex-wrap gap-3">
          <Input
            placeholder="Название (необязательно)"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            className="max-w-[220px]"
          />
          <Input
            placeholder="Вставьте новый ключ доступа"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            className="flex-1"
          />
          <Button onClick={handleAddKey}>
            <Plus className="size-4 mr-2" />
            Добавить
          </Button>
        </div>

        {/* Keys list */}
        {loading && items.length === 0 ? (
          <div className="p-12 text-center text-[var(--muted)]">
            <p>Загрузка…</p>
          </div>
        ) : canReorder && filteredKeys.length > 0 ? (
          <Reorder.Group
            as="div"
            axis="y"
            values={filteredKeys}
            onReorder={handleReorder}
            className="divide-y divide-[var(--border)]"
          >
            {filteredKeys.map((key, i) => (
              <Reorder.Item
                as="div"
                key={key.id}
                value={key}
                className="p-4 flex items-center gap-4 hover:bg-[var(--card-hover)] transition-colors bg-[var(--card)] cursor-grab active:cursor-grabbing"
              >
                {renderRow(key, i)}
              </Reorder.Item>
            ))}
          </Reorder.Group>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {filteredKeys.map((key, i) => (
              <motion.div
                key={key.id}
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                className="p-4 flex items-center gap-4 hover:bg-[var(--card-hover)] transition-colors"
              >
                {renderRow(key, i)}
              </motion.div>
            ))}

            {filteredKeys.length === 0 && (
              <div className="p-12 text-center text-[var(--muted)]">
                <Search className="size-12 mx-auto mb-4 opacity-50" />
                <p>{items.length === 0 ? 'Пока нет ключей — добавьте первый выше.' : 'Ключи не найдены'}</p>
              </div>
            )}
          </div>
        )}
      </Card>

      <p className="text-xs text-[var(--muted)] text-center">
        Строки сортируются по приоритету. Первый ключ — главный.
        {canReorder ? ' Перетащите для изменения порядка.' : ' Очистите поиск и фильтры, чтобы менять порядок.'}
      </p>
    </div>
  );
}
