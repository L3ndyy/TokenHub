import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  RELAY_VERSION,
  forward,
  handleRelay,
  json,
  maskRelayPath,
  normalizeOrigins,
  parseSecrets,
  resolveRoute,
  resolveVercelTarget,
  resolveWorkerPath,
} from '../shared/relay.mjs';
import worker from '../cloudflare/worker.mjs';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return calls;
}

const origins = normalizeOrigins({
  UPSTREAM_ORIGIN: 'https://upstream.example///',
  NVIDIA_ORIGIN: 'https://nvidia.example/',
  PANEL_ORIGIN: 'https://panel.example/',
});

test('normalizeOrigins trims slashes and applies defaults', () => {
  assert.deepEqual(normalizeOrigins({}), {
    upstream: 'https://tokenharbor.ai',
    nvidia: 'https://integrate.api.nvidia.com',
    panel: 'https://tokenhub-panel.vercel.app',
  });
  assert.equal(origins.upstream, 'https://upstream.example');
  assert.equal(origins.nvidia, 'https://nvidia.example');
  assert.equal(origins.panel, 'https://panel.example');
});

test('parseSecrets supports rotation lists and deduplicates', () => {
  assert.deepEqual(parseSecrets({}), []);
  assert.deepEqual(
    parseSecrets({ PROXY_SECRET: ' new ', PROXY_SECRET_PREVIOUS: 'old1, old2;old1 old3' }),
    ['new', 'old1', 'old2', 'old3'],
  );
  assert.deepEqual(parseSecrets({ PROXY_SECRET_PREVIOUS: 'old' }), ['old']);
});

test('resolveVercelTarget extracts __p and cleaned query, or direct path', () => {
  const viaRewrite = resolveVercelTarget(
    new URL('https://relay.example/api/proxy?__p=/secret/v1/chat&stream=true&x=1'),
  );
  assert.deepEqual(viaRewrite, { path: '/secret/v1/chat', search: '?stream=true&x=1' });

  const withoutLeadingSlash = resolveVercelTarget(new URL('https://relay.example/api/proxy?__p=secret%2Fhealth'));
  assert.deepEqual(withoutLeadingSlash, { path: '/secret/health', search: '' });

  const direct = resolveVercelTarget(new URL('https://relay.example/api/proxy/secret/v1/models?limit=2'));
  assert.deepEqual(direct, { path: '/secret/v1/models', search: '?limit=2' });

  assert.equal(resolveVercelTarget(new URL('https://relay.example/other')), null);
});

test('resolveWorkerPath accepts both current and legacy /api/proxy prefix', () => {
  assert.deepEqual(resolveWorkerPath(new URL('https://relay.example/secret/v1/models?a=1')), {
    path: '/secret/v1/models',
    search: '?a=1',
  });
  assert.deepEqual(resolveWorkerPath(new URL('https://relay.example/api/proxy/secret/v1/models?a=1')), {
    path: '/secret/v1/models',
    search: '?a=1',
  });
  assert.deepEqual(resolveWorkerPath(new URL('https://relay.example/api/proxy')), {
    path: '/',
    search: '',
  });
});

test('resolveRoute serves status without a secret and includes version', async () => {
  const route = resolveRoute({ path: '/status', origins, secrets: ['s1'], service: 'svc' });
  assert.equal(route.response.status, 200);
  const body = await route.response.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'svc');
  assert.equal(body.version, RELAY_VERSION);
  assert.equal(typeof body.time, 'string');
});

test('resolveRoute blocks removed public panel paths and /panel routes', async () => {
  const secrets = ['s1'];
  for (const path of [
    '/app',
    '/app/profile',
    '/_next/static/chunk.js',
    '/api/telegram/webapp',
    '/api/telegram/webapp/auth',
    '/panel',
    '/panel/api/app',
  ]) {
    const route = resolveRoute({ path, search: '?x=1', origins, secrets });
    assert.equal(route.response.status, 404, path);
    assert.equal(await route.response.text(), 'Not found', path);
  }

  const afterSecret = resolveRoute({ path: '/s1/panel/api/app', origins, secrets });
  assert.equal(afterSecret.response.status, 404);
});

test('resolveRoute fails closed with 503 when PROXY_SECRET is missing or empty', async () => {
  for (const path of ['/v1/models', '/s1/v1/models']) {
    const route = resolveRoute({ path, origins, secrets: [] });
    assert.equal(route.response.status, 503, path);
    assert.deepEqual(await route.response.json(), { error: 'relay_not_configured' });
  }

  const status = resolveRoute({ path: '/status', origins, secrets: [] });
  assert.equal(status.response.status, 200);
});

