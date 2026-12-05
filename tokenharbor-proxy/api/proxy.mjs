// Token Harbor region-unlock proxy for OpenCode.
// Deployed as a Vercel Function (Node.js runtime).
//
// Public URL shape:
//   https://th.postroenie.online/api/proxy/<PROXY_SECRET>/v1/...
//   https://th.postroenie.online/api/proxy/<PROXY_SECRET>/nvidia/v1/...
//
// Vercel only maps a function file to its exact path, so the nested part is
// delivered via the vercel.json rewrite:
//   /api/proxy/(.*) -> /api/proxy?__p=$1
// The rest of the request (method, body, headers) is forwarded untouched.
//
// Which is then proxied to:
//   <UPSTREAM_ORIGIN>/v1/...            (Token Harbor)
//   <NVIDIA_ORIGIN>/v1/...              (the /nvidia prefix, same secret)
//
// The API key is never stored here. OpenCode sends it in the Authorization
// header on every request, and the proxy passes it through.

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
// Otherwise Token Harbor can still see that the request came from Russia.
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

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export default {
  async fetch(request) {
    const upstreamOrigin = (process.env.UPSTREAM_ORIGIN || 'https://tokenharbor.ai')
      .replace(/\/+$/, '');
    // NVIDIA's API is region-blocked from Russia too, so it goes through the same
    // secret-guarded route: /<SECRET>/nvidia/v1/... -> integrate.api.nvidia.com/v1/...
    const nvidiaOrigin = (process.env.NVIDIA_ORIGIN || 'https://integrate.api.nvidia.com')
      .replace(/\/+$/, '');
    // The admin panel sits on *.vercel.app as well, and Russian providers cut that
    // domain at TLS. The app reaches it through this same secret-guarded route:
    // /<SECRET>/panel/api/app -> https://tokenhub-panel.vercel.app/api/app
    const panelOrigin = (process.env.PANEL_ORIGIN || 'https://tokenhub-panel.vercel.app')
      .replace(/\/+$/, '');
    // During a rotation both the new and the previous secret are accepted, so installed
    // apps keep working until they pick up the new one from the panel.
    const secrets = [process.env.PROXY_SECRET || '', process.env.PROXY_SECRET_PREVIOUS || '']
      .map((value) => value.trim())
      .filter(Boolean);

    const url = new URL(request.url);
    const params = new URLSearchParams(url.search);

    // The rewrite puts everything after /api/proxy into __p.
    // Direct hits on /api/proxy/<...> also work, for manual testing.
    let rawPath = params.get('__p');
    if (rawPath === null) {
      rawPath = url.pathname.startsWith('/api/proxy')
        ? url.pathname.slice('/api/proxy'.length)
        : null;
    }
    params.delete('__p');

    if (rawPath === null) {
      return new Response('Not found', { status: 404 });
    }

    let path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;

    // The Telegram Web App ("визитка + профиль") is public: Russian clients cannot
    // reach *.vercel.app, so it lives on this host under /app without a secret. The
    // profile data still needs valid initData, verified by the panel.
    if (path === '/app' || path.startsWith('/app/')) {
      return await forward(request, panelOrigin, path, params);
    }

    // The Web App's own CSS/JS chunks and the tiny public status probe live on the panel
    // too. /_next is what makes /app render styled and interactive from Russia.
    if (path === '/status' || path === '/status/') {
      return json({ ok: true, service: 'tokenhub-relay', time: new Date().toISOString() });
    }
    if (path.startsWith('/_next/')) {
      return await forward(request, panelOrigin, path, params);
    }

    // The Web App verifies its profile here (initData vs bot token). It is the only
    // panel API exposed without a secret, and it answers nothing without valid initData.
    if (path === '/api/telegram/webapp' || path.startsWith('/api/telegram/webapp/')) {
      return await forward(request, panelOrigin, path, params);
    }

    if (secrets.length) {
      const matched = secrets.find(
        (value) => path === `/${value}` || path.startsWith(`/${value}/`),
      );
      if (!matched) {
        return new Response('Not found', { status: 404 });
      }
      path = path.slice(matched.length + 1) || '/';
    }

    if (path === '/health') {
      return json({ ok: true, upstream: upstreamOrigin, nvidia: nvidiaOrigin, panel: panelOrigin });
    }

    // "nvidia" or "panel" right after the secret selects another upstream; the prefix
    // itself is not part of the target path.
    let origin = upstreamOrigin;
    if (path === '/nvidia' || path.startsWith('/nvidia/')) {
      origin = nvidiaOrigin;
      path = path.slice('/nvidia'.length) || '/';
    } else if (path === '/panel' || path.startsWith('/panel/')) {
      origin = panelOrigin;
      path = path.slice('/panel'.length) || '/';
    }

    return await forward(request, origin, path, params);
  },
};

async function forward(request, origin, path, params) {
  const rest = params.toString();
  const target = origin + path + (rest ? `?${rest}` : '');

    const headers = new Headers(request.headers);
    for (const name of HOP_BY_HOP) headers.delete(name);
    for (const name of LEAKY) headers.delete(name);
    // Keep SSE chunks uncompressed so streaming stays real-time.
    headers.set('accept-encoding', 'identity');

    const init = {
      method: request.method,
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(290_000),
    };

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      // Hand fetch a buffered body. Passing the incoming web stream straight through
      // breaks on current Vercel Node builds with UND_ERR_NOT_SUPPORTED, which would
      // take down every POST (chat completions included). Bodies here are small JSON.
      const body = await request.arrayBuffer();
      headers.delete('content-length');
      init.body = body;
    }

    let upstream;
    try {
      upstream = await fetch(target, init);
    } catch (error) {
      const cause = error?.cause;
      return json(
        {
          error: 'upstream_fetch_failed',
          message: String(error?.message || error),
          cause: cause
            ? {
                name: cause.name,
                code: cause.code,
                message: cause.message,
                stack: String(cause.stack || '').split('\n').slice(0, 5),
              }
            : null,
          target,
        },
        502,
      );
    }

    const responseHeaders = new Headers(upstream.headers);
    // Node's fetch decompresses the body but keeps the original encoding
    // headers. Forwarding them as-is breaks the client, so strip them.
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
