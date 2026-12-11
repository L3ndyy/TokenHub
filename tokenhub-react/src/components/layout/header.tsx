'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { Menu, Sun, Moon, Monitor, Bell, ChevronDown, LogOut, User, Minus, Square, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/providers/theme-provider';
import { useToast } from '@/components/ui/toaster';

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

interface HeaderProps {
  onMenuClick: () => void;
  onToggleSidebar: () => void;
  sidebarCollapsed: boolean;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export function Header({ onMenuClick, onToggleSidebar, sidebarCollapsed, title, subtitle, actions }: HeaderProps) {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const { addToast } = useToast();
  const [openMenu, setOpenMenu] = useState<'theme' | 'profile' | null>(null);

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

  return (
    <motion.header
      initial={{ opacity: 0, y: -20 }}
      animate={{ opacity: 1, y: 0 }}
      data-tauri-drag-region
      onDoubleClick={() => winAction('toggleMaximize')}
      className={clsx(
        'fixed top-0 right-0 h-14 bg-[var(--bg-subtle)] border-b border-[var(--border)]',
        'flex items-center justify-between px-4 z-30 transition-all duration-300',
        sidebarCollapsed ? 'left-16' : 'left-64'
      )}
      style={{ boxShadow: 'var(--shadow-2)' }}
    >
      <div className="flex items-center gap-4" data-tauri-drag-region>
        <button
          onClick={onMenuClick}
          className={clsx(
            'p-2 rounded-lg text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
            'transition-colors btn-active',
            'lg:hidden'
          )}
          aria-label="Меню"
        >
          <Menu className="size-5" />
        </button>

        <div className="hidden sm:block flex-1 self-stretch" data-tauri-drag-region />
      </div>

      <div className="flex items-center gap-2">
        {actions}

        <div className="relative">
          <button
            onClick={(e) => { e.stopPropagation(); setOpenMenu(openMenu === 'theme' ? null : 'theme'); }}
            className={clsx(
              'p-2 rounded-lg text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
              'transition-colors btn-active'
            )}
            aria-label={`Тема: ${theme === 'system' ? 'Система' : theme === 'dark' ? 'Тёмная' : 'Светлая'}`}
            aria-expanded={openMenu === 'theme'}
          >
            {resolvedTheme === 'dark' ? (
              <Moon className="size-5" />
            ) : (
              <Sun className="size-5" />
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
                className="absolute right-0 top-full mt-2 w-40 bg-[var(--card)] border border-[var(--border)] rounded-lg shadow-lg py-1 z-50"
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

        <button
          className={clsx(
            'p-2 rounded-lg text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
            'transition-colors btn-active'
          )}
          aria-label="Уведомления"
        >
          <Bell className="size-5" />
        </button>

        <div className="w-px h-6 bg-[var(--border)] mx-1" />

        <div className="relative">
          <button
            onClick={(e) => { e.stopPropagation(); setOpenMenu(openMenu === 'profile' ? null : 'profile'); }}
            className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-[var(--card-hover)] transition-colors"
            aria-expanded={openMenu === 'profile'}
          >
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-purple-500 to-purple-700 flex items-center justify-center">
              <span className="text-white font-bold text-sm">TH</span>
            </div>
            <div className="hidden md:block text-left">
              <p className="text-sm font-medium">Token Hub</p>
              <p className="text-xs text-[var(--muted)]">Администратор</p>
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
                className="absolute right-0 top-full mt-2 w-48 bg-[var(--card)] border border-[var(--border)] rounded-lg shadow-lg py-1 z-50"
                transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
              >
                <button className="w-full flex items-center gap-3 px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors">
                  <User className="size-4" />
                  Профиль
                </button>
                <button className="w-full flex items-center gap-3 px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)] transition-colors">
                  <LogOut className="size-4" />
                  Выйти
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