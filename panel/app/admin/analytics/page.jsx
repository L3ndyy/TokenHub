import { redirect } from "next/navigation";
import { isAdmin } from "../../../lib/auth";
import { query } from "../../../lib/db";
import { logout } from "../actions";

// A read-only view over payments and assignments. Nothing here writes: it answers
// "how much comes in, who leaves and who spends the pool".
export const dynamic = "force-dynamic";

const RANGES = [7, 30, 90];

const money = (value) =>
  Number(value || 0).toLocaleString("ru-RU", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }) + " ₽";

const date = (value) =>
  value
    ? new Date(value).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" })
    : "—";

export default async function AnalyticsPage({ searchParams }) {
  if (!(await isAdmin())) {
    redirect("/admin");
  }

  const params = await searchParams;
  const requested = Number.parseInt(String(params?.range ?? "30"), 10);
  const range = RANGES.includes(requested) ? requested : 30;

  const priceRow = await query(`select key, value from config where key in ('price', 'days')`);
  const config = Object.fromEntries(priceRow.map((row) => [row.key, row.value]));
  const basePrice = Math.max(1, Number.parseInt(config.price || "690", 10));
  const baseDays = Math.max(1, Number.parseInt(config.days || "30", 10));

  const accounts = await query(
    `select a.id, a.label, a.enabled, a.valid_until, a.created_at, a.last_seen_at, a.telegram_id,
            p.amount as last_amount, p.days as last_days
       from access_keys a
       left join lateral (
         select amount, days
           from payments
          where status = 'paid' and (access_key_id = a.id or renew_access_key_id = a.id)
          order by paid_at desc nulls last
          limit 1
       ) p on true
      where a.deleted_at is null
      order by a.created_at desc`,
  );

  const now = Date.now();
  const active = accounts.filter(
    (row) => row.enabled && (!row.valid_until || new Date(row.valid_until).getTime() > now),
  );
  const mrr = active.reduce((sum, row) => {
    const amount = Number(row.last_amount || basePrice);
    const days = Math.max(1, Number(row.last_days || baseDays));
    return sum + (amount / days) * 30;
  }, 0);

  const churned = await query(
    `select a.id, a.label, a.valid_until
       from access_keys a
      where a.deleted_at is null
        and a.valid_until is not null
        and a.valid_until < now()
        and a.valid_until >= now() - ($1 || ' days')::interval
        and not exists (
          select 1 from payments p
           where p.status = 'paid'
             and (p.access_key_id = a.id or p.renew_access_key_id = a.id)
             and coalesce(p.paid_at, p.created_at) > a.valid_until
        )
      order by a.valid_until desc`,
    [String(range)],
  );

  const revenue = (
    await query(
      `select coalesce(sum(amount + kopecks / 100.0), 0)::float as total,
              count(*)::int as payments
         from payments
        where status = 'paid' and paid_at >= now() - ($1 || ' days')::interval`,
      [String(range)],
    )
  )[0];

  const lifetime = (
    await query(
      `select coalesce(sum(amount + kopecks / 100.0), 0)::float as total,
              count(*)::int as payments,
              coalesce(avg(days), 0)::float as avg_days
         from payments
        where status = 'paid'`,
    )
  )[0];

  const orders = (
    await query(
      `select count(*)::int as total,
              count(*) filter (where status = 'paid')::int as paid
         from payments
        where created_at >= now() - ($1 || ' days')::interval`,
      [String(range)],
    )
  )[0];

  const support = (
    await query(
      `select count(*) filter (where status = 'open')::int as open,
              count(*) filter (where answered_at is not null and answered_at > now() - interval '30 days')::int as answered,
              coalesce(avg(extract(epoch from (answered_at - created_at)) / 60), 0)::float as avg_min
         from support_tickets`,
    )
  )[0];

  const created = (
    await query(
      `select count(*)::int as n from access_keys
        where deleted_at is null and created_at >= now() - ($1 || ' days')::interval`,
      [String(range)],
    )
  )[0].n;

  const byDay = await query(
    `select to_char(date_trunc('day', paid_at), 'DD.MM') as label,
            coalesce(sum(amount + kopecks / 100.0), 0)::float as total
       from payments
      where status = 'paid' and paid_at >= now() - ($1 || ' days')::interval
      group by date_trunc('day', paid_at)
      order by date_trunc('day', paid_at)`,
    [String(range)],
  );

  const usage = await query(
    `select a.id, a.label, a.enabled, a.valid_until, a.last_seen_at, a.telegram_id,
            coalesce(sum(s.requests_total), 0)::int as requests,
            coalesce(sum(s.requests_today), 0)::int as today,
            coalesce(sum(s.failures_total), 0)::int as failures,
            count(s.id)::int as assignments
       from access_keys a
       left join key_assignments s on s.access_key_id = a.id
      where a.deleted_at is null
      group by a.id
      order by requests desc, a.label`,
  );

  const recent = await query(
    `select label, amount, kopecks, days, status, created_at, paid_at
       from payments
      order by created_at desc
      limit 20`,
  );

  const usageDaily = await query(
    `select ud.day, a.label, ud.requests
       from usage_daily ud
       join access_keys a on a.id = ud.access_key_id
      where ud.day >= current_date - 31
      order by ud.day`,
  );

  // Cumulative per account → day-over-day delta, summed across accounts = usage that day.
  const byAccountDay = new Map(); // "label|day" -> requests
  for (const row of usageDaily) {
    byAccountDay.set(`${row.label}|${new Date(row.day).toISOString().slice(0, 10)}`, row.requests);
  }
  const usageByDay = new Map();
  for (const row of usageDaily) {
    const day = new Date(row.day).toISOString().slice(0, 10);
    const prevDay = new Date(new Date(day + "T00:00:00Z").getTime() - 86400000).toISOString().slice(0, 10);
    const today = Number(byAccountDay.get(`${row.label}|${day}`) ?? 0);
    const yesterday = Number(byAccountDay.get(`${row.label}|${prevDay}`) ?? 0);
    const delta = Math.max(0, today - yesterday);
    usageByDay.set(day, (usageByDay.get(day) ?? 0) + delta);
  }
  const usageChart = [...usageByDay.entries()]
    .map(([day, total]) => ({
      label: day.slice(5).split("-").reverse().join("."),
      total,
    }))
    .filter((row) => row.total > 0)
    .slice(-30);
  const usageMax = Math.max(1, ...usageChart.map((row) => row.total));

  const paidTotal = revenue.payments > 0 ? revenue.payments : 0;
  const churnBase = active.length + churned.length;
  const churnRate = churnBase > 0 ? (churned.length / churnBase) * 100 : 0;
  const chartMax = Math.max(1, ...byDay.map((row) => row.total));

  return (
    <main className="shell">
      <div className="topbar">
        <div className="brand">
          <div className="mark">TH</div>
          <div>
            <h1>Аналитика</h1>
            <p className="sub">Деньги, подписки и расход ключей</p>
          </div>
        </div>
        <div className="row" style={{ margin: 0, gap: 8 }}>
          <a className="buttonlink" href="/admin">
            ← Панель
          </a>
          <a className="buttonlink" href={`/api/admin/analytics/export?range=${range}`}>
            Экспорт CSV
          </a>
          <form action={logout}>
            <button className="ghost" type="submit">
              Выйти
            </button>
          </form>
        </div>
      </div>

      <div className="row" style={{ gap: 8, margin: "0 0 18px" }}>
        <span className="hint" style={{ margin: 0 }}>
          Период:
        </span>
        {RANGES.map((value) => (
          <a
            key={value}
            className={value === range ? "pill ok" : "pill"}
            href={`/admin/analytics?range=${value}`}
            style={{ textDecoration: "none" }}
          >
            {value} дней
          </a>
        ))}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
          gap: 12,
          marginBottom: 18,
        }}
      >
        <Metric title="MRR" value={money(mrr)} hint="активные подписки в пересчёте на месяц" />
        <Metric
          title={`Выручка · ${range} дн.`}
          value={money(revenue.total)}
          hint={`${revenue.payments} оплат`}
        />
        <Metric title="Активные" value={String(active.length)} hint={`из ${accounts.length} аккаунтов`} />
        <Metric
          title="Отток"
          value={`${churnRate.toFixed(1)}%`}
          hint={`${churned.length} истекли без продления`}
          warn={churnRate > 20}
        />
        <Metric title={`Новые · ${range} дн.`} value={String(created)} hint="созданные аккаунты" />
        <Metric
          title="Средний чек"
          value={paidTotal ? money(revenue.total / paidTotal) : "—"}
          hint={paidTotal ? `${paidTotal} оплат` : "оплат не было"}
        />
        <Metric
          title="Выручка всего"
          value={money(lifetime.total)}
          hint={`${lifetime.payments} оплат за всё время`}
        />
        <Metric
          title="ARPU"
          value={active.length ? money(lifetime.total / active.length) : "—"}
          hint="выручка на активный аккаунт"
        />
        <Metric
          title={`Конверсия · ${range} дн.`}
          value={orders.total ? `${Math.round((orders.paid / orders.total) * 100)}%` : "—"}
          hint={orders.total ? `${orders.paid} из ${orders.total} заказов` : "заказов не было"}
        />
        <Metric
          title="Средний срок"
          value={lifetime.avg_days ? `${Math.round(lifetime.avg_days)} дн.` : "—"}
          hint="средний оплаченный период"
        />
        <Metric title="Поддержка: открыто" value={String(support.open)} hint="ждут ответа сейчас" />
        <Metric
          title="Ответов · 30 дн."
          value={String(support.answered)}
          hint="через бота поддержки"
        />
        <Metric
          title="Средний ответ"
          value={support.avg_min ? `${Math.round(support.avg_min)} мин` : "—"}
          hint="вопрос → первый ответ"
        />
      </div>

      <section>
        <h2>Оплаты по дням</h2>
        {byDay.length === 0 ? (
          <p className="hint">За этот период оплат не было.</p>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {byDay.map((row) => (
              <div
                key={row.label}
                style={{
                  display: "grid",
                  gridTemplateColumns: "56px 1fr 110px",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <span className="mono">{row.label}</span>
                <div
                  style={{
                    height: 10,
                    borderRadius: 999,
                    background: "var(--accent-soft)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      height: "100%",
                      width: `${Math.max(3, (row.total / chartMax) * 100)}%`,
                      borderRadius: 999,
                      background: "var(--accent)",
                    }}
                  />
                </div>
                <span className="mono" style={{ textAlign: "right" }}>
                  {money(row.total)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2>Расход по аккаунтам</h2>
        <p className="hint" style={{ marginTop: -6 }}>
          Запросы через пул за всё время. Счётчик обновляется при синхронизации приложения.
        </p>
        <table>
          <thead>
            <tr>
              <th>Аккаунт</th>
              <th>Доступ</th>
              <th>Запросов</th>
              <th>Сегодня</th>
              <th>Ошибок</th>
              <th>Ключей</th>
              <th>Telegram</th>
              <th>Последний запуск</th>
            </tr>
          </thead>
          <tbody>
            {usage.map((row) => (
              <tr key={row.id}>
                <td>{row.label}</td>
                <td>
                  {row.valid_until ? date(row.valid_until) : "бессрочно"}
                  {row.valid_until && new Date(row.valid_until).getTime() < now && (
                    <span className="pill off" style={{ marginLeft: 6 }}>
                      истёк
                    </span>
                  )}
                </td>
                <td className="mono">{row.requests.toLocaleString("ru-RU")}</td>
                <td className="mono">{row.today.toLocaleString("ru-RU")}</td>
                <td className="mono">{row.failures.toLocaleString("ru-RU")}</td>
                <td>{row.assignments}</td>
                <td>{row.telegram_id ? "привязан" : "—"}</td>
                <td>{date(row.last_seen_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Расход пула по дням</h2>
        <p className="hint" style={{ marginTop: -6 }}>
          Прирост суммарного счётчика запросов по дням. Заполняется ежедневным снимком (cron).
        </p>
        {usageChart.length === 0 ? (
          <p className="hint">Снимки пока не собирались — появятся после первого cron.</p>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {usageChart.map((row) => (
              <div
                key={row.label}
                style={{ display: "grid", gridTemplateColumns: "56px 1fr 110px", alignItems: "center", gap: 10 }}
              >
                <span className="mono">{row.label}</span>
                <div style={{ height: 10, borderRadius: 999, background: "var(--accent-soft)", overflow: "hidden" }}>
                  <div
                    style={{
                      height: "100%",
                      width: `${Math.max(3, (row.total / usageMax) * 100)}%`,
                      borderRadius: 999,
                      background: "var(--accent)",
                    }}
                  />
                </div>
                <span className="mono" style={{ textAlign: "right" }}>
                  {row.total.toLocaleString("ru-RU")}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2>Последние заказы</h2>
        <table>
          <thead>
            <tr>
              <th>Клиент</th>
              <th>Сумма</th>
              <th>Дней</th>
              <th>Статус</th>
              <th>Создан</th>
              <th>Оплачен</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((row, index) => (
              <tr key={`${row.label}-${index}`}>
                <td>{row.label}</td>
                <td className="mono">
                  {row.amount}
                  {row.kopecks ? `,${String(row.kopecks).padStart(2, "0")}` : ""} ₽
                </td>
                <td>{row.days}</td>
                <td>
                  {row.status === "paid" ? (
                    <span className="pill ok">оплачен</span>
                  ) : row.status === "pending" ? (
                    <span className="pill warn">ожидает</span>
                  ) : (
                    <span className="pill off">отменён</span>
                  )}
                </td>
                <td>{date(row.created_at)}</td>
                <td>{date(row.paid_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="hint">
        MRR считается по последней оплате каждого активного аккаунта, приведённой к 30 дням.
        Отток — аккаунты, у которых срок истёк за выбранный период и после этого не было оплаты.
      </p>
    </main>
  );
}

function Metric({ title, value, hint, warn = false }) {
  return (
    <div
      style={{
        background: "var(--card)",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius)",
        padding: 14,
      }}
    >
      <div className="hint" style={{ margin: 0 }}>
        {title}
      </div>
      <div
        style={{
          fontSize: 22,
          fontWeight: 650,
          margin: "4px 0 2px",
          color: warn ? "var(--warn)" : "var(--text)",
        }}
      >
        {value}
      </div>
      <div className="hint" style={{ margin: 0 }}>
        {hint}
      </div>
    </div>
  );
}
