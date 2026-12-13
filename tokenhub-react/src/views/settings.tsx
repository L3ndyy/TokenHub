'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { RefreshCw, Trash2, ExternalLink, FolderOpen, FileText, KeyRound } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { useTheme } from '@/components/providers/theme-provider';
import {
  applyAccent,
  checkProxy,
  exportKeys,
  exportDiagnostics,
  getAppInfo,
  getPanel,
  importKeys,
  normalizeAccent,
  openConfigFile,
  openPath,
  revealPath,
  resetStats,
  updateSettings,
  type AppInfo,
  type PanelSnapshot,
  type SettingsUpdates,
  type SettingsView,
} from '@/lib/api';
import { useSettings } from '@/lib/hooks';

const ACCENT_COLORS = [
  { name: 'Системный', value: 'system', color: '#4cc2ff' },
  { name: 'Голубой', value: '#4cc2ff', color: '#4cc2ff' },
  { name: 'Синий', value: '#0078d4', color: '#0078d4' },
  { name: 'Фиолетовый', value: '#8b5cf6', color: '#8b5cf6' },
  { name: 'Зелёный', value: '#10b981', color: '#10b981' },
  { name: 'Розовый', value: '#f43f5e', color: '#f43f5e' },
  { name: 'Янтарный', value: '#f59e0b', color: '#f59e0b' },
];

