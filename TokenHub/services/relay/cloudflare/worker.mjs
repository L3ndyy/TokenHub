// Cloudflare Workers — релей Token Hub (модульный формат, env через второй аргумент).
// Публичные маршруты без секрета: /app, /_next, /status, /api/telegram/webapp.
// Переменные: PROXY_SECRET, PROXY_SECRET_PREVIOUS (опц.), UPSTREAM_ORIGIN, NVIDIA_ORIGIN, PANEL_ORIGIN.
// Маршрутизация, проверка секретов и форвардинг — в ../shared/relay.mjs.

import { handleRelay, resolveWorkerPath } from '../shared/relay.mjs';

export default {
  fetch(request, env) {
    return handleRelay(request, env, {
      service: 'tokenhub-relay-cf',
      target: resolveWorkerPath,
    });
  },

  // Ежедневные задачи панели (проверка ключей и напоминания) раньше запускал Vercel.
  // Теперь это Cron Triggers того же релея: он уже знает адрес панели.
  async scheduled(event, env, ctx) {
    const panel = (env.PANEL_ORIGIN || '').replace(/\/+$/, '');
    const secret = (env.CRON_SECRET || '').trim();
    if (!panel || !secret) {
      return;
    }

    const path = event.cron === '0 7 * * *' ? '/api/cron/health' : '/api/cron/reminders';
    ctx.waitUntil(
      fetch(panel + path, { headers: { authorization: `Bearer ${secret}` } }).catch(() => {}),
    );
  },
};
