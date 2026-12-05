// Cloudflare Workers-версия релея Token Hub. Идея та же, что у Vercel-функции, но трафик
// идёт через Cloudflare: бесплатный тариф не тратит лимиты Vercel (Fast Origin Transfer /
// Fast Data Transfer), которые сжигает поток моделей.
//
// Как включить:
//   1. Создайте Worker на dash.cloudflare.com (бесплатный план ~100k запросов/день).
//   2. Вставьте этот файл как worker.mjs (панель "Edit code").
//   3. Переменные: PROXY_SECRET, PROXY_SECRET_PREVIOUS (опц.), UPSTREAM_ORIGIN,
//      NVIDIA_ORIGIN, PANEL_ORIGIN.
//   4. Установите кастомный домен (например th-cf.postroenie.online) и переключите в
//      панели/app адреса релея на него; после этого лимиты Vercel перестанут расти.
//
// Публичные маршруты (без секрета) перенесены так же, как на Vercel:
//   /app, /_next/*, /status, /api/telegram/webapp — на панель.

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te',
  'trailer', 'transfer-encoding', 'upgrade', 'expect',
]);

const LEAKY = new Set([
  'host', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor', 'true-client-ip',
  'x-client-ip', 'x-cluster-client-ip', 'x-forwarded-for', 'x-forwarded-host',
  'x-forwarded-proto', 'x-real-ip', 'forwarded', 'x-vercel-forwarded-for',
  'x-vercel-ip-country', 'x-vercel-ip-country-region', 'x-vercel-ip-city',
  'x-vercel-ip-latitude', 'x-vercel-ip-longitude', 'x-vercel-ip-timezone',
  'x-vercel-ip-as-number',
]);

async function forward(request, origin, path, search) {
  const target = origin + path + (search || '');
  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP) headers.delete(name);
  for (const name of LEAKY) headers.delete(name);

  const init = { method: request.method, headers, redirect: 'follow' };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body; // CF стримит нативно
  }

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (error) {
    return new Response(JSON.stringify({ error: 'upstream_fetch_failed', message: String(error) }), {
      status: 502,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }

  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.delete('content-encoding');
  responseHeaders.delete('content-length');
  responseHeaders.delete('transfer-encoding');
  responseHeaders.delete('connection');
  responseHeaders.delete('keep-alive');

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export default {
  async fetch(request) {
    const upstreamOrigin = (env('UPSTREAM_ORIGIN') || 'https://tokenharbor.ai').replace(/\/+$/, '');
    const nvidiaOrigin = (env('NVIDIA_ORIGIN') || 'https://integrate.api.nvidia.com').replace(/\/+$/, '');
    const panelOrigin = (env('PANEL_ORIGIN') || 'https://tokenhub-panel.vercel.app').replace(/\/+$/, '');
    const secrets = [env('PROXY_SECRET') || '', env('PROXY_SECRET_PREVIOUS') || '']
      .map((value) => value.trim())
      .filter(Boolean);

    const url = new URL(request.url);
    let path = url.pathname;

    // Публичные маршруты — без секрета.
    if (path === '/app' || path.startsWith('/app/')
      || path === '/status' || path.startsWith('/_next/')
      || path === '/api/telegram/webapp' || path.startsWith('/api/telegram/webapp/')) {
      if (path === '/status' || path === '/status/') {
        return new Response(JSON.stringify({ ok: true, service: 'tokenhub-relay', time: new Date().toISOString() }), {
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      return forward(request, panelOrigin, path, url.search);
    }

    if (secrets.length) {
      const matched = secrets.find((value) => path === `/${value}` || path.startsWith(`/${value}/`));
      if (!matched) {
        return new Response('Not found', { status: 404 });
      }
      path = path.slice(matched.length + 1) || '/';
    }

    if (path === '/health') {
      return new Response(JSON.stringify({ ok: true, upstream: upstreamOrigin, nvidia: nvidiaOrigin, panel: panelOrigin }), {
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }

    let origin = upstreamOrigin;
    if (path === '/nvidia' || path.startsWith('/nvidia/')) {
      origin = nvidiaOrigin;
      path = path.slice('/nvidia'.length) || '/';
    } else if (path === '/panel' || path.startsWith('/panel/')) {
      origin = panelOrigin;
      path = path.slice('/panel'.length) || '/';
    }

    return forward(request, origin, path, url.search);
  },
};

function env(name) {
  // В Workers переменные приходят через globalThis; константы env() нет — читаем напрямую.
  return globalThis[name] ?? '';
}