export function SettingsView() {
  const { addToast } = useToast();
  const { setTheme } = useTheme();

  const settingsState = useSettings();

  const [activeTab, setActiveTab] = useState<'appearance' | 'behavior' | 'advanced'>('appearance');
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [panel, setPanel] = useState<PanelSnapshot | null>(null);
  const [cooldownInput, setCooldownInput] = useState('');
  const [portInput, setPortInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [importPath, setImportPath] = useState('');

  useEffect(() => {
    if (!settingsState.data) return;
    setSettings(settingsState.data);
    setCooldownInput(String(settingsState.data.cooldownMinutes));
    setPortInput(String(settingsState.data.localPort));
  }, [settingsState.data]);

  useEffect(() => {
    let alive = true;
    getAppInfo().then((info) => alive && setAppInfo(info)).catch(() => undefined);
    getPanel().then((snapshot) => alive && setPanel(snapshot)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [settingsState.data]);

  const accent = normalizeAccent(settings?.accent ?? '');
  const theme = (settings?.theme ?? 'system') as 'light' | 'dark' | 'system';

  useEffect(() => {
    applyAccent(settings?.accent);
  }, [accent]);

  const patch = async (updates: SettingsUpdates) => {
    try {
      const next = await updateSettings(updates);
      setSettings(next);
      setCooldownInput(String(next.cooldownMinutes));
      setPortInput(String(next.localPort));
      return next;
    } catch (err) {
      addToast({ title: 'Не удалось сохранить настройку', description: (err as Error).message, type: 'error' });
      return null;
    }
  };

  const handleTheme = async (value: 'light' | 'dark' | 'system') => {
    setTheme(value);
    await patch({ Theme: value });
  };

  const handleAccent = async (value: string) => {
    applyAccent(value);
    await patch({ Accent: value });
  };

  const handleCheckConnection = async () => {
    try {
      const results = await checkProxy();
      const failed = results.filter((r) => r.status === 'error').length;
      addToast({
        title: failed ? 'Связь с проблемами' : 'Связь в порядке',
        description: results.map((r) => `${r.name}: ${r.status === 'ok' ? 'ok' : r.status === 'warn' ? 'предупреждение' : 'ошибка'}`).join(', '),
        type: failed ? 'warning' : 'success',
      });
    } catch (err) {
      addToast({ title: 'Проверка не удалась', description: (err as Error).message, type: 'error' });
    }
  };

  const handleRefreshReport = async () => {
    try {
      const [info, snapshot] = await Promise.all([getAppInfo(), getPanel()]);
      setAppInfo(info);
      setPanel(snapshot);
      settingsState.reload();
      addToast({ title: 'Отчёт обновлён', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось обновить отчёт', description: (err as Error).message, type: 'error' });
    }
  };

  const handleExportKeys = async () => {
    setBusy('export-keys');
    try {
      const path = await exportKeys();
      await revealPath(path);
      addToast({ title: 'Ключи сохранены', description: path, type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось сохранить ключи', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleImportKeys = async () => {
    const path = importPath.trim();
    if (!path) return;
    setBusy('import-keys');
    try {
      const added = await importKeys(path);
      setImportPath('');
      settingsState.reload();
      addToast({
        title: added > 0 ? `Добавлено ключей: ${added}` : 'Новых ключей в файле нет',
        type: added > 0 ? 'success' : 'info',
      });
    } catch (err) {
      addToast({ title: 'Не удалось прочитать файл', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleExportReport = async () => {
    setBusy('report');
    try {
      const path = await exportDiagnostics();
      await revealPath(path);
      addToast({ title: 'Отчёт сохранён', description: path, type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось сохранить отчёт', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleResetStats = async () => {
    if (!window.confirm('Сбросить счётчики статистики? График на главной начнётся заново.')) return;
    try {
      await resetStats();
      addToast({ title: 'Счётчики сброшены', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось сбросить', description: (err as Error).message, type: 'error' });
    }
  };

  const applyNumber = async (field: 'CooldownMinutes' | 'LocalPort', raw: string, min: number, max: number) => {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed) || parsed < min || parsed > max) {
      addToast({ title: `Значение должно быть от ${min} до ${max}`, type: 'warning' });
      if (settings) {
        setCooldownInput(String(settings.cooldownMinutes));
        setPortInput(String(settings.localPort));
      }
      return;
    }
    await patch({ [field]: parsed } as SettingsUpdates);
  };

  if (!settings) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-[22px] font-semibold engrave">Настройки</h1>
          <p className="text-[13px] text-[var(--muted)]">Внешний вид и поведение</p>
        </div>
        {settingsState.error ? (
          <Card className="border-[var(--danger-bd)] bg-[var(--danger-bg)]">
            <div className="flex items-center justify-between gap-4">
              <p className="text-[13px] text-[var(--danger)]">Не удалось получить данные: {settingsState.error}</p>
              <Button variant="outline" size="sm" onClick={settingsState.reload}>Повторить</Button>
            </div>
          </Card>
        ) : (
          <Card>
            <p className="text-center text-[13px] text-[var(--muted)]">Загрузка…</p>
          </Card>
        )}
      </div>
    );
  }

  const diagnostics = [
    { label: 'Версия', value: appInfo?.version ?? '—', path: null as string | null },
    { label: 'Папка данных', value: appInfo?.dataDir ?? '—', path: appInfo?.dataDir ?? null },
    { label: 'opencode.json', value: appInfo?.configPath ?? '—', path: appInfo?.configPath ?? null },
    { label: 'Файл памяти', value: appInfo?.memoryFile ?? '—', path: appInfo?.memoryFile ?? null },
    { label: 'Адрес панели', value: panel?.baseUrl || '—', path: null },
    { label: 'Токен прокси', value: appInfo?.proxyTokenSet ? 'установлен' : 'не задан', path: null },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-[22px] font-semibold engrave">Настройки</h1>
        <p className="text-[13px] text-[var(--muted)]">Внешний вид и поведение</p>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'appearance' | 'behavior' | 'advanced')} className="w-full">
        <TabsList className="bg-[var(--bg-subtle)] border border-[var(--border)]">
          <TabsTrigger value="appearance">Вид</TabsTrigger>
          <TabsTrigger value="behavior">Поведение</TabsTrigger>
          <TabsTrigger value="advanced">Ещё</TabsTrigger>
        </TabsList>

        {/* Appearance Tab */}
        <TabsContent value="appearance" className="space-y-6">
          {/* Theme */}
          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Тема</h3>
            <RadioGroup value={theme} onValueChange={(v) => handleTheme(v as 'light' | 'dark' | 'system')} className="flex gap-6">
              <label className="flex cursor-pointer items-center gap-2">
                <RadioGroupItem value="system" className="size-4 border-[var(--border)] bg-[var(--bg)] text-[var(--accent)] focus:ring-[var(--accent)]" />
                <span>Как в системе</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <RadioGroupItem value="dark" className="size-4 border-[var(--border)] bg-[var(--bg)] text-[var(--accent)] focus:ring-[var(--accent)]" />
                <span>Тёмная</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <RadioGroupItem value="light" className="size-4 border-[var(--border)] bg-[var(--bg)] text-[var(--accent)] focus:ring-[var(--accent)]" />
                <span>Светлая</span>
              </label>
            </RadioGroup>
          </Card>

          {/* Accent */}
          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Акцентный цвет</h3>
            <div className="flex flex-wrap gap-3">
              {ACCENT_COLORS.filter((a) => a.value.startsWith('#')).map((a) => (
                <button
                  key={a.value}
                  type="button"
                  aria-label={a.name}
                  title={a.name}
                  onClick={() => handleAccent(a.value)}
                  className={cn(
                    'size-10 rounded-full border transition-colors duration-[120ms] ease-out',
                    accent.toLowerCase() === a.value.toLowerCase()
                      ? 'border-[var(--accent)] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]'
                      : 'border-[var(--border)]'
                  )}
                  style={{ backgroundColor: a.color }}
                />
              ))}
            </div>
          </Card>

          {/* Compact mode */}
          <Card>
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Компактный режим</h3>
                <p className="text-[13px] text-[var(--muted)]">Меньше отступов — больше помещается на экране</p>
              </div>
              <Switch checked={settings.compactMode} onCheckedChange={(value) => patch({ CompactMode: value })} />
            </div>
          </Card>
        </TabsContent>

        {/* Behavior Tab */}
        <TabsContent value="behavior" className="space-y-6">
          {/* Startup */}
          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Запуск</h3>
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-[13px]">Запускать при входе в Windows</p>
                  <p className="text-[13px] text-[var(--muted)]">TokenHub откроется сразу после входа в систему</p>
                </div>
                <Switch checked={settings.autostart} onCheckedChange={(value) => patch({ Autostart: value })} />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-[13px]">Запускать свёрнутым в трей</p>
                  <p className="text-[13px] text-[var(--muted)]">Окно не появится — сразу заработает только значок у часов</p>
                </div>
                <Switch checked={settings.startMinimized} onCheckedChange={(value) => patch({ StartMinimized: value })} />
              </div>
            </div>
          </Card>

          {/* Notifications */}
          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Уведомления</h3>
            <p className="mb-4 text-[13px] text-[var(--muted)]">Всплывающие уведомления Windows, когда окно свёрнуто в трей. Одно и то же не повторяется чаще, чем раз в несколько часов.</p>
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <p className="font-medium text-[13px]">Ключи: переключения и исчерпание</p>
                <Switch checked={settings.notifyEvents} onCheckedChange={(value) => patch({ NotifyEvents: value })} />
              </div>
              <div className="flex items-center justify-between gap-4">
                <p className="font-medium text-[13px]">Сообщения из панели управления</p>
                <Switch checked={settings.notifyMessages} onCheckedChange={(value) => patch({ NotifyMessages: value })} />
              </div>
              <div className="flex items-center justify-between gap-4">
                <p className="font-medium text-[13px]">Новая версия приложения</p>
                <Switch checked={settings.notifyUpdates} onCheckedChange={(value) => patch({ NotifyUpdates: value })} />
              </div>
            </div>
          </Card>

          {/* Free models only */}
          <Card>
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Только бесплатные модели</h3>
                <p className="text-[13px] text-[var(--muted)]">
                  В списке останутся только DeepSeek V4.1 Flash и DeepSeek V4 — платные модели не появятся даже по ошибке.
                </p>
              </div>
              <Switch checked={settings.freeOnly} onCheckedChange={(value) => patch({ FreeOnly: value })} />
            </div>
          </Card>

          {/* Connection tuning */}
          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Подключение</h3>
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-[13px]">Пауза после исчерпания ключа</p>
                  <p className="text-[13px] text-[var(--muted)]">От 1 до 1440 минут</p>
                </div>
                <Input
                  type="number"
                  min={1}
                  max={1440}
                  value={cooldownInput}
                  onChange={(e) => setCooldownInput(e.target.value)}
                  onBlur={() => applyNumber('CooldownMinutes', cooldownInput, 1, 1440)}
                  className="w-28"
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-[13px]">Порт локального прокси</p>
                  <p className="text-[13px] text-[var(--muted)]">От 1024 до 65000</p>
                </div>
                <Input
                  type="number"
                  min={1024}
                  max={65000}
                  value={portInput}
                  onChange={(e) => setPortInput(e.target.value)}
                  onBlur={() => applyNumber('LocalPort', portInput, 1024, 65000)}
                  className="w-28"
                />
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* Advanced Tab */}
        <TabsContent value="advanced" className="space-y-6">
          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Диагностика</h3>
            <p className="mb-4 text-[13px] text-[var(--muted)]">Версия, служба пула, доступность сервера подключения и последние события — чтобы понять «почему не работает» за один экран.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={handleRefreshReport}>
                <RefreshCw className="mr-2 size-4" strokeWidth={1.5} />
                Обновить отчёт
              </Button>
              <Button variant="outline" onClick={handleCheckConnection}>
                Проверить связь
              </Button>
            </div>

            <div className="mt-6 space-y-2">
              {diagnostics.map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-4 text-[13px]">
                  <span className="shrink-0 text-[var(--muted)]">{row.label}</span>
                  <span className="mono truncate text-[var(--text-2)] tabular-nums">{row.value}</span>
                  {row.path && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openPath(row.path as string)}>
                        <ExternalLink className="mr-1 size-4" strokeWidth={1.5} />
                        Открыть
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => revealPath(row.path as string)}>
                        <FolderOpen className="mr-1 size-4" strokeWidth={1.5} />
                        Показать
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Файлы приложения</h3>
            <p className="mb-4 text-[13px] text-[var(--muted)]">Настройки и конфигурация OpenCode лежат в папке данных. Их можно открыть напрямую.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => appInfo?.dataDir ? revealPath(appInfo.dataDir) : undefined}>
                Папка данных
              </Button>
              <Button variant="outline" onClick={openConfigFile}>
                Конфиг OpenCode
              </Button>
            </div>
          </Card>

          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Обслуживание</h3>
            <p className="mb-4 text-[13px] text-[var(--muted)]">Сброс обнуляет сегодняшние счётчики и историю по дням — график на главной начнётся заново. Ключи и настройки не затрагиваются.</p>
            <Button variant="destructive" onClick={handleResetStats}>
              <Trash2 className="mr-2 size-4" strokeWidth={1.5} />
              Сбросить счётчики статистики
            </Button>
          </Card>

          <Card>
            <div className="flex items-start gap-2">
              <span className="led mt-1.5 size-2 shrink-0 rounded-full bg-[var(--danger)]" aria-hidden />
              <div>
                <p className="font-medium text-[13px]">Опасная зона</p>
                <p className="mt-1 text-[13px] text-[var(--muted)]">Здесь находятся необратимые действия. Используйте с осторожностью.</p>
              </div>
            </div>
          </Card>
          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Ключи и отчёт</h3>
            <p className="mb-4 text-[13px] text-[var(--muted)]">
              Резервная копия ключей кладётся в «Документы» отдельным файлом — его можно перенести на другой компьютер.
              Отчёт — это текстовый файл без секретов: версия, состояние пула, маски ключей, задержки и журнал.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={handleExportKeys} loading={busy === 'export-keys'}>
                <KeyRound className="mr-2 size-4" strokeWidth={1.5} />
                Сохранить ключи в файл
              </Button>
              <Button variant="outline" onClick={handleExportReport} loading={busy === 'report'}>
                <FileText className="mr-2 size-4" strokeWidth={1.5} />
                Сохранить отчёт
              </Button>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Input
                value={importPath}
                onChange={(event) => setImportPath(event.target.value)}
                placeholder="Путь к файлу с ключами"
                className="max-w-md"
                aria-label="Путь к файлу с ключами"
              />
              <Button variant="outline" onClick={handleImportKeys} loading={busy === 'import-keys'} disabled={!importPath.trim()}>
                Добавить ключи из файла
              </Button>
            </div>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
