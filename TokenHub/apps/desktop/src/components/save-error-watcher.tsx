'use client';

import { useEffect, useRef } from 'react';
import { getSettingsError } from '@/lib/api';
import { useToast } from '@/components/ui/toaster';

/** Polls the backend for a settings write failure and tells the user once per failure. */
export function SaveErrorWatcher() {
  const { addToast } = useToast();
  const shown = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const error = await getSettingsError();
        if (!alive) return;
        if (!error) {
          shown.current = null;
          return;
        }
        if (shown.current === error) return;
        shown.current = error;
        addToast({
          title: 'Настройки не сохраняются',
          description: `Изменения пропадут после перезапуска: ${error}`,
          type: 'error',
          duration: 10000,
        });
      } catch {
        /* backend unavailable (plain browser preview) */
      }
    };
    void check();
    const timer = window.setInterval(check, 4000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [addToast]);

  return null;
}
