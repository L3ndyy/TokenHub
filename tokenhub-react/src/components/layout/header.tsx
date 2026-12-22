'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  Download,
  Loader2,
  LogOut,
  Minus,
  Monitor,
  Moon,
  PanelLeft,
  RefreshCw,
  ShieldAlert,
  Square,
  Sun,
  User,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/providers/theme-provider';
import { useToast } from '@/components/ui/toaster';
import { Tooltip } from '@/components/ui/tooltip';
import { CloudMark } from '@/components/ui/cloud-mark';
import {
  checkUpdates,
  installUpdate,
  isTauri,
  panelForget,
  restartProxy,
  updateSettings,
  type UpdateInfo,
  type UpdateProgress,
} from '@/lib/api';
import { refreshAll, usePanel, useProxyStatus, useSettings } from '@/lib/hooks';
import { useConfirm } from '@/components/ui/confirm-dialog';

type WinAction = 'minimize' | 'toggleMaximize' | 'close';

async function winAction(action: WinAction) {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const w = getCurrentWindow();
    if (action === 'minimize') await w.minimize();
    else if (action === 'toggleMaximize') await w.toggleMaximize();
    else await w.close();
  } catch {
    /* вне Tauri — просто ничего не делаем */
  }
}

/** One letter for the avatar circle — «Никита — домашний ПК» → «Н». */
function oneLetter(label: string): string {
  const parts = (label || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Т';
  return parts[0].charAt(0).toUpperCase();
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

/** Arrow keys move inside an open menu; Esc is handled by the window listener below. */
function menuKeys(event: React.KeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not([disabled]), button:not([disabled])'
    )
  ).filter((item) => item.offsetParent !== null);
  if (items.length === 0) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : event.key === 'ArrowDown'
          ? index < 0 ? 0 : (index + 1) % items.length
          : index <= 0 ? items.length - 1 : index - 1;
  items[next].focus();
}

const READ_KEY = 'tokenhub:read-messages';

