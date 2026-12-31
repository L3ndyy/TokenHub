import { normaliseFingerprint, query } from "../../../lib/db";
import { hashAccessKey } from "../../../lib/db";
import { decryptSecret } from "../../../lib/secrets";
import { notifyOnce } from "../../../lib/notify";
import { hitRateLimit, rateLimitResponse } from "../../../lib/rate-limit";
import { getWeeklyAllowance } from "../../../lib/allowance";

export const dynamic = "force-dynamic";

const MAX_COUNTER = 1_000_000_000;
const MAX_NEW_FINGERPRINTS_PER_DAY = 50;

const clampCounter = (value) =>
  Math.min(MAX_COUNTER, Math.max(0, Math.floor(Number(value) || 0)));

export async function POST(request) {
  const key = String(request.headers.get("x-tokenhub-key") ?? "").trim();
  if (!key.startsWith("thub_")) {
    return Response.json({ ok: false, error: "no_key" }, { status: 401 });
  }

  const rows = await query(
    `select id, label, enabled, valid_until, created_at from access_keys where key_hash = $1 and deleted_at is null`,
    [hashAccessKey(key)],
  );

  const access = rows[0];
  if (!access) {
    // Unknown key: the administrator deleted it, or it was never valid.
    return Response.json({ ok: false, error: "unknown_key" }, { status: 401 });
  }

  if (!access.enabled) {
    // Known key that the administrator switched off. Distinct from "unknown" so the app
    // keeps the key and waits instead of asking the person to type it again.
    return Response.json({ ok: false, error: "disabled" }, { status: 403 });
  }

  // A paid subscription that ran out behaves like a disabled key: keep it, do not ask for it.
  if (access.valid_until && new Date(access.valid_until) < new Date()) {
    return Response.json({ ok: false, error: "expired" }, { status: 403 });
  }

  const keyLimit = await hitRateLimit(`app:key:${access.id}`, 120, 60);
  if (keyLimit.limited) {
    return rateLimitResponse(
      "Слишком много запросов. Подождите минуту и повторите.",
      keyLimit.retryAfter,
    );
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const version = String(body.version ?? "")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .slice(0, 32);
  await query(
    `update access_keys set last_seen_at = now(), app_version = $2 where id = $1`,
    [access.id, version],
  );

  // Presence ping: the app no longer polls the full state, so this is the one request that
  // keeps the panel's "online" honest. Nothing below it needs to run for a heartbeat.
  if (body.heartbeat === true) {
    return Response.json({ ok: true });
  }

  // Per-key usage, reported by the app. The app counts requests since it started, so the
  // panel keeps the last value and adds only the growth to today's total. A counter that
  // went down means the app restarted; then the whole value is today's.
  const usage = Array.isArray(body.usage) ? body.usage.slice(0, 500) : [];
  for (const item of usage) {
    const id = String(item?.id ?? "");
    if (!id) {
      continue;
    }

    const requests = clampCounter(item?.requests);
    const failures = clampCounter(item?.failures);
    await query(
      `update key_assignments
          set requests_today = least(1000000000, case
                when counter_date = current_date then requests_today + greatest(0, $3 - requests_total)
                else greatest(0, $3)
              end),
              counter_date = current_date,
              requests_total = $3,
              failures_total = $4
        where access_key_id = $1 and pool_key_id = $2`,
      [access.id, id, requests, failures],
    );
  }

  // The app sends only fingerprints and masks: a raw provider key never leaves the PC.
  const incoming = Array.isArray(body.keys) ? body.keys.slice(0, 500) : [];
  const states = {};

  for (const item of incoming) {
    const fingerprint = normaliseFingerprint(item?.fingerprint);
    if (!fingerprint) {
      continue;
    }

    const provider = String(item?.provider ?? "tokenharbor").slice(0, 32);
    const label = String(item?.label ?? "").slice(0, 120);

    const saved = await query(
      `insert into api_keys (access_key_id, fingerprint, provider, label)
       values ($1, $2, $3, $4)
       on conflict (access_key_id, fingerprint)
       do update set last_seen_at = now(), provider = excluded.provider, label = excluded.label
       returning enabled, (xmax = 0) as inserted`,
      [access.id, fingerprint, provider, label],
    );

    if (saved[0].inserted) {
      const fpLimit = await hitRateLimit(
        `app:new-fingerprints:${access.id}`,
        MAX_NEW_FINGERPRINTS_PER_DAY,
        86400,
      );
      if (fpLimit.limited) {
        await query(
          `delete from api_keys where access_key_id = $1 and fingerprint = $2`,
          [access.id, fingerprint],
        );
        return rateLimitResponse(
          "Слишком много новых ключей за сутки. Попробуйте позже.",
          fpLimit.retryAfter,
        );
      }
    }

    states[fingerprint] = saved[0].enabled;
  }

  // A handed key that burned through today's quota is worth a ping: the app will not get
  // it again until tomorrow, which otherwise looks like a mystery outage.
  const exhausted = await query(
    `select p.label
       from key_assignments a
       join private.key_pool p on p.id = a.pool_key_id
      where a.access_key_id = $1
        and (a.expires_at is null or a.expires_at > now())
        and p.enabled
        and p.daily_limit > 0
        and a.counter_date = current_date
        and a.requests_today >= p.daily_limit`,
    [access.id],
  );
  if (exhausted.length) {
    const names = exhausted
      .map((row) => `• ${String(row.label).replace(/&/g, "&amp;").replace(/</g, "&lt;")}`)
      .join("\n");
    await notifyOnce(
      `alert_exhausted:${access.id}`,
      `<b>Ключ исчерпан</b>: ${String(access.label).replace(/&/g, "&amp;").replace(/</g, "&lt;")}\n${names}\n\nДо завтра этот ключ не выдаётся.`,
      query,
    );
  }

  // Keys the administrator handed to this installation. They travel encrypted and are
  // never shown in the app: the pool uses them, the person cannot copy them. A key whose
  // expiry has passed is no longer delivered, which is the auto-revoke.
  const handed = await query(
    `select p.id, p.provider, p.key_cipher, p.label, p.daily_limit, p.models, p.expires_at, p.created_at
       from key_assignments a
       join private.key_pool p on p.id = a.pool_key_id
      where a.access_key_id = $1
        and (a.expires_at is null or a.expires_at > now())
        and p.enabled
        and (p.expires_at is null or p.expires_at > now())
        and (p.daily_limit = 0
             or a.counter_date is distinct from current_date
             or a.requests_today < p.daily_limit)
      order by p.created_at`,
    [access.id],
  );

  const delivered = [];
  for (const item of handed) {
    try {
      delivered.push({
        id: item.id,
        provider: item.provider,
        key: decryptSecret(item.key_cipher),
        label: item.label,
        dailyLimit: item.daily_limit,
        models: item.models,
        expiresAt: item.expires_at,
        createdAt: item.created_at,
      });
    } catch {
      // A key that cannot be decrypted is not sent; the admin panel flags it as broken.
    }
  }

  const messages = await query(
    `select id, title, body, severity, created_at
       from messages
      where active and (target is null or target = $1)
      order by created_at desc
      limit 20`,
    [access.id],
  );

  const skills = await query(
    `select slug, title, description, body, version, created_at, updated_at
       from skills
      where active
      order by title
      limit 500`,
  );

  // The relay address can be rotated without reinstalling: every app learns the current
  // one on its next sync. Only a valid access key ever sees this.
  const relayRows = await query(
    `select key, value from config where key in ('proxy_base', 'proxy_secret')`,
  );
  const relay = Object.fromEntries(relayRows.map((row) => [row.key, row.value]));
  let proxy = null;
  try {
    if (relay.proxy_base && relay.proxy_secret) {
      proxy = { base: relay.proxy_base, secret: decryptSecret(relay.proxy_secret) };
    }
  } catch {
    proxy = null;
  }

  // The bot is where a client renews, so the app needs its address to show "Продлить".
  const botRow = await query(`select value from config where key = 'bot_username'`);
  const bot = String(botRow[0]?.value ?? process.env.TELEGRAM_BOT_USERNAME ?? "T0kenHub_bot").trim();
  const weekly = await getWeeklyAllowance(access.id);

  return Response.json({
    ok: true,
    label: access.label,
    plan: {
      expiresAt: access.valid_until,
      createdAt: access.created_at,
      enabled: access.enabled,
    },
    weekly,
    bot,
    states,
    handed: delivered,
    proxy,
    messages: messages.map((m) => ({
      id: m.id,
      title: m.title,
      body: m.body,
      severity: m.severity,
      createdAt: m.created_at,
    })),
    skills: skills.map((s) => ({
      slug: s.slug,
      title: s.title,
      description: s.description,
      body: s.body,
      version: s.version,
      createdAt: s.created_at,
      updatedAt: s.updated_at,
    })),
  });
}