test('resolveRoute rejects wrong secret with 404', async () => {
  const wrong = resolveRoute({ path: '/bad/v1/models', origins, secrets: ['s1'] });
  assert.equal(wrong.response.status, 404);
  assert.equal(await wrong.response.text(), 'Not found');

  const similar = resolveRoute({ path: '/s10/v1/models', origins, secrets: ['s1'] });
  assert.equal(similar.response.status, 404);
});

test('resolveRoute strips the secret and routes health, nvidia and upstream', async () => {
  const secrets = ['s1', 'old'];
  const upstream = resolveRoute({ path: '/s1/v1/models', search: '?q=1', origins, secrets });
  assert.deepEqual(upstream, { origin: origins.upstream, path: '/v1/models', search: '?q=1' });

  const rotated = resolveRoute({ path: '/old/v1/models', origins, secrets });
  assert.deepEqual(rotated, { origin: origins.upstream, path: '/v1/models', search: '' });

  const root = resolveRoute({ path: '/s1', origins, secrets });
  assert.deepEqual(root, { origin: origins.upstream, path: '/', search: '' });

  const nvidia = resolveRoute({ path: '/s1/nvidia/v1/chat', origins, secrets });
  assert.deepEqual(nvidia, { origin: origins.nvidia, path: '/v1/chat', search: '' });

  const health = resolveRoute({ path: '/s1/health', origins, secrets });
  assert.equal(health.response.status, 200);
  assert.deepEqual(await health.response.json(), {
    ok: true,
    upstream: origins.upstream,
    nvidia: origins.nvidia,
    panel: origins.panel,
  });
});

test('maskRelayPath hides configured secrets in logged paths', () => {
  assert.equal(maskRelayPath('/s1/v1/models', ['s1']), '/***/v1/models');
  assert.equal(maskRelayPath('/old/v1/models', ['s1', 'old']), '/***/v1/models');
  assert.equal(maskRelayPath('/status', ['s1']), '/status');
});

test('forward strips hop-by-hop, leaky and encoding headers and disables redirects', async () => {
  const calls = mockFetch(
    () =>
      new Response('ok', {
        status: 201,
        headers: {
          'content-type': 'text/plain',
          'content-encoding': 'gzip',
          'content-length': '2',
          'transfer-encoding': 'chunked',
        },
      }),
  );

  const request = new Request('https://relay.example/s/v1/chat', {
    method: 'POST',
    headers: {
      authorization: 'Bearer key',
      expect: '100-continue',
      'x-forwarded-for': '1.2.3.4',
      'cf-connecting-ip': '1.2.3.4',
      'x-real-ip': '1.2.3.4',
      'content-length': '7',
    },
    body: '{"a":1}',
  });

  const response = await forward(request, 'https://upstream.example', '/v1/chat', '?stream=1', {
    buffered: true,
    timeoutMs: 5000,
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://upstream.example/v1/chat?stream=1');
  assert.equal(calls[0].init.redirect, 'manual');
  const sent = calls[0].init.headers;
  assert.equal(sent.get('authorization'), 'Bearer key');
  assert.equal(sent.get('accept-encoding'), 'identity');
  assert.equal(sent.has('expect'), false);
  assert.equal(sent.has('x-forwarded-for'), false);
  assert.equal(sent.has('cf-connecting-ip'), false);
  assert.equal(sent.has('x-real-ip'), false);
  assert.equal(sent.has('content-length'), false);
  assert.equal(calls[0].init.signal instanceof AbortSignal, true);
  assert.ok(calls[0].init.body instanceof ArrayBuffer);

  assert.equal(response.status, 201);
  assert.equal(response.headers.get('content-type'), 'text/plain');
  assert.equal(response.headers.has('content-encoding'), false);
  assert.equal(response.headers.has('content-length'), false);
  assert.equal(response.headers.has('transfer-encoding'), false);
  assert.equal(await response.text(), 'ok');
});

test('forward streams request body when not buffered and still sets a timeout', async () => {
  const calls = mockFetch(() => new Response('streamed'));
  const request = new Request('https://relay.example/s/v1/chat', {
    method: 'POST',
    body: '{"stream":true}',
  });
  const response = await forward(request, 'https://upstream.example', '/v1/chat');
  assert.equal(calls[0].init.body, request.body);
  assert.equal(calls[0].init.redirect, 'manual');
  assert.equal(calls[0].init.signal instanceof AbortSignal, true);
  assert.equal(calls[0].init.headers.has('accept-encoding'), false);
  assert.equal(await response.text(), 'streamed');
});

test('forward does not follow upstream redirects and keeps single upstream call', async () => {
  const calls = mockFetch(
    () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example/steal' },
      }),
  );
  const request = new Request('https://relay.example/s/v1/models', {
    headers: { authorization: 'Bearer secret', cookie: 'sid=1' },
  });

  const response = await forward(request, 'https://upstream.example', '/v1/models');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.redirect, 'manual');
  assert.equal(calls[0].init.headers.get('authorization'), 'Bearer secret');
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), 'https://evil.example/steal');
});

