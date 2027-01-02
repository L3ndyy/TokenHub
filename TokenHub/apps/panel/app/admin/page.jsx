import { decryptSecret } from "../../lib/secrets";
import { cookies } from "next/headers";
import { query } from "../../lib/db";
import { isAdmin } from "../../lib/auth";
import { getWeeklyAllowance } from "../../lib/allowance";
import { checkBot, login } from "./actions";
import AdminShell from "./components/AdminShell";
import KeyTable from "./components/KeyTable";
import ArchivedSection from "./components/ArchivedSection";
import ApiKeysSection from "./components/ApiKeysSection";
import PoolTable from "./components/PoolTable";
import AssignmentsTable from "./components/AssignmentsTable";
import MessagesSection from "./components/MessagesSection";
import SkillsSection from "./components/SkillsSection";
import AuditSection from "./components/AuditSection";
import CloudMark from "../components/CloudMark";
import { BarChart3, Download } from "lucide-react";

export const dynamic = "force-dynamic";
export const metadata = { title: "Панель — Token Hub" };

const ERRORS = {
  selection: "Ничего не выбрано.",
  account: "Не выбран аккаунт для сохранения.",
  pool: "Не удалось сохранить ключ хранилища: проверьте поля.",
  assign: "Выберите аккаунт и хотя бы один ключ из хранилища.",
  message: "Укажите заголовок сообщения.",
  skill: "Укажите адрес и название скилла.",
  resend: "Не удалось отправить ключ: у аккаунта нет сохранённого ключа или бот недоступен.",
};

const POOL_STATUSES = ["all", "active", "off", "soon"];

const pageUrl = (params, sortField, sortDir, pages, target) =>
  adminHref(
    params,
    {
      sort: sortField,
      dir: sortDir,
      page: Math.max(1, Math.min(pages, target)),
    },
    "#accounts",
  );

const sortUrl = (params, sortField, sortDir, field) =>
  adminHref(
    params,
    {
      sort: field,
      dir: sortField === field && sortDir === "asc" ? "desc" : "asc",
      page: undefined,
    },
    "#accounts",
  );

