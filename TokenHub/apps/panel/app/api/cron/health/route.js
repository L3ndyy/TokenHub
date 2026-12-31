import { query } from "../../../../lib/db";
import { esc } from "../../../../lib/messages";
import { sameSecret } from "../../../../lib/secrets";
import { fetchWithTimeout } from "../../../../lib/http";

// Daily health digest for the administrator: nobody is online, keys are about to lapse,
// or a handed key is failing. Runs on Vercel's cron (see vercel.json) and messages the bot.
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const ADMIN = Number(process.env.TELEGRAM_ADMIN_ID ?? "0");

async function send(text) {
  if (!TOKEN || !ADMIN) {
    return false;
  }

  try {
    const response = await fetchWithTimeout(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: ADMIN,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ ok: false, error: "cron_not_configured" }, { status: 503 });
  }
  if (!sameSecret(request.headers.get("authorization"), `Bearer ${secret}`)) {
    return Response.json({ ok: false }, { status: 401 });
  }

  // Housekeeping: old rate-limit windows, used TOTP steps and other short-lived rows.
  await query(`delete from rate_limits where window_start < now() - interval '2 days'`);
  await query(`delete from admin_totp_used where used_at < now() - interval '1 day'`);
  await query(`delete from login_attempts where at < now() - interval '1 day'`);

  const offline = await query(
    `select label, app_version from access_keys
      where deleted_at is null and enabled
        and (last_seen_at is null or last_seen_at < now() - interval '1 day')
      order by last_seen_at nulls first`,
  );

  const soon = await query(
    `select label, expires_at from private.key_pool
      where expires_at is not null and expires_at > now() and expires_at < now() + interval '3 days'`,
  );

  const lapsing = await query(
    `select label, valid_until from access_keys
      where deleted_at is null and enabled and valid_until is not null
        and valid_until > now() and valid_until < now() + interval '7 days'
      order by valid_until`,
  );

  const failing = await query(
    `select p.label as pool_label, a.label as access_label, s.requests_today, s.failures_total
       from key_assignments s
       join private.key_pool p on p.id = s.pool_key_id
       join access_keys a on a.id = s.access_key_id
      where s.counter_date = current_date
        and s.requests_today >= 10
        and s.failures_total::float / greatest(s.requests_today, 1) > 0.3
      order by s.failures_total desc
      limit 10`,
  );

  const revenue7 = (
    await query(
      `select coalesce(sum(amount + kopecks / 100.0), 0)::float as total, count(*)::int as n
         from payments where status = 'paid' and paid_at > now() - interval '7 days'`,
    )
  )[0];
  const revenue30 = (
    await query(
      `select coalesce(sum(amount + kopecks / 100.0), 0)::float as total, count(*)::int as n
         from payments where status = 'paid' and paid_at > now() - interval '30 days'`,
    )
  )[0];
  const active = (
    await query(
      `select count(*)::int as n from access_keys
        where deleted_at is null and enabled and (valid_until is null or valid_until > now())`,
    )
  )[0].n;

  // Зависшие заказы (старше 3 дней) закрываем сами и возвращаем занятый промокод.
  const cancelled = await query(
    `update payments set status = 'cancelled'
      where status = 'pending' and created_at < now() - interval '3 days'
      returning promo_code`,
  );
  const promoUses = new Map();
  for (const row of cancelled) {
    if (row.promo_code) {
      promoUses.set(row.promo_code, (promoUses.get(row.promo_code) ?? 0) + 1);
    }
  }
  for (const [code, count] of promoUses) {
    await query(
      `update promo_codes set used = greatest(0, used - $2) where upper(code) = upper($1)`,
      [code, count],
    );
  }

  const staleOrders = await query(
    `select label, amount, kopecks from payments
      where status = 'pending' and created_at < now() - interval '1 day'
      order by created_at limit 10`,
  );

  const lines = [];
  lines.push(
    `<b>Выручка</b>: 7 дн. ${revenue7.total.toLocaleString("ru-RU")} ₽ (${revenue7.n}) · ` +
      `30 дн. ${revenue30.total.toLocaleString("ru-RU")} ₽ (${revenue30.n}) · активных ${active}`,
  );
  if (offline.length) {
    lines.push(`<b>Не выходили на связь сутки</b>: ${offline.length}`);
    for (const row of offline.slice(0, 10)) {
      lines.push(`· ${esc(row.label)} (${esc(row.app_version || "версия ?")})`);
    }
  }
  if (cancelled.length) {
    lines.push(`<b>Автоотменено зависших заказов</b>: ${cancelled.length}`);
  }
  if (staleOrders.length) {
    lines.push(`<b>Заказы ждут подтверждения сутки+</b>: ${staleOrders.length}`);
    for (const row of staleOrders.slice(0, 5)) {
      lines.push(`· ${esc(row.label)} — ${esc(row.amount)} ₽`);
    }
  }
  if (soon.length) {
    lines.push(`<b>Скоро истекают</b>: ${soon.length}`);
    for (const row of soon.slice(0, 10)) {
      lines.push(`· ${esc(row.label)} — ${new Date(row.expires_at).toLocaleDateString("ru-RU")}`);
    }
  }
  if (lapsing.length) {
    lines.push(`<b>Доступ скоро закончится</b>: ${lapsing.length}`);
    for (const row of lapsing.slice(0, 10)) {
      lines.push(`· ${esc(row.label)} — ${new Date(row.valid_until).toLocaleDateString("ru-RU")}`);
    }
  }
  if (failing.length) {
    lines.push(`<b>Много ошибок</b>: ${failing.length}`);
    for (const row of failing.slice(0, 10)) {
      lines.push(`· ${esc(row.pool_label)} → ${esc(row.access_label)}: ${row.failures_total} из ${row.requests_today}`);
    }
  }

  if (lines.length === 0) {
    return Response.json({ ok: true, sent: false, reason: "all good" });
  }

  const sent = await send("<b>Token Hub — сводка</b>\n" + lines.join("\n"));
  return Response.json({ ok: true, sent });
}