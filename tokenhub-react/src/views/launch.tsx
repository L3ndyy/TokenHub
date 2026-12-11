'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Play, RotateCcw, Terminal, Settings, FolderOpen, Download } from 'lucide-react';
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
    { id: 'opencode', label: 'OpenCode', desc: 'Агент в терминале и приложении', icon: Play, action: () => run('OpenCode запущен', openOpenCode) },
    { id: 'restart', label: 'Перезапустить', desc: 'Подхватить новый конфиг', icon: RotateCcw, action: () => run('OpenCode перезапущен', restartOpenCode) },
    { id: 'terminal', label: 'Терминал', desc: 'В папке данных TokenHub', icon: Terminal, action: () => run('Терминал открыт', () => openTerminal(dataDir)) },
    { id: 'config', label: 'Конфиг OpenCode', desc: 'opencode.json', icon: Settings, action: () => run('Открываю конфиг', openConfigFile) },
    { id: 'apply', label: 'Применить настройки', desc: 'Записать маршрут в OpenCode', icon: Download, action: () => run('Настройки применены', applyOpenCodeConfig) },
  ];

  const RECENT_PROJECTS = [
    { name: 'Папка данных TokenHub', path: dataDir, kind: 'Папка с настройками и памятью' },
    ...(configPath ? [{ name: 'opencode.json', path: configPath, kind: 'Конфигурация OpenCode' }] : []),
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-[22px] font-semibold engrave">Быстрый запуск</h1>
        <p className="text-[13px] text-[var(--muted)]">Открытие OpenCode, терминала и файлов</p>
      </div>

      {info.error && (
        <Card className="border-[var(--danger-bd)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[13px] text-[var(--danger)]">Не удалось получить данные: {info.error}</p>
            <Button variant="outline" size="sm" onClick={info.reload}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* OpenCode status */}
      <Card>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">OpenCode</h3>
            <p className="text-[13px] text-[var(--muted)]">
              {status?.running ? 'запущен' : 'не запущен'} · маршрут {safeEndpoint(status?.baseUrl)}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-2 text-xs text-[var(--text-2)]">
            <span className={cn('led size-1.5 rounded-full', status?.running ? 'bg-[var(--ok)]' : 'bg-[var(--muted)]')} aria-hidden />
            {status?.running ? 'работает' : 'остановлен'}
          </span>
        </div>
        <div className="space-y-2 text-[13px]">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--muted)]">Путь к OpenCode</span>
            <span className="mono truncate text-[var(--text-2)]">{status?.exePath ?? 'не найден'}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--muted)]">Файл конфигурации</span>
            <span className="mono truncate text-[var(--text-2)]">{status?.configPath ?? '—'}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--muted)]">Токен</span>
            <span className="text-[var(--text-2)]">{status?.tokenSet ? 'установлен' : 'не задан'}</span>
          </div>
        </div>
      </Card>

      {/* Quick actions tiles */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {QUICK_ACTIONS.map((action) => (
          <button
            key={action.id}
            type="button"
            onClick={action.action}
            className={cn(
              'flex flex-col items-start gap-3 rounded-lg border border-[var(--hairline)] bg-[var(--card)] p-4 text-left',
              'transition-colors duration-[120ms] ease-out hover:border-[var(--border-strong)] hover:bg-[var(--card-hover)] active:translate-y-px'
            )}
          >
            <span className="flex size-9 items-center justify-center rounded bg-[var(--bg-subtle)]">
              <action.icon className="size-[18px] text-[var(--text-2)]" strokeWidth={1.5} />
            </span>
            <span>
              <span className="block font-medium">{action.label}</span>
              <span className="mt-0.5 block text-[13px] text-[var(--muted)]">{action.desc}</span>
            </span>
          </button>
        ))}
      </div>

      {/* Real paths */}
      <Card>
        <div className="mb-4 flex items-baseline justify-between gap-4">
          <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Файлы и папки</h3>
          <span className="text-xs text-[var(--muted)]">реальные пути на компьютере</span>
        </div>

        <div className="space-y-2">
          {RECENT_PROJECTS.map((project) => (
            <div
              key={project.path || project.name}
              className="flex items-center justify-between gap-4 rounded-lg border border-[var(--hairline)] p-3 transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-9 items-center justify-center rounded bg-[var(--bg-subtle)]">
                  <FolderOpen className="size-[18px] text-[var(--text-2)]" strokeWidth={1.5} />
                </span>
                <div className="min-w-0">
                  <p className="truncate font-medium">{project.name}</p>
                  <p className="truncate text-[13px] text-[var(--muted)]">{project.kind}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => run('Открываю папку', () => revealPath(project.path))} disabled={!project.path}>
                  <FolderOpen className="mr-1 size-4" strokeWidth={1.5} />
                  Открыть папку
                </Button>
                <Button variant="ghost" size="sm" onClick={() => run('Терминал открыт', () => openTerminal(project.path))} disabled={!project.path}>
                  <Terminal className="mr-1 size-4" strokeWidth={1.5} />
                  Терминал здесь
                </Button>
              </div>
            </div>
          ))}

          {RECENT_PROJECTS.length === 0 && (
            <div className="py-8 text-center">
              <p className="text-[13px] text-[var(--muted)]">{info.loading ? 'Загрузка…' : 'Пути недоступны'}</p>
            </div>
          )}
        </div>
      </Card>

      {/* Import skill */}
      <Card>
        <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Импортировать скилл из папки</h3>
        <div className="flex flex-wrap gap-2">
          <Input
            placeholder="Путь к папке со скиллом"
            value={importPath}
            onChange={(e) => setImportPath(e.target.value)}
            className="min-w-60 flex-1"
          />
          <Button onClick={handleImport} loading={busy} disabled={busy}>
            <Download className="mr-2 size-4" strokeWidth={1.5} />
            Импортировать
          </Button>
        </div>
        <p className="mt-3 text-[13px] text-[var(--muted)]">
          Укажите папку с файлом SKILL.md — TokenHub скопирует файлы и не попросит перезапуска.
        </p>
      </Card>

      <p className="text-xs text-[var(--muted)]">
        Папка запоминается, когда вы запускаете в ней агента или терминал.
      </p>
    </div>
  );
}
