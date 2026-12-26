'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cache } from '@/lib/cache';
import {
  getAppInfo,
  getPanel,
  getProxyStatus,
  getSettings,
  isTauri,
  listKeys,
  listMemory,
  listSkills,
  type AppInfo,
  type KeyStatus,
  type MemoryNote,
  type PanelSnapshot,
  type ProxyStatus,
  type SettingsView,
  type SkillEntry,
} from '@/lib/api';

export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/* A successful activation changes data every screen reads (the header, the profile, the keys),
   so one signal tells all mounted loaders to refetch instead of only the caller's own copy. */
const refreshers = new Set<() => void>();

export function refreshAll(): void {
  for (const refresh of refreshers) refresh();
}

function message(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? 'Неизвестная ошибка');
}

/* ------------------------------ response cache ------------------------------
   Switching tabs used to refetch everything, so every switch showed a spinner.
   Results are kept for a short TTL and served instantly; the fetch then refreshes
   them in the background. The cache itself lives in cache.ts (TTL + LRU). */

const TTL_SETTINGS = 2000;
const TTL_KEYS = 2000;
const TTL_INFO = 5000;
const TTL_SKILLS = 10000;
const TTL_PANEL = 10000;
const TTL_MEMORY = 5000;

/** One shared loader: cached results, no loading flash when data is already known. */
export function useLoader<T>(
  options: { key: string; loader: () => Promise<T>; ttl?: number; deps?: unknown[]; skip?: boolean }
): AsyncState<T> {
  const { key, loader, ttl = 5000, deps = [], skip = false } = options;
  const [data, setData] = useState<T | null>(() => cache.peek<T>(key));
  const [loading, setLoading] = useState(() => cache.peek<T>(key) === null && !skip);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const skipRef = useRef(skip);
  skipRef.current = skip;

  useEffect(() => {
    if (skipRef.current) {
      setLoading(false);
      return;
    }
    let alive = true;
    const cachedAlready = cache.peek<T>(key) !== null;
    if (!cachedAlready) setLoading(true);
    cache
      .load(key, () => loaderRef.current(), tick === 0 ? ttl : 0)
      .then((result) => {
        if (alive) {
          setData(result);
          setError(null);
        }
      })
      .catch((err) => {
        if (alive) setError(message(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick, ...deps]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  useEffect(() => {
    refreshers.add(reload);
    return () => {
      refreshers.delete(reload);
    };
  }, [reload]);
  return { data, loading, error, reload };
}

export function useSettings(): AsyncState<SettingsView> {
  return useLoader({ key: 'settings', loader: getSettings, ttl: TTL_SETTINGS });
}

export function useAppInfo(): AsyncState<AppInfo> {
  return useLoader({ key: 'appInfo', loader: getAppInfo, ttl: TTL_INFO });
}

export function usePanel(): AsyncState<PanelSnapshot> {
  return useLoader({ key: 'panel', loader: getPanel, ttl: TTL_PANEL });
}

export function useKeys(): AsyncState<KeyStatus[]> {
  return useLoader({ key: 'keys', loader: listKeys, ttl: TTL_KEYS });
}

export function useSkills(): AsyncState<SkillEntry[]> {
  return useLoader({ key: 'skills', loader: listSkills, ttl: TTL_SKILLS });
}

export function useMemory(query: string): AsyncState<MemoryNote[]> {
  const search = query.trim();
  return useLoader({
    key: `memory:${search}`,
    loader: () => listMemory(search ? { query: search } : {}),
    ttl: TTL_MEMORY,
    deps: [search],
  });
}

/** Drops cached results so the next mount fetches fresh data. */
export function invalidate(prefix: string): void {
  cache.invalidate(prefix);
}

/* ----------------------- shared proxy status poller ------------------------
   One poller for the whole app, 10 s apart, paused while the window is hidden,
   and it only notifies subscribers when something actually changed. */

type Listener = (state: AsyncState<ProxyStatus>) => void;

const listeners = new Set<Listener>();
let started = false;
let lastPayload = '';

const proxyState: { data: ProxyStatus | null; loading: boolean; error: string | null } = {
  data: null,
  loading: true,
  error: null,
};

function snapshot(): AsyncState<ProxyStatus> {
  return { ...proxyState, reload: refreshProxyStatus };
}

function emit() {
  const state = snapshot();
  for (const listener of listeners) listener(state);
}

/** Single place that talks to `get_proxy_status`, only inside Tauri. */
export async function refreshProxyStatus(): Promise<void> {
  if (!isTauri()) {
    proxyState.loading = false;
    proxyState.error = 'Приложение запущено вне Tauri';
    emit();
    return;
  }
  try {
    const data = await getProxyStatus();
    proxyState.data = data;
    proxyState.error = null;
    const payload = JSON.stringify({
      running: data.running,
      port: data.port,
      preferredPort: data.preferredPort,
      portBusy: data.portBusy,
      activeKeyId: data.activeKeyId,
      requests: data.requests,
      failovers: data.failovers,
      promptTokensToday: data.promptTokensToday,
      completionTokensToday: data.completionTokensToday,
      usageResponsesToday: data.usageResponsesToday,
      lastError: data.lastError,
      keys: data.keys,
    });
    if (payload === lastPayload) {
      proxyState.loading = false;
      return; // nothing changed: no re-render
    }
    lastPayload = payload;
  } catch (err) {
    proxyState.error = message(err);
  } finally {
    proxyState.loading = false;
    emit();
  }
}

export function useProxyStatus(): AsyncState<ProxyStatus> {
  const [state, setState] = useState<AsyncState<ProxyStatus>>(snapshot);

  useEffect(() => {
    listeners.add(setState);
    setState(snapshot());
    if (!started) {
      started = true;
      void refreshProxyStatus();
      if (isTauri()) {
        window.setInterval(() => {
          if (document.hidden) return; // paused while the window is not visible
          void refreshProxyStatus();
        }, 10000);
      }
    }
    return () => {
      listeners.delete(setState);
    };
  }, []);

  // Refresh right away when the window comes back to the foreground.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) void refreshProxyStatus();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, []);

  return state;
}
