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
import {
  RefreshCw,
  ExternalLink,
  FolderOpen,
  FileText,
  KeyRound,
  Search,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  RotateCcw,
  X,
  Home,
  Brain,
  UserRound,
  Wifi,
  Key,
  Database,
  Zap,
  CircleHelp,
} from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { useTheme } from '@/components/providers/theme-provider';
import { useConfirm } from '@/components/ui/confirm-dialog';
import {
  applyAccent,
  checkProxy,
  checkUpdates,
  exportKeys,
  exportDiagnostics,
  getAppInfo,
  getPanel,
  importKeys,
  installUpdate,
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
import { failedChecks } from '@/lib/checks';
import { Tooltip } from '@/components/ui/tooltip';

type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'none' }
  | { kind: 'available'; latest: string }
  | { kind: 'installing'; latest: string }
  | { kind: 'error'; message: string };

const SECTIONS = [
  { id: 'home', label: 'Главная', icon: Home },
  { id: 'skills', label: 'Скиллы', icon: Brain },
  { id: 'profile', label: 'Профиль', icon: UserRound },
  { id: 'network', label: 'Подключение', icon: Wifi },
  { id: 'keys', label: 'Резервные ключи', icon: Key },
  { id: 'memory', label: 'Память ассистента', icon: Database },
  { id: 'launch', label: 'Запуск OpenCode', icon: Zap },
];

const ACCENT_COLORS = [
  { name: 'Голубой', value: '#4cc2ff', color: '#4cc2ff' },
  { name: 'Синий', value: '#0078d4', color: '#0078d4' },
  { name: 'Фиолетовый', value: '#8b5cf6', color: '#8b5cf6' },
  { name: 'Зелёный', value: '#10b981', color: '#10b981' },
  { name: 'Розовый', value: '#f43f5e', color: '#f43f5e' },
  { name: 'Янтарный', value: '#f59e0b', color: '#f59e0b' },
];

