'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { AppLayout } from '@/components/layout/app-layout';
import { HomeView } from '@/views/home';
import { ToastProvider } from '@/components/ui/toaster';
import { ActivationGate } from '@/components/activation-gate';
import { SaveErrorWatcher } from '@/components/save-error-watcher';
import { BootScreen } from '@/components/boot-screen';
import { Onboarding } from '@/components/onboarding';
import { Skeleton } from '@/components/ui/skeleton';
import { applyAccent, isTauri } from '@/lib/api';
import { refreshAll, refreshProxyStatus, useAppInfo, usePanel, useSettings } from '@/lib/hooks';
import { WhatsNew } from '@/components/whats-new';
import { ErrorBoundary } from '@/components/error-boundary';
import { markWhatsNewSeen, whatsNewDecision, type WhatsNewRelease } from '@/lib/whats-new';

interface ViewProps {
  onNavigate?: (id: string) => void;
  sidebarHidden?: boolean;
  onSidebarHiddenChange?: (hidden: boolean) => void;
  onOpenTour?: () => void;
}

// Heavy screens are split out: the first paint only needs the home page.
const ProfileView = lazy(() => import('@/views/profile').then((m) => ({ default: m.ProfileView })));
const KeysView = lazy(() => import('@/views/keys').then((m) => ({ default: m.KeysView })));
const SkillsView = lazy(() => import('@/views/skills').then((m) => ({ default: m.SkillsView })));
const MemoryView = lazy(() => import('@/views/memory').then((m) => ({ default: m.MemoryView })));
const NetworkView = lazy(() => import('@/views/network').then((m) => ({ default: m.NetworkView })));
const LaunchView = lazy(() => import('@/views/launch').then((m) => ({ default: m.LaunchView })));
const SettingsView = lazy(() => import('@/views/settings').then((m) => ({ default: m.SettingsView })));

const VIEWS: Record<string, React.ComponentType<ViewProps>> = {
  home: HomeView,
  profile: ProfileView,
  keys: KeysView,
  skills: SkillsView,
  memory: MemoryView,
  network: NetworkView,
  launch: LaunchView,
  settings: SettingsView,
};

type ViewId = keyof typeof VIEWS;

function ViewLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Загрузка раздела">
      <Skeleton className="h-6 w-48" />
      <div className="plate rounded-xl p-6 space-y-3">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-3 w-2/3" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </div>
  );
}

