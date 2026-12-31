// Shared relay core: routing, secret checks, forwarding and error shapes.
// Used by both deployments:
//   - api/proxy.mjs      (Vercel Function, Node.js runtime, buffered bodies)
//   - cloudflare/worker.mjs (Cloudflare Worker, streaming bodies + Cron Triggers)

export const RELAY_VERSION = '1.0.0';

export const DEFAULT_UPSTREAM = 'https://tokenharbor.ai';
export const DEFAULT_NVIDIA = 'https://integrate.api.nvidia.com';
export const DEFAULT_PANEL = 'https://tokenhub-panel.vercel.app';
// Hard upper bound for an upstream request when the runtime does not pass its own.
export const DEFAULT_TIMEOUT_MS = 290_000;

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  // undici's fetch rejects this one outright ("expect header not supported"), so any
  // client that sends Expect: 100-continue would otherwise break every POST.
  'expect',
]);

// Never forward the real client IP / country to the upstream.
const LEAKY = new Set([
  'host',
  'cf-connecting-ip',
  'cf-ipcountry',
  'cf-ray',
  'cf-visitor',
  'true-client-ip',
  'x-client-ip',
  'x-cluster-client-ip',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
  'x-vercel-forwarded-for',
  'x-vercel-ip-country',
  'x-vercel-ip-country-region',
  'x-vercel-ip-city',
  'x-vercel-ip-latitude',
  'x-vercel-ip-longitude',
  'x-vercel-ip-timezone',
  'x-vercel-ip-as-number',
]);

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function trimOrigin(value, fallback) {
  return String(value || fallback).replace(/\/+$/, '');
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function normalizeOrigins(env = {}) {
  return {
    upstream: trimOrigin(env.UPSTREAM_ORIGIN, DEFAULT_UPSTREAM),
    nvidia: trimOrigin(env.NVIDIA_ORIGIN, DEFAULT_NVIDIA),
    panel: trimOrigin(env.PANEL_ORIGIN, DEFAULT_PANEL),
  };
}

/** PROXY_SECRET + PROXY_SECRET_PREVIOUS (comma/space/semicolon separated for rotation). */
export function parseSecrets(env = {}) {
  const previous = String(env.PROXY_SECRET_PREVIOUS || '')
    .split(/[,;\s]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  return [env.PROXY_SECRET || '', ...previous]
    .map((value) => String(value).trim())
    .filter((value, index, all) => value && all.indexOf(value) === index);
}

/**
 * Vercel only maps a function file to its exact path, so the nested part arrives via
 * `/api/proxy?__p=<path>`. Direct hits on `/api/proxy/<...>` also work for manual tests.
 * Returns null when the request is not for the relay route.
 */
export function resolveVercelTarget(url) {
  const params = new URLSearchParams(url.search);
  let rawPath = params.get('__p');
  if (rawPath === null) {
    rawPath = url.pathname.startsWith('/api/proxy')
      ? url.pathname.slice('/api/proxy'.length)
      : null;
  }
  params.delete('__p');
  if (rawPath === null) return null;
  const rest = params.toString();
  return {
    path: rawPath.startsWith('/') ? rawPath : `/${rawPath}`,
    search: rest ? `?${rest}` : '',
  };
}

/** Worker accepts both `/<secret>/...` and the legacy `/api/proxy/<secret>/...`. */
export function resolveWorkerPath(url) {
  let path = url.pathname;
  if (path === '/api/proxy') path = '/';
  else if (path.startsWith('/api/proxy/')) path = path.slice('/api/proxy'.length);
  return { path, search: url.search };
}

/** Public panel paths that used to be proxied without a secret. Now blocked. */
export function isPublicPanelPath(path) {
  const value = String(path || '').toLowerCase();
  return (
    value === '/app' ||
    value.startsWith('/app/') ||
    value === '/_next' ||
    value.startsWith('/_next/') ||
    value === '/api/telegram/webapp' ||
    value.startsWith('/api/telegram/webapp/')
  );
}

/** Any path targeting the panel origin through the old `/panel` prefix. */
export function isPanelPath(path) {
  const value = String(path || '').toLowerCase();
  return value === '/panel' || value.startsWith('/panel/');
}

function forbiddenPath(path) {
  const decoded = safeDecode(String(path || ''));
  return (
    isPublicPanelPath(path) ||
    isPublicPanelPath(decoded) ||
    isPanelPath(path) ||
    isPanelPath(decoded)
  );
}

/** Hide configured secrets from paths before they reach logs. */
export function maskRelayPath(path, secrets = []) {
  let masked = String(path || '/');
  const values = [...new Set((secrets || []).filter(Boolean))]
    .map(String)
    .sort((left, right) => right.length - left.length);

  for (const secret of values) {
    for (const variant of new Set([secret, encodeURIComponent(secret)])) {
      const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      masked = masked.replace(new RegExp(`(^|/)${escaped}(?=/|$)`, 'g'), '$1***');
    }
  }
  return masked;
}

/**
 * Pure routing decision. Returns either `{ response }` (already built) or
 * `{ origin, path, search }` to forward to.
 */
export function resolveRoute({ path, search = '', origins, secrets = [], service = 'tokenhub-relay' }) {
  // Status is the only public endpoint that remains available without a secret.
  if (path === '/status' || path === '/status/') {
    return {
      response: json({
        ok: true,
        service,
        version: RELAY_VERSION,
        time: new Date().toISOString(),
      }),
    };
  }

  // The panel is not exposed through the relay anymore (neither /panel nor the old
  // /app, /_next, /api/telegram/webapp public panel paths).
  if (forbiddenPath(path)) {
    return { response: new Response('Not found', { status: 404 }) };
  }

  // Fail closed: without a configured secret the relay must not act as an open proxy.
  if (!secrets || secrets.length === 0) {
    return { response: json({ error: 'relay_not_configured' }, 503) };
  }

  let targetPath = path;
  const matched = secrets.find(
    (value) => targetPath === `/${value}` || targetPath.startsWith(`/${value}/`),
  );
  if (!matched) {
    return { response: new Response('Not found', { status: 404 }) };
  }
  targetPath = targetPath.slice(matched.length + 1) || '/';

  if (forbiddenPath(targetPath)) {
    return { response: new Response('Not found', { status: 404 }) };
  }

  if (targetPath === '/health') {
    return {
      response: json({
        ok: true,
        upstream: origins.upstream,
        nvidia: origins.nvidia,
        panel: origins.panel,
      }),
    };
  }

  // "nvidia" right after the secret selects the NVIDIA upstream; the prefix itself is
  // not part of the target path. Everything else goes to the main upstream.
  let origin = origins.upstream;
  if (targetPath === '/nvidia' || targetPath.startsWith('/nvidia/')) {
    origin = origins.nvidia;
    targetPath = targetPath.slice('/nvidia'.length) || '/';
  }

  return { origin, path: targetPath, search };
}

export async function forward(request, origin, path, search = '', options = {}) {
  const {
    buffered = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    debugErrors = false,
  } = options;
  const target = origin + path + (search || '');

  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP) headers.delete(name);
  for (const name of LEAKY) headers.delete(name);
  if (buffered) {
    // Keep SSE chunks uncompressed so streaming stays real-time.
    headers.set('accept-encoding', 'identity');
  }

  const init = {
    method: request.method,
    headers,
    // Never let fetch follow upstream redirects: doing so would forward Authorization
    // and Cookie headers to an unknown location.
    redirect: 'manual',
  };
  if (timeoutMs > 0) init.signal = AbortSignal.timeout(timeoutMs);

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (buffered) {
      // Hand fetch a buffered body. Passing the incoming web stream straight through
      // breaks on current Vercel Node builds with UND_ERR_NOT_SUPPORTED, which would
      // take down every POST (chat completions included). Bodies here are small JSON.
      const body = await request.arrayBuffer();
      headers.delete('content-length');
      init.body = body;
    } else {
      init.body = request.body;
    }
  }

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (error) {
    // Safe structured log: no target URL, headers, or secret-bearing paths.
    try {
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'upstream_fetch_failed',
          method: request.method,
          path,
          error: error?.name || 'Error',
          code: error?.cause?.code || undefined,
          timeout: error?.name === 'TimeoutError' || undefined,
        }),
      );
    } catch {
      // Logging must never mask the original failure.
    }

    const payload = {
      error: 'upstream_fetch_failed',
      message: debugErrors ? String(error?.message || error) : 'Upstream request failed',
    };
    if (debugErrors) {
      const cause = error?.cause;
      payload.cause = cause
        ? {
            name: cause.name,
            code: cause.code,
            message: cause.message,
            stack: String(cause.stack || '').split('\n').slice(0, 5),
          }
        : null;
      payload.target = target;
    }
    return json(payload, 502);
  }

  if (upstream.status >= 500) {
    try {
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'upstream_error',
          method: request.method,
          path,
          status: upstream.status,
        }),
      );
    } catch {
      // Logging must never mask the upstream response.
    }
  }

  const responseHeaders = new Headers(upstream.headers);
  // Node's fetch decompresses the body but keeps the original encoding headers.
  // Forwarding them as-is breaks the client, so strip them.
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

