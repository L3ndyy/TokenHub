'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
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

const KEYS = [
  { id: '1', label: 'Основной', masked: '••••nfcc', status: 'active', lastCheck: '2 мин назад', requests: 1247, errors: 12 },
  { id: '2', label: 'Резерв', masked: '••••x4Hq', status: 'active', lastCheck: '14:20', requests: 892, errors: 3 },
  { id: '3', label: 'Старый', masked: '••••9dK2', status: 'paused', lastCheck: 'вчера', requests: 2104, errors: 45, pauseUntil: '12 мин' },
  { id: '4', label: 'Запасной', masked: '••••ae81', status: 'error', lastCheck: 'вчера', requests: 567, errors: 23, error: '401 Unauthorized' },
];

type KeyStatus = 'active' | 'paused' | 'error';

const STATUS_CONFIG: Record<KeyStatus, { label: string; icon: typeof CheckCircle; color: string; bg: string; badge: 'success' | 'warning' | 'danger' }> = {
  active: { label: 'Работает', icon: CheckCircle, color: 'text-[var(--ok)]', bg: 'bg-[var(--ok-bg)]', badge: 'success' },
  paused: { label: 'Пауза', icon: Clock, color: 'text-[var(--warn)]', bg: 'bg-[var(--warn-bg)]', badge: 'warning' },
  error: { label: 'Ошибка', icon: AlertTriangle, color: 'text-[var(--danger)]', bg: 'bg-[var(--danger-bg)]', badge: 'danger' },
};

export function KeysView() {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('manual');
  const [failover, setFailover] = useState(true);
  const { addToast } = useToast();

  const filteredKeys = KEYS.filter(k =>
    k.label.toLowerCase().includes(search.toLowerCase()) ||
    k.masked.includes(search) ||
    k.status.includes(search.toLowerCase())
  );

  const handleAddKey = () => {
    addToast({ title: 'Добавление ключа', description: 'Вставьте ключ в поле выше', type: 'info' });
  };

  const handleCheckAll = () => {
    addToast({ title: 'Проверка всех ключей запущена', type: 'info' });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Резервные ключи</h1>
          <p className="text-[var(--muted)]">Пул с автопереключением</p>
        </div>
        <Badge variant="success">8 из 8 работают</Badge>
      </div>

      {/* Pool Status */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-medium">Локальное подключение</h3>
            <p className="text-sm text-[var(--muted)]">последняя проверка 2 минуты назад</p>
          </div>
          <Badge variant="success">работает</Badge>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => addToast({ title: 'Применяю в OpenCode...', type: 'info' })}>
            <CheckCircle className="size-4 mr-2" />
            Применить в OpenCode
          </Button>
          <Button variant="outline" onClick={handleCheckAll}>
            <RotateCcw className="size-4 mr-2" />
            Проверить все
          </Button>
          <Button variant="ghost">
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
              onChange={(e) => setFailover(e.target.checked)}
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
          </div>
        </div>

        {/* Add key form */}
        <div className="p-4 border-b border-[var(--border)] flex gap-3">
          <Input
            placeholder="Вставьте новый ключ доступа"
            className="flex-1"
          />
          <Button onClick={handleAddKey}>
            <Plus className="size-4 mr-2" />
            Добавить
          </Button>
        </div>

        {/* Keys list */}
        <div className="divide-y divide-[var(--border)]">
          {filteredKeys.map((key, i) => (
            <motion.div
              key={key.id}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.05 }}
              className="p-4 flex items-center gap-4 hover:bg-[var(--card-hover)] transition-colors"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-medium truncate">{key.label}</p>
                  <span className={cn(
                    'px-2 py-0.5 rounded-full text-xs font-medium',
                    STATUS_CONFIG[key.status as KeyStatus].badge
                  )}>
                    {STATUS_CONFIG[key.status as KeyStatus].label}
                  </span>
                </div>
                <div className="flex items-center gap-3 mt-1 text-sm text-[var(--text-2)]">
                  <code className="font-mono">{key.masked}</code>
                  <span>{key.lastCheck}</span>
                  {key.pauseUntil && (
                    <Badge variant="warning" className="text-xs">{key.pauseUntil}</Badge>
                  )}
                  {key.error && (
                    <Badge variant="danger" className="text-xs">{key.error}</Badge>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button variant="ghost" size="icon" onClick={() => addToast({ title: 'Редактирование...', type: 'info' })}>
                  <Edit className="size-4" />
                </Button>
                {key.status === 'paused' && (
                  <Button variant="ghost" size="icon" onClick={() => addToast({ title: 'Включаю ключ...', type: 'info' })}>
                    <RotateCcw className="size-4" />
                  </Button>
                )}
                {key.status === 'error' && (
                  <Button variant="ghost" size="icon" onClick={() => addToast({ title: 'Проверяю ключ...', type: 'info' })}>
                    <RotateCcw className="size-4" />
                  </Button>
                )}
                <Button variant="ghost" size="icon" onClick={() => addToast({ title: 'Удаление...', type: 'warning' })}>
                  <Trash2 className="size-4 text-[var(--danger)]" />
                </Button>
              </div>
            </motion.div>
          ))}

          {filteredKeys.length === 0 && (
            <div className="p-12 text-center text-[var(--muted)]">
              <Search className="size-12 mx-auto mb-4 opacity-50" />
              <p>Ключи не найдены</p>
            </div>
          )}
        </div>
      </Card>

      <p className="text-xs text-[var(--muted)] text-center">
        Строки сортируются по приоритету. Первый ключ — главный. Перетащите для изменения порядка.
      </p>
    </div>
  );
}