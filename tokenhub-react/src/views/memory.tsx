'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Search, Plus, FileText, FolderOpen, Trash2, Sparkles, Brain, X } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { clearMemory, deleteMemory, memoryStats, openMemoryFile, revealPath, saveMemory, type MemoryNote } from '@/lib/api';
import { useAppInfo, useLoader, useMemory } from '@/lib/hooks';

type NoteKind = 'note' | 'fact' | 'decision' | 'lesson' | 'snippet';

const KIND_CONFIG: Record<NoteKind, { label: string; icon: typeof Brain; color: string; bg: string; badge: 'info' | 'default' | 'warning' | 'secondary' }> = {
  fact: { label: 'факт', icon: Brain, color: 'text-[var(--info)]', bg: 'bg-[var(--info-bg)]', badge: 'info' },
  decision: { label: 'решение', icon: Sparkles, color: 'text-[var(--accent)]', bg: 'bg-[var(--accent-soft)]', badge: 'default' },
  lesson: { label: 'урок', icon: FileText, color: 'text-[var(--warn)]', bg: 'bg-[var(--warn-bg)]', badge: 'warning' },
  note: { label: 'заметка', icon: Brain, color: 'text-[var(--muted)]', bg: 'bg-[var(--bg-subtle)]', badge: 'secondary' },
  snippet: { label: 'сниппет', icon: FileText, color: 'text-[var(--muted)]', bg: 'bg-[var(--bg-subtle)]', badge: 'secondary' },
};

const KIND_OPTIONS: { value: NoteKind; label: string }[] = [
  { value: 'fact', label: 'Факт' },
  { value: 'decision', label: 'Решение' },
  { value: 'lesson', label: 'Урок' },
  { value: 'note', label: 'Заметка' },
];

function kindOf(note: MemoryNote): NoteKind {
  const kind = (note.kind || 'note') as NoteKind;
  return KIND_CONFIG[kind] ? kind : 'note';
}

function sizeLabel(kb: number): string {
  if (kb >= 1024) return `${(kb / 1024).toFixed(2)} МБ`;
  return `${kb} КБ`;
}

function dateLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date);
}

