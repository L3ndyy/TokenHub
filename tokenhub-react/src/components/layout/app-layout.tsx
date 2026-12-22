'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { Sidebar } from './sidebar';
import { Header } from './header';
import { HomeBackdrop } from '@/components/home-backdrop';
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
  UserRound,
} from 'lucide-react';

const ALL_NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'Главная', icon: Home },
  { id: 'skills', label: 'Скиллы', icon: Brain, badge: 3, badgeLabel: 'новых' },
  { id: 'profile', label: 'Профиль', icon: UserRound },
  { id: 'settings', label: 'Настройки', icon: Settings },
  { id: 'network', label: 'Подключение', icon: Wifi },
  { id: 'keys', label: 'Резервные ключи', icon: Key, badge: 2, badgeLabel: 'с ошибкой' },
  { id: 'memory', label: 'Память ассистента', icon: Database },
  { id: 'launch', label: 'Запуск OpenCode', icon: Zap },
];

const VIEW_TITLES: Record<string, { title: string; subtitle?: string }> = {
  home: { title: 'Главная' },
  skills: { title: 'Скиллы', subtitle: 'Готовые наборы инструкций для OpenCode' },
  profile: { title: 'Профиль', subtitle: 'Тариф и статистика' },
  settings: { title: 'Настройки', subtitle: 'Внешний вид и поведение' },
  network: { title: 'Подключение', subtitle: 'Маршрут запросов' },
  keys: { title: 'Резервные ключи', subtitle: 'Пул с автопереключением' },
  memory: { title: 'Память', subtitle: 'Что ассистент уже знает о ваших проектах' },
  launch: { title: 'Запуск OpenCode', subtitle: 'Один клик — и всё открыто' },
};

interface AppLayoutProps {
  children: React.ReactNode;
  currentView: string;
  onNavigate: (id: string) => void;
  onOpenTour: () => void;
  sidebarHidden: boolean;
}

export function AppLayout({ children, currentView, onNavigate, onOpenTour, sidebarHidden }: AppLayoutProps) {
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
      {mounted && !sidebarHidden && mobileMenuOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      {mounted && !sidebarHidden && (
        <Sidebar
          currentView={currentView}
          onNavigate={(id) => {
            onNavigate(id);
            setMobileMenuOpen(false);
          }}
          onOpenTour={onOpenTour}
          collapsed={sidebarCollapsed}
        />
      )}

      {/* Main content */}
      <main
        className={clsx(
          'min-h-screen transition-[margin] duration-300 ease-out',
          sidebarHidden ? 'md:ml-0' : sidebarCollapsed ? 'md:ml-16' : 'md:ml-64',
          'pt-14'
        )}
      >
        {currentView === 'home' && <HomeBackdrop />}
        <Header
          onMenuClick={() => setMobileMenuOpen(true)}
          onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)}
          sidebarCollapsed={sidebarCollapsed}
          sidebarHidden={sidebarHidden}
          currentView={currentView}
          title={viewInfo.title}
          subtitle={viewInfo.subtitle}
          onNavigate={onNavigate}
        />

        <div className="p-6 transition-[padding] duration-300">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
            className="relative z-10 max-w-7xl mx-auto"
          >
            {children}
          </motion.div>
        </div>
      </main>
    </div>
  );
}