'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip } from '@/components/ui/tooltip';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Search, Plus, FileText, FolderOpen, Trash2, X, MoreHorizontal } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { clearMemory, deleteMemory, memoryStats, openMemoryFile, revealPath, saveMemory, type MemoryNote } from '@/lib/api';
import { useAppInfo, useLoader, useMemory } from '@/lib/hooks';
import { pluralize } from '@/lib/plural';
import { useConfirm } from '@/components/ui/confirm-dialog';

type NoteKind = 'note' | 'fact' | 'decision' | 'lesson' | 'snippet';

const KIND_CONFIG: Record<NoteKind, { label: string }> = {
  fact: { label: 'факт' },
  decision: { label: 'решение' },
  lesson: { label: 'урок' },
  note: { label: 'заметка' },
  snippet: { label: 'сниппет' },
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

/** `scope` is a Windows path; the list shows the last segment, the tooltip the full path. */
function lastSegment(path: string): string {
  const parts = (path || '').split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : (path || 'без проекта');
}

export function MemoryView() {
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newKind, setNewKind] = useState<NoteKind>('note');
  const [newTags, setNewTags] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState<'all' | NoteKind>('all');
  const [saving, setSaving] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const { addToast } = useToast();
  const { confirm: memoryConfirm, dialog: confirmDialog } = useConfirm();

  const { data: notes, loading, error, reload } = useMemory(query);
  const statsState = useLoader({ key: 'memoryStats', loader: memoryStats, ttl: 5000 });
  const info = useAppInfo();

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchInput), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const list = useMemo(() => notes ?? [], [notes]);
  const stats = statsState.data;

  const scopes = useMemo(() => {
    const set = new Set<string>();
    for (const note of list) if (note.scope) set.add(note.scope);
    return [...set].sort((a, b) => lastSegment(a).localeCompare(lastSegment(b), 'ru'));
  }, [list]);

  const visible = list.filter(
    (note) =>
      (projectFilter === 'all' || note.scope === projectFilter) &&
      (kindFilter === 'all' || kindOf(note) === kindFilter)
  );

  const filtered = projectFilter !== 'all' || kindFilter !== 'all';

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
    const ok = await memoryConfirm({
      title: 'Удалить заметку?',
      description: note.text.length > 140 ? `${note.text.slice(0, 140)}…` : note.text,
      confirmLabel: 'Удалить',
      cancelLabel: 'Отмена',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteMemory(note.id);
      reload();
      statsState.reload();
    } catch (err) {
      addToast({ title: 'Не удалось удалить', description: (err as Error).message, type: 'error' });
    }
  };

  const handleClear = async () => {
    const ok = await memoryConfirm({
      title: 'Очистить всю память?',
      description: 'Действие необратимо.',
      confirmLabel: 'Очистить',
      cancelLabel: 'Отмена',
      danger: true,
    });
    if (!ok) return;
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
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold engrave">Память ассистента</h1>
          <p className="text-[13px] text-[var(--muted)]">Что ассистент уже знает о ваших проектах</p>
        </div>
        <span className="mono shrink-0 text-xs text-[var(--muted)] tabular-nums">
          {stats ? pluralize(stats.total, ['заметка', 'заметки', 'заметок']) : 'загрузка…'}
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

      {/* Memory status */}
      <Card>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Долговременная память</h3>
            <p className="mono text-[13px] text-[var(--muted)] tabular-nums">
              {stats
                ? `${pluralize(stats.projects, ['проект', 'проекта', 'проектов'])} · ${pluralize(stats.total, ['заметка', 'заметки', 'заметок'])} · ${sizeLabel(stats.sizeKb)}`
                : 'загрузка…'}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-2 text-xs text-[var(--text-2)]">
            <span className={cn('led size-1.5 rounded-full', statsState.error ? 'bg-[var(--warn)]' : 'bg-[var(--ok)]')} aria-hidden />
            {statsState.error ? 'недоступно' : 'работает'}
          </span>
        </div>

        <div className="mb-4 space-y-3">
          <textarea
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="Что запомнить? Например: «в этом проекте API на FastAPI»"
            rows={3}
            className="mono max-h-40 min-h-20 w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-transparent focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          />
          <div className="flex flex-wrap gap-3">
            <Select value={newKind} onValueChange={(v) => setNewKind(v as NoteKind)}>
              <SelectTrigger className="w-44">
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
              className="min-w-48 flex-1"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={handleSave} loading={saving} disabled={saving || !newNote.trim()}>
            <Plus className="mr-2 size-4" strokeWidth={1.5} />
            Сохранить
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
              <div role="menu" className="plate absolute left-0 top-full z-20 mt-1 w-52 rounded-lg p-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); void handleOpenFile(); }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] text-[var(--text-2)] transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)] hover:text-[var(--text)]"
                >
                  <FileText className="size-4" strokeWidth={1.5} />
                  Открыть файл
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); void handleOpenFolder(); }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] text-[var(--text-2)] transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)] hover:text-[var(--text)]"
                >
                  <FolderOpen className="size-4" strokeWidth={1.5} />
                  Открыть папку
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); void handleClear(); }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] text-[var(--text-2)] transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)] hover:text-[var(--text)]"
                >
                  <Trash2 className="size-4" strokeWidth={1.5} />
                  Очистить
                </button>
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Notes list */}
      <Card>
        <div className="mb-4 flex items-baseline justify-between gap-4">
          <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Заметки</h3>
          <span className="text-xs text-[var(--muted)]">сначала новые</span>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" strokeWidth={1.5} />
            <Input
              placeholder="Поиск по заметкам"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="pl-10"
            />
          </div>
          <Select value={kindFilter} onValueChange={(v) => setKindFilter(v as 'all' | NoteKind)}>
            <SelectTrigger className="w-40">
              <span className="flex min-w-0 items-center gap-1">
                <span className="shrink-0 text-[var(--muted)]">Тип</span>
                <SelectValue className="truncate" />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Все типы</SelectItem>
              {KIND_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="w-52">
              <span className="flex min-w-0 items-center gap-1">
                <span className="shrink-0 text-[var(--muted)]">Проект</span>
                <SelectValue className="truncate" />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Все проекты</SelectItem>
              {scopes.map((scope) => (
                <SelectItem key={scope} value={scope}>{lastSegment(scope)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          {visible.map((note) => {
            const config = KIND_CONFIG[kindOf(note)];
            return (
              <div
                key={note.id}
                className="flex items-start gap-3 rounded-lg p-3 transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)]"
              >
                <span className="mono mt-0.5 shrink-0 text-xs text-[var(--muted)]">{config.label}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{note.text}</p>
                  <div className="mono mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                    <Tooltip label={note.scope || 'без проекта'} side="top">
                      <span>{lastSegment(note.scope)}</span>
                    </Tooltip>
                    <span>·</span>
                    <span className="tabular-nums">{dateLabel(note.at)}</span>
                    {note.tags.map((tag) => (
                      <span key={tag}>#{tag}</span>
                    ))}
                  </div>
                </div>
                <Button variant="ghost" size="icon" onClick={() => handleDelete(note)} aria-label="Удалить">
                  <X className="size-4" strokeWidth={1.5} />
                </Button>
              </div>
            );
          })}

          {!loading && visible.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <p className="text-[13px] text-[var(--muted)]">{query || filtered ? 'Ничего не найдено' : 'Пока пусто — память наполнится сама'}</p>
              {(query || filtered) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearchInput('');
                    setProjectFilter('all');
                    setKindFilter('all');
                  }}
                >
                  Сбросить поиск и фильтр
                </Button>
              )}
            </div>
          )}

          {loading && list.length === 0 && <RowsSkeleton rows={3} />}
        </div>
      </Card>

      <p className="text-[13px] text-[var(--muted)]">
        Ассистент сам вызывает поиск и сохранение через MCP. Здесь видно всё, что он записал.
      </p>
      {confirmDialog}
    </div>
  );
}
