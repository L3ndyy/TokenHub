'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Play, RotateCcw, Terminal, Settings, FolderOpen, ExternalLink, Clock, FileArchive, Download } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import {
  applyOpenCodeConfig,
  getOpenCodeStatus,
  importSkillFolder,
  openConfigFile,
  openOpenCode,
  openTerminal,
  restartOpenCode,
  revealPath,
  safeEndpoint,
  type OpenCodeStatus,
} from '@/lib/api';
import { useAppInfo } from '@/lib/hooks';

export function LaunchView() {
  const { addToast } = useToast();
  const info = useAppInfo();
  const [status, setStatus] = useState<OpenCodeStatus | null>(null);
  const [importPath, setImportPath] = useState('');
  const [busy, setBusy] = useState(false);

  const dataDir = info.data?.dataDir ?? '';
  const configPath = info.data?.configPath ?? null;

  const loadStatus = () => {
    getOpenCodeStatus().then(setStatus).catch(() => undefined);
  };

  useEffect(() => {
    loadStatus();
  }, [info.data]);

  const run = async (label: string, action: () => Promise<unknown>) => {
    try {
      const result = await action();
      addToast({ title: label, description: typeof result === 'string' ? result : undefined, type: 'success' });
      loadStatus();
    } catch (err) {
      addToast({ title: 'Действие не удалось', description: (err as Error).message, type: 'error' });
    }
  };

  const handleImport = async () => {
    if (!importPath.trim()) {
      addToast({ title: 'Укажите путь к папке со скиллом', type: 'warning' });
      return;
    }
    setBusy(true);
    try {
      const copied = await importSkillFolder(importPath.trim());
      addToast({ title: 'Скилл импортирован', description: `Скопировано файлов: ${copied}`, type: 'success' });
      setImportPath('');
    } catch (err) {
      addToast({ title: 'Не удалось импортировать', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const QUICK_ACTIONS = [
    { id: 'opencode', label: 'OpenCode', desc: 'Агент в терминале и приложении', icon: Play, color: 'from-purple-500 to-purple-700', action: () => run('OpenCode запущен', openOpenCode) },
    { id: 'restart', label: 'Перезапустить', desc: 'Подхватить новый конфиг', icon: RotateCcw, color: 'from-blue-500 to-blue-700', action: () => run('OpenCode перезапущен', restartOpenCode) },
    { id: 'terminal', label: 'Терминал', desc: 'В папке данных TokenHub', icon: Terminal, color: 'from-green-500 to-green-700', action: () => run('Терминал открыт', () => openTerminal(dataDir)) },
    { id: 'config', label: 'Конфиг OpenCode', desc: 'opencode.json', icon: Settings, color: 'from-orange-500 to-orange-700', action: () => run('Открываю конфиг', openConfigFile) },
    { id: 'apply', label: 'Применить настройки', desc: 'Записать маршрут в OpenCode', icon: Download, color: 'from-teal-500 to-teal-700', action: () => run('Настройки применены', applyOpenCodeConfig) },
  ];

  const RECENT_PROJECTS = [
    { name: 'Папка данных TokenHub', path: dataDir, kind: 'Папка с настройками и памятью' },
    ...(configPath ? [{ name: 'opencode.json', path: configPath, kind: 'Конфигурация OpenCode' }] : []),
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-semibold">Быстрый запуск</h1>
        <p className="text-[var(--muted)]">Один клик — и всё открыто</p>
      </div>

      {info.error && (
        <Card className="border-[var(--danger)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-[var(--danger)]">Не удалось получить данные: {info.error}</p>
            <Button variant="outline" size="sm" onClick={info.reload}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* OpenCode status */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-medium">OpenCode</h3>
            <p className="text-sm text-[var(--muted)]">
              {status?.running ? 'запущен' : 'не запущен'} · маршрут {safeEndpoint(status?.baseUrl)}
            </p>
          </div>
          <Badge variant={status?.running ? 'success' : 'warning'}>{status?.running ? 'работает' : 'остановлен'}</Badge>
        </div>
        <div className="space-y-2 text-sm">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--muted)]">Путь к OpenCode</span>
            <span className="font-medium truncate">{status?.exePath ?? 'не найден'}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--muted)]">Файл конфигурации</span>
            <span className="font-medium truncate">{status?.configPath ?? '—'}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--muted)]">Токен</span>
            <span className="font-medium">{status?.tokenSet ? 'установлен' : 'не задан'}</span>
          </div>
        </div>
      </Card>

      {/* Quick actions tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {QUICK_ACTIONS.map((action) => (
          <motion.button
            key={action.id}
            whileHover={{ y: -4, scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={action.action}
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

      {/* Real paths */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-medium">Файлы и папки</h3>
          <span className="text-xs text-[var(--muted)]">реальные пути на компьютере</span>
        </div>

        <div className="space-y-3">
          {RECENT_PROJECTS.map((project, i) => (
            <motion.div
              key={project.path || project.name}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.05 }}
              className="flex items-center justify-between p-3 rounded-lg hover:bg-[var(--card-hover)] transition-colors border border-[var(--border)]"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border)] flex items-center justify-center">
                  <FolderOpen className="size-5 text-[var(--accent)]" />
                </div>
                <div className="min-w-0">
                  <p className="font-medium truncate max-w-[300px]">{project.name}</p>
                  <p className="text-sm text-[var(--muted)] flex items-center gap-2">
                    <span className="truncate">{project.kind}</span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button variant="ghost" size="sm" onClick={() => run('Открываю папку', () => revealPath(project.path))} disabled={!project.path}>
                  <FolderOpen className="size-3 mr-1" />
                  Открыть папку
                </Button>
                <Button variant="ghost" size="sm" onClick={() => run('Терминал открыт', () => openTerminal(project.path))} disabled={!project.path}>
                  <Terminal className="size-3 mr-1" />
                  Терминал здесь
                </Button>
              </div>
            </motion.div>
          ))}

          {RECENT_PROJECTS.length === 0 && (
            <div className="p-8 text-center text-[var(--muted)]">
              <FolderOpen className="size-12 mx-auto mb-4 opacity-50" />
              <p>{info.loading ? 'Загрузка…' : 'Пути недоступны'}</p>
            </div>
          )}
        </div>
      </Card>

      {/* Import skill */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-medium flex items-center gap-2">
            <FileArchive className="size-5" />
            Импортировать скилл из папки
          </h3>
        </div>
        <div className="flex flex-wrap gap-3">
          <Input
            placeholder="Путь к папке со скиллом"
            value={importPath}
            onChange={(e) => setImportPath(e.target.value)}
            className="flex-1 min-w-[240px]"
          />
          <Button onClick={handleImport} loading={busy} disabled={busy}>
            <Download className="size-4 mr-2" />
            Импортировать
          </Button>
        </div>
        <p className="text-sm text-[var(--muted)] mt-3">
          Укажите папку с файлом SKILL.md — TokenHub скопирует файлы и не попросит перезапуска.
        </p>
      </Card>

      <p className="text-xs text-[var(--muted)] text-center">
        Папка запоминается, когда вы запускаете в ней агента или терминал.
      </p>
    </div>
  );
}