test('forward returns safe 502 without stack/cause/target unless debug is enabled', async () => {
  globalThis.fetch = async () => {
    const error = new Error('socket failed');
    error.cause = {
      name: 'Error',
      code: 'ECONNRESET',
      message: 'reset https://upstream.example/v1/models',
      stack: 'a\nb\nc',
    };
    throw error;
  };
  const request = new Request('https://relay.example/s/v1/models');

  const quiet = await forward(request, 'https://upstream.example', '/v1/models');
  assert.equal(quiet.status, 502);
  const quietBody = await quiet.json();
  assert.equal(quietBody.error, 'upstream_fetch_failed');
  assert.equal(quietBody.target, undefined);
  assert.equal(quietBody.cause, undefined);
  assert.equal(JSON.stringify(quietBody).includes('stack'), false);
  assert.equal(JSON.stringify(quietBody).includes('https://upstream.example'), false);

  const verbose = await forward(request, 'https://upstream.example', '/v1/models', '', {
    debugErrors: true,
  });
  const verboseBody = await verbose.json();
  assert.equal(verboseBody.target, 'https://upstream.example/v1/models');
  assert.equal(verboseBody.cause.code, 'ECONNRESET');
});

test('handleRelay wires Vercel rewrite, secrets and forwarding', async () => {
  const calls = mockFetch(() => new Response('up'));
  const env = {
    PROXY_SECRET: 's1',
    PROXY_SECRET_PREVIOUS: 'old',
    UPSTREAM_ORIGIN: 'https://up.example',
  };

  const request = new Request('https://relay.example/api/proxy?__p=/s1/v1/models&x=1', {
    headers: { authorization: 'Bearer key', 'x-forwarded-for': '9.9.9.9' },
  });
  const response = await handleRelay(request, env, {
    service: 'tokenhub-relay',
    target: resolveVercelTarget,
    forwardOptions: { buffered: true },
  });
  assert.equal(response.status, 200);
  assert.equal(calls[0].url, 'https://up.example/v1/models?x=1');
  assert.equal(calls[0].init.headers.has('x-forwarded-for'), false);

  const denied = await handleRelay(
    new Request('https://relay.example/api/proxy?__p=/wrong/v1/models'),
    env,
    { target: resolveVercelTarget },
  );
  assert.equal(denied.status, 404);

  const notRelay = await handleRelay(new Request('https://relay.example/elsewhere'), env);
  assert.equal(notRelay.status, 404);
});

test('handleRelay returns 503 for missing/empty PROXY_SECRET but keeps /status', async () => {
  const calls = mockFetch(() => new Response('up'));

  for (const env of [{}, { PROXY_SECRET: '' }, { PROXY_SECRET: '   ' }]) {
    const response = await handleRelay(
      new Request('https://relay.example/api/proxy?__p=/s1/v1/models'),
      env,
      { target: resolveVercelTarget },
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'relay_not_configured' });
  }
  assert.equal(calls.length, 0);

  const status = await handleRelay(new Request('https://relay.example/status'), {}, {
    target: resolveWorkerPath,
  });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).ok, true);
});

test('handleRelay never proxies /panel or old public panel paths', async () => {
  const calls = mockFetch(() => new Response('up'));
  const env = { PROXY_SECRET: 's1', PANEL_ORIGIN: 'https://panel.example' };

  for (const url of [
    'https://relay.example/panel/api/app',
    'https://relay.example/app',
    'https://relay.example/api/telegram/webapp/auth',
    'https://relay.example/api/proxy/s1/panel/api/app',
    'https://relay.example/api/proxy?__p=/s1/panel/api/app',
  ]) {
    const response = await handleRelay(new Request(url), env, {
      target: url.includes('__p=') || url.includes('/api/proxy') ? resolveVercelTarget : resolveWorkerPath,
    });
    assert.ok([403, 404].includes(response.status), `${url} -> ${response.status}`);
  }
  assert.equal(calls.length, 0);
});

