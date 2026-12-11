'use client';

import { useState } from 'react';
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
import { Palette, Monitor, Moon, Sun, Zap, Bell, Shield, HardDrive, Wrench, RefreshCw, Trash2, Download, Upload, Key, Sparkles, CheckCircle, AlertTriangle } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';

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
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>('system');
  const [accent, setAccent] = useState('#8b5cf6');
  const [compactMode, setCompactMode] = useState(false);
  const [autostart, setAutostart] = useState(false);
  const [startMinimized, setStartMinimized] = useState(false);
  const [freeOnly, setFreeOnly] = useState(true);
  const [defaultModel, setDefaultModel] = useState('deepseek-v4.1-flash:free');
  const [notifyEvents, setNotifyEvents] = useState(true);
  const [notifyMessages, setNotifyMessages] = useState(true);
  const [notifyUpdates, setNotifyUpdates] = useState(true);
  const { addToast } = useToast();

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
            <RadioGroup value={theme} onValueChange={(v) => setTheme(v as 'light' | 'dark' | 'system')} className="flex gap-4">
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
              {ACCENT_COLORS.map((a) => (
                <button
                  key={a.value}
                  onClick={() => { setAccent(a.value); addToast({ title: `Акцент: ${a.name}`, type: 'info' }); }}
                  className={cn(
                    'relative w-10 h-10 rounded-full border-2 transition-all',
                    'hover:scale-110',
                    accent === a.value ? 'border-[var(--accent)] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]' : 'border-[var(--border)]'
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
              <Switch checked={compactMode} onCheckedChange={setCompactMode} />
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
                <Switch checked={autostart} onCheckedChange={setAutostart} />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Запускать свёрнутым в трей</p>
                  <p className="text-sm text-[var(--muted)]">Окно не появится — сразу заработает только значок у часов</p>
                </div>
                <Switch checked={startMinimized} onCheckedChange={setStartMinimized} />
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
                <Switch checked={notifyEvents} onCheckedChange={setNotifyEvents} />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Сообщения из панели управления</p>
                </div>
                <Switch checked={notifyMessages} onCheckedChange={setNotifyMessages} />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Новая версия приложения</p>
                </div>
                <Switch checked={notifyUpdates} onCheckedChange={setNotifyUpdates} />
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
              <Switch checked={freeOnly} onCheckedChange={setFreeOnly} />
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
              <Button variant="outline" onClick={() => addToast({ title: 'Обновляю отчёт...', type: 'info' })}>
                <RefreshCw className="size-4 mr-2" />
                Обновить отчёт
              </Button>
              <Button variant="outline" onClick={() => addToast({ title: 'Проверяю связь...', type: 'info' })}>
                <Shield className="size-4 mr-2" />
                Проверить связь
              </Button>
            </div>
          </Card>

          <Card>
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <HardDrive className="size-5" />
              Резервная копия
            </h3>
            <p className="text-sm text-[var(--muted)] mb-4">Полная копия настроек (ключи, тема, режим подключения) одним файлом. Ключи в копии зашифрованы DPAPI и открываются только на этом компьютере.</p>
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" onClick={() => addToast({ title: 'Создаю копию...', type: 'info' })}>
                <Download className="size-4 mr-2" />
                Сохранить копию
              </Button>
              <Button variant="outline" onClick={() => addToast({ title: 'Восстанавливаю из копии...', type: 'info' })}>
                <Upload className="size-4 mr-2" />
                Восстановить из копии
              </Button>
            </div>
          </Card>

          <Card>
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <Wrench className="size-5" />
              Обслуживание
            </h3>
            <p className="text-sm text-[var(--muted)] mb-4">Сброс обнуляет сегодняшние счётчики и историю по дням — график на главной начнётся заново. Ключи и настройки не затрагиваются.</p>
            <Button variant="destructive" onClick={() => addToast({ title: 'Сбрасываю счётчики...', type: 'warning' })}>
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