export function MemoryView() {
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newKind, setNewKind] = useState<NoteKind>('note');
  const [newTags, setNewTags] = useState('');
  const [saving, setSaving] = useState(false);
  const { addToast } = useToast();

  const { data: notes, loading, error, reload } = useMemory(query);
  const statsState = useLoader({ key: 'memoryStats', loader: memoryStats, ttl: 5000 });
  const info = useAppInfo();

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchInput), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const list = notes ?? [];
  const stats = statsState.data;

  const handleSave = async () => {
    if (!newNote.trim()) return;
    setSaving(true);
    try {
      const tags = newTags.split(',').map((tag) => tag.trim()).filter(Boolean);
      await saveMemory({ text: newNote.trim(), kind: newKind, tags });
      setNewNote('');
      setNewTags('');
      addToast({ title: 'Заметка сохранена', type: 'success' });
      reload();
      statsState.reload();
    } catch (err) {
      addToast({ title: 'Не удалось сохранить', description: (err as Error).message, type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (note: MemoryNote) => {
    try {
      await deleteMemory(note.id);
      reload();
      statsState.reload();
    } catch (err) {
      addToast({ title: 'Не удалось удалить', description: (err as Error).message, type: 'error' });
    }
  };

  const handleClear = async () => {
    if (!window.confirm('Очистить всю память? Действие необратимо.')) return;
    try {
      await clearMemory();
      addToast({ title: 'Память очищена', type: 'success' });
      reload();
      statsState.reload();
    } catch (err) {
      addToast({ title: 'Не удалось очистить', description: (err as Error).message, type: 'error' });
    }
  };

  const handleOpenFile = async () => {
    try {
      await openMemoryFile();
    } catch (err) {
      addToast({ title: 'Не удалось открыть файл', description: (err as Error).message, type: 'error' });
    }
  };

  const handleOpenFolder = async () => {
    const path = info.data?.memoryFile;
    if (!path) {
      addToast({ title: 'Путь к файлу памяти недоступен', type: 'warning' });
      return;
    }
    try {
      await revealPath(path);
    } catch (err) {
      addToast({ title: 'Не удалось открыть папку', description: (err as Error).message, type: 'error' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Память</h1>
          <p className="text-[var(--muted)]">Что ассистент уже знает о ваших проектах</p>
        </div>
        <Badge variant="success">{stats ? `${stats.total} заметок` : 'Загрузка…'}</Badge>
      </div>

      {error && (
        <Card className="border-[var(--danger)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reload}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* Memory status */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-medium">Долговременная память</h3>
            <p className="text-sm text-[var(--muted)]">
              {stats ? `${stats.projects} проектов · ${stats.total} заметок · ${sizeLabel(stats.sizeKb)}` : 'Загрузка…'}
            </p>
          </div>
          <Badge variant={statsState.error ? 'warning' : 'success'}>{statsState.error ? 'недоступно' : 'работает'}</Badge>
        </div>

        <div className="mb-4 space-y-3">
          <textarea
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="Что запомнить? Например: «в этом проекте API на FastAPI»"
            rows={3}
            className="w-full rounded-lg border bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] placeholder:text-[var(--muted)] border-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:border-transparent resize-y min-h-[80px] max-h-[160px]"
          />
          <div className="flex flex-wrap gap-3">
            <Select value={newKind} onValueChange={(v) => setNewKind(v as NoteKind)}>
              <SelectTrigger className="w-[170px]">
                <SelectValue placeholder="Тип" />
              </SelectTrigger>
              <SelectContent>
                {KIND_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              placeholder="Теги через запятую"
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              className="flex-1 min-w-[200px]"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <Button onClick={handleSave} loading={saving} disabled={saving || !newNote.trim()}>
            <Plus className="size-4 mr-2" />
            Сохранить
          </Button>
          <Button variant="outline" onClick={handleOpenFile}>
            <FileText className="size-4 mr-2" />
            Открыть файл
          </Button>
          <Button variant="outline" onClick={handleOpenFolder}>
            <FolderOpen className="size-4 mr-2" />
            Открыть папку
          </Button>
          <Button variant="ghost" onClick={handleClear}>
            <Trash2 className="size-4 mr-2" />
            Очистить
          </Button>
        </div>
      </Card>

      {/* Notes list */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-medium">Заметки</h3>
          <Badge variant="secondary">сначала новые</Badge>
        </div>

        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-[var(--muted)]" />
          <Input
            placeholder="Поиск по заметкам"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="pl-10 max-w-xs"
          />
        </div>

        <div className="space-y-2">
          {list.map((note, i) => {
            const config = KIND_CONFIG[kindOf(note)];
            return (
              <motion.div
                key={note.id}
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.03 }}
                className="flex items-start gap-3 p-3 rounded-lg hover:bg-[var(--card-hover)] transition-colors"
              >
                <Badge variant={config.badge} className="flex-shrink-0 mt-0.5">
                  {config.icon && <config.icon className="size-3 mr-1" />}
                  {config.label}
                </Badge>
                <div className="flex-1 min-w-0">
                  <p className="font-medium">{note.text}</p>
                  <div className="flex items-center gap-2 flex-wrap mt-1 text-sm text-[var(--muted)]">
                    <span>{note.scope || 'без проекта'}</span>
                    <span>·</span>
                    <span>{dateLabel(note.at)}</span>
                    {note.tags.map((tag) => (
                      <Badge key={tag} variant="outline" className="text-xs">{tag}</Badge>
                    ))}
                  </div>
                </div>
                <Button variant="ghost" size="icon" onClick={() => handleDelete(note)} aria-label="Удалить">
                  <X className="size-4" />
                </Button>
              </motion.div>
            );
          })}

          {!loading && list.length === 0 && (
            <div className="p-8 text-center text-[var(--muted)]">
              {query ? (
                <>
                  <Search className="size-12 mx-auto mb-4 opacity-50" />
                  <p>Ничего не найдено</p>
                </>
              ) : (
                <>
                  <Brain className="size-12 mx-auto mb-4 opacity-50" />
                  <p>Пока пусто — память наполнится сама.</p>
                </>
              )}
            </div>
          )}

          {loading && list.length === 0 && (
            <div className="p-8 text-center text-[var(--muted)]">
              <p>Загрузка…</p>
            </div>
          )}
        </div>
      </Card>

      <p className="text-sm text-[var(--muted)] text-center">
        Ассистент сам вызывает поиск и сохранение через MCP. Здесь видно всё, что он записал.
      </p>
    </div>
  );
}
