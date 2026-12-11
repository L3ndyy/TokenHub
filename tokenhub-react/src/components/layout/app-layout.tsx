'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { Sidebar } from './sidebar';
import { Header } from './header';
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
  HardDrive,
} from 'lucide-react';

const ALL_NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'Главная', icon: Home },
  { id: 'skills', label: 'Скиллы', icon: Brain, badge: 3, badgeLabel: 'новых' },
  { id: 'profile', label: 'Профиль', icon: Database },
  { id: 'settings', label: 'Настройки', icon: Settings },
  { id: 'network', label: 'Подключение', icon: Wifi },
  { id: 'keys', label: 'Резервные ключи', icon: Key, badge: 2, badgeLabel: 'с ошибкой' },
  { id: 'memory', label: 'Память ассистента', icon: HardDrive },
  { id: 'launch', label: 'Быстрый запуск', icon: Zap },
];

const VIEW_TITLES: Record<string, { title: string; subtitle?: string }> = {
  home: { title: 'Главная', subtitle: 'Состояние сервисов и быстрый запуск' },
  skills: { title: 'Скиллы', subtitle: 'Готовые наборы инструкций для OpenCode' },
  profile: { title: 'Профиль', subtitle: 'Ключ доступа, тариф и приложение' },
  settings: { title: 'Настройки', subtitle: 'Внешний вид и поведение' },
  network: { title: 'Подключение', subtitle: 'Маршрут запросов' },
  keys: { title: 'Резервные ключи', subtitle: 'Пул с автопереключением' },
  memory: { title: 'Память', subtitle: 'Что ассистент уже знает о ваших проектах' },
  launch: { title: 'Быстрый запуск', subtitle: 'Один клик — и всё открыто' },
};

interface AppLayoutProps {
  children: React.ReactNode;
  currentView: string;
  onNavigate: (id: string) => void;
}

export function AppLayout({ children, currentView, onNavigate }: AppLayoutProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const saved = localStorage.getItem('sidebarCollapsed');
    if (saved !== null) {
      setSidebarCollapsed(JSON.parse(saved));
    }
  }, []);

  useEffect(() => {
    localStorage.setItem('sidebarCollapsed', JSON.stringify(sidebarCollapsed));
  }, [sidebarCollapsed]);

  const viewInfo = VIEW_TITLES[currentView] || { title: currentView };

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      {/* Mobile sidebar overlay */}
      {mounted && mobileMenuOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      {mounted && (
        <Sidebar
          currentView={currentView}
          onNavigate={(id) => {
            onNavigate(id);
            setMobileMenuOpen(false);
          }}
          collapsed={sidebarCollapsed}
        />
      )}

      {/* Main content */}
      <main
        className={clsx(
          'min-h-screen transition-all duration-300 ease-out',
          sidebarCollapsed ? 'lg:ml-16' : 'lg:ml-64',
          'pt-14'
        )}
      >
        <Header
          onMenuClick={() => setMobileMenuOpen(true)}
          onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)}
          sidebarCollapsed={sidebarCollapsed}
          title={viewInfo.title}
          subtitle={viewInfo.subtitle}
          onNavigate={onNavigate}
        />

        <div
          className={clsx(
            'p-6 transition-all duration-300',
            sidebarCollapsed ? 'lg:ml-0' : 'lg:ml-0'
          )}
        >
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
            className="max-w-7xl mx-auto"
          >
            {children}
          </motion.div>
        </div>
      </main>
    </div>
  );
}