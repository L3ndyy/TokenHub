// Cloudflare Workers — релей Token Hub (модульный формат, env через второй аргумент).
// Публичные маршруты без секрета: /app, /_next, /status, /api/telegram/webapp.
// Переменные: PROXY_SECRET, PROXY_SECRET_PREVIOUS (опц.), UPSTREAM_ORIGIN, NVIDIA_ORIGIN, PANEL_ORIGIN.

const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te",
  "trailer", "transfer-encoding", "upgrade", "expect",
]);

const LEAKY = new Set([
  "host", "cf-connecting-ip", "cf-ipcountry", "cf-ray", "cf-visitor", "true-client-ip",
  "x-client-ip", "x-cluster-client-ip", "x-forwarded-for", "x-forwarded-host",
  "x-forwarded-proto", "x-real-ip", "forwarded", "x-vercel-forwarded-for",
  "x-vercel-ip-country", "x-vercel-ip-country-region", "x-vercel-ip-city",
  "x-vercel-ip-latitude", "x-vercel-ip-longitude", "x-vercel-ip-timezone",
  "x-vercel-ip-as-number",
]);

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

async function forward(request, origin, path, search) {
  const target = origin + path + (search || "");
  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP) headers.delete(name);
  for (const name of LEAKY) headers.delete(name);

  const init = { method: request.method, headers, redirect: "follow" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
  }

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (error) {
    return json({ error: "upstream_fetch_failed", message: String(error?.message || error) }, 502);
  }

  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.delete("content-encoding");
  responseHeaders.delete("content-length");
  responseHeaders.delete("transfer-encoding");
  responseHeaders.delete("connection");
  responseHeaders.delete("keep-alive");

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export default {
  async fetch(request, env) {
    const upstreamOrigin = (env.UPSTREAM_ORIGIN || "https://tokenharbor.ai").replace(/\/+$/, "");
    const nvidiaOrigin = (env.NVIDIA_ORIGIN || "https://integrate.api.nvidia.com").replace(/\/+$/, "");
    const panelOrigin = (env.PANEL_ORIGIN || "https://tokenhub-panel.vercel.app").replace(/\/+$/, "");
    const url = new URL(request.url);
    let path = url.pathname;

    // Старые приложения хранят базу с хвостом /api/proxy (формат Vercel-релея).
    // Принимаем оба вида: /api/proxy/<секрет>/... и /<секрет>/...
    if (path === "/api/proxy") {
      path = "/";
    } else if (path.startsWith("/api/proxy/")) {
      path = path.slice("/api/proxy".length);
    }

    if (path === "/status" || path === "/status/") {
      return json({ ok: true, service: "tokenhub-relay-cf", time: new Date().toISOString() });
    }

    // Секреты: PROXY_SECRET + все из PROXY_SECRET_PREVIOUS (можно перечислять через запятую/пробел),
    // чтобы приложения со старым адресом продолжали работать сразу после ротации.
    const previous = String(env.PROXY_SECRET_PREVIOUS || "")
      .split(/[,;\s]+/)
      .map((value) => value.trim())
      .filter(Boolean);
    const secrets = [env.PROXY_SECRET || "", ...previous]
      .map((value) => value.trim())
      .filter(Boolean);

    // Публичные маршруты (без секрета) — на панель.
    if (
      path === "/app" || path.startsWith("/app/") ||
      path.startsWith("/_next/") ||
      path === "/api/telegram/webapp" || path.startsWith("/api/telegram/webapp/")
    ) {
      return forward(request, panelOrigin, path, url.search);
    }

    if (secrets.length) {
      const matched = secrets.find((value) => path === `/${value}` || path.startsWith(`/${value}/`));
      if (!matched) {
        return new Response("Not found", { status: 404 });
      }
      path = path.slice(matched.length + 1) || "/";
    }

    if (path === "/health") {
      return json({ ok: true, upstream: upstreamOrigin, nvidia: nvidiaOrigin, panel: panelOrigin });
    }

    let origin = upstreamOrigin;
    if (path === "/nvidia" || path.startsWith("/nvidia/")) {
      origin = nvidiaOrigin;
      path = path.slice("/nvidia".length) || "/";
    } else if (path === "/panel" || path.startsWith("/panel/")) {
      origin = panelOrigin;
      path = path.slice("/panel".length) || "/";
    }

    return forward(request, origin, path, url.search);
  },

  // Ежедневные задачи панели (проверка ключей и напоминания) раньше запускал Vercel.
  // Теперь это Cron Triggers того же релея: он уже знает адрес панели.
  async scheduled(event, env, ctx) {
    const panel = (env.PANEL_ORIGIN || "").replace(/\/+$/, "");
    const secret = (env.CRON_SECRET || "").trim();
    if (!panel || !secret) {
      return;
    }

    const path = event.cron === "0 7 * * *" ? "/api/cron/health" : "/api/cron/reminders";
    ctx.waitUntil(
      fetch(panel + path, { headers: { authorization: `Bearer ${secret}` } }).catch(() => {}),
    );
  },
};