/** Runs async work with bounded concurrency, preserving the input order. */
async function mapLimited(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

const rub = (value) =>
  Number(value || 0).toLocaleString("ru-RU", { maximumFractionDigits: 0 }) + " ₽";

/** Builds an /admin URL carrying every current parameter except the listed overrides. */
function adminHref(params, overrides = {}, hash = "") {
  const search = new URLSearchParams();
  const merged = { ...params, ...overrides };
  for (const [key, value] of Object.entries(merged)) {
    if (
      value === undefined ||
      value === null ||
      value === "" ||
      ["error", "bot", "created", "resent"].includes(key)
    ) {
      continue;
    }
    search.set(key, String(value));
  }
  const queryString = search.toString();
  return `/admin${queryString ? `?${queryString}` : ""}${hash}`;
}

export default async function AdminPage({ searchParams }) {
  const params = await searchParams;
  const admin = await isAdmin();
  const totpEnabled = Boolean(process.env.ADMIN_TOTP_SECRET);

  if (!admin) {
    return (
      <main className="login">
        <div className="brand">
          <div className="mark">
            <CloudMark />
          </div>
          <div>
            <h1>Token Hub</h1>
            <p className="sub">Панель управления</p>
          </div>
        </div>
        <section>
          <form action={login}>
            <label className="field">
              Пароль администратора
              <input type="password" name="password" autoFocus required />
            </label>
            {totpEnabled && (
              <label className="field">
                Код подтверждения
                <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
              </label>
            )}
            <button className="primary" type="submit">
              Войти
            </button>
            {params?.error === "password" && (
              <p className="hint" style={{ color: "var(--danger)" }}>
                Пароль не подошёл.
              </p>
            )}
            {params?.error === "totp" && (
              <p className="hint" style={{ color: "var(--danger)" }}>
                Код подтверждения не подошёл.
              </p>
            )}
            {params?.error === "blocked" && (
              <p className="hint" style={{ color: "var(--danger)" }}>
                Слишком много неудачных попыток. Подождите 15 минут.
              </p>
            )}
          </form>
        </section>
      </main>
    );
  }

  const q = String(params?.q ?? "").trim().slice(0, 80);
  const like = q.length ? `%${q}%` : null;

  const sortField = ["created", "label", "status", "seen", "version"].includes(params?.sort)
    ? params.sort
    : "created";
  const sortDir =
    params?.dir === "asc" || params?.dir === "desc"
      ? params.dir
      : sortField === "created"
        ? "desc"
        : "asc";
  const page = Math.max(1, Number.parseInt(String(params?.page ?? "1"), 10) || 1);
  const pageSize = 40;
  const orderBy = {
    created: "a.created_at",
    label: "a.label",
    status: "a.enabled",
    seen: "a.last_seen_at",
    version: "a.app_version",
  }[sortField];

  const accountFilter = `a.deleted_at is null
             and ($1::text is null
             or a.label ilike $1
             or coalesce(a.hint, '') ilike $1
             or coalesce(a.app_version, '') ilike $1)`;

  const accountCount = (
    await query(`select count(*)::int as n from access_keys a where ${accountFilter}`, [like])
  )[0].n;
  const pages = Math.max(1, Math.ceil(accountCount / pageSize));
  const safePage = Math.min(page, pages);
  const accessKeysRaw = await query(
    `select a.id, a.label, a.enabled, a.app_version, a.last_seen_at, a.valid_until,
            a.hint, a.key_cipher, a.telegram_id,
           (select count(*) from api_keys k where k.access_key_id = a.id)::int as key_count,
           (select max(s.expires_at) from key_assignments s
             where s.access_key_id = a.id and s.expires_at is not null) as extra_until
      from access_keys a
     where ${accountFilter}
     order by ${orderBy} ${sortDir} nulls last, a.created_at desc
     limit $2 offset $3`,
    [like, pageSize, (safePage - 1) * pageSize],
  );
  // Remaining weekly allowance for the accounts visible on this page. Calls to upstream
  // are bounded in time and concurrency so a slow provider cannot hang the dashboard;
  // anything not answered in time falls back to "—" inside the card.
  const allowances = await Promise.race([
    mapLimited(accessKeysRaw, 4, (row) =>
      getWeeklyAllowance(row.id).catch(() => ({ available: false })),
    ),
    new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
  ]);
  const accessKeys = accessKeysRaw.map((row, index) => ({
    ...row,
    weekly: allowances?.[index] ?? { available: false },
  }));

  // Dropdowns need every account, not just the current page.
  const allAccounts = await query(
    `select id, label, enabled from access_keys where deleted_at is null order by label`,
  );
  const archived = await query(
    `select id, label, hint, deleted_at from access_keys
      where deleted_at is not null order by deleted_at desc limit 100`,
  );
  const auditRows = await query(`select id, action, detail, at from audit order by at desc limit 50`);

  const apiKeys = await query(
    `select k.id, k.label, k.fingerprint, k.provider, k.enabled, k.first_seen_at,
            a.label as access_label
       from api_keys k
       join access_keys a on a.id = k.access_key_id
      order by k.last_seen_at desc
      limit 500`,
  );

  // ---- key pool: filter + pagination
  const poolStatus = POOL_STATUSES.includes(params?.pool_status) ? params.pool_status : "all";
  const poolPage = Math.max(1, Number.parseInt(String(params?.pool_page ?? "1"), 10) || 1);
  const poolPageSize = 20;
  const poolFilter = `($1::text is null or p.label ilike $1 or coalesce(p.hint, '') ilike $1)
    and ($2 = 'all'
      or ($2 = 'active' and p.enabled and (p.expires_at is null or p.expires_at > now()))
      or ($2 = 'off' and not p.enabled)
      or ($2 = 'soon' and p.expires_at is not null and p.expires_at > now()
          and p.expires_at < now() + interval '3 days'))`;
  const poolCount = (
    await query(`select count(*)::int as n from private.key_pool p where ${poolFilter}`, [
      like,
      poolStatus,
    ])
  )[0].n;
  const poolPages = Math.max(1, Math.ceil(poolCount / poolPageSize));
  const safePoolPage = Math.min(poolPage, poolPages);
  const poolKeys = await query(
    `select p.id, p.label, p.provider, p.hint, p.enabled, p.daily_limit, p.models,
            p.expires_at, p.status,
           (select count(*) from key_assignments x where x.pool_key_id = p.id)::int as assigned_count
       from private.key_pool p
      where ${poolFilter}
      order by p.created_at desc
      limit $3 offset $4`,
    [like, poolStatus, poolPageSize, (safePoolPage - 1) * poolPageSize],
  );
  const poolChoices = await query(
    `select p.id, p.label, p.provider, p.hint, p.enabled, p.expires_at,
           (select count(*) from key_assignments x where x.pool_key_id = p.id)::int as assigned_count
       from private.key_pool p
      order by p.created_at desc
      limit 500`,
  );

  // ---- overview numbers and alerts
  const overview = (
    await query(
      `select
         (select count(*)::int from access_keys where deleted_at is null) as accounts,
         (select count(*)::int from access_keys where deleted_at is null and enabled) as accounts_on,
         (select count(*)::int from access_keys
           where deleted_at is null and last_seen_at > now() - interval '2 minutes') as online,
         (select count(*)::int from private.key_pool) as pool,
         (select count(*)::int from private.key_pool
           where expires_at is not null and expires_at > now()
             and expires_at < now() + interval '3 days') as soon,
         (select count(*)::int from access_keys
           where deleted_at is null and enabled
             and (valid_until is null or valid_until > now())) as active_keys,
         (select count(*)::int from access_keys
           where deleted_at is null and enabled and valid_until is not null
             and valid_until > now() and valid_until < now() + interval '3 days') as expiring,
         (select count(*)::int from payments where status = 'pending') as pending,
         (select count(*)::int from payments
           where status = 'paid' and delivered_at is null
             and paid_at > now() - interval '30 days') as undelivered,
         (select coalesce(sum(amount + kopecks / 100.0), 0)::float from payments
           where status = 'paid' and paid_at > now() - interval '7 days') as rev7,
         (select count(*)::int from payments
           where status = 'paid' and paid_at > now() - interval '7 days') as pay7,
         (select coalesce(sum(amount + kopecks / 100.0), 0)::float from payments
           where status = 'paid' and paid_at > now() - interval '30 days') as rev30,
         (select count(*)::int from payments
           where status = 'paid' and paid_at > now() - interval '30 days') as pay30`,
    )
  )[0];

  let cron = null;
  try {
    const cronRow = (
      await query(`select value from config where key = 'cron_daily'`)
    )[0];
    if (cronRow?.value) {
      cron = JSON.parse(cronRow.value);
    }
  } catch {
    cron = null;
  }

  const alerts = [];
  if (overview.pending > 0) {
    alerts.push({
      tone: "warn",
      title: `Заказов ждут оплаты: ${overview.pending}`,
      detail: "Проверьте «Оплаты» в боте администратора или сверьте статусы с Platega.",
    });
  }
  if (overview.undelivered > 0) {
    alerts.push({
      tone: "danger",
      title: `Ключи не доставлены: ${overview.undelivered}`,
      detail: "Оплаченные заказы без подтверждённой доставки — переотправьте ключ из карточки клиента.",
    });
  }
  if (overview.expiring > 0 || overview.soon > 0) {
    alerts.push({
      tone: "warn",
      title: `Истекают в ближайшие 3 дня: доступы ${overview.expiring} · пул ${overview.soon}`,
      detail: "Продлите клиентов заранее или добавьте свежие ключи в хранилище.",
    });
  }
  if (cron?.ok === false) {
    const details = (cron.failures || [])
      .map((step) => `${step.job}: ${step.error}`)
      .join(" · ");
    alerts.push({
      tone: "danger",
      title: "Ошибки ежедневного cron",
      detail: details || "Посмотрите последний запуск в журнале уведомлений.",
    });
  } else if (cron?.at) {
    const ageHours = (Date.now() - new Date(cron.at).getTime()) / 3600000;
    if (ageHours > 36) {
      alerts.push({
        tone: "warn",
        title: "Cron давно не запускался",
        detail: `Последний успешный запуск: ${new Date(cron.at).toLocaleString("ru-RU", {
          timeZone: "Europe/Moscow",
        })}.`,
      });
    }
  } else {
    alerts.push({
      tone: "warn",
      title: "Cron ещё не запускался",
      detail: "Ежедневные задачи (напоминания, сверка оплат, доставка) ещё не отчитывались.",
    });
  }

  // ---- assignments: filter + pagination
  const assignAccount =
    typeof params?.assign_account === "string" &&
    /^[0-9a-f-]{36}$/i.test(params.assign_account)
      ? params.assign_account
      : "";
  const assignQ = String(params?.assign_q ?? "").trim().slice(0, 80);
  const assignLike = assignQ ? `%${assignQ}%` : null;
  const assignPage = Math.max(1, Number.parseInt(String(params?.assign_page ?? "1"), 10) || 1);
  const assignPageSize = 25;
  const assignFilter = `($1::text is null or a.label ilike $1 or p.label ilike $1
      or coalesce(p.hint, '') ilike $1)
    and ($2::text is null or s.access_key_id::text = $2)`;
  const assignmentTotal = (
    await query(
      `select count(*)::int as n
         from key_assignments s
         join private.key_pool p on p.id = s.pool_key_id
         join access_keys a on a.id = s.access_key_id
        where ${assignFilter}`,
      [assignLike, assignAccount || null],
    )
  )[0].n;
  const assignmentCount = (
    await query(`select count(*)::int as n from key_assignments`)
  )[0].n;
  if (assignAccount && !allAccounts.some((row) => row.id === assignAccount)) {
    const filtered = (
      await query(`select id, label, enabled from access_keys where id = $1`, [assignAccount])
    )[0];
    if (filtered) allAccounts.push(filtered);
  }
  const assignPages = Math.max(1, Math.ceil(assignmentTotal / assignPageSize));
  const safeAssignPage = Math.min(assignPage, assignPages);
  const assignments = await query(
    `select s.id, p.label as pool_label, p.hint, p.provider, a.label as access_label,
            s.requests_today, s.failures_total, s.counter_date
       from key_assignments s
       join private.key_pool p on p.id = s.pool_key_id
       join access_keys a on a.id = s.access_key_id
      where ${assignFilter}
      order by a.label, p.created_at, s.id
      limit $3 offset $4`,
    [assignLike, assignAccount || null, assignPageSize, (safeAssignPage - 1) * assignPageSize],
  );

  const messages = await query(
    `select m.id, m.title, m.body, m.severity, m.active, m.created_at, m.target,
            a.label as target_label
       from messages m
       left join access_keys a on a.id = m.target
      order by m.created_at desc
      limit 100`,
  );
  const skills = await query(
    `select id, slug, title, description, version, active, updated_at from skills order by updated_at desc limit 200`,
  );

  const jar = await cookies();
  const newKey = params?.created ? jar.get("th_new_key")?.value : null;
  const botStatus = params?.bot ? jar.get("th_bot_status")?.value : null;

  const pUrl = (target) => pageUrl(params, sortField, sortDir, pages, target);
  const sUrl = (field) => sortUrl(params, sortField, sortDir, field);

  // Hidden parameters keep other filters intact when a filter form is submitted.
  const poolHidden = Object.fromEntries(
    Object.entries({
      sort: params?.sort,
      dir: params?.dir,
      page: safePage,
      assign_account: assignAccount,
      assign_q: assignQ,
      assign_page: params?.assign_page,
    }).filter(([, value]) => value !== undefined && value !== ""),
  );
  const assignHidden = Object.fromEntries(
    Object.entries({
      sort: params?.sort,
      dir: params?.dir,
      page: safePage,
      pool_status: poolStatus === "all" ? undefined : poolStatus,
      pool_page: params?.pool_page,
      q,
    }).filter(([, value]) => value !== undefined && value !== ""),
  );

  const poolPrevUrl =
    safePoolPage > 1
      ? adminHref(params, { pool_page: safePoolPage - 1 }, "#pool")
      : null;
  const poolNextUrl =
    safePoolPage < poolPages
      ? adminHref(params, { pool_page: safePoolPage + 1 }, "#pool")
      : null;
  const assignPrevUrl =
    safeAssignPage > 1
      ? adminHref(params, { assign_page: safeAssignPage - 1 }, "#assignments")
      : null;
  const assignNextUrl =
    safeAssignPage < assignPages
      ? adminHref(params, { assign_page: safeAssignPage + 1 }, "#assignments")
      : null;

  return (
    <AdminShell
      title="Обзор"
      subtitle="Доступы, ключи, оплаты и контент Token Hub"
      active="overview"
      counts={{
        accounts: overview.accounts,
        pool: overview.pool,
        assignments: assignmentCount,
        content: messages.length + skills.length,
        apiKeys: apiKeys.length,
        archive: archived.length,
      }}
      actions={
        <>
          <form action={checkBot}>
            <button className="ghost" type="submit">
              Проверить бота
            </button>
          </form>
          <a className="buttonlink" href="/api/admin/export">
            <Download size={14} aria-hidden="true" /> Экспорт CSV
          </a>
          <a className="buttonlink" href="/admin/analytics">
            <BarChart3 size={14} aria-hidden="true" /> Аналитика
          </a>
        </>
      }
    >
      {alerts.length > 0 && (
        <div className="alerts" role="status">
          {alerts.map((alert) => (
            <div key={alert.title} className={`alert-banner ${alert.tone}`}>
              <b>{alert.title}</b>
              <span>{alert.detail}</span>
            </div>
          ))}
        </div>
      )}

      <div className="stats">
        <div className="stat">
          <span className="stat-label">Выручка · 30 дн.</span>
          <b className="stat-value">{rub(overview.rev30)}</b>
          <span className="stat-hint">за 7 дн.: {rub(overview.rev7)}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Оплаты · 30 дн.</span>
          <b className="stat-value">{overview.pay30}</b>
          <span className="stat-hint">за 7 дн.: {overview.pay7}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Активные ключи</span>
          <b className="stat-value">
            {overview.active_keys}
            <small> из {overview.accounts}</small>
          </b>
          <span className="stat-hint">
            онлайн сейчас: {overview.online} · включено {overview.accounts_on}
          </span>
        </div>
        <div className={overview.undelivered > 0 ? "stat warn" : "stat"}>
          <span className="stat-label">Ошибки доставки</span>
          <b className="stat-value">{overview.undelivered}</b>
          <span className="stat-hint">ждут оплаты: {overview.pending}</span>
        </div>
      </div>

      <div className="toolbar">
        <form method="get" className="row" style={{ gap: 8, margin: 0 }}>
          <input
            name="q"
            className="search-input"
            defaultValue={q}
            placeholder="Поиск: имя, ключ, версия, метка хранилища"
          />
          <button className="ghost" type="submit">
            Найти
          </button>
          {q && (
            <a className="hint" href="/admin">
              сбросить
            </a>
          )}
        </form>
        <p className="hint">
          Аватар и описание бота ставятся вручную: @BotFather → /setuserpic →
          @T0kenHub_bot → <span className="mono">panel/public/tokenhub-avatar.png</span>.
        </p>
      </div>

      {botStatus && (
        <p className="hint" style={{ marginTop: -6 }}>
          Telegram: {botStatus}
        </p>
      )}

      {newKey && (
        <div className="notice">
          <strong>Ключ доступа создан — скопируйте его сейчас.</strong>
          <p className="hint" style={{ margin: "6px 0 8px" }}>
            Вставьте его в приложении на экране активации. Повторно ключ не показывается.
          </p>
          <div className="mono">{newKey}</div>
        </div>
      )}

      {params?.resent && (
        <p className="notice">
          {params.resent === "admin"
            ? "Telegram не привязан — ключ отправлен администратору в Telegram."
            : "Ключ отправлен клиенту в Telegram."}
        </p>
      )}

      {params?.error && !params?.created && (
        <p className="error-banner" role="alert">
          {ERRORS[params.error] ?? "Проверьте поля формы: чего-то не хватает."}
        </p>
      )}

      <KeyTable
        accessKeys={accessKeys}
        q={q}
        sortField={sortField}
        sortDir={sortDir}
        page={safePage}
        pages={pages}
        accountCount={accountCount}
        pageUrl={pUrl}
        sortUrl={sUrl}
        decryptSecret={decryptSecret}
      />

      <ArchivedSection archived={archived} />
      <ApiKeysSection apiKeys={apiKeys} />
      <PoolTable
        poolKeys={poolKeys}
        count={poolCount}
        page={safePoolPage}
        pages={poolPages}
        status={poolStatus}
        q={q}
        hidden={poolHidden}
        prevUrl={poolPrevUrl}
        nextUrl={poolNextUrl}
        resetUrl="/admin#pool"
      />
      <AssignmentsTable
        assignments={assignments}
        allAccounts={allAccounts}
        poolKeys={poolChoices}
        total={assignmentTotal}
        page={safeAssignPage}
        pages={assignPages}
        filterAccount={assignAccount}
        filterQ={assignQ}
        hidden={assignHidden}
        prevUrl={assignPrevUrl}
        nextUrl={assignNextUrl}
        resetUrl="/admin#assignments"
      />
      <MessagesSection messages={messages} allAccounts={allAccounts} />
      <SkillsSection skills={skills} />
      <AuditSection auditRows={auditRows} />
    </AdminShell>
  );
}
