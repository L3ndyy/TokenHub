'use client';

import { useState, useEffect } from 'react';
import { AppLayout } from '@/components/layout/app-layout';
import { HomeView } from '@/views/home';
import { ProfileView } from '@/views/profile';
import { KeysView } from '@/views/keys';
import { SkillsView } from '@/views/skills';
import { MemoryView } from '@/views/memory';
import { NetworkView } from '@/views/network';
import { LaunchView } from '@/views/launch';
import { SettingsView } from '@/views/settings';
import { ToastProvider } from '@/components/ui/toaster';
import { ActivationGate } from '@/components/activation-gate';
import { applyAccent, isTauri } from '@/lib/api';
import { usePanel, useSettings } from '@/lib/hooks';

interface ViewProps {
  onNavigate?: (id: string) => void;
}

const VIEWS = {
  home: HomeView,
  profile: ProfileView,
  keys: KeysView,
  skills: SkillsView,
  memory: MemoryView,
  network: NetworkView,
  launch: LaunchView,
  settings: SettingsView,
} satisfies Record<string, React.ComponentType<ViewProps>>;

type ViewId = keyof typeof VIEWS;

export function App() {
  const [currentView, setCurrentView] = useState<ViewId>('home');
  const [mounted, setMounted] = useState(false);
  const settingsState = useSettings();
  const panelState = usePanel();
  // Until the answer arrives the app is shown: a spinner that flashes a blocking screen would be
  // worse than a moment of the normal UI.
  const locked = panelState.data ? !panelState.data.accessKeySet : false;

  useEffect(() => {
    applyAccent(settingsState.data?.accent);
  }, [settingsState.data]);

  useEffect(() => {
    setMounted(true);
    const saved = localStorage.getItem('currentView');
    if (saved && saved in VIEWS) {
      setCurrentView(saved as ViewId);
    }
  }, []);

  // The tray menu can ask the UI to open a page; Ctrl+R refreshes like people expect.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<string>('navigate', (event) => {
          if (event.payload in VIEWS) setCurrentView(event.payload as ViewId);
        })
      )
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r') {
        event.preventDefault();
        window.location.reload();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    localStorage.setItem('currentView', currentView);
  }, [currentView]);

  if (!mounted) {
    return (
      <div className="min-h-screen bg-[var(--bg)] flex items-center justify-center">
        <div className="w-10 h-10 border-3 border-[var(--accent)] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (locked) {
    return (
      <ToastProvider>
        <ActivationGate />
      </ToastProvider>
    );
  }

  const ViewComponent = VIEWS[currentView];

  return (
    <ToastProvider>
      {/* The layout lives outside the keyed view: switching tabs must not remount the
          sidebar or the header, or every switch re-runs their data fetches. */}
      <AppLayout currentView={currentView} onNavigate={(id: string) => setCurrentView(id as ViewId)}>
        <div key={currentView} className="animate-fade-in">
          <ViewComponent onNavigate={(id: string) => setCurrentView(id as ViewId)} />
        </div>
      </AppLayout>
    </ToastProvider>
  );
}