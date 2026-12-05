import { query } from "../../../../lib/db";

// Client reminders: three days before the term ends and on the day it ends. Each stage is
// sent once per period (access_keys.reminder_stage), and a renewal resets the counter, so
// the same client is not messaged every morning.
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";

async function send(chatId, text, rows) {
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
    }),
  });
  return response.ok;
}

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ ok: false }, { status: 401 });
  }

  if (!TOKEN) {
    return Response.json({ ok: false, error: "bot_not_configured" }, { status: 503 });
  }

  // Daily usage snapshot for the charts: what each access key served, stored as a
  // cumulative counter; the analytics page computes day-over-day deltas from it.
  await query(
    `insert into usage_daily (day, access_key_id, requests, failures)
     select current_date, access_key_id, requests_total, failures_total
       from key_assignments
     on conflict (day, access_key_id) do update
        set requests = excluded.requests, failures = excluded.failures`,
  );

  // Days are counted on the calendar, not in hours: "ends today" must include a term that
  // runs out at 23:00.
  const rows = await query(
    `select id, label, telegram_id, valid_until, reminder_stage,
            ceil(extract(epoch from (valid_until - now())) / 86400)::int as days_left
       from access_keys
      where deleted_at is null and enabled and telegram_id is not null
        and valid_until is not null and valid_until < now() + interval '4 days'
      order by valid_until`,
  );

  let sent = 0;
  for (const row of rows) {
    const days = row.days_left;

    if (days <= 0 && row.reminder_stage < 2) {
      const text =
        `<b>Доступ закончился</b>\n` +
        `«${row.label}» больше не работает. Продлите его, чтобы OpenCode снова отвечал.`;
      if (await send(row.telegram_id, text, [[{ text: "Продлить", callback_data: "c:buy:30" }]])) {
        await query(`update access_keys set reminder_stage = 2 where id = $1`, [row.id]);
        sent += 1;
      }
      continue;
    }

    if (days > 0 && days <= 3 && row.reminder_stage < 1) {
      const until = new Date(row.valid_until).toLocaleDateString("ru-RU");
      const text =
        `<b>Доступ скоро закончится</b>\n` +
        `«${row.label}» действует до <b>${until}</b> — осталось ${days} дн.`;
      if (await send(row.telegram_id, text, [[{ text: "Продлить", callback_data: "c:buy:30" }]])) {
        await query(`update access_keys set reminder_stage = 1 where id = $1`, [row.id]);
        sent += 1;
      }
    }
  }

  return Response.json({ ok: true, checked: rows.length, sent });
}