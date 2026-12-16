'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { PanelLeft, Sun, Moon, Monitor, Bell, ChevronDown, LogOut, User, Minus, Square, X, Download } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/providers/theme-provider';
import { useToast } from '@/components/ui/toaster';
import { checkUpdates, installUpdate, isTauri, panelForget } from '@/lib/api';
import { refreshAll, usePanel } from '@/lib/hooks';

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
  const [openMenu, setOpenMenu] = useState<'theme' | 'profile' | 'messages' | null>(null);
  const [update, setUpdate] = useState<{ latest: string } | null>(null);
  const [updating, setUpdating] = useState(false);
  const panelState = usePanel();

  // No panel means no account: say so instead of showing the app name as a user name.
  const label = panelState.data?.label?.trim() || 'Не подключено';
  const messages = panelState.data?.messages ?? [];

  // Background update check: once shortly after opening the app, then every six hours.
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const check = async () => {
      try {
        const info = await checkUpdates();
        if (alive) setUpdate(info.newer ? { latest: info.latest } : null);
      } catch {
        /* offline or GitHub unreachable — not worth bothering the user */
      }
    };
    const first = window.setTimeout(check, 8000);
    const timer = window.setInterval(check, 6 * 60 * 60 * 1000);
    return () => {
      alive = false;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);

  const handleUpdate = async () => {
    if (!update || updating) return;
    setUpdating(true);
    try {
      const status = await installUpdate();
      addToast({ title: status || `Обновление ${update.latest} загружается`, type: 'success' });
    } catch (err) {
      setUpdating(false);
      addToast({ title: 'Не удалось обновить', description: (err as Error).message, type: 'error' });
    }
  };

  useEffect(() => {
    if (!openMenu) return;
    const close = () => setOpenMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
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
    if (!window.confirm('Отключить панель? Ключ доступа будет удалён с этого компьютера.')) return;
    try {
      await panelForget();
      addToast({ title: 'Панель отключена', type: 'success' });
      // The whole app must notice: App switches to the key screen as soon as the panel is gone.
      refreshAll();
    } catch (err) {
      addToast({ title: 'Не удалось отключить панель', description: (err as Error).message, type: 'error' });
    }
  };

  return (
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
        <button
          onClick={onToggleSidebar}
          className="p-2 rounded-lg text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors duration-150 press"
          aria-label={sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'}
          title={sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'}
        >
          <PanelLeft className="size-[18px]" strokeWidth={1.5} />
        </button>

        <div className="hidden sm:block flex-1 self-stretch" data-tauri-drag-region />
      </div>

      <div className="flex items-center gap-2">
        {actions}

        {update && (
          <button
            onClick={handleUpdate}
            disabled={updating}
            title={`Доступно обновление ${update.latest}`}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <Download className={cn('size-4', updating && 'animate-pulse')} strokeWidth={1.5} />
            <span className="hidden sm:inline">{updating ? 'Обновляю…' : 'Обновить'}</span>
          </button>
        )}

        <div className="relative">
          <button
            onClick={(e) => { e.stopPropagation(); setOpenMenu(openMenu === 'theme' ? null : 'theme'); }}
            className={clsx(
              'p-2 rounded-lg text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
              'transition-colors duration-150 btn-active'
            )}
            aria-label={`Тема: ${theme === 'system' ? 'Система' : theme === 'dark' ? 'Тёмная' : 'Светлая'}`}
            aria-expanded={openMenu === 'theme'}
          >
            {resolvedTheme === 'dark' ? (
              <Moon className="size-[18px]" strokeWidth={1.5} />
            ) : (
              <Sun className="size-[18px]" strokeWidth={1.5} />
            )}
          </button>
          <AnimatePresence>
            {openMenu === 'theme' && (
              <motion.div
                key="theme-menu"
                initial={{ opacity: 0, scale: 0.95, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 4 }}
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-2 w-40 plate rounded-lg py-1 z-50"
                transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
              >
                {(['light', 'dark', 'system'] as const).map((t) => (
                  <button
                    key={t}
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
          <button
            onClick={(e) => { e.stopPropagation(); setOpenMenu(openMenu === 'messages' ? null : 'messages'); }}
            className={clsx(
              'relative p-2 rounded-lg text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
              'transition-colors duration-150 btn-active'
            )}
            aria-label="Уведомления"
            aria-expanded={openMenu === 'messages'}
          >
            <Bell className="size-[18px]" strokeWidth={1.5} />
            {messages.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] text-[10px] font-medium px-1 text-[var(--text)]">
                {messages.length > 9 ? '9+' : messages.length}
              </span>
            )}
          </button>
          <AnimatePresence>
            {openMenu === 'messages' && (
              <motion.div
                key="messages-menu"
                initial={{ opacity: 0, scale: 0.95, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 4 }}
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-2 w-80 plate rounded-lg py-2 z-50 max-h-96 overflow-y-auto"
                transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
              >
                <p className="px-3 pb-2 text-xs font-medium text-[var(--muted)]">Сообщения панели</p>
                {messages.length === 0 && (
                  <p className="px-3 py-4 text-sm text-[var(--muted)]">
                    {panelState.loading ? 'Загрузка…' : 'Сообщений нет'}
                  </p>
                )}
                {messages.map((message) => (
                  <div key={message.id} className="px-3 py-2 hover:bg-[var(--card-hover)] transition-colors">
                    <p className="text-sm font-medium">{message.title}</p>
                    <p className="text-xs text-[var(--muted)] mt-0.5">{message.body}</p>
                  </div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="w-px h-6 bg-[var(--border)] mx-1" />

        <div className="relative">
          <button
            onClick={(e) => { e.stopPropagation(); setOpenMenu(openMenu === 'profile' ? null : 'profile'); }}
            className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-[var(--card-hover)] transition-colors"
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
                initial={{ opacity: 0, scale: 0.95, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 4 }}
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-2 w-48 plate rounded-lg py-1 z-50"
                transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
              >
                <button onClick={goProfile} className="w-full flex items-center gap-3 px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors">
                  <User className="size-4" />
                  Профиль
                </button>
                <button onClick={handleLogout} className="w-full flex items-center gap-3 px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors">
                  <LogOut className="size-4" />
                  Отключить панель
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex items-center gap-0.5 ml-1 pl-2 border-l border-[var(--border)]">
          <button
            onClick={() => winAction('minimize')}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors"
            aria-label="Свернуть"
            title="Свернуть"
          >
            <Minus className="size-4" />
          </button>
          <button
            onClick={() => winAction('toggleMaximize')}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors"
            aria-label="Развернуть"
            title="Развернуть"
          >
            <Square className="size-3.5" />
          </button>
          <button
            onClick={() => winAction('close')}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-2)] hover:bg-[var(--danger)] hover:text-white transition-colors"
            aria-label="Закрыть"
            title="Закрыть"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>
    </motion.header>
  );
}