test('handleRelay logs structured request line with masked secret and no headers', async () => {
  const calls = mockFetch(() => new Response('up'));
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try {
    const response = await handleRelay(
      new Request('https://relay.example/api/proxy?__p=/s1/v1/models', {
        headers: { authorization: 'Bearer super-secret-key' },
      }),
      { PROXY_SECRET: 's1', UPSTREAM_ORIGIN: 'https://up.example' },
      { target: resolveVercelTarget, service: 'test-relay' },
    );
    assert.equal(response.status, 200);
  } finally {
    console.log = originalLog;
  }
  assert.equal(calls.length, 1);

  const entries = lines
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.msg === 'relay_request');
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.equal(entry.service, 'test-relay');
  assert.equal(entry.method, 'GET');
  assert.equal(entry.path, '/***/v1/models');
  assert.equal(entry.status, 200);
  assert.equal(typeof entry.durationMs, 'number');
  assert.equal(lines.join('\n').includes('s1'), false);
  assert.equal(lines.join('\n').includes('super-secret-key'), false);
  assert.equal(lines.join('\n').includes('authorization'), false);
});

test('handleRelay serves worker legacy prefix and public status', async () => {
  const calls = mockFetch(() => new Response('up'));
  const env = { PROXY_SECRET: 's1', PANEL_ORIGIN: 'https://panel.example' };

  const proxied = await handleRelay(new Request('https://relay.example/api/proxy/s1/v1/models'), env, {
    service: 'tokenhub-relay-cf',
    target: resolveWorkerPath,
  });
  assert.equal(proxied.status, 200);
  assert.equal(calls[0].url, 'https://tokenharbor.ai/v1/models');

  const health = await handleRelay(
    new Request('https://relay.example/api/proxy/s1/health'),
    env,
    { service: 'tokenhub-relay-cf', target: resolveWorkerPath },
  );
  const body = await health.json();
  assert.equal(body.ok, true);
  assert.equal(body.upstream, 'https://tokenharbor.ai');

  const status = await handleRelay(new Request('https://relay.example/status'), env, {
    service: 'tokenhub-relay-cf',
    target: resolveWorkerPath,
  });
  assert.equal((await status.json()).version, RELAY_VERSION);
});

test('Cloudflare worker fetch uses manual redirects and an upstream timeout', async () => {
  const calls = mockFetch(() => new Response('ok'));
  const response = await worker.fetch(new Request('https://relay.example/s1/v1/models'), {
    PROXY_SECRET: 's1',
    UPSTREAM_ORIGIN: 'https://up.example',
  });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://up.example/v1/models');
  assert.equal(calls[0].init.redirect, 'manual');
  assert.equal(calls[0].init.signal instanceof AbortSignal, true);
});

test('Cloudflare worker scheduled logs missing env and non-ok cron responses', async () => {
  const warnings = [];
  const errors = [];
  const originalWarn = console.warn;
  const originalError = console.error;
  console.warn = (...args) => warnings.push(args.join(' '));
  console.error = (...args) => errors.push(args.join(' '));
  try {
    await worker.scheduled({ cron: '0 7 * * *' }, {}, { waitUntil: (task) => task });
    assert.equal(warnings.length, 1);
    const skipped = JSON.parse(warnings[0]);
    assert.equal(skipped.msg, 'cron_skipped');
    assert.deepEqual(skipped.missing.sort(), ['CRON_SECRET', 'PANEL_ORIGIN']);

    const calls = mockFetch(() => new Response('bad', { status: 503 }));
    await worker.scheduled(
      { cron: '0 7 * * *' },
      { PANEL_ORIGIN: 'https://panel.example/', CRON_SECRET: 'cron-token' },
      { waitUntil: (task) => task },
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://panel.example/api/cron/health');
    assert.equal(calls[0].init.headers.authorization, 'Bearer cron-token');
    assert.equal(calls[0].init.redirect, 'manual');
    assert.equal(calls[0].init.signal instanceof AbortSignal, true);
    assert.equal(errors.length, 1);
    const failed = JSON.parse(errors[0]);
    assert.equal(failed.msg, 'cron_failed');
    assert.equal(failed.status, 503);
    assert.equal(errors[0].includes('cron-token'), false);
  } finally {
    console.warn = originalWarn;
    console.error = originalError;
  }
});

test('Cloudflare worker scheduled logs fetch failures without throwing', async () => {
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    globalThis.fetch = async () => {
      const error = new Error('connect failed');
      error.cause = { code: 'ECONNREFUSED' };
      throw error;
    };
    await worker.scheduled(
      { cron: '0 9 * * *' },
      { PANEL_ORIGIN: 'https://panel.example', CRON_SECRET: 'cron-token' },
      { waitUntil: (task) => task },
    );
    assert.equal(errors.length, 1);
    const failed = JSON.parse(errors[0]);
    assert.equal(failed.msg, 'cron_failed');
    assert.equal(failed.path, '/api/cron/reminders');
    assert.equal(failed.error, 'Error');
    assert.equal(failed.code, 'ECONNREFUSED');
  } finally {
    console.error = originalError;
  }
});

test('json sets JSON content type', async () => {
  const response = json({ ok: true }, 418);
  assert.equal(response.status, 418);
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.deepEqual(await response.json(), { ok: true });
});