function loadReadIds(): Set<string> {
  try {
    const raw = localStorage.getItem(READ_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

interface HeaderProps {
  onMenuClick: () => void;
  onToggleSidebar: () => void;
  sidebarCollapsed: boolean;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  onNavigate?: (id: string) => void;
}

export function Header({ onMenuClick, onToggleSidebar, sidebarCollapsed, title, subtitle, actions, onNavigate }: HeaderProps) {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const { addToast } = useToast();
  const { confirm: logoutConfirm, dialog: confirmDialog } = useConfirm();
  const [openMenu, setOpenMenu] = useState<'theme' | 'profile' | 'messages' | 'update' | null>(null);
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [installScreen, setInstallScreen] = useState(false);
  const [notifyFilter, setNotifyFilter] = useState<'all' | 'errors'>('all');
  const [readIds, setReadIds] = useState<Set<string>>(loadReadIds);
  const [retryingPort, setRetryingPort] = useState(false);
  const panelState = usePanel();
  const settingsState = useSettings();
  const proxyState = useProxyStatus();
  const channel: 'stable' | 'preview' = settingsState.data?.updateChannel === 'preview' ? 'preview' : 'stable';
  const checkingRef = useRef(false);

  // No panel means no account: say so instead of showing the app name as a user name.
  const label = panelState.data?.label?.trim() || 'Не подключено';
  const messages = useMemo(() => panelState.data?.messages ?? [], [panelState.data?.messages]);
  const unreadCount = messages.filter((message) => !readIds.has(message.id)).length;
  const visibleMessages = messages.filter((message) =>
    notifyFilter === 'all' ? true : ['error', 'warning', 'critical'].includes((message.severity || '').toLowerCase())
  );
  const portBusy = !!proxyState.data?.portBusy;

  const persistRead = (next: Set<string>) => {
    setReadIds(next);
    try {
      localStorage.setItem(READ_KEY, JSON.stringify([...next]));
    } catch {
      /* localStorage may be unavailable */
    }
  };

  const markRead = (id: string) => {
    if (!id || readIds.has(id)) return;
    const next = new Set(readIds);
    next.add(id);
    persistRead(next);
  };

  const markAllRead = () => {
    const next = new Set(readIds);
    messages.forEach((message) => next.add(message.id));
    persistRead(next);
  };

  const runCheck = useCallback(async (silent: boolean) => {
    if (!isTauri() || checkingRef.current) return;
    checkingRef.current = true;
    if (!silent) setCheckingUpdate(true);
    try {
      const result = await checkUpdates();
      setInfo(result);
    } catch (err) {
      if (!silent) addToast({ title: 'Не удалось проверить обновления', description: (err as Error).message, type: 'error' });
    } finally {
      checkingRef.current = false;
      setCheckingUpdate(false);
    }
  }, [addToast]);

  // Background update check: once shortly after opening the app, then every six hours.
  // Re-runs when the user switches the channel (stable / preview).
  useEffect(() => {
    if (!isTauri()) return;
    const first = window.setTimeout(() => void runCheck(true), 8000);
    const timer = window.setInterval(() => void runCheck(true), 6 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [runCheck, channel]);

  // Progress events from the backend while the installer downloads and launches.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<UpdateProgress>('update-progress', (event) => {
          setProgress(event.payload);
          if (event.payload.stage === 'installing') setInstallScreen(true);
        })
      )
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, []);

  const chooseChannel = async (next: 'stable' | 'preview') => {
    if (next === channel || updating) return;
    try {
      await updateSettings({ UpdateChannel: next });
      settingsState.reload();
      addToast({
        title: next === 'preview' ? 'Канал обновлений: предварительный' : 'Канал обновлений: стабильный',
        description: next === 'preview' ? 'Придут и бета-сборки, если они опубликованы' : 'Только проверенные релизы',
        type: 'info',
      });
      await runCheck(false);
    } catch (err) {
      addToast({ title: 'Не удалось сменить канал', description: (err as Error).message, type: 'error' });
    }
  };

  const handleInstall = async () => {
    if (!info?.newer || updating) return;
    setUpdating(true);
    setInstallScreen(true);
    setProgress({ stage: 'download', downloaded: 0, total: info.assetSize, percent: 0, message: 'Готовим загрузку…' });
    try {
      await installUpdate();
    } catch (err) {
      setUpdating(false);
      setInstallScreen(false);
      setProgress(null);
      addToast({ title: 'Не удалось обновить', description: (err as Error).message, type: 'error' });
    }
  };

  const handleRetryPort = async () => {
    if (retryingPort) return;
    setRetryingPort(true);
    try {
      const status = await restartProxy();
      proxyState.reload();
      addToast({
        title: status.portBusy ? 'Порт всё ещё занят другим приложением' : 'Пул перезапущен на основном порту',
        type: status.portBusy ? 'warning' : 'success',
      });
    } catch (err) {
      addToast({ title: 'Не удалось перезапустить пул', description: (err as Error).message, type: 'error' });
    } finally {
      setRetryingPort(false);
    }
  };

  // Esc closes any open menu or popover; a click outside closes them too.
  useEffect(() => {
    if (!openMenu) return;
    const close = () => setOpenMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const chooseTheme = (next: 'light' | 'dark' | 'system') => {
    setTheme(next);
    const labels = { light: 'Светлая', dark: 'Тёмная', system: 'Как в системе' };
    addToast({
      title: `Тема: ${labels[next]}`,
      type: 'info',
      duration: 2000,
    });
    setOpenMenu(null);
  };

  const goProfile = () => {
    onNavigate?.('profile');
    setOpenMenu(null);
  };

  const handleLogout = async () => {
    setOpenMenu(null);
    const ok = await logoutConfirm({
      title: 'Отключить панель',
      description: 'Ключ доступа будет удалён с этого компьютера.',
      confirmLabel: 'Отключить',
      cancelLabel: 'Отмена',
    });
    if (!ok) return;
    try {
      await panelForget();
      addToast({ title: 'Панель отключена', type: 'success' });
      // The whole app must notice: App switches to the key screen as soon as the panel is gone.
      refreshAll();
    } catch (err) {
      addToast({ title: 'Не удалось отключить панель', description: (err as Error).message, type: 'error' });
    }
  };

  const percent = Math.max(0, Math.min(100, progress?.percent ?? 0));
  const stageLabel =
    progress?.stage === 'verify'
      ? 'Проверка подписи и SHA-256'
      : progress?.stage === 'installing'
        ? 'Установка'
        : progress?.stage === 'error'
          ? 'Ошибка'
          : 'Загрузка';

  return (
    <>
      <motion.header
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        data-tauri-drag-region
        onDoubleClick={() => winAction('toggleMaximize')}
        className={clsx(
          'fixed top-0 right-0 h-14 chrome hairline-b',
          'flex items-center justify-between px-4 z-30 transition-[left] duration-300',
          sidebarCollapsed ? 'md:left-16' : 'md:left-64'
        )}
      >
        <div className="flex items-center gap-4" data-tauri-drag-region>
          <Tooltip label={sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'}>
            <button
              onClick={onToggleSidebar}
              className="p-2 rounded-lg text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors duration-150 press"
              aria-label={sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'}
            >
              <PanelLeft className="size-[18px]" strokeWidth={1.5} />
            </button>
          </Tooltip>

          <div className="hidden sm:block flex-1 self-stretch" data-tauri-drag-region>
            <span className="sr-only">{title}</span>
            {subtitle && <span className="sr-only">{subtitle}</span>}
          </div>
          <button className="hidden" onClick={onMenuClick} aria-hidden tabIndex={-1} />
        </div>

        <div className="flex items-center gap-2">
          {actions}

          {portBusy && (
            <Tooltip label="Основной порт занят другим приложением — пул работает на резервном. Нажмите, чтобы попробовать снова">
              <button
                type="button"
                onClick={handleRetryPort}
                disabled={retryingPort}
                aria-label="Порт занят — перезапустить пул"
                className="p-2 rounded-lg text-[var(--warn)] hover:bg-[var(--card-hover)] transition-colors duration-150 disabled:opacity-60"
              >
                {retryingPort ? (
                  <Loader2 className="size-[18px] animate-spin" strokeWidth={1.5} />
                ) : (
                  <AlertTriangle className="size-[18px]" strokeWidth={1.5} />
                )}
              </button>
            </Tooltip>
          )}

          {info?.newer && (
            <div className="relative">
              <button
                onClick={(event) => {
                  event.stopPropagation();
                  setOpenMenu(openMenu === 'update' ? null : 'update');
                }}
                disabled={updating}
                aria-expanded={openMenu === 'update'}
                aria-haspopup="dialog"
                aria-label={`Доступно обновление ${info.latest}`}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60 press"
              >
                <Download className={cn('size-4', updating && 'animate-pulse')} strokeWidth={1.5} />
                <span className="hidden sm:inline">Обновить</span>
                <span className="led size-1.5 rounded-full bg-white/90" aria-hidden />
              </button>

              <AnimatePresence>
                {openMenu === 'update' && info && (
                  <motion.div
                    key="update-popover"
                    initial={{ opacity: 0, scale: 0.96, y: 4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 4 }}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={menuKeys}
                    role="dialog"
                    aria-label="Что нового"
                    className="absolute right-0 top-full mt-2 w-[360px] max-w-[calc(100vw-24px)] plate rounded-xl p-4 z-50"
                    transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">Доступно обновление</p>
                        <p className="mt-0.5 text-[15px] font-semibold">TokenHub {info.latest}</p>
                        <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                          Установлена {info.current}
                          {formatDate(info.publishedAt) ? ` · ${formatDate(info.publishedAt)}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setOpenMenu(null)}
                        className="rounded-md p-1.5 text-[var(--muted)] transition-colors hover:bg-[var(--card-hover)] hover:text-[var(--text)]"
                        aria-label="Закрыть"
                      >
                        <X className="size-4" />
                      </button>
                    </div>

                    <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] p-3">
                      <p className="text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">Что нового</p>
                      {info.notes.trim() ? (
                        <p className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap text-[12.5px] leading-relaxed text-[var(--text-2)]">
                          {info.notes}
                        </p>
                      ) : (
                        <p className="mt-1.5 text-[12.5px] text-[var(--muted)]">Описание изменений не указано.</p>
                      )}
                    </div>

                    <div className="mt-3 flex items-center gap-2 text-[11px] text-[var(--muted)]">
                      <span>Канал:</span>
                      {(['stable', 'preview'] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => void chooseChannel(value)}
                          className={cn(
                            'rounded-md px-2 py-1 transition-colors',
                            channel === value
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'hover:bg-[var(--card-hover)] hover:text-[var(--text-2)]'
                          )}
                          aria-pressed={channel === value}
                        >
                          {value === 'stable' ? 'Стабильный' : 'Предварительный'}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => void runCheck(false)}
                        disabled={checkingUpdate}
                        className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors hover:bg-[var(--card-hover)] hover:text-[var(--text-2)] disabled:opacity-50"
                      >
                        <RefreshCw className={cn('size-3.5', checkingUpdate && 'animate-spin')} strokeWidth={1.5} />
                        Проверить
                      </button>
                    </div>

                    {info.assetDigest && (
                      <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--ok)]">
                        <ShieldAlert className="size-3.5" strokeWidth={1.5} />
                        SHA-256 опубликован и будет проверен перед установкой
                      </p>
                    )}

                    <div className="mt-4 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setOpenMenu(null)}
                        className="rounded-lg px-3 py-2 text-xs text-[var(--text-2)] transition-colors hover:bg-[var(--card-hover)]"
                      >
                        Позже
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleInstall()}
                        disabled={updating}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60 press"
                      >
                        <Download className="size-3.5" strokeWidth={1.5} />
                        Скачать и установить
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          <div className="relative">
            <Tooltip label={`Тема: ${theme === 'system' ? 'Система' : theme === 'dark' ? 'Тёмная' : 'Светлая'}`}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu(openMenu === 'theme' ? null : 'theme');
                }}
                className={clsx(
                  'p-2 rounded-lg text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
                  'transition-colors duration-150 btn-active'
                )}
                aria-label={`Тема: ${theme === 'system' ? 'Система' : theme === 'dark' ? 'Тёмная' : 'Светлая'}`}
                aria-haspopup="menu"
                aria-expanded={openMenu === 'theme'}
              >
                {resolvedTheme === 'dark' ? (
                  <Moon className="size-[18px]" strokeWidth={1.5} />
                ) : (
                  <Sun className="size-[18px]" strokeWidth={1.5} />
                )}
              </button>
            </Tooltip>
            <AnimatePresence>
              {openMenu === 'theme' && (
                <motion.div
                  key="theme-menu"
                  role="menu"
                  aria-label="Тема оформления"
                  initial={{ opacity: 0, scale: 0.95, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 4 }}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={menuKeys}
                  className="absolute right-0 top-full mt-2 w-40 plate rounded-lg py-1 z-50"
                  transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                >
                  {(['light', 'dark', 'system'] as const).map((t) => (
                    <button
                      key={t}
                      role="menuitemradio"
                      aria-checked={theme === t}
                      onClick={() => chooseTheme(t)}
                      className={clsx(
                        'w-full flex items-center gap-3 px-3 py-2 text-sm',
                        'hover:bg-[var(--card-hover)] transition-colors',
                        theme === t ? 'text-[var(--accent)] font-medium' : 'text-[var(--text-2)]'
                      )}
                    >
                      {t === 'light' && <Sun className="size-4" />}
                      {t === 'dark' && <Moon className="size-4" />}
                      {t === 'system' && <Monitor className="size-4" />}
                      <span>{t === 'light' ? 'Светлая' : t === 'dark' ? 'Тёмная' : 'Как в системе'}</span>
                      {theme === t && <span className="ml-auto text-[var(--accent)]">✓</span>}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="relative">
            <Tooltip label={unreadCount > 0 ? `Уведомления: ${unreadCount} новых` : 'Уведомления'}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu(openMenu === 'messages' ? null : 'messages');
                }}
                className={clsx(
                  'relative p-2 rounded-lg text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
                  'transition-colors duration-150 btn-active'
                )}
                aria-label={unreadCount > 0 ? `Уведомления: ${unreadCount} новых` : 'Уведомления'}
                aria-haspopup="dialog"
                aria-expanded={openMenu === 'messages'}
              >
                <Bell className="size-[18px]" strokeWidth={1.5} />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] text-[10px] font-medium px-1 text-white">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
            </Tooltip>
            <AnimatePresence>
              {openMenu === 'messages' && (
                <motion.div
                  key="messages-menu"
                  role="dialog"
                  aria-label="Уведомления"
                  initial={{ opacity: 0, scale: 0.95, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 4 }}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full mt-2 w-80 plate rounded-lg py-2 z-50 max-h-96 overflow-y-auto"
                  transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                >
                  <div className="flex items-center justify-between gap-2 px-3 pb-2">
                    <p className="text-xs font-medium text-[var(--muted)]">Уведомления</p>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="text-[11px] text-[var(--accent)] transition-opacity hover:opacity-80"
                      >
                        Прочитать все
                      </button>
                    )}
                  </div>
                  <div className="flex gap-1 px-3 pb-2">
                    {(['all', 'errors'] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setNotifyFilter(value)}
                        aria-pressed={notifyFilter === value}
                        className={cn(
                          'rounded-md px-2 py-1 text-[11px] transition-colors',
                          notifyFilter === value
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--muted)] hover:bg-[var(--card-hover)] hover:text-[var(--text-2)]'
                        )}
                      >
                        {value === 'all' ? 'Все' : 'Ошибки'}
                      </button>
                    ))}
                  </div>
                  {visibleMessages.length === 0 && (
                    <p className="px-3 py-4 text-sm text-[var(--muted)]">
                      {panelState.loading
                        ? 'Загрузка…'
                        : messages.length === 0
                          ? 'Сообщений нет'
                          : 'Ошибок и предупреждений нет'}
                    </p>
                  )}
                  {visibleMessages.map((message) => {
                    const unread = !readIds.has(message.id);
                    const severity = (message.severity || 'info').toLowerCase();
                    const isProblem = ['error', 'warning', 'critical'].includes(severity);
                    return (
                      <button
                        key={message.id}
                        type="button"
                        onClick={() => markRead(message.id)}
                        className="flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--card-hover)]"
                      >
                        <span
                          className={cn(
                            'mt-1.5 led size-1.5 shrink-0 rounded-full',
                            unread ? (isProblem ? 'bg-[var(--danger)]' : 'bg-[var(--accent)]') : 'bg-transparent'
                          )}
                          aria-hidden
                        />
                        <span className="min-w-0">
                          <span className={cn('block text-sm', unread ? 'font-medium text-[var(--text)]' : 'text-[var(--text-2)]')}>
                            {message.title}
                          </span>
                          <span className="mt-0.5 block text-xs text-[var(--muted)]">{message.body}</span>
                        </span>
                      </button>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="w-px h-6 bg-[var(--border)] mx-1" />

          <div className="relative">
            <button
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenu(openMenu === 'profile' ? null : 'profile');
              }}
              className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-[var(--card-hover)] transition-colors"
              aria-label={`Профиль: ${label}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'profile'}
            >
              <div className="w-8 h-8 rounded-full bg-[var(--accent)] flex items-center justify-center">
                <span className="text-white font-semibold text-sm">{oneLetter(label)}</span>
              </div>
              <div className="hidden md:block text-left">
                <p className="text-sm font-medium">{label}</p>
                <p className="text-xs text-[var(--muted)]">
                  {panelState.data?.label ? 'Панель подключена' : 'Аккаунт не активирован'}
                </p>
              </div>
              <ChevronDown className="size-4 text-[var(--muted)]" />
            </button>
            <AnimatePresence>
              {openMenu === 'profile' && (
                <motion.div
                  key="profile-menu"
                  role="menu"
                  aria-label="Профиль"
                  initial={{ opacity: 0, scale: 0.95, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 4 }}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={menuKeys}
                  className="absolute right-0 top-full mt-2 w-48 plate rounded-lg py-1 z-50"
                  transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                >
                  <button
                    role="menuitem"
                    onClick={goProfile}
                    className="w-full flex items-center gap-3 px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors"
                  >
                    <User className="size-4" />
                    Профиль
                  </button>
                  <button
                    role="menuitem"
                    onClick={handleLogout}
                    className="w-full flex items-center gap-3 px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors"
                  >
                    <LogOut className="size-4" />
                    Отключить панель
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="flex items-center gap-0.5 ml-1 pl-2 border-l border-[var(--border)]">
            <Tooltip label="Свернуть" side="bottom">
              <button
                onClick={() => winAction('minimize')}
                className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors"
                aria-label="Свернуть"
              >
                <Minus className="size-4" />
              </button>
            </Tooltip>
            <Tooltip label="Развернуть">
              <button
                onClick={() => winAction('toggleMaximize')}
                className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors"
                aria-label="Развернуть"
              >
                <Square className="size-3.5" />
              </button>
            </Tooltip>
            <Tooltip label="Закрыть">
              <button
                onClick={() => winAction('close')}
                className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-2)] hover:bg-[var(--danger)] hover:text-white transition-colors"
                aria-label="Закрыть"
              >
                <X className="size-4" />
              </button>
            </Tooltip>
          </div>
        </div>
      </motion.header>

      {/* Update installation screen: covers the app until the installer restarts it. */}
      <AnimatePresence>
        {installScreen && progress && (
          <motion.div
            key="update-screen"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label="Установка обновления TokenHub"
            className="fixed inset-0 z-[200] flex items-center justify-center bg-[var(--bg)] px-6"
          >
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.26, ease: [0.23, 1, 0.32, 1] }}
              className="w-full max-w-md plate rounded-2xl p-8 text-center"
            >
              <CloudMark className="mx-auto h-10 w-auto" />
              <h1 className="mt-5 text-[22px] font-semibold tracking-[-0.02em]">
                {progress.stage === 'error' ? 'Не удалось обновить' : 'Обновляем TokenHub'}
              </h1>
              <p className="mt-1 text-[13px] text-[var(--muted)]">
                {info?.latest ? `Версия ${info.latest}` : ''}
              </p>

              <div className="mx-auto mt-7 max-w-sm text-left">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="flex items-center gap-2 text-[var(--text-2)]">
                    {progress.stage === 'error' ? (
                      <AlertTriangle className="size-4 text-[var(--danger)]" strokeWidth={1.5} />
                    ) : progress.stage === 'installing' ? (
                      <CheckCircle2 className="size-4 text-[var(--ok)]" strokeWidth={1.5} />
                    ) : (
                      <Loader2 className="size-4 animate-spin text-[var(--accent)]" strokeWidth={1.5} />
                    )}
                    {stageLabel}
                  </span>
                  <span className="mono tabular-nums text-[var(--text)]">{percent}%</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--border)]" aria-hidden>
                  <motion.div
                    className={cn(
                      'h-full rounded-full transition-[width] duration-200',
                      progress.stage === 'error' ? 'bg-[var(--danger)]' : 'bg-[var(--accent)]'
                    )}
                    style={{ width: `${progress.stage === 'installing' ? 100 : Math.max(percent, 4)}%` }}
                  />
                </div>
                <p className="mt-3 min-h-[2.5rem] text-[12.5px] leading-relaxed text-[var(--text-2)]" role="status">
                  {progress.message}
                </p>
                {progress.total > 0 && progress.stage === 'download' && (
                  <p className="mono text-[11px] text-[var(--muted)]">
                    {(progress.downloaded / (1024 * 1024)).toFixed(1)} / {(progress.total / (1024 * 1024)).toFixed(1)} МБ
                  </p>
                )}
              </div>

              <div className="mt-6 flex items-center justify-center gap-2 text-[11px] text-[var(--muted)]">
                {['download', 'verify', 'installing'].map((stage) => {
                  const order = ['download', 'verify', 'installing'];
                  const currentIndex = order.indexOf(progress.stage);
                  const active = order.indexOf(stage) <= currentIndex;
                  return (
                    <span
                      key={stage}
                      className={cn(
                        'h-1 w-8 rounded-full transition-colors',
                        active ? 'bg-[var(--accent)]' : 'bg-[var(--border)]'
                      )}
                    />
                  );
                })}
              </div>
              <p className="mt-4 text-xs leading-relaxed text-[var(--muted)]">
                {progress.stage === 'error'
                  ? 'Закройте это окно и попробуйте ещё раз из меню обновления.'
                  : 'Приложение закроется, установит новую версию и вернётся само. Ключи и настройки сохранятся.'}
              </p>
              {progress.stage === 'error' && (
                <button
                  type="button"
                  onClick={() => {
                    setInstallScreen(false);
                    setUpdating(false);
                    setOpenMenu('update');
                  }}
                  className="mt-5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90"
                >
                  Понятно
                </button>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {confirmDialog}
    </>
  );
}
