import { redirect } from "next/navigation";
import { isAdmin } from "../../../lib/auth";
import { query } from "../../../lib/db";
import { logout } from "../actions";
import CloudMark from "../../components/CloudMark";

// Every administrative action, newest first. Read-only: it is the "who changed what"
// trail for accounts, keys, payments and settings.
export const dynamic = "force-dynamic";
export const metadata = { title: "Журнал — Token Hub" };

const RANGES = [7, 30, 90];

const stamp = (value) =>
  value
    ? new Date(value).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

export default async function AuditPage({ searchParams }) {
  if (!(await isAdmin())) {
    redirect("/admin");
  }

  const params = await searchParams;
  const requested = Number.parseInt(String(params?.range ?? "30"), 10);
  const range = RANGES.includes(requested) ? requested : 30;
  const search = String(params?.q ?? "").trim().slice(0, 80);

  const rows = await query(
    `select id, at, action, detail
       from audit
      where at >= now() - ($1 || ' days')::interval
        and ($2 = '' or action ilike '%' || $2 || '%' or detail ilike '%' || $2 || '%')
      order by at desc
      limit 500`,
    [String(range), search],
  );

  const actions = await query(
    `select action, count(*)::int as n
       from audit
      where at >= now() - ($1 || ' days')::interval
      group by action
      order by n desc
      limit 12`,
    [String(range)],
  );

  return (
    <main className="shell">
      <div className="topbar">
        <div className="brand">
          <div className="mark">
            <CloudMark />
          </div>
          <div>
            <h1>Журнал действий</h1>
            <p className="sub">Кто и что менял в панели</p>
          </div>
        </div>
        <div className="row" style={{ margin: 0, gap: 8 }}>
          <a className="buttonlink" href="/admin">
            ← Панель
          </a>
          <a
            className="buttonlink"
            href={`/api/admin/audit/export?range=${range}&q=${encodeURIComponent(search)}`}
          >
            Экспорт CSV
          </a>
          <form action={logout}>
            <button className="ghost" type="submit">
              Выйти
            </button>
          </form>
        </div>
      </div>

      <div className="row" style={{ gap: 8, margin: "0 0 14px", alignItems: "center" }}>
        <span className="hint" style={{ margin: 0 }}>
          Период:
        </span>
        {RANGES.map((value) => (
          <a
            key={value}
            className={value === range ? "pill ok" : "pill"}
            href={`/admin/audit?range=${value}${search ? `&q=${encodeURIComponent(search)}` : ""}`}
            style={{ textDecoration: "none" }}
          >
            {value} дней
          </a>
        ))}
        <form className="row" style={{ margin: 0, gap: 8 }} action="/admin/audit">
          <input type="hidden" name="range" value={range} />
          <input
            name="q"
            defaultValue={search}
            placeholder="Поиск по действию или деталям"
            style={{ minWidth: 260 }}
          />
          <button className="ghost" type="submit">
            Найти
          </button>
        </form>
      </div>

      {actions.length > 0 && (
        <div className="row" style={{ gap: 8, margin: "0 0 18px", flexWrap: "wrap" }}>
          {actions.map((row) => (
            <a
              key={row.action}
              className="pill"
              href={`/admin/audit?range=${range}&q=${encodeURIComponent(row.action)}`}
              style={{ textDecoration: "none" }}
            >
              {row.action} · {row.n}
            </a>
          ))}
        </div>
      )}

      <section>
        <h2>События</h2>
        {rows.length === 0 ? (
          <p className="hint">
            За этот период записей нет. Журнал наполняется, когда вы меняете аккаунты, ключи,
            оплаты или настройки.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th style={{ width: 150 }}>Когда</th>
                <th style={{ width: 220 }}>Действие</th>
                <th>Детали</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="mono">{stamp(row.at)}</td>
                  <td>{row.action}</td>
                  <td className="mono" style={{ whiteSpace: "pre-wrap" }}>
                    {row.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}