'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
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
  Check,
  ChevronRight,
  Monitor,
  Moon,
  Sun,
  Palette,
  Droplet,
  SlidersHorizontal,
  MoreHorizontal,
  PanelLeft,
  Minimize2,
  Clock,
  Power,
  Sparkles,
  Activity,
  Settings,
  Gauge,
  Clapperboard,
  SunDim,
  ClipboardCopy,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { useTheme } from '@/components/providers/theme-provider';
import { useConfirm } from '@/components/ui/confirm-dialog';
import {
  applyAccent,
  checkProxy,
  checkUpdates,
  collectDiagnostics,
  exportKeys,
  exportDiagnostics,
  getAppInfo,
  getPanel,
  importKeys,
  installUpdate,
  isTauri,
  normalizeAccent,
  openConfigFile,
  openPath,
  openUrl,
  revealPath,
  resetStats,
  updateSettings,
  type AppInfo,
  type PanelSnapshot,
  type SettingsUpdates,
  type SettingsView,
  type UpdateProgress,
} from '@/lib/api';
import { useSettings } from '@/lib/hooks';
import { useBackdropSettings, resetBackdropSettings } from '@/lib/backdrop-settings';
import { failedChecks } from '@/lib/checks';
import { Tooltip } from '@/components/ui/tooltip';

type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'none' }
  | { kind: 'available'; latest: string }
  | { kind: 'installing'; latest: string; progress?: UpdateProgress }
  | { kind: 'error'; message: string };

const SUPPORT_URL = 'https://t.me/T0kenHubsup_bot';

/** The async clipboard API can be denied in WebView; a selection copy still works on click. */
async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // fall through to the textarea fallback
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(area);
  if (!copied) throw new Error('Буфер обмена недоступен');
}

const SECTIONS = [
  { id: 'home', label: 'Главная', icon: Home },
  { id: 'skills', label: 'Скиллы', icon: Brain },
  { id: 'profile', label: 'Профиль', icon: UserRound },
  { id: 'network', label: 'Подключение', icon: Wifi },
  { id: 'keys', label: 'Резервные ключи', icon: Key },
  { id: 'memory', label: 'Память ассистента', icon: Database },
  { id: 'launch', label: 'Запуск OpenCode', icon: Zap },
];

const THEMES = [
  { value: 'system', label: 'Как в системе', hint: 'Следовать настройкам Windows', icon: Monitor },
  { value: 'dark', label: 'Тёмная', hint: 'Глубокий графит', icon: Moon },
  { value: 'light', label: 'Светлая', hint: 'Мягкий светлый фон', icon: Sun },
] as const;

function SectionTitle({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description?: string }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[var(--hairline)] bg-[var(--bg-subtle)] text-[var(--text-2)]">
        <Icon className="size-[18px]" strokeWidth={1.5} />
      </span>
      <div className="min-w-0">
        <h3 className="text-[13px] font-semibold text-[var(--text)]">{title}</h3>
        {description && (
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--muted)]">{description}</p>
        )}
      </div>
    </div>
  );
}

function SettingRow({
  icon: Icon,
  title,
  description,
  control,
  muted,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  control: React.ReactNode;
  muted?: boolean;
}) {
  return (
    <div className="flex items-center gap-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--hairline)] bg-[var(--bg-subtle)] text-[var(--text-2)]">
        <Icon className="size-[18px]" strokeWidth={1.5} />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn('text-[13px] font-semibold', muted ? 'text-[var(--muted)]' : 'text-[var(--text)]')}>
          {title}
        </p>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--muted)]">{description}</p>
      </div>
      {control}
    </div>
  );
}

