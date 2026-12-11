'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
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

function message(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? 'Неизвестная ошибка');
}

/** One shared loader: every hook below is a thin wrapper around it. */
export function useLoader<T>(loader: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loaderRef.current()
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
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { data, loading, error, reload };
}

export function useSettings(): AsyncState<SettingsView> {
  return useLoader(getSettings);
}

export function useAppInfo(): AsyncState<AppInfo> {
  return useLoader(getAppInfo);
}

export function usePanel(): AsyncState<PanelSnapshot> {
  return useLoader(getPanel);
}

export function useKeys(): AsyncState<KeyStatus[]> {
  return useLoader(listKeys);
}

export function useSkills(): AsyncState<SkillEntry[]> {
  return useLoader(listSkills);
}

export function useMemory(query: string): AsyncState<MemoryNote[]> {
  const search = query.trim();
  return useLoader(() => listMemory(search ? { query: search } : {}), [search]);
}

/* ----------------------- shared proxy status poller ------------------------ */

type Listener = (state: AsyncState<ProxyStatus>) => void;

const listeners = new Set<Listener>();
let pollTimer: number | null = null;
let started = false;

const proxyState: { data: ProxyStatus | null; loading: boolean; error: string | null } = {
  data: null,
  loading: true,
  error: null,
};

function snapshot(): AsyncState<ProxyStatus> {
  return { ...proxyState, reload: refreshProxyStatus };
}

function emit() {
  for (const listener of listeners) listener(snapshot());
}

/** Single place that talks to `get_proxy_status`, every 5 seconds, only inside Tauri. */
export async function refreshProxyStatus(): Promise<void> {
  if (!isTauri()) {
    proxyState.loading = false;
    proxyState.error = 'Приложение запущено вне Tauri';
    emit();
    return;
  }
  try {
    proxyState.data = await getProxyStatus();
    proxyState.error = null;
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
        pollTimer = window.setInterval(() => void refreshProxyStatus(), 5000);
      }
    }
    return () => {
      listeners.delete(setState);
      if (listeners.size === 0 && pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
        started = false;
      }
    };
  }, []);

  return state;
}
