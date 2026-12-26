'use client';

import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import type { WhatsNewRelease } from '@/lib/whats-new';

interface WhatsNewProps {
  release: WhatsNewRelease;
  onClose: (dontShowAgain: boolean) => void;
}

export function WhatsNew({ release, onClose }: WhatsNewProps) {
  const [dontShow, setDontShow] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose(dontShow);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dontShow, onClose]);

  return (
    <motion.div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-6 backdrop-blur-[2px]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
      onClick={() => onClose(dontShow)}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="whats-new-title"
        initial={{ opacity: 0, y: 12, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
        onClick={(event) => event.stopPropagation()}
        className="plate relative flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl"
      >
        <button
          ref={closeRef}
          type="button"
          onClick={() => onClose(dontShow)}
          aria-label="Закрыть"
          className="absolute right-3 top-3 rounded-lg p-1.5 text-[var(--muted)] transition-colors duration-150 hover:bg-[var(--card-hover)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <X className="size-4" strokeWidth={1.5} />
        </button>

        <div className="overflow-y-auto p-6">
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft,var(--accent))]/15 text-[var(--accent)]">
              <Sparkles className="size-5" strokeWidth={1.5} />
            </span>
            <div className="min-w-0">
              <p className="mono text-[11px] text-[var(--muted)]">Что нового · v{release.version}</p>
              <h2 id="whats-new-title" className="text-[18px] font-semibold engrave">
                {release.title}
              </h2>
            </div>
          </div>

          <ul className="mt-5 space-y-4">
            {release.items.map((item) => (
              <li key={item.title} className="flex gap-3">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--ok)]" strokeWidth={1.5} />
                <div className="min-w-0">
                  <p className="text-[13px] font-medium">{item.title}</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--muted)]">{item.description}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--hairline)] bg-[var(--bg-subtle)] px-6 py-4">
          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[var(--text-2)]">
            <Switch
              checked={dontShow}
              onCheckedChange={setDontShow}
              aria-label="Больше не показывать после обновлений"
            />
            <span>Больше не показывать после обновлений</span>
          </label>
          <Button size="sm" onClick={() => onClose(dontShow)}>
            Понятно
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}