function BackdropSlider({
  icon: Icon,
  title,
  description,
  value,
  display,
  min,
  max,
  step,
  onChange,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center gap-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--hairline)] bg-[var(--bg-subtle)] text-[var(--text-2)]">
        <Icon className="size-[18px]" strokeWidth={1.5} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[13px] font-semibold text-[var(--text)]">{title}</p>
          <span className="text-[12.5px] tabular-nums text-[var(--muted)]">{display}</span>
        </div>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--muted)]">{description}</p>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          aria-label={title}
          className="mt-2.5 w-full cursor-pointer accent-[var(--accent)]"
        />
      </div>
    </div>
  );
}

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
  const [backdrop, setBackdrop] = useBackdropSettings();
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
  const [supportCopied, setSupportCopied] = useState(false);
  const installTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (installTimerRef.current !== null) window.clearTimeout(installTimerRef.current);
    };
  }, []);

  // Progress events from the backend while the installer downloads and launches.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<UpdateProgress>('update-progress', (event) => {
          const payload = event.payload;
          if (payload.stage === 'error') {
            if (installTimerRef.current !== null) window.clearTimeout(installTimerRef.current);
            setUpdate({ kind: 'error', message: payload.message });
            return;
          }
          setUpdate((prev) =>
            prev.kind === 'installing' ? { ...prev, progress: payload } : prev
          );
        })
      )
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, []);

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
      appearance: has(['Тема оформления системная тёмная светлая', 'Акцентный цвет палитра', 'Компактный режим отступы плотнее интерфейс', 'Боковая панель меню навигация сайдбар', 'Фон Главной скорость затемнение яркость видео анимация']),
      behavior: has(['Запуск автозапуск Windows свернутым в трей', 'Только бесплатные модели', 'Пауза ключа при лимите cooldown минуты ожидания', 'Порт локального прокси подключение соединение']),
      advanced: has([
        'Приложение версия обновления обновить',
        'Диагностика отчёт проверить связь сервер поддержка копировать скопировать ошибка',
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
    applyAccent(accent);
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
      addToast({ title: 'Не сохранено', description: text, type: 'error' });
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
        ? 'Сбросить раздел «Вид»? Тема станет системной, акцент — голубым, компактный режим выключится, фон Главной вернётся к значениям по умолчанию.'
        : 'Сбросить раздел «Поведение»? Автозапуск, «только бесплатные модели» и пауза ключа вернутся к значениям по умолчанию.';
    const ok = await confirm({
      title: 'Сброс раздела',
      description: message,
      confirmLabel: 'Сбросить',
      cancelLabel: 'Отмена',
    });
    if (!ok) return;
    if (section === 'appearance') {
      const prevTheme = theme;
      const prevAccent = accent;
      const prevCompact = Boolean(settings?.compactMode);
      setTheme('system');
      applyAccent('#8b5cf6');
      resetBackdropSettings();
      document.documentElement.dataset.compact = 'false';
      const next = await patch({ Theme: 'system', Accent: '#8b5cf6', CompactMode: false });
      if (!next) {
        setTheme(prevTheme);
        applyAccent(prevAccent);
        document.documentElement.dataset.compact = prevCompact ? 'true' : 'false';
      }
    } else {
      await patch({ Autostart: false, StartMinimized: false, FreeOnly: true, CooldownMinutes: 30, LocalPort: 8477 });
    }
  };

  const handleTheme = async (value: 'light' | 'dark' | 'system') => {
    const prev = theme;
    setTheme(value);
    const next = await patch({ Theme: value });
    if (!next) setTheme(prev);
  };

  const handleAccent = async (value: string) => {
    const prev = accent;
    applyAccent(value);
    const next = await patch({ Accent: value });
    if (!next) applyAccent(prev);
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

  const handleCopyReport = async () => {
    setBusy('support-report');
    setSupportCopied(false);
    try {
      const report = await collectDiagnostics();
      await writeClipboard(report);
      setSupportCopied(true);
      addToast({
        title: 'Краткий отчёт скопирован',
        description: 'Вставьте его в чат @T0kenHubsup_bot. Полный отчёт можно сохранить файлом и прикрепить.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Не удалось собрать отчёт',
        description: (err as Error).message,
        type: 'error',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleOpenSupport = () => {
    openUrl(SUPPORT_URL).catch((err) =>
      addToast({ title: 'Не удалось открыть чат поддержки', description: (err as Error).message, type: 'error' }),
    );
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
    if (update.kind === 'installing') return;
    if (installTimerRef.current !== null) window.clearTimeout(installTimerRef.current);
    setUpdate({
      kind: 'installing',
      latest,
      progress: { stage: 'download', downloaded: 0, total: 0, percent: 0, message: 'Готовим загрузку…' },
    });
    try {
      const status = await installUpdate();
      addToast({ title: status || `Обновление ${latest} загружается`, type: 'success' });
      // If the installer never restarts the app, return the controls instead of hanging.
      installTimerRef.current = window.setTimeout(() => {
        setUpdate((prev) => (prev.kind === 'installing' ? { kind: 'available', latest } : prev));
      }, 30_000);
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
        if (field === 'CooldownMinutes') setCooldownInput(String(settings.cooldownMinutes));
        else setPortInput(String(settings.localPort));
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
  const showBackdrop = matches('Фон Главной скорость затемнение яркость видео анимация');
  const showStartup = matches('Запуск автозапуск Windows свернутым в трей');
  const showFree = matches('Только бесплатные модели');
  const showCooldown = matches('Пауза ключа при лимите cooldown минуты ожидания');
  const showPort = matches('Порт локального прокси подключение соединение') && false;
  const showApplication = matches('Приложение версия обновления обновить');
  const showDiag = matches('Диагностика отчёт проверить связь сервер поддержка копировать скопировать ошибка');
  const showFiles = matches('Файлы приложения папка данных конфиг OpenCode');
  const showMaint = matches('Обслуживание сбросить счётчики статистики');
  const showKeys = matches('Ключи и отчёт резервная копия экспорт импорт файл');
  const anyAppearance = showTheme || showAccent || showCompact || showSidebar || showBackdrop;
  const anyBehavior = showStartup || showFree || showCooldown || showPort;
  const anyAdvanced = showApplication || showDiag || showFiles || showMaint || showKeys;
  const appName = (appInfo as unknown as { appName?: string } | null)?.appName ?? 'TokenHub';
  const savedTime = saveAt
    ? new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(saveAt)
    : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl plate text-[var(--accent)]">
            <Settings className="size-5" strokeWidth={1.5} />
          </span>
          <div>
            <h1 className="text-[22px] font-semibold engrave">Настройки</h1>
            <p className="text-[13px] text-[var(--muted)]">Внешний вид и поведение</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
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
                    ? 'Не сохранено'
                    : 'Изменения сохраняются сразу'}
            </span>
          </Tooltip>
        </div>
      </div>

      {/* Section navigation: the header keeps only one settings button when the sidebar is hidden */}
      {!needle && (
        <Card className="p-5">
          <div className="mb-4">
            <h3 className="text-[13px] font-semibold">Разделы</h3>
            <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">Быстрый переход по приложению</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                onClick={() => onNavigate?.(section.id)}
                className={cn(
                  'group flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-2.5 text-left',
                  'transition-[border-color,background-color,transform] duration-150 ease-out hover:border-[var(--border-strong)] hover:bg-[var(--card-hover)] active:translate-y-px'
                )}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[var(--hairline)] bg-[var(--card)] text-[var(--text-2)] transition-colors duration-150 group-hover:text-[var(--accent)]">
                  <section.icon className="size-[18px]" strokeWidth={1.5} />
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text)]">
                  {section.label}
                </span>
                <ChevronRight
                  className="size-4 shrink-0 -translate-x-1 text-[var(--muted)] opacity-0 transition-[transform,opacity] duration-150 group-hover:translate-x-0 group-hover:opacity-100"
                  strokeWidth={1.5}
                />
              </button>
            ))}
            {onOpenTour && (
              <button
                type="button"
                onClick={onOpenTour}
                className={cn(
                  'group flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-2.5 text-left',
                  'transition-[border-color,background-color,transform] duration-150 ease-out hover:border-[var(--border-strong)] hover:bg-[var(--card-hover)] active:translate-y-px'
                )}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[var(--hairline)] bg-[var(--card)] text-[var(--text-2)] transition-colors duration-150 group-hover:text-[var(--accent)]">
                  <CircleHelp className="size-[18px]" strokeWidth={1.5} />
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text)]">
                  Как работает
                </span>
                <ChevronRight
                  className="size-4 shrink-0 -translate-x-1 text-[var(--muted)] opacity-0 transition-[transform,opacity] duration-150 group-hover:translate-x-0 group-hover:opacity-100"
                  strokeWidth={1.5}
                />
              </button>
            )}
          </div>
        </Card>
      )}

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'appearance' | 'behavior' | 'advanced')} className="w-full">
        <TabsList className="h-11 gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-1.5">
          <TabsTrigger value="appearance" className="gap-2 rounded-lg px-4 py-2">
            <Palette className="size-4" strokeWidth={1.5} />
            Вид
          </TabsTrigger>
          <TabsTrigger value="behavior" className="gap-2 rounded-lg px-4 py-2">
            <SlidersHorizontal className="size-4" strokeWidth={1.5} />
            Поведение
          </TabsTrigger>
          <TabsTrigger value="advanced" className="gap-2 rounded-lg px-4 py-2">
            <MoreHorizontal className="size-4" strokeWidth={1.5} />
            Ещё
          </TabsTrigger>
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
              <SectionTitle icon={Palette} title="Тема" description="Оформление интерфейса" />
              <RadioGroup
                value={theme}
                onValueChange={(v) => handleTheme(v as 'light' | 'dark' | 'system')}
                className="grid gap-2.5 sm:grid-cols-3"
              >
                {THEMES.map((item) => {
                  const selected = theme === item.value;
                  return (
                    <label
                      key={item.value}
                      className={cn(
                        'flex cursor-pointer items-center gap-3 rounded-xl border p-3.5 transition-colors duration-150 ease-out',
                        'focus-within:ring-2 focus-within:ring-[var(--accent)]/40',
                        selected
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--card-hover)]'
                      )}
                    >
                      <RadioGroupItem value={item.value} className="sr-only" />
                      <span
                        className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors',
                          selected ? 'bg-[var(--accent)] text-white' : 'bg-[var(--card)] text-[var(--text-2)]'
                        )}
                      >
                        <item.icon className="size-[18px]" strokeWidth={1.5} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium text-[var(--text)]">{item.label}</span>
                        <span className="mt-0.5 block text-[11.5px] text-[var(--muted)]">{item.hint}</span>
                      </span>
                      {selected && <Check className="size-4 shrink-0 text-[var(--accent)]" strokeWidth={2} />}
                    </label>
                  );
                })}
              </RadioGroup>
            </Card>
          )}

          {/* Accent */}
          {showAccent && (
            <Card>
              <SectionTitle icon={Droplet} title="Акцентный цвет" description="Цвет кнопок, ссылок и активных элементов" />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {ACCENT_COLORS.map((a) => {
                  const selected = accent.toLowerCase() === a.value.toLowerCase();
                  return (
                    <button
                      key={a.value}
                      type="button"
                      aria-label={a.name}
                      aria-pressed={selected}
                      onClick={() => handleAccent(a.value)}
                      className={cn(
                        'flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[12.5px] transition-colors duration-150 ease-out',
                        selected
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]'
                          : 'border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-2)] hover:border-[var(--border-strong)] hover:bg-[var(--card-hover)]'
                      )}
                    >
                      <span
                        className="size-4 shrink-0 rounded-full ring-1 ring-black/20"
                        style={{ backgroundColor: a.color }}
                      />
                      <span className="min-w-0 flex-1 truncate">{a.name}</span>
                      {selected && <Check className="size-3.5 shrink-0 text-[var(--accent)]" strokeWidth={2} />}
                    </button>
                  );
                })}
              </div>
            </Card>
          )}

          {/* Home backdrop */}
          {showBackdrop && (
            <Card className="space-y-4 p-5">
              <SectionTitle
                icon={Clapperboard}
                title="Фон Главной"
                description="Анимированные линии на главном экране"
              />
              <BackdropSlider
                icon={Gauge}
                title="Скорость"
                description="Как быстро движутся линии"
                value={backdrop.speed}
                display={`${backdrop.speed.toFixed(2)}×`}
                min={0.1}
                max={1}
                step={0.05}
                onChange={(speed) => setBackdrop({ speed })}
              />
              <div className="border-t border-[var(--hairline)]" />
              <BackdropSlider
                icon={SunDim}
                title="Затемнение"
                description="Чем больше, тем темнее фон и незаметнее линии"
                value={backdrop.darkness}
                display={`${backdrop.darkness}%`}
                min={0}
                max={100}
                step={5}
                onChange={(darkness) => setBackdrop({ darkness })}
              />
            </Card>
          )}

          {/* Compact mode */}
          {showCompact && (
            <Card className="p-5">
              <SettingRow
                icon={Minimize2}
                title="Компактный режим"
                description="Меньше отступов между блоками и внутри карточек — на экране помещается больше настроек."
                control={
                  <Switch
                    checked={settings.compactMode}
                    onCheckedChange={handleCompactMode}
                    aria-label="Компактный режим"
                  />
                }
              />
            </Card>
          )}

          {/* Sidebar */}
          {showSidebar && (
            <Card className="p-5">
              <SettingRow
                icon={PanelLeft}
                title="Боковая панель"
                description="Показывать меню разделов слева. Если выключено, в шапке остаётся одна кнопка настроек."
                control={
                  <Switch
                    checked={!sidebarHidden}
                    onCheckedChange={(value) => onSidebarHiddenChange?.(!value)}
                    aria-label="Боковая панель"
                  />
                }
              />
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
            <Card className="space-y-4">
              <SettingRow
                icon={Power}
                title="Запускать при входе в Windows"
                description="TokenHub откроется сразу после входа в систему"
                control={
                  <Switch
                    checked={settings.autostart}
                    onCheckedChange={(value) =>
                      patch(value ? { Autostart: true } : { Autostart: false, StartMinimized: false })
                    }
                    aria-label="Запускать при входе в Windows"
                  />
                }
              />
              <div className="border-t border-[var(--hairline)]" />
              <SettingRow
                icon={Minimize2}
                title="При автозапуске открывать свёрнутым в трей"
                description={
                  settings.autostart
                    ? 'При входе в Windows окно не появится — сразу заработает только значок у часов. При ручном запуске окно открывается как обычно'
                    : 'Зависит от автозапуска: сначала включите «Запускать при входе в Windows»'
                }
                muted={!settings.autostart}
                control={
                  <Switch
                    checked={settings.startMinimized}
                    onCheckedChange={(value) => patch({ StartMinimized: value })}
                    disabled={!settings.autostart}
                    aria-label="При автозапуске открывать свёрнутым в трей"
                  />
                }
              />
            </Card>
          )}

          {/* Free models only */}
          {showFree && (
            <Card className="p-5">
              <SettingRow
                icon={Sparkles}
                title="Только бесплатные модели"
                description="В списке останутся только DeepSeek V4.1 Flash и DeepSeek V4 — платные модели не появятся даже по ошибке."
                control={
                  <Switch
                    checked={settings.freeOnly}
                    onCheckedChange={(value) => patch({ FreeOnly: value })}
                    aria-label="Только бесплатные модели"
                  />
                }
              />
            </Card>
          )}

          {/* Key cooldown */}
          {showCooldown && (
            <Card className="p-5">
              <SettingRow
                icon={Clock}
                title="Пауза ключа при лимите"
                description="Сколько минут ключ отдыхает после исчерпания лимита, прежде чем снова попасть в пул. От 1 до 1440 минут."
                control={
                  <div className="flex shrink-0 items-center gap-2">
                    <Input
                      type="number"
                      min={1}
                      max={1440}
                      value={cooldownInput}
                      onChange={(e) => setCooldownInput(e.target.value)}
                      onBlur={() => applyNumber('CooldownMinutes', cooldownInput, 1, 1440)}
                      className="w-24 text-right"
                      aria-label="Пауза ключа при лимите, минут"
                    />
                    <span className="text-[12.5px] text-[var(--muted)]">мин</span>
                  </div>
                }
              />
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
            <SectionTitle icon={RefreshCw} title="Приложение" description="Версия и обновления" />
            <div className="rounded-xl border border-[var(--hairline)] bg-[var(--bg-subtle)] px-4 text-[13px]">
              <div className="flex items-center justify-between gap-4 py-3">
                <span className="text-[var(--muted)]">Приложение</span>
                <span className="text-[var(--text-2)]">{appName}</span>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-[var(--hairline)] py-3">
                <span className="text-[var(--muted)]">Версия</span>
                <span className="mono tabular-nums text-[var(--text-2)]">{appInfo?.version ?? '—'}</span>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-[var(--hairline)] py-2.5">
                <span className="text-[var(--muted)]">Обновления</span>
                <Button variant="ghost" size="sm" onClick={handleCheckUpdates} disabled={update.kind === 'checking'}>
                  <RefreshCw className={cn('mr-1 size-4', update.kind === 'checking' && 'animate-spin')} strokeWidth={1.5} />
                  Проверить обновления
                </Button>
              </div>

              {update.kind === 'none' && (
                <p className="mono border-t border-[var(--hairline)] py-3 text-xs text-[var(--muted)]">обновлений нет</p>
              )}

              {update.kind === 'available' && (
                <div className="flex items-center justify-between gap-4 border-t border-[var(--hairline)] py-3">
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
                <div className="border-t border-[var(--hairline)] py-3 text-xs text-[var(--muted)]">
                  <div className="flex items-center justify-between gap-4 tabular-nums">
                    <span>{update.progress?.message || `загружаю обновление ${update.latest}`}</span>
                    {typeof update.progress?.percent === 'number' && (
                      <span className="mono shrink-0">{update.progress.percent}%</span>
                    )}
                  </div>
                  {update.progress && update.progress.stage === 'download' && update.progress.total > 0 && (
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--border)]" aria-hidden>
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200"
                        style={{ width: `${Math.max(4, Math.min(100, update.progress.percent))}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {update.kind === 'error' && (
                <p className="border-t border-[var(--hairline)] py-3 text-xs text-[var(--danger)]">{update.message}</p>
              )}
            </div>
          </Card>
          )}

          {showDiag && (
          <Card>
            <SectionTitle
              icon={Activity}
              title="Диагностика"
              description="Версия, служба пула, доступность сервера подключения и последние события — чтобы понять «почему не работает» за один экран."
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={handleCopyReport} loading={busy === 'support-report'}>
                <ClipboardCopy className="mr-2 size-4" strokeWidth={1.5} />
                Скопировать краткий отчёт
              </Button>
              <Button variant="outline" onClick={handleExportReport} loading={busy === 'report'}>
                <FileText className="mr-2 size-4" strokeWidth={1.5} />
                Сохранить полный отчёт файлом
              </Button>
              <Button variant="outline" onClick={handleRefreshReport}>
                <RefreshCw className="mr-2 size-4" strokeWidth={1.5} />
                Обновить отчёт
              </Button>
              <Button variant="outline" onClick={handleCheckConnection}>
                Проверить связь
              </Button>
            </div>
            <p className="mt-3 text-[12.5px] leading-relaxed text-[var(--muted)]">
              Проверит подключение и серверы, соберёт версию, состояние ключей без самих ключей,
              последние события и журнал ошибок. Краткий отчёт помещается в одно сообщение — вставьте
              его в чат{' '}
              <button
                type="button"
                onClick={handleOpenSupport}
                className="text-[var(--accent)] hover:underline"
              >
                @T0kenHubsup_bot
              </button>
              . Если нужен полный отчёт, сохраните его файлом в «Документы» и прикрепите к сообщению.
              Сборка может занять до минуты.
            </p>
            {supportCopied && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ok-bd)] bg-[var(--ok-bg)] px-3.5 py-3 text-[12.5px] text-[var(--ok)]">
                <span>Краткий отчёт уже в буфере обмена — вставьте его в чат поддержки.</span>
                <Button variant="outline" size="sm" onClick={handleOpenSupport}>
                  <ExternalLink className="mr-1.5 size-3.5" strokeWidth={1.5} />
                  Открыть чат поддержки
                </Button>
              </div>
            )}

            <div className="mt-5 space-y-1 rounded-xl border border-[var(--hairline)] bg-[var(--bg-subtle)] px-4 py-2 text-[13px]">
              {diagnostics.map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-4 border-t border-[var(--hairline)] py-2.5 first:border-t-0">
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
            <SectionTitle
              icon={FolderOpen}
              title="Файлы приложения"
              description="Настройки и конфигурация OpenCode лежат в папке данных. Их можно открыть напрямую."
            />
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
            <SectionTitle
              icon={RotateCcw}
              title="Обслуживание"
              description="Сброс обнуляет сегодняшние счётчики и историю по дням — график в профиле начнётся заново. Ключи и настройки не затрагиваются."
            />
            <Button variant="outline" onClick={handleResetStats}>
              Сбросить счётчики статистики
            </Button>
          </Card>
          )}

          {showKeys && (
          <Card>
            <SectionTitle
              icon={KeyRound}
              title="Ключи и отчёт"
              description="Резервная копия ваших собственных ключей кладётся в «Документы» отдельным файлом — его можно перенести на другой компьютер. Ключи, выданные панелью, в файл не попадают. Полный отчёт — текстовый файл без секретов: версия, состояние пула, маски ключей, задержки и журнал; его можно прикрепить в чат поддержки."
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={handleExportKeys} loading={busy === 'export-keys'}>
                <KeyRound className="mr-2 size-4" strokeWidth={1.5} />
                Сохранить ключи в файл
              </Button>
              <Button variant="outline" onClick={handleExportReport} loading={busy === 'report'}>
                <FileText className="mr-2 size-4" strokeWidth={1.5} />
                Сохранить полный отчёт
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
