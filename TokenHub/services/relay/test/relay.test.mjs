import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  RELAY_VERSION,
  forward,
  handleRelay,
  json,
  normalizeOrigins,
  parseSecrets,
  resolveRoute,
  resolveVercelTarget,
  resolveWorkerPath,
} from '../shared/relay.mjs';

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

test('resolveRoute forwards public panel paths without a secret', () => {
  const secrets = ['s1'];
  for (const path of ['/app', '/app/profile', '/_next/static/chunk.js', '/api/telegram/webapp', '/api/telegram/webapp/auth']) {
    const route = resolveRoute({ path, search: '?x=1', origins, secrets });
    assert.deepEqual(route, { origin: origins.panel, path, search: '?x=1' }, path);
  }
});

test('resolveRoute rejects wrong secret with 404 and keeps empty-secret compatibility', async () => {
  const wrong = resolveRoute({ path: '/bad/v1/models', origins, secrets: ['s1'] });
  assert.equal(wrong.response.status, 404);
  assert.equal(await wrong.response.text(), 'Not found');

  const similar = resolveRoute({ path: '/s10/v1/models', origins, secrets: ['s1'] });
  assert.equal(similar.response.status, 404);

  // Without PROXY_SECRET configured the relay stays open, matching the previous behaviour.
  const open = resolveRoute({ path: '/s1/v1/models', origins, secrets: [] });
  assert.deepEqual(open, { origin: origins.upstream, path: '/s1/v1/models', search: '' });
});

test('resolveRoute strips the secret and routes health, nvidia, panel and upstream', async () => {
  const secrets = ['s1', 'old'];
  const upstream = resolveRoute({ path: '/s1/v1/models', search: '?q=1', origins, secrets });
  assert.deepEqual(upstream, { origin: origins.upstream, path: '/v1/models', search: '?q=1' });

  const rotated = resolveRoute({ path: '/old/v1/models', origins, secrets });
  assert.deepEqual(rotated, { origin: origins.upstream, path: '/v1/models', search: '' });

  const root = resolveRoute({ path: '/s1', origins, secrets });
  assert.deepEqual(root, { origin: origins.upstream, path: '/', search: '' });

  const nvidia = resolveRoute({ path: '/s1/nvidia/v1/chat', origins, secrets });
  assert.deepEqual(nvidia, { origin: origins.nvidia, path: '/v1/chat', search: '' });

  const panel = resolveRoute({ path: '/s1/panel/api/app', origins, secrets });
  assert.deepEqual(panel, { origin: origins.panel, path: '/api/app', search: '' });

  const health = resolveRoute({ path: '/s1/health', origins, secrets });
  assert.equal(health.response.status, 200);
  assert.deepEqual(await health.response.json(), {
    ok: true,
    upstream: origins.upstream,
    nvidia: origins.nvidia,
    panel: origins.panel,
  });
});

test('forward strips hop-by-hop, leaky and encoding headers', async () => {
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

test('forward streams request body when not buffered', async () => {
  const calls = mockFetch(() => new Response('streamed'));
  const request = new Request('https://relay.example/s/v1/chat', {
    method: 'POST',
    body: '{"stream":true}',
  });
  const response = await forward(request, 'https://upstream.example', '/v1/chat');
  assert.equal(calls[0].init.body, request.body);
  assert.equal(calls[0].init.signal, undefined);
  assert.equal(calls[0].init.headers.has('accept-encoding'), false);
  assert.equal(await response.text(), 'streamed');
});

test('forward returns 502 with debug details on fetch failure', async () => {
  globalThis.fetch = async () => {
    const error = new Error('socket failed');
    error.cause = { name: 'Error', code: 'ECONNRESET', message: 'reset', stack: 'a\nb\nc' };
    throw error;
  };
  const request = new Request('https://relay.example/s/v1/models');

  const quiet = await forward(request, 'https://upstream.example', '/v1/models');
  assert.equal(quiet.status, 502);
  const quietBody = await quiet.json();
  assert.equal(quietBody.error, 'upstream_fetch_failed');
  assert.equal(quietBody.target, undefined);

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

test('handleRelay serves worker legacy prefix and public status', async () => {
  const calls = mockFetch(() => new Response('app'));
  const env = { PROXY_SECRET: 's1', PANEL_ORIGIN: 'https://panel.example' };

  const app = await handleRelay(new Request('https://relay.example/app?start=1'), env, {
    service: 'tokenhub-relay-cf',
    target: resolveWorkerPath,
  });
  assert.equal(app.status, 200);
  assert.equal(calls[0].url, 'https://panel.example/app?start=1');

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

test('json sets JSON content type', async () => {
  const response = json({ ok: true }, 418);
  assert.equal(response.status, 418);
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.deepEqual(await response.json(), { ok: true });
});
