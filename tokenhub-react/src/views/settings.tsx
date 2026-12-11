'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Palette, Monitor, Moon, Sun, Zap, Bell, Shield, HardDrive, Wrench, RefreshCw, Trash2, Download, Upload, Key, Sparkles, CheckCircle, AlertTriangle, FolderOpen, ExternalLink } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { useTheme } from '@/components/providers/theme-provider';
import {
  applyAccent,
  checkProxy,
  getAppInfo,
  getPanel,
  normalizeAccent,
  openConfigFile,
  openPath,
  resetStats,
  revealPath,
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

const FREE_MODELS = ['deepseek-v4.1-flash:free', 'deepseek-v4-flash:free'];

export function SettingsView() {
  const [activeTab, setActiveTab] = useState<'appearance' | 'behavior' | 'advanced'>('appearance');
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [panel, setPanel] = useState<PanelSnapshot | null>(null);
  const [cooldownInput, setCooldownInput] = useState('');
  const [portInput, setPortInput] = useState('');
  const { addToast } = useToast();
  const { setTheme } = useTheme();

  const settingsState = useSettings();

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
          <h1 className="text-2xl font-semibold">Настройки</h1>
          <p className="text-[var(--muted)]">Внешний вид и поведение</p>
        </div>
        {settingsState.error ? (
          <Card className="border-[var(--danger)] bg-[var(--danger-bg)]">
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-[var(--danger)]">Не удалось получить данные: {settingsState.error}</p>
              <Button variant="outline" size="sm" onClick={settingsState.reload}>Повторить</Button>
            </div>
          </Card>
        ) : (
          <Card>
            <p className="text-center text-[var(--muted)]">Загрузка…</p>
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
        <h1 className="text-2xl font-semibold">Настройки</h1>
        <p className="text-[var(--muted)]">Внешний вид и поведение</p>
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
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <Palette className="size-5" />
              Тема
            </h3>
            <RadioGroup value={theme} onValueChange={(v) => handleTheme(v as 'light' | 'dark' | 'system')} className="flex gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
                <RadioGroupItem value="system" className="w-4 h-4 border-[var(--border)] bg-[var(--bg)] text-[var(--accent)] focus:ring-[var(--accent)]" />
                <span>Как в системе</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <RadioGroupItem value="dark" className="w-4 h-4 border-[var(--border)] bg-[var(--bg)] text-[var(--accent)] focus:ring-[var(--accent)]" />
                <span>Тёмная</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <RadioGroupItem value="light" className="w-4 h-4 border-[var(--border)] bg-[var(--bg)] text-[var(--accent)] focus:ring-[var(--accent)]" />
                <span>Светлая</span>
              </label>
            </RadioGroup>
          </Card>

          {/* Accent */}
          <Card>
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <Palette className="size-5" />
              Акцентный цвет
            </h3>
            <div className="flex flex-wrap gap-3">
              {ACCENT_COLORS.filter((a) => a.value.startsWith('#')).map((a) => (
                <button
                  key={a.value}
                  onClick={() => handleAccent(a.value)}
                  className={cn(
                    'relative w-10 h-10 rounded-full border-2 transition-all',
                    'hover:scale-110',
                    accent.toLowerCase() === a.value.toLowerCase() ? 'border-[var(--accent)] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]' : 'border-[var(--border)]'
                  )}
                  style={{ backgroundColor: a.color }}
                  title={a.name}
                />
              ))}
            </div>
          </Card>

          {/* Compact mode */}
          <Card>
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-medium flex items-center gap-2">
                  <Zap className="size-5" />
                  Компактный режим
                </h3>
                <p className="text-sm text-[var(--muted)]">Меньше отступов — больше помещается на экране</p>
              </div>
              <Switch checked={settings.compactMode} onCheckedChange={(value) => patch({ CompactMode: value })} />
            </div>
          </Card>
        </TabsContent>

        {/* Behavior Tab */}
        <TabsContent value="behavior" className="space-y-6">
          {/* Startup */}
          <Card>
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <Zap className="size-5" />
              Запуск
            </h3>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Запускать при входе в Windows</p>
                  <p className="text-sm text-[var(--muted)]">TokenHub откроется сразу после входа в систему</p>
                </div>
                <Switch checked={settings.autostart} onCheckedChange={(value) => patch({ Autostart: value })} />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Запускать свёрнутым в трей</p>
                  <p className="text-sm text-[var(--muted)]">Окно не появится — сразу заработает только значок у часов</p>
                </div>
                <Switch checked={settings.startMinimized} onCheckedChange={(value) => patch({ StartMinimized: value })} />
              </div>
            </div>
          </Card>

          {/* Notifications */}
          <Card>
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <Bell className="size-5" />
              Уведомления
            </h3>
            <p className="text-sm text-[var(--muted)] mb-4">Всплывающие уведомления Windows, когда окно свёрнуто в трей. Одно и то же не повторяется чаще, чем раз в несколько часов.</p>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Ключи: переключения и исчерпание</p>
                </div>
                <Switch checked={settings.notifyEvents} onCheckedChange={(value) => patch({ NotifyEvents: value })} />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Сообщения из панели управления</p>
                </div>
                <Switch checked={settings.notifyMessages} onCheckedChange={(value) => patch({ NotifyMessages: value })} />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Новая версия приложения</p>
                </div>
                <Switch checked={settings.notifyUpdates} onCheckedChange={(value) => patch({ NotifyUpdates: value })} />
              </div>
            </div>
          </Card>

          {/* Free models only */}
          <Card>
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="font-medium flex items-center gap-2">
                  <CheckCircle className="size-5 text-[var(--ok)]" />
                  Только бесплатные модели
                </h3>
                <p className="text-sm text-[var(--muted)]">
                  В списке останутся только DeepSeek V4.1 Flash и DeepSeek V4 — платные модели не появятся даже по ошибке.
                </p>
              </div>
              <Switch checked={settings.freeOnly} onCheckedChange={(value) => patch({ FreeOnly: value })} />
            </div>
          </Card>

          {/* Connection tuning */}
          <Card>
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <Shield className="size-5" />
              Подключение
            </h3>
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium">Пауза после исчерпания ключа</p>
                  <p className="text-sm text-[var(--muted)]">От 1 до 1440 минут</p>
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
                  <p className="font-medium">Порт локального прокси</p>
                  <p className="text-sm text-[var(--muted)]">От 1024 до 65000</p>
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
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <Shield className="size-5" />
              Диагностика
            </h3>
            <p className="text-sm text-[var(--muted)] mb-4">Версия, служба пула, доступность сервера подключения и последние события — чтобы понять «почему не работает» за один экран.</p>
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" onClick={handleRefreshReport}>
                <RefreshCw className="size-4 mr-2" />
                Обновить отчёт
              </Button>
              <Button variant="outline" onClick={handleCheckConnection}>
                <Shield className="size-4 mr-2" />
                Проверить связь
              </Button>
            </div>

            <div className="mt-6 space-y-2">
              {diagnostics.map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-4 text-sm">
                  <span className="text-[var(--muted)] shrink-0">{row.label}</span>
                  <span className="font-medium truncate">{row.value}</span>
                  {row.path && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Button variant="ghost" size="sm" onClick={() => openPath(row.path as string)}>
                        <ExternalLink className="size-3 mr-1" />
                        Открыть
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => revealPath(row.path as string)}>
                        <FolderOpen className="size-3 mr-1" />
                        Показать
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <HardDrive className="size-5" />
              Файлы приложения
            </h3>
            <p className="text-sm text-[var(--muted)] mb-4">Настройки и конфигурация OpenCode лежат в папке данных. Их можно открыть напрямую.</p>
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" onClick={() => appInfo?.dataDir ? revealPath(appInfo.dataDir) : undefined}>
                <Download className="size-4 mr-2" />
                Папка данных
              </Button>
              <Button variant="outline" onClick={openConfigFile}>
                <Upload className="size-4 mr-2" />
                Конфиг OpenCode
              </Button>
            </div>
          </Card>

          <Card>
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <Wrench className="size-5" />
              Обслуживание
            </h3>
            <p className="text-sm text-[var(--muted)] mb-4">Сброс обнуляет сегодняшние счётчики и историю по дням — график на главной начнётся заново. Ключи и настройки не затрагиваются.</p>
            <Button variant="destructive" onClick={handleResetStats}>
              <Trash2 className="size-4 mr-2" />
              Сбросить счётчики статистики
            </Button>
          </Card>

          <Card className="border-[var(--danger)] bg-[var(--danger-bg)]">
            <div className="flex items-start gap-3">
              <AlertTriangle className="size-5 text-[var(--danger)] mt-0.5" />
              <div>
                <p className="font-medium text-[var(--danger)]">Опасная зона</p>
                <p className="text-sm text-[var(--muted)] mt-1">Здесь находятся необратимые действия. Используйте с осторожностью.</p>
              </div>
            </div>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