export function SettingsView({
  onNavigate,
  sidebarHidden = true,
  onSidebarHiddenChange,
  onOpenTour,
}: {
  onNavigate?: (id: string) => void;
  sidebarHidden?: boolean;
  onSidebarHiddenChange?: (hidden: boolean) => void;
  onOpenTour?: () => void;
}) {
  const { addToast } = useToast();
  const { setTheme } = useTheme();
  const { confirm, dialog: confirmDialog } = useConfirm();

  const settingsState = useSettings();

  const [activeTab, setActiveTab] = useState<'appearance' | 'behavior' | 'advanced'>('appearance');
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [panel, setPanel] = useState<PanelSnapshot | null>(null);
  const [cooldownInput, setCooldownInput] = useState('');
  const [portInput, setPortInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [importPath, setImportPath] = useState('');
  const [query, setQuery] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveAt, setSaveAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateState>({ kind: 'idle' });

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

  // Searching across tabs should not leave the user on a tab with no matches.
  useEffect(() => {
    const search = query.trim().toLowerCase();
    if (!search) return;
    const has = (parts: string[]) => parts.join(' ').toLowerCase().includes(search);
    const matchesByTab = {
      appearance: has(['Тема оформления системная тёмная светлая', 'Акцентный цвет палитра', 'Компактный режим отступы плотнее интерфейс', 'Боковая панель меню навигация сайдбар']),
      behavior: has(['Запуск автозапуск Windows свернутым в трей', 'Только бесплатные модели', 'Порт локального прокси подключение соединение']),
      advanced: has([
        'Приложение версия обновления обновить',
        'Диагностика отчёт проверить связь сервер',
        'Файлы приложения папка данных конфиг OpenCode',
        'Обслуживание сбросить счётчики статистики',
        'Ключи и отчёт резервная копия экспорт импорт файл',
      ]),
    };
    if (matchesByTab[activeTab]) return;
    const next = (['appearance', 'behavior', 'advanced'] as const).find((tab) => matchesByTab[tab]);
    if (next) setActiveTab(next);
  }, [query, activeTab]);

  const accent = normalizeAccent(settings?.accent ?? '');
  const theme = (settings?.theme ?? 'system') as 'light' | 'dark' | 'system';

  useEffect(() => {
    applyAccent(settings?.accent);
  }, [accent]);

  const patch = async (updates: SettingsUpdates) => {
    setSaveState('saving');
    setSaveError(null);
    try {
      const next = await updateSettings(updates);
      setSettings(next);
      setCooldownInput(String(next.cooldownMinutes));
      // Port hidden from UI; value stays in settings for backend/diagnostics/export
      setSaveState('saved');
      setSaveAt(Date.now());
      return next;
    } catch (err) {
      const text = (err as Error).message;
      setSaveState('error');
      setSaveError(text);
      addToast({ title: 'Ошибка записи', description: text, type: 'error' });
      return null;
    }
  };

  const handleCompactMode = async (value: boolean) => {
    // The next start reads the flag from settings; update the live DOM right away too.
    document.documentElement.dataset.compact = value ? 'true' : 'false';
    const next = await patch({ CompactMode: value });
    if (!next) document.documentElement.dataset.compact = settings?.compactMode ? 'true' : 'false';
  };

  const handleResetSection = async (section: 'appearance' | 'behavior') => {
    const message =
      section === 'appearance'
        ? 'Сбросить раздел «Вид»? Тема станет системной, акцент — голубым, компактный режим выключится.'
        : 'Сбросить раздел «Поведение»? Автозапуск и «только бесплатные модели» вернутся к значениям по умолчанию.';
    const ok = await confirm({
      title: 'Сброс раздела',
      description: message,
      confirmLabel: 'Сбросить',
      cancelLabel: 'Отмена',
    });
    if (!ok) return;
    if (section === 'appearance') {
      setTheme('system');
      applyAccent('#8b5cf6');
      document.documentElement.dataset.compact = 'false';
      await patch({ Theme: 'system', Accent: '#8b5cf6', CompactMode: false });
    } else {
      await patch({ Autostart: false, StartMinimized: false, FreeOnly: true, LocalPort: 8477 });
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
        description: failed ? failedChecks(results) : results.map((r) => `${r.name}: ${r.status === 'ok' ? 'ok' : 'предупреждение'}`).join(', '),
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

  const handleCheckUpdates = async () => {
    setUpdate({ kind: 'checking' });
    try {
      const result = await checkUpdates();
      setUpdate(result.newer ? { kind: 'available', latest: result.latest } : { kind: 'none' });
    } catch (err) {
      setUpdate({ kind: 'error', message: (err as Error).message });
    }
  };

  const handleInstall = async (latest: string) => {
    setUpdate({ kind: 'installing', latest });
    try {
      const status = await installUpdate();
      addToast({ title: status || `Обновление ${latest} загружается`, type: 'success' });
    } catch (err) {
      setUpdate({ kind: 'error', message: (err as Error).message });
      addToast({ title: 'Не удалось установить обновление', description: (err as Error).message, type: 'error' });
    }
  };

  const handleResetStats = async () => {
    const ok = await confirm({
      title: 'Сброс статистики',
      description: 'Сбросить счётчики статистики? График в профиле начнётся заново.',
      confirmLabel: 'Сбросить',
      cancelLabel: 'Отмена',
    });
    if (!ok) return;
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
        // Port hidden from UI
        // setPortInput(String(settings.localPort));
      }
      return;
    }
    if (field === 'LocalPort') return;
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
            <RowsSkeleton rows={3} />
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

  const needle = query.trim().toLowerCase();
  const matches = (...parts: string[]) => !needle || parts.join(' ').toLowerCase().includes(needle);
  const showTheme = matches('Тема оформления системная тёмная светлая');
  const showAccent = matches('Акцентный цвет палитра');
  const showCompact = matches('Компактный режим отступы плотнее интерфейс');
  const showSidebar = matches('Боковая панель меню навигация сайдбар');
  const showStartup = matches('Запуск автозапуск Windows свернутым в трей');
  const showFree = matches('Только бесплатные модели');
  const showPort = matches('Порт локального прокси подключение соединение') && false;
  const showApplication = matches('Приложение версия обновления обновить');
  const showDiag = matches('Диагностика отчёт проверить связь сервер');
  const showFiles = matches('Файлы приложения папка данных конфиг OpenCode');
  const showMaint = matches('Обслуживание сбросить счётчики статистики');
  const showKeys = matches('Ключи и отчёт резервная копия экспорт импорт файл');
  const anyAppearance = showTheme || showAccent || showCompact || showSidebar;
  const anyBehavior = showStartup || showFree || showPort;
  const anyAdvanced = showApplication || showDiag || showFiles || showMaint || showKeys;
  const appName = (appInfo as unknown as { appName?: string } | null)?.appName ?? 'TokenHub';
  const savedTime = saveAt
    ? new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(saveAt)
    : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold engrave">Настройки</h1>
          <p className="text-[13px] text-[var(--muted)]">Внешний вид и поведение</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]"
              strokeWidth={1.5}
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Поиск по настройкам"
              aria-label="Поиск по настройкам"
              className="w-56 pl-9 pr-9"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Очистить поиск"
                className="absolute right-1.5 top-1/2 rounded-md p-1.5 text-[var(--muted)] transition-colors hover:bg-[var(--card-hover)] hover:text-[var(--text)] -translate-y-1/2"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <Tooltip label={saveError ?? 'Настройки сохраняются на этом компьютере сразу после изменения'}>
            <span
              role="status"
              aria-live="polite"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px]',
                saveState === 'error'
                  ? 'border-[var(--danger-bd)] bg-[var(--danger-bg)] text-[var(--danger)]'
                  : saveState === 'saved'
                    ? 'border-[var(--ok-bd)] bg-[var(--ok-bg)] text-[var(--ok)]'
                    : 'border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--muted)]'
              )}
            >
              {saveState === 'saving' && <Loader2 className="size-3 animate-spin" strokeWidth={1.5} />}
              {saveState === 'saved' && <CheckCircle2 className="size-3" strokeWidth={1.5} />}
              {saveState === 'error' && <AlertTriangle className="size-3" strokeWidth={1.5} />}
              {saveState === 'saving'
                ? 'Сохраняем…'
                : saveState === 'saved'
                  ? `Сохранено${savedTime ? ` в ${savedTime}` : ''}`
                  : saveState === 'error'
                    ? 'Ошибка записи'
                    : 'Изменения сохраняются сразу'}
            </span>
          </Tooltip>
        </div>
      </div>

      {/* Section navigation: the header keeps only one settings button when the sidebar is hidden */}
      {!needle && (
        <Card>
          <div className="mb-4 flex items-center justify-between gap-4">
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Разделы</h3>
            {onOpenTour && (
              <Button variant="ghost" size="sm" onClick={onOpenTour}>
                <CircleHelp className="mr-1.5 size-4" strokeWidth={1.5} />
                Как работает
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                onClick={() => onNavigate?.(section.id)}
                className={cn(
                  'flex items-center gap-2 rounded-lg border border-[var(--hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-left text-[13px] font-medium text-[var(--text-2)]',
                  'transition-colors duration-150 ease-out hover:bg-[var(--card-hover)] hover:text-[var(--text)] active:translate-y-px'
                )}
              >
                <section.icon className="size-4 shrink-0" strokeWidth={1.5} />
                <span className="truncate">{section.label}</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'appearance' | 'behavior' | 'advanced')} className="w-full">
        <TabsList className="bg-[var(--bg-subtle)] border border-[var(--border)]">
          <TabsTrigger value="appearance">Вид</TabsTrigger>
          <TabsTrigger value="behavior">Поведение</TabsTrigger>
          <TabsTrigger value="advanced">Ещё</TabsTrigger>
        </TabsList>

        {/* Appearance Tab */}
        <TabsContent value="appearance" className="space-y-6">
          {!anyAppearance && (
            <Card>
              <div className="flex items-center justify-between gap-4">
                <p className="text-[13px] text-[var(--muted)]">В разделе «Вид» ничего не найдено.</p>
                <Button variant="outline" size="sm" onClick={() => setQuery('')}>Сбросить поиск</Button>
              </div>
            </Card>
          )}

          {/* Theme */}
          {showTheme && (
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
          )}

          {/* Accent */}
          {showAccent && (
            <Card>
              <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Акцентный цвет</h3>
              <div className="flex flex-wrap gap-3">
                {ACCENT_COLORS.map((a) => (
                  <Tooltip key={a.value} label={a.name}>
                    <button
                      type="button"
                      aria-label={a.name}
                      aria-pressed={accent.toLowerCase() === a.value.toLowerCase()}
                      onClick={() => handleAccent(a.value)}
                      className={cn(
                        'size-10 rounded-full border transition-colors duration-[120ms] ease-out',
                        accent.toLowerCase() === a.value.toLowerCase()
                          ? 'border-[var(--accent)] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]'
                          : 'border-[var(--border)]'
                      )}
                      style={{ backgroundColor: a.color }}
                    />
                  </Tooltip>
                ))}
              </div>
            </Card>
          )}

          {/* Compact mode */}
          {showCompact && (
            <Card>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Компактный режим</h3>
                  <p className="text-[13px] text-[var(--muted)]">
                    Меньше отступов между блоками и внутри карточек — на экране помещается больше настроек.
                  </p>
                </div>
                <Switch
                  checked={settings.compactMode}
                  onCheckedChange={handleCompactMode}
                  aria-label="Компактный режим"
                />
              </div>
            </Card>
          )}

          {/* Sidebar */}
          {showSidebar && (
            <Card>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Боковая панель</h3>
                  <p className="text-[13px] text-[var(--muted)]">
                    Показывать меню разделов слева. Если выключено, в шапке остаётся одна кнопка настроек.
                  </p>
                </div>
                <Switch
                  checked={!sidebarHidden}
                  onCheckedChange={(value) => onSidebarHiddenChange?.(!value)}
                  aria-label="Боковая панель"
                />
              </div>
            </Card>
          )}

          <div className="flex justify-end">
            <Button variant="ghost" size="sm" onClick={() => handleResetSection('appearance')}>
              <RotateCcw className="mr-2 size-3.5" strokeWidth={1.5} />
              Сбросить раздел «Вид»
            </Button>
          </div>
        </TabsContent>

        {/* Behavior Tab */}
        <TabsContent value="behavior" className="space-y-6">
          {!anyBehavior && (
            <Card>
              <div className="flex items-center justify-between gap-4">
                <p className="text-[13px] text-[var(--muted)]">В разделе «Поведение» ничего не найдено.</p>
                <Button variant="outline" size="sm" onClick={() => setQuery('')}>Сбросить поиск</Button>
              </div>
            </Card>
          )}

          {/* Startup */}
          {showStartup && (
            <Card>
              <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Запуск</h3>
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="font-medium text-[13px]">Запускать при входе в Windows</p>
                    <p className="text-[13px] text-[var(--muted)]">TokenHub откроется сразу после входа в систему</p>
                  </div>
                  <Switch
                    checked={settings.autostart}
                    onCheckedChange={(value) =>
                      patch(value ? { Autostart: true } : { Autostart: false, StartMinimized: false })
                    }
                    aria-label="Запускать при входе в Windows"
                  />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className={cn('font-medium text-[13px]', !settings.autostart && 'text-[var(--muted)]')}>
                      При автозапуске открывать свёрнутым в трей
                    </p>
                    <p className="text-[13px] text-[var(--muted)]">
                      {settings.autostart
                        ? 'При входе в Windows окно не появится — сразу заработает только значок у часов. При ручном запуске окно открывается как обычно'
                        : 'Зависит от автозапуска: сначала включите «Запускать при входе в Windows»'}
                    </p>
                  </div>
                  <Switch
                    checked={settings.startMinimized}
                    onCheckedChange={(value) => patch({ StartMinimized: value })}
                    disabled={!settings.autostart}
                    aria-label="При автозапуске открывать свёрнутым в трей"
                  />
                </div>
              </div>
            </Card>
          )}

          {/* Free models only */}
          {showFree && (
            <Card>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Только бесплатные модели</h3>
                  <p className="text-[13px] text-[var(--muted)]">
                    В списке останутся только DeepSeek V4.1 Flash и DeepSeek V4 — платные модели не появятся даже по ошибке.
                  </p>
                </div>
                <Switch
                  checked={settings.freeOnly}
                  onCheckedChange={(value) => patch({ FreeOnly: value })}
                  aria-label="Только бесплатные модели"
                />
              </div>
            </Card>
          )}

          {/* Connection tuning */}
          {showPort && (
            <Card>
              <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Подключение</h3>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-[13px]">Порт локального прокси</p>
                  <p className="text-[13px] text-[var(--muted)]">
                    От 1024 до 65000. При смене порт сразу перезапустится, а OpenCode получит новый адрес.
                    Лимиты ключей обновляются раз в неделю — ключ ждёт восстановления
                    семь дней от момента исчерпания, эта настройка на них не влияет.
                  </p>
                </div>
                <Input
                  type="number"
                  min={1024}
                  max={65000}
                  value={portInput}
                  onChange={(e) => setPortInput(e.target.value)}
                  onBlur={() => applyNumber('LocalPort', portInput, 1024, 65000)}
                  className="w-28"
                  aria-label="Порт локального прокси"
                />
              </div>
            </Card>
          )}

          <div className="flex justify-end">
            <Button variant="ghost" size="sm" onClick={() => handleResetSection('behavior')}>
              <RotateCcw className="mr-2 size-3.5" strokeWidth={1.5} />
              Сбросить раздел «Поведение»
            </Button>
          </div>
        </TabsContent>

        {/* Advanced Tab */}
        <TabsContent value="advanced" className="space-y-6">
          {!anyAdvanced && (
            <Card>
              <div className="flex items-center justify-between gap-4">
                <p className="text-[13px] text-[var(--muted)]">В разделе «Ещё» ничего не найдено.</p>
                <Button variant="outline" size="sm" onClick={() => setQuery('')}>Сбросить поиск</Button>
              </div>
            </Card>
          )}

          {showApplication && (
          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Приложение</h3>
            <div className="space-y-3 text-[13px]">
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--muted)]">Приложение</span>
                <span className="text-[var(--text-2)]">{appName}</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--muted)]">Версия</span>
                <span className="mono tabular-nums text-[var(--text-2)]">{appInfo?.version ?? '—'}</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--muted)]">Обновления</span>
                <Button variant="ghost" size="sm" onClick={handleCheckUpdates} disabled={update.kind === 'checking'}>
                  <RefreshCw className={cn('mr-1 size-4', update.kind === 'checking' && 'animate-spin')} strokeWidth={1.5} />
                  Проверить обновления
                </Button>
              </div>

              {update.kind === 'none' && (
                <p className="mono text-xs text-[var(--muted)]">обновлений нет</p>
              )}

              {update.kind === 'available' && (
                <div className="flex items-center justify-between gap-4 rounded-lg border border-[var(--hairline)] p-3">
                  <div className="min-w-0">
                    <p className="mono tabular-nums text-[var(--text-2)]">доступна {update.latest}</p>
                    <p className="mt-0.5 text-xs text-[var(--muted)]">приложение закрывается, чтобы установить обновление</p>
                  </div>
                  <Button size="sm" className="shrink-0" onClick={() => handleInstall(update.latest)}>
                    Обновить до {update.latest}
                  </Button>
                </div>
              )}

              {update.kind === 'installing' && (
                <p className="mono text-xs text-[var(--muted)] tabular-nums">загружаю обновление {update.latest}</p>
              )}

              {update.kind === 'error' && (
                <p className="text-xs text-[var(--danger)]">{update.message}</p>
              )}
            </div>
          </Card>
          )}

          {showDiag && (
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
          )}

          {showFiles && (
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
          )}

          {showMaint && (
          <Card>
            <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Обслуживание</h3>
            <p className="mb-4 text-[13px] text-[var(--muted)]">Сброс обнуляет сегодняшние счётчики и историю по дням — график в профиле начнётся заново. Ключи и настройки не затрагиваются.</p>
            <Button variant="outline" onClick={handleResetStats}>
              Сбросить счётчики статистики
            </Button>
          </Card>
          )}

          {showKeys && (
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
          )}
        </TabsContent>
      </Tabs>
      {confirmDialog}
    </div>
  );
}
