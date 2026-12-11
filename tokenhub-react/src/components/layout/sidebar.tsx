'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { NavItem } from '@/types';
import {
  Home,
  Settings,
  Database,
  Key,
  Brain,
  Wifi,
  Zap,
  ChevronDown,
  ChevronUp,
  Bell,
  MessageSquare,
  Shield,
  HardDrive,
  Wrench,
  FolderOpen,
} from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { getEvents } from '@/lib/api';
import { useAppInfo, useKeys, useProxyStatus, useSkills } from '@/lib/hooks';

const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'Главная', icon: Home },
  { id: 'skills', label: 'Скиллы', icon: Brain },
  { id: 'profile', label: 'Профиль', icon: Database },
  { id: 'settings', label: 'Настройки', icon: Settings },
];

const ADVANCED_ITEMS: NavItem[] = [
  { id: 'network', label: 'Подключение', icon: Wifi },
  { id: 'keys', label: 'Резервные ключи', icon: Key },
  { id: 'memory', label: 'Память ассистента', icon: HardDrive },
  { id: 'launch', label: 'Быстрый запуск', icon: Zap },
];

export function Sidebar({ currentView, onNavigate, collapsed }: {
  currentView: string;
  onNavigate: (id: string) => void;
  collapsed: boolean;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState({ main: true, advanced: true });
  const { addToast } = useToast();

  const skillsState = useSkills();
  const keysState = useKeys();
  const proxyState = useProxyStatus();
  const infoState = useAppInfo();

  const newSkills = (skillsState.data ?? []).filter((skill) => skill.isNew && !skill.installed).length;
  const failingKeys = (keysState.data ?? []).filter((key) => key.invalid || key.failures > 0).length;
  const connected = proxyState.data?.running ?? false;
  const version = infoState.data?.version ?? '—';

  const badges: Record<string, Partial<NavItem>> = {
    skills: newSkills > 0 ? { badge: newSkills, badgeLabel: 'новых' } : {},
    keys: failingKeys > 0 ? { badge: failingKeys, badgeLabel: 'с ошибкой' } : {},
  };

  const withBadge = (item: NavItem): NavItem => ({ ...item, ...badges[item.id] });

  const handleNavClick = (id: string) => {
    onNavigate(id);
  };

  const handleNotifications = async () => {
    try {
      const events = await getEvents();
      if (events.length === 0) {
        addToast({ title: 'Уведомлений нет', type: 'info' });
        return;
      }
      events.slice(0, 5).forEach((event) => addToast({ title: event.text, type: 'info' }));
    } catch (err) {
      addToast({ title: 'Не удалось получить уведомления', description: (err as Error).message, type: 'error' });
    }
  };

  return (
    <aside
      className={clsx(
        'fixed left-0 top-0 h-screen rail hairline-r',
        'transition-all duration-300 ease-out z-40',
        collapsed ? 'w-16' : 'w-64'
      )}
      onMouseEnter={() => setHovered('sidebar')}
      onMouseLeave={() => setHovered(null)}
    >
      <div className="flex flex-col h-full">
        {/* Logo */}
        <div
          className={clsx(
            'flex items-center justify-center h-16 border-b border-[var(--border)]',
            'transition-all duration-300'
          )}
        >
          {!collapsed && (
            <motion.div
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
            >
              <div className="flex items-center gap-3">
                <div className="relative w-8 h-8 rounded-lg flex items-center justify-center">
                  <div className="absolute inset-0 bg-gradient-to-br from-purple-500 to-purple-700 rounded-lg" />
                  <span className="relative text-white font-bold text-xs">TH</span>
                </div>
                <span className="font-semibold text-lg">Token Hub</span>
              </div>
            </motion.div>
          )}
          {collapsed && (
            <div className="relative w-8 h-8 rounded-lg flex items-center justify-center">
              <div className="absolute inset-0 bg-gradient-to-br from-purple-500 to-purple-700 rounded-lg" />
              <span className="relative text-white font-bold text-xs">TH</span>
            </div>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1" role="navigation" aria-label="Основная навигация">
          {/* Main navigation */}
          <div className="transition-all duration-300">
            {!collapsed && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
              >
                <button
                  onClick={() => setExpandedGroups(g => ({ ...g, main: !g.main }))}
                  className={clsx(
                    'w-full flex items-center justify-between px-3 py-2 text-[11px] font-semibold emboss uppercase',
                    'tracking-[0.06em] hover:text-[var(--text)] transition-colors'
                  )}
                  aria-expanded={expandedGroups.main}
                >
                  <span>Основное</span>
                  <motion.span
                    animate={{ rotate: expandedGroups.main ? 180 : 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    <ChevronDown className="size-4" />
                  </motion.span>
                </button>
              </motion.div>
            )}

            <AnimatePresence>
              {expandedGroups.main && (
                <motion.ul
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="mt-1 space-y-1 overflow-hidden"
                >
                  {NAV_ITEMS.map((item) => (
                    <NavItemComponent
                      key={item.id}
                      item={withBadge(item)}
                      active={currentView === item.id}
                      collapsed={collapsed}
                      onClick={handleNavClick}
                    />
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
          </div>

          {/* Separator */}
          {!collapsed && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="my-4 border-t border-[var(--border)]"
            />
          )}

          {/* Advanced navigation */}
          <div className="transition-all duration-300">
            {!collapsed && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
              >
                <button
                  onClick={() => setExpandedGroups(g => ({ ...g, advanced: !g.advanced }))}
                  className={clsx(
                    'w-full flex items-center justify-between px-3 py-2 text-[11px] font-semibold emboss uppercase',
                    'tracking-[0.06em] hover:text-[var(--text)] transition-colors'
                  )}
                  aria-expanded={expandedGroups.advanced}
                >
                  <span>Дополнительно</span>
                  <motion.span
                    animate={{ rotate: expandedGroups.advanced ? 180 : 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    <ChevronDown className="size-4" />
                  </motion.span>
                </button>
              </motion.div>
            )}

            <AnimatePresence>
              {expandedGroups.advanced && (
                <motion.ul
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="mt-1 space-y-1 overflow-hidden"
                >
                  {ADVANCED_ITEMS.map((item) => (
                    <NavItemComponent
                      key={item.id}
                      item={withBadge(item)}
                      active={currentView === item.id}
                      collapsed={collapsed}
                      onClick={handleNavClick}
                    />
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
          </div>
        </nav>

        {/* Footer with version and connection status */}
        <div
          className={clsx(
            'border-t border-[var(--border)] p-3 transition-all duration-300',
            collapsed ? 'items-center' : ''
          )}
        >
          {!collapsed && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              className="space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-[var(--muted)]">
                <span>v{version}</span>
                <span className={clsx(
                  'flex items-center gap-1.5 px-2 py-0.5 rounded-full border',
                  connected
                    ? 'bg-[var(--ok-bg)] text-[var(--ok)] border-[var(--ok-bd)]'
                    : 'bg-[var(--danger-bg)] text-[var(--danger)] border-[var(--danger-bd)]'
                )}>
                  <span className={clsx('relative w-1.5 h-1.5 rounded-full', connected ? 'bg-[var(--ok)]' : 'bg-[var(--danger)]')} />
                  {connected ? 'подключено' : 'не подключено'}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                <button
                  onClick={handleNotifications}
                  className="flex items-center gap-1.5 p-2 rounded-lg hover:bg-[var(--card-hover)] transition-colors w-full"
                >
                  <Bell className="size-4" />
                  <span>Уведомления</span>
                </button>
              </div>
            </motion.div>
          )}
          {collapsed && (
            <div className="flex flex-col items-center gap-2">
              <button
                onClick={handleNotifications}
                className="flex items-center gap-1.5 px-2 py-0.5 rounded-full hover:bg-[var(--card-hover)] transition-colors"
                aria-label="Уведомления"
              >
                <span className={clsx(
                  'flex items-center px-2 py-0.5 rounded-full border',
                  connected
                    ? 'bg-[var(--ok-bg)] text-[var(--ok)] border-[var(--ok-bd)]'
                    : 'bg-[var(--danger-bg)] text-[var(--danger)] border-[var(--danger-bd)]'
                )}>
                  <span className={clsx('relative w-1.5 h-1.5 rounded-full', connected ? 'bg-[var(--ok)]' : 'bg-[var(--danger)]')} />
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

function NavItemComponent({ item, active, collapsed, onClick }: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  onClick: (id: string) => void;
}) {
  const renderIcon = (size: number) => {
    if (typeof item.icon === 'string') {
      return <span className={`size-${size}`}>{item.icon}</span>;
    }
    const Icon = item.icon as React.ComponentType<{ className?: string }>;
    return <Icon className={`size-${size}`} />;
  };

  if (collapsed) {
    return (
      <motion.li
        initial={{ opacity: 0, x: -10 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -10 }}
      >
        <button
          onClick={() => onClick(item.id)}
          className={clsx(
            'relative mx-auto flex items-center justify-center w-10 h-10 rounded-lg',
            'transition-all duration-200 ease-out',
            active
              ? 'bg-[var(--accent-soft)] text-[var(--accent)] [box-shadow:inset_0_1px_0_rgba(255,255,255,.07),0_1px_3px_rgba(0,0,0,.45)] lit'
              : 'text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
            'press'
          )}
          aria-label={item.label}
          aria-current={active ? 'page' : undefined}
          title={item.label}
        >
          {renderIcon(5)}
          {item.badge && (
            <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--text)] text-[10px] font-medium px-1">
              {item.badge > 9 ? '9+' : item.badge}
            </span>
          )}
        </button>
      </motion.li>
    );
  }

  return (
    <motion.li
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
    >
      <button
        onClick={() => onClick(item.id)}
        className={clsx(
          'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg',
          'transition-all duration-200 ease-out',
          active
            ? 'bg-[var(--accent-soft)] text-[var(--accent)] [box-shadow:inset_0_1px_0_rgba(255,255,255,.07),0_1px_3px_rgba(0,0,0,.45)] lit'
            : 'text-[var(--text-2)] hover:bg-[var(--card-hover)] hover:text-[var(--text)]',
          'press'
        )}
        aria-current={active ? 'page' : undefined}
      >
        {renderIcon(5)}
        <span className="flex-1 truncate font-medium">{item.label}</span>
        {item.badge && (
          <span className="flex-shrink-0 flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium">
            {item.badge > 9 ? '9+' : item.badge}
          </span>
        )}
      </button>
    </motion.li>
  );
}