/**
 * Full request pipeline shared by both deployments. `target` extracts the relay path
 * from the incoming URL (Vercel rewrite vs Worker pathname); `forwardOptions` tunes
 * body handling and error verbosity for the runtime.
 */
export async function handleRelay(request, env = {}, options = {}) {
  const {
    service = 'tokenhub-relay',
    target = resolveVercelTarget,
    forwardOptions = {},
  } = options;

  const started = Date.now();
  const origins = normalizeOrigins(env);
  const secrets = parseSecrets(env);
  let logPath = '/';

  const logResponse = (response) => {
    try {
      console.log(
        JSON.stringify({
          level: response.status >= 500 ? 'error' : 'info',
          msg: 'relay_request',
          service,
          method: request.method,
          path: logPath,
          status: response.status,
          durationMs: Date.now() - started,
        }),
      );
    } catch {
      // Logging must never break request handling.
    }
  };

  try {
    const resolved = target(new URL(request.url));
    if (!resolved) {
      const response = new Response('Not found', { status: 404 });
      logResponse(response);
      return response;
    }
    logPath = maskRelayPath(resolved.path, secrets);

    const route = resolveRoute({
      path: resolved.path,
      search: resolved.search,
      origins,
      secrets,
      service,
    });
    if (route.response) {
      logResponse(route.response);
      return route.response;
    }

    const response = await forward(request, route.origin, route.path, route.search, forwardOptions);
    logResponse(response);
    return response;
  } catch (error) {
    try {
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'relay_internal_error',
          service,
          method: request.method,
          path: logPath,
          error: error?.name || 'Error',
        }),
      );
    } catch {
      // Logging must never mask the original failure.
    }
    const response = json({ error: 'internal_error' }, 500);
    logResponse(response);
    return response;
  }
}
