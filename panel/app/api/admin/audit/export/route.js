import { query } from "../../../../../lib/db";
import { isAdmin } from "../../../../../lib/auth";

// The audit trail as a spreadsheet: one row per action, with its timestamp.
export const dynamic = "force-dynamic";

const cell = (value) => {
  const text = String(value ?? "");
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export async function GET(request) {
  if (!(await isAdmin())) {
    return new Response("unauthorized", { status: 401 });
  }

  const url = new URL(request.url);
  const requested = Number.parseInt(url.searchParams.get("range") ?? "30", 10);
  const range = [7, 30, 90].includes(requested) ? requested : 30;
  const search = String(url.searchParams.get("q") ?? "").trim().slice(0, 80);

  const rows = await query(
    `select at, action, detail
       from audit
      where at >= now() - ($1 || ' days')::interval
        and ($2 = '' or action ilike '%' || $2 || '%' or detail ilike '%' || $2 || '%')
      order by at desc
      limit 5000`,
    [String(range), search],
  );

  const lines = ["Когда;Действие;Детали"];
  for (const row of rows) {
    lines.push(
      [
        row.at ? new Date(row.at).toISOString() : "",
        cell(row.action),
        cell(row.detail),
      ].join(";"),
    );
  }

  return new Response("\uFEFF" + lines.join("\r\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="tokenhub-audit-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}