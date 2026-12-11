'use client';

import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Play, RotateCcw, Terminal, Settings, FolderOpen, ExternalLink, Clock } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';

const QUICK_ACTIONS = [
  { id: 'opencode', label: 'OpenCode', desc: 'Агент в терминале и приложении', icon: Play, color: 'from-purple-500 to-purple-700', action: () => {} },
  { id: 'restart', label: 'Перезапустить', desc: 'Подхватить новый конфиг', icon: RotateCcw, color: 'from-blue-500 to-blue-700', action: () => {} },
  { id: 'terminal', label: 'Терминал', desc: 'В рабочей папке проекта', icon: Terminal, color: 'from-green-500 to-green-700', action: () => {} },
  { id: 'config', label: 'Конфиг OpenCode', desc: 'opencode.json', icon: Settings, color: 'from-orange-500 to-orange-700', action: () => {} },
];

const RECENT_PROJECTS = [
  { name: 'Проект по умолчанию', path: 'Документы', time: '5 минут назад' },
  { name: 'tokenhub-react', path: 'Документы', time: 'вчера' },
  { name: 'landing', path: 'Рабочий стол', time: '8 декабря' },
];

export function LaunchView() {
  const { addToast } = useToast();

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-semibold">Быстрый запуск</h1>
        <p className="text-[var(--muted)]">Один клик — и всё открыто</p>
      </div>

      {/* Quick actions tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {QUICK_ACTIONS.map((action, i) => (
          <motion.button
            key={action.id}
            whileHover={{ y: -4, scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => addToast({ title: `Запуск: ${action.label}`, type: 'info' })}
            className={cn(
              'relative p-5 rounded-xl border transition-all text-left group',
              'bg-[var(--card)] border-[var(--border)] hover:bg-[var(--card-hover)] hover:border-[var(--border-strong)]'
            )}
            style={{ background: `linear-gradient(135deg, ${action.color.split(' ')[1]}20, ${action.color.split(' ')[3]}20)` }}
          >
            <div
              className="w-12 h-12 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{ background: action.color }}
            >
              <action.icon className="size-6 text-white" />
            </div>
            <div className="mt-4">
              <p className="font-medium">{action.label}</p>
              <p className="text-sm text-[var(--muted)] mt-1">{action.desc}</p>
            </div>
            <span className="absolute bottom-4 right-4 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--muted)]">
              <ExternalLink className="size-4" />
            </span>
          </motion.button>
        ))}
      </div>

      {/* Recent projects */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-medium">Недавние проекты</h3>
          <span className="text-xs text-[var(--muted)]">папка запоминается при запуске агента или терминала</span>
        </div>

        <div className="space-y-3">
          {RECENT_PROJECTS.map((project, i) => (
            <motion.div
              key={project.name}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.05 }}
              className="flex items-center justify-between p-3 rounded-lg hover:bg-[var(--card-hover)] transition-colors border border-[var(--border)]"
            >
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border)] flex items-center justify-center">
                  <FolderOpen className="size-5 text-[var(--accent)]" />
                </div>
                <div>
                  <p className="font-medium truncate max-w-[300px]">{project.name}</p>
                  <p className="text-sm text-[var(--muted)] flex items-center gap-2">
                    <span>{project.path}</span>
                    <span>·</span>
                    <span>{project.time}</span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button variant="ghost" size="sm" onClick={() => addToast({ title: `Открываю ${project.name}...`, type: 'info' })}>
                  <FolderOpen className="size-3 mr-1" />
                  Открыть
                </Button>
                <Button variant="ghost" size="sm" onClick={() => addToast({ title: `Запускаю агент в ${project.name}...`, type: 'info' })}>
                  <Play className="size-3 mr-1" />
                  Агент
                </Button>
              </div>
            </motion.div>
          ))}
        </div>
      </Card>

      <p className="text-xs text-[var(--muted)] text-center">
        Папка запоминается, когда вы запускаете в ней агента или терминал.
      </p>
    </div>
  );
}