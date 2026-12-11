'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Search, Plus, FileText, FolderOpen, Trash2, Sparkles, Brain } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';

const MEMORY_NOTES = [
  { id: '1', type: 'fact', title: 'Панель живёт на panel.postroenie.online', project: 'TokenHub', date: '10 декабря' },
  { id: '2', type: 'decision', title: 'В РФ ходим только через релей, workers.dev заблокирован', project: 'TokenHub', date: '8 декабря' },
  { id: '3', type: 'lesson', title: 'Перед деплоем панели гасить next dev — конфликт за .next', project: 'TokenHub', date: '7 декабря' },
  { id: '4', type: 'fact', title: 'OpenCode конфиг лежит в ~/.config/opencode/opencode.json', project: 'OpenCode', date: '5 декабря' },
  { id: '5', type: 'decision', title: 'Только бесплатные модели по умолчанию', project: 'TokenHub', date: '3 декабря' },
];

type NoteType = 'fact' | 'decision' | 'lesson';

const TYPE_CONFIG: Record<NoteType, { label: string; icon: typeof Brain; color: string; bg: string; badge: 'info' | 'default' | 'warning' }> = {
  fact: { label: 'факт', icon: Brain, color: 'text-[var(--info)]', bg: 'bg-[var(--info-bg)]', badge: 'info' },
  decision: { label: 'решение', icon: Sparkles, color: 'text-[var(--accent)]', bg: 'bg-[var(--accent-soft)]', badge: 'default' },
  lesson: { label: 'урок', icon: FileText, color: 'text-[var(--warn)]', bg: 'bg-[var(--warn-bg)]', badge: 'warning' },
};

export function MemoryView() {
  const [search, setSearch] = useState('');
  const [newNote, setNewNote] = useState('');
  const { addToast } = useToast();

  const filteredNotes = MEMORY_NOTES.filter(note =>
    note.title.toLowerCase().includes(search.toLowerCase()) ||
    note.project.toLowerCase().includes(search.toLowerCase())
  );

  const handleSave = () => {
    if (!newNote.trim()) return;
    addToast({ title: 'Заметка сохранена', description: newNote.slice(0, 50), type: 'success' });
    setNewNote('');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Память</h1>
          <p className="text-[var(--muted)]">Что ассистент уже знает о ваших проектах</p>
        </div>
        <Badge variant="success">128 заметок</Badge>
      </div>

      {/* Memory status */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-medium">Долговременная память</h3>
            <p className="text-sm text-[var(--muted)]">6 проектов · 128 заметок · 2,4 МБ</p>
          </div>
          <Badge variant="success">работает</Badge>
        </div>

        <div className="mb-4">
          <textarea
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="Что запомнить? Например: «в этом проекте API на FastAPI»"
            rows={3}
            className="w-full rounded-lg border bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] placeholder:text-[var(--muted)] border-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:border-transparent resize-y min-h-[80px] max-h-[160px]"
          />
        </div>

        <div className="flex flex-wrap gap-3">
          <Button onClick={handleSave}>
            <Plus className="size-4 mr-2" />
            Сохранить
          </Button>
          <Button variant="outline" onClick={() => addToast({ title: 'Открываю файл памяти...', type: 'info' })}>
            <FileText className="size-4 mr-2" />
            Открыть файл
          </Button>
          <Button variant="outline" onClick={() => addToast({ title: 'Открываю папку...', type: 'info' })}>
            <FolderOpen className="size-4 mr-2" />
            Открыть папку
          </Button>
          <Button variant="ghost" onClick={() => addToast({ title: 'Очистка памяти...', type: 'warning' })}>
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
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10 max-w-xs"
          />
        </div>

        <div className="space-y-2">
          {filteredNotes.map((note, i) => {
            const config = TYPE_CONFIG[note.type as NoteType];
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
                  <p className="font-medium truncate">{note.title}</p>
                  <p className="text-sm text-[var(--muted)] mt-0.5">{note.project} · {note.date}</p>
                </div>
              </motion.div>
            );
          })}

          {filteredNotes.length === 0 && (
            <div className="p-8 text-center text-[var(--muted)]">
              <Search className="size-12 mx-auto mb-4 opacity-50" />
              <p>Ничего не найдено</p>
            </div>
          )}

          {MEMORY_NOTES.length === 0 && (
            <div className="p-8 text-center text-[var(--muted)]">
              <Brain className="size-12 mx-auto mb-4 opacity-50" />
              <p>Пока пусто — память наполнится сама.</p>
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