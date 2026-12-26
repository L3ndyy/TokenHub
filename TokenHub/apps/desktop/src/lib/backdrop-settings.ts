'use client';

import { useSyncExternalStore } from 'react';

export interface BackdropSettings {
  /** Playback rate multiplier, 0.1..1. */
  speed: number;
  /** 0..100: higher means darker, less visible lines. */
  darkness: number;
}

export const DEFAULT_BACKDROP_SETTINGS: BackdropSettings = { speed: 0.25, darkness: 60 };

const STORAGE_KEY = 'homeBackdrop';
const listeners = new Set<() => void>();
let current = load();

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function sanitize(raw: Partial<BackdropSettings> | null | undefined): BackdropSettings {
  const speed = Number(raw?.speed);
  const darkness = Number(raw?.darkness);
  return {
    speed: Number.isFinite(speed) ? clamp(speed, 0.1, 1) : DEFAULT_BACKDROP_SETTINGS.speed,
    darkness: Number.isFinite(darkness) ? clamp(darkness, 0, 100) : DEFAULT_BACKDROP_SETTINGS.darkness,
  };
}

function load(): BackdropSettings {
  if (typeof window === 'undefined') return DEFAULT_BACKDROP_SETTINGS;
  try {
    return sanitize(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return DEFAULT_BACKDROP_SETTINGS;
  }
}

export function setBackdropSettings(patch: Partial<BackdropSettings>) {
  current = sanitize({ ...current, ...patch });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Private mode or storage disabled: keep the in-memory value.
  }
  listeners.forEach((listener) => listener());
}

export function resetBackdropSettings() {
  setBackdropSettings(DEFAULT_BACKDROP_SETTINGS);
}

export function useBackdropSettings(): [BackdropSettings, (patch: Partial<BackdropSettings>) => void] {
  const settings = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => current,
    () => DEFAULT_BACKDROP_SETTINGS
  );
  return [settings, setBackdropSettings];
}
