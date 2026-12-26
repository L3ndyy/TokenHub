import { decryptSecret } from "../../lib/secrets";
import { cookies } from "next/headers";
import ThemeToggle from "./theme-toggle";
import { query } from "../../lib/db";
import { isAdmin } from "../../lib/auth";
import { checkBot, login, logout } from "./actions";
import KeyTable from "./components/KeyTable";
import ArchivedSection from "./components/ArchivedSection";
import ApiKeysSection from "./components/ApiKeysSection";
import PoolTable from "./components/PoolTable";
import AssignmentsTable from "./components/AssignmentsTable";
import MessagesSection from "./components/MessagesSection";
import SkillsSection from "./components/SkillsSection";
import AuditSection from "./components/AuditSection";
import CloudMark from "../components/CloudMark";
import {
  Archive,
  BarChart3,
  Brain,
  Database,
  Download,
  KeyRound,
  LogOut,
  MessageSquare,
  ScrollText,
  Share2,
  ShieldCheck,
} from "lucide-react";

export const dynamic = "force-dynamic";
export const metadata = { title: "Панель — Token Hub" };

const ERRORS = {
  selection: "Ничего не выбрано.",
  account: "Не выбран аккаунт для сохранения.",
  pool: "Не удалось сохранить ключ хранилища: проверьте поля.",
  assign: "Выберите аккаунт и хотя бы один ключ из хранилища.",
  message: "Укажите заголовок сообщения.",
  skill: "Укажите адрес и название скилла.",
};

const pageUrl = (q, sortField, sortDir, pages, target) => {
  const search = new URLSearchParams();
  if (q) search.set("q", q);
  search.set("sort", sortField);
  search.set("dir", sortDir);
  return `/admin?${search.toString()}&page=${Math.max(1, Math.min(pages, target))}`;
};