export function App() {
  const [currentView, setCurrentView] = useState<ViewId>('home');
  const [mounted, setMounted] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(true);
  const [tourOpen, setTourOpen] = useState(false);
  const [onboardingDone, setOnboardingDone] = useState(false);
  const [whatsNew, setWhatsNew] = useState<WhatsNewRelease | null>(null);
  const [whatsNewChecked, setWhatsNewChecked] = useState(false);
  const bootedAt = useRef<number | null>(null);
  const settingsState = useSettings();
  const panelState = usePanel();
  const appInfoState = useAppInfo();
  // Until get_panel answers, show neither the app nor the key screen: a flash of either is wrong.
  const tauri = isTauri();
  const deciding = tauri && panelState.data === null && !panelState.error;
  const locked = tauri && !deciding && (panelState.data ? !panelState.data.accessKeySet : true);
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  const settings = settingsState.data;
  const showOnboarding =
    tauri &&
    !locked &&
    !onboardingDone &&
    settings !== null &&
    !settings.firstRunDone &&
    !settings.introSeen;

  useEffect(() => {
    applyAccent(settings?.accent);
  }, [settings]);

  // Once the user is past onboarding, show «Что нового» if the app was updated.
  useEffect(() => {
    if (whatsNewChecked || locked || deciding || showOnboarding || tourOpen) return;
    const version = appInfoState.data?.version;
    if (!version || !settings) return;
    const returning = settings.firstRunDone || settings.introSeen;
    setWhatsNew(whatsNewDecision(version, returning));
    setWhatsNewChecked(true);
  }, [whatsNewChecked, locked, deciding, showOnboarding, tourOpen, appInfoState.data?.version, settings]);

  useEffect(() => {
    const compact = !!settings?.compactMode;
    document.documentElement.dataset.compact = compact ? 'true' : 'false';
  }, [settings?.compactMode]);

  useEffect(() => {
    setMounted(true);
    // The sidebar is hidden for everyone by default; only an explicit opt-in brings it back.
    setSidebarHidden(localStorage.getItem('sidebarHidden') !== 'false');
  }, []);

  const changeSidebarHidden = (hidden: boolean) => {
    setSidebarHidden(hidden);
    localStorage.setItem('sidebarHidden', String(hidden));
  };

  // Boot timing: how long from script start to the first usable screen.
  useEffect(() => {
    if (bootedAt.current !== null || deciding) return;
    bootedAt.current = performance.now();
    try {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const since = nav && nav.responseStart > 0 ? nav.responseStart : 0;
      const total = Math.round(performance.now() - since);
      console.debug(`[TokenHub] готовность UI: ${total} мс`);
      (window as unknown as { __tokenhubReadyMs?: number }).__tokenhubReadyMs = total;
    } catch {
      /* timing is diagnostic only */
    }
  }, [deciding]);

  // The tray menu can ask the UI to open a page; Ctrl+R refreshes like people expect.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<string>('navigate', (event) => {
          // While no key is entered the gate owns the window: tray navigation is ignored.
          if (lockedRef.current) return;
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
    const order: ViewId[] = [
      'home',
      'profile',
      'keys',
      'skills',
      'memory',
      'network',
      'launch',
      'settings',
    ];
    const onKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'r') {
        event.preventDefault();
        if (lockedRef.current) return;
        window.location.reload();
        return;
      }
      if (event.key === 'F5' && !mod && !event.altKey) {
        event.preventDefault();
        if (lockedRef.current) return;
        refreshAll();
        void refreshProxyStatus();
        return;
      }
      // Ctrl+1…8 jumps between sections without opening the sidebar.
      if (mod && !event.altKey && /^[1-8]$/.test(event.key)) {
        event.preventDefault();
        if (lockedRef.current) return;
        const target = order[Number(event.key) - 1];
        if (target) setCurrentView(target);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!mounted || deciding) {
    return <BootScreen version={undefined} />;
  }

  if (locked) {
    return (
      <ToastProvider>
        <MotionConfig reducedMotion="user">
          <ActivationGate />
        </MotionConfig>
        <SaveErrorWatcher />
      </ToastProvider>
    );
  }

  if (showOnboarding) {
    return (
      <ToastProvider>
        <MotionConfig reducedMotion="user">
          <Onboarding onDone={() => setOnboardingDone(true)} />
        </MotionConfig>
        <SaveErrorWatcher />
      </ToastProvider>
    );
  }

  if (tourOpen) {
    return (
      <ToastProvider>
        <MotionConfig reducedMotion="user">
          <Onboarding replay onDone={() => setTourOpen(false)} />
        </MotionConfig>
        <SaveErrorWatcher />
      </ToastProvider>
    );
  }

  const ViewComponent = VIEWS[currentView];

  return (
    <ToastProvider>
      <SaveErrorWatcher />
      {/* The layout lives outside the keyed view: switching tabs must not remount the
          sidebar or the header, or every switch re-runs their data fetches. */}
      <MotionConfig reducedMotion="user">
        <AppLayout
          currentView={currentView}
          onNavigate={(id: string) => setCurrentView(id as ViewId)}
          onOpenTour={() => setTourOpen(true)}
          sidebarHidden={sidebarHidden}
        >
          <div key={currentView} className="animate-fade-in">
            <ErrorBoundary onNavigate={(id) => setCurrentView(id as ViewId)}>
              <Suspense fallback={<ViewLoading />}>
                <ViewComponent
                  onNavigate={(id: string) => setCurrentView(id as ViewId)}
                  sidebarHidden={sidebarHidden}
                  onSidebarHiddenChange={changeSidebarHidden}
                  onOpenTour={() => setTourOpen(true)}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        </AppLayout>
        {whatsNew && (
          <WhatsNew
            release={whatsNew}
            onClose={(dontShow) => {
              markWhatsNewSeen(whatsNew.version, dontShow);
              setWhatsNew(null);
            }}
          />
        )}
      </MotionConfig>
    </ToastProvider>
  );
}
