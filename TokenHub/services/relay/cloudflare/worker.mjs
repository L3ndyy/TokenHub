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
};