const sortUrl = (q, sortField, sortDir, field) => {
  const search = new URLSearchParams();
  if (q) search.set("q", q);
  search.set("sort", field);
  search.set("dir", sortField === field && sortDir === "asc" ? "desc" : "asc");
  return `/admin?${search.toString()}`;
};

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

  const accessKeys = await query(
    `select a.id, a.label, a.enabled, a.app_version, a.last_seen_at, a.valid_until,
            a.hint, a.key_cipher,
           (select count(*) from api_keys k where k.access_key_id = a.id)::int as key_count
      from access_keys a
     where ${accountFilter}
     order by ${orderBy} ${sortDir} nulls last, a.created_at desc
     limit $2 offset $3`,
    [like, pageSize, (page - 1) * pageSize],
  );
  const accountCount = (
    await query(`select count(*)::int as n from access_keys a where ${accountFilter}`, [like])
  )[0].n;
  const pages = Math.max(1, Math.ceil(accountCount / pageSize));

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
  const poolKeys = await query(
    `select p.id, p.label, p.provider, p.hint, p.enabled, p.daily_limit, p.models,
            p.expires_at, p.status,
           (select count(*) from key_assignments x where x.pool_key_id = p.id)::int as assigned_count
       from private.key_pool p
      where ($1::text is null or p.label ilike $1 or coalesce(p.hint, '') ilike $1)
      order by p.created_at desc
      limit 500`,
    [like],
  );
  const summary = (
    await query(
      `select
         (select count(*)::int from access_keys where deleted_at is null) as accounts,
         (select count(*)::int from access_keys where deleted_at is null and enabled) as accounts_on,
         (select count(*)::int from access_keys
           where deleted_at is null and last_seen_at > now() - interval '2 minutes') as online,
         (select count(*)::int from private.key_pool) as pool,
         (select count(*)::int from private.key_pool
           where expires_at is not null and expires_at > now() and expires_at < now() + interval '3 days') as soon`,
    )
  )[0];
  const assignments = await query(
    `select s.id, p.label as pool_label, p.hint, p.provider, a.label as access_label,
            s.requests_today, s.failures_total, s.counter_date
       from key_assignments s
       join private.key_pool p on p.id = s.pool_key_id
       join access_keys a on a.id = s.access_key_id
      order by a.label, p.created_at`,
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
  const theme = jar.get("th_theme")?.value === "light" ? "light" : "dark";
  const newKey = params?.created ? jar.get("th_new_key")?.value : null;
  const botStatus = params?.bot ? jar.get("th_bot_status")?.value : null;

  const pUrl = (target) => pageUrl(q, sortField, sortDir, pages, target);
  const sUrl = (field) => sortUrl(q, sortField, sortDir, field);

  return (
    <div className="app">
      <aside className="side">
        <a className="side-brand" href="/admin">
          <span className="mark">
            <CloudMark />
          </span>
          <span>
            <span className="side-name" style={{ display: "block" }}>
              Token Hub
            </span>
            <span className="side-sub" style={{ display: "block" }}>
              Панель управления
            </span>
          </span>
        </a>
        <nav className="side-nav" aria-label="Разделы">
          <span className="side-label">Работа</span>
          <a href="#accounts">
            <KeyRound size={15} aria-hidden="true" /> Ключи доступа
            <span className="count">{summary.accounts}</span>
          </a>
          <a href="#pool">
            <Database size={15} aria-hidden="true" /> Хранилище
            <span className="count">{summary.pool}</span>
          </a>
          <a href="#assignments">
            <Share2 size={15} aria-hidden="true" /> Выдача
            <span className="count">{assignments.length}</span>
          </a>
          <span className="side-label">Контент</span>
          <a href="#messages">
            <MessageSquare size={15} aria-hidden="true" /> Сообщения
            <span className="count">{messages.length}</span>
          </a>
          <a href="#skills">
            <Brain size={15} aria-hidden="true" /> Скиллы
            <span className="count">{skills.length}</span>
          </a>
          <span className="side-label">Система</span>
          <a href="#api-keys">
            <ShieldCheck size={15} aria-hidden="true" /> API-ключи
            <span className="count">{apiKeys.length}</span>
          </a>
          {archived.length > 0 && (
            <a href="#archive">
              <Archive size={15} aria-hidden="true" /> Архив
              <span className="count">{archived.length}</span>
            </a>
          )}
          <a href="/admin/analytics">
            <BarChart3 size={15} aria-hidden="true" /> Аналитика
          </a>
          <a href="/admin/audit">
            <ScrollText size={15} aria-hidden="true" /> Журнал
          </a>
        </nav>
        <div className="side-foot">
          <ThemeToggle theme={theme} />
          <form action={logout}>
            <button type="submit">
              <LogOut size={15} aria-hidden="true" />
              <span className="theme-label">Выйти</span>
            </button>
          </form>
        </div>
      </aside>

      <div className="app-main">
        <header className="app-top">
          <div>
            <h1>Панель управления</h1>
            <p className="sub">Доступы, ключи, сообщения и скиллы Token Hub</p>
          </div>
          <div className="row" style={{ gap: 8, margin: 0 }}>
            <form action={checkBot}>
              <button className="ghost" type="submit">
                Проверить бота
              </button>
            </form>
            <a className="buttonlink" href="/api/admin/export">
              <Download size={14} aria-hidden="true" /> Экспорт CSV
            </a>
          </div>
        </header>

        <main className="app-content">
          <div className="stats">
            <div className="stat">
              <span className="stat-label">Онлайн сейчас</span>
              <b className={summary.online > 0 ? "stat-value ok" : "stat-value"}>
                {summary.online}
                <small> из {summary.accounts}</small>
              </b>
              <span className="stat-hint">устройства с активным прокси</span>
            </div>
            <div className="stat">
              <span className="stat-label">Аккаунты</span>
              <b className="stat-value">
                {summary.accounts_on}
                <small> из {summary.accounts}</small>
              </b>
              <span className="stat-hint">включено</span>
            </div>
            <div className="stat">
              <span className="stat-label">В хранилище</span>
              <b className="stat-value">{summary.pool}</b>
              <span className="stat-hint">ключи Token Hub</span>
            </div>
            <div className={summary.soon > 0 ? "stat warn" : "stat"}>
              <span className="stat-label">Истекает</span>
              <b className="stat-value">{summary.soon}</b>
              <span className="stat-hint">в ближайшие 3 дня</span>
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
            page={page}
            pages={pages}
            accountCount={accountCount}
            pageUrl={pUrl}
            sortUrl={sUrl}
            decryptSecret={decryptSecret}
          />

          <ArchivedSection archived={archived} />
          <ApiKeysSection apiKeys={apiKeys} />
          <PoolTable poolKeys={poolKeys} />
          <AssignmentsTable
            assignments={assignments}
            allAccounts={allAccounts}
            poolKeys={poolKeys}
          />
          <MessagesSection messages={messages} allAccounts={allAccounts} />
          <SkillsSection skills={skills} />
          <AuditSection auditRows={auditRows} />
        </main>
      </div>
    </div>
  );
}
