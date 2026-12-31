// Cloudflare Workers — релей Token Hub (модульный формат, env через второй аргумент).
// Публичные маршруты без секрета: только /status.
// Переменные: PROXY_SECRET, PROXY_SECRET_PREVIOUS (опц.), UPSTREAM_ORIGIN, NVIDIA_ORIGIN, PANEL_ORIGIN.
// Маршрутизация, проверка секретов и форвардинг — в ../shared/relay.mjs.

import {
  DEFAULT_TIMEOUT_MS,
  handleRelay,
  json,
  resolveWorkerPath,
} from '../shared/relay.mjs';

const CRON_TIMEOUT_MS = 30_000;

export default {
  async fetch(request, env) {
    try {
      return await handleRelay(request, env, {
        service: 'tokenhub-relay-cf',
        target: resolveWorkerPath,
        forwardOptions: {
          timeoutMs: DEFAULT_TIMEOUT_MS,
        },
      });
    } catch (error) {
      try {
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'relay_unhandled_error',
            service: 'tokenhub-relay-cf',
            method: request.method,
            error: error?.name || 'Error',
          }),
        );
      } catch {
        // Logging must never mask the original failure.
      }
      return json({ error: 'relay_error' }, 500);
    }
  },

  // Ежедневные задачи панели (проверка ключей и напоминания) раньше запускал Vercel.
  // Теперь это Cron Triggers того же релея: он уже знает адрес панели.
  async scheduled(event, env = {}, ctx = {}) {
    const panel = String(env.PANEL_ORIGIN || '').replace(/\/+$/, '');
    const secret = String(env.CRON_SECRET || '').trim();
    if (!panel || !secret) {
      const missing = [];
      if (!panel) missing.push('PANEL_ORIGIN');
      if (!secret) missing.push('CRON_SECRET');
      try {
        console.warn(
          JSON.stringify({
            level: 'warn',
            msg: 'cron_skipped',
            reason: 'missing_config',
            missing,
            cron: event?.cron,
          }),
        );
      } catch {
        // Logging must never break the scheduled handler.
      }
      return;
    }

    const path = event?.cron === '0 7 * * *' ? '/api/cron/health' : '/api/cron/reminders';
    const task = (async () => {
      try {
        const response = await fetch(panel + path, {
          headers: { authorization: `Bearer ${secret}` },
          redirect: 'manual',
          signal: AbortSignal.timeout(CRON_TIMEOUT_MS),
        });
        if (!response.ok) {
          try {
            console.error(
              JSON.stringify({
                level: 'error',
                msg: 'cron_failed',
                cron: event?.cron,
                path,
                status: response.status,
              }),
            );
          } catch {
            // Logging must never break the scheduled handler.
          }
        }
      } catch (error) {
        try {
          console.error(
            JSON.stringify({
              level: 'error',
              msg: 'cron_failed',
              cron: event?.cron,
              path,
              error: error?.name || 'Error',
              code: error?.cause?.code || undefined,
              timeout: error?.name === 'TimeoutError' || undefined,
            }),
          );
        } catch {
          // Logging must never break the scheduled handler.
        }
      }
    })();

    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(task);
    } else {
      await task;
    }
  },
};
