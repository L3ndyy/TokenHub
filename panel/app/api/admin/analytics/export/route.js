import { query } from "../../../../../lib/db";
import { isAdmin } from "../../../../../lib/auth";

// Usage and revenue per account as a spreadsheet, for a month-end review.
export const dynamic = "force-dynamic";

const cell = (value) => {
  const text = String(value ?? "");
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export async function GET() {
  if (!(await isAdmin())) {
    return new Response("unauthorized", { status: 401 });
  }

  const rows = await query(
    `select a.label, a.enabled, a.valid_until, a.last_seen_at, a.telegram_id,
            coalesce(sum(s.requests_total), 0)::int as requests,
            coalesce(sum(s.requests_today), 0)::int as today,
            coalesce(sum(s.failures_total), 0)::int as failures,
            count(s.id)::int as assignments,
            (select coalesce(sum(p.amount + p.kopecks / 100.0), 0)
               from payments p
              where p.status = 'paid'
                and (p.access_key_id = a.id or p.renew_access_key_id = a.id)) as paid
       from access_keys a
       left join key_assignments s on s.access_key_id = a.id
      where a.deleted_at is null
      group by a.id
      order by requests desc, a.label`,
  );

  const lines = [
    "Аккаунт;Статус;Действует до;Запросов всего;Запросов сегодня;Ошибок;Ключей;Оплачено;Telegram;Последний запуск",
  ];

  for (const row of rows) {
    lines.push(
      [
        cell(row.label),
        row.enabled ? "включён" : "выключен",
        row.valid_until ? new Date(row.valid_until).toISOString() : "",
        row.requests,
        row.today,
        row.failures,
        row.assignments,
        Number(row.paid || 0).toFixed(2),
        row.telegram_id ? String(row.telegram_id) : "",
        row.last_seen_at ? new Date(row.last_seen_at).toISOString() : "",
      ].join(";"),
    );
  }

  return new Response("\uFEFF" + lines.join("\r\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="tokenhub-analytics-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
