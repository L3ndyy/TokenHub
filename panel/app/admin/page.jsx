import { decryptSecret } from "../../lib/secrets";
import { Fragment } from "react";
import { cookies } from "next/headers";
import ThemeToggle from "./theme-toggle";
import { query } from "../../lib/db";
import { isAdmin } from "../../lib/auth";
import {
  assignKey,
  bulkAccounts,
  checkBot,
  clearAccessKeyExpiry,
  createAccessKey,
  createPoolKey,
  deleteAccessKey,
  deleteApiKey,
  deleteMessage,
  deletePoolKey,
  deleteSkill,
  extendAccessKey,
  login,
  logout,
  restoreAccessKey,
  rotateAccessKey,
  saveAccessKey,
  saveMessage,
  savePoolKey,
  saveSkill,
  toggleAccessKey,
  toggleApiKey,
  toggleMessage,
  togglePoolKey,
  toggleSkill,
  unassignKey,
} from "./actions";

export const dynamic = "force-dynamic";

const when = (value) =>
  value
    ? new Date(value).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const maskHint = (hint) => (hint ? `••••${hint}` : "••••");

const quotaText = (row) => {
  const parts = [];
  if (row.models) parts.push(`модели: ${row.models}`);
  if (row.daily_limit > 0) parts.push(`${row.daily_limit}/день`);
  if (row.expires_at) parts.push(`до ${new Date(row.expires_at).toLocaleDateString("ru-RU")}`);
  return parts.length ? parts.join(" · ") : "без ограничений";
};

/** A key about to lapse is worth a nudge; an expired one is simply off. */
const expiresBadge = (value) => {
  if (!value) {
    return null;
  }

  const days = Math.ceil((new Date(value).getTime() - Date.now()) / 86400000);
  if (days < 0) {
    return { text: "истёк", cls: "pill off" };
  }
  if (days <= 3) {
    return { text: `истекает: ${days} дн.`, cls: "pill warn" };
  }
  return null;
};

const dayValue = (value) => (value ? new Date(value).toISOString().slice(0, 10) : "");

/** The access key is stored encrypted; the admin may read it and nothing else can. */
const keyText = (row) => {
  try {
    return row.key_cipher ? decryptSecret(row.key_cipher) : `…${row.hint}`;
  } catch {
    return `…${row.hint}`;
  }
};

export default async function AdminPage({ searchParams }) {
  const params = await searchParams;
  const admin = await isAdmin();
  const totpEnabled = Boolean(process.env.ADMIN_TOTP_SECRET);

  if (!admin) {
    return (
      <main className="shell login">
        <div className="brand" style={{ marginBottom: 20 }}>
          <div className="mark">TH</div>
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
  const editId = String(params?.edit ?? "").trim();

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
    `select a.*, (select count(*) from api_keys k where k.access_key_id = a.id)::int as key_count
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
  const auditRows = await query(`select * from audit order by at desc limit 50`);

  const pageUrl = (target) => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    search.set("sort", sortField);
    search.set("dir", sortDir);
    search.set("page", String(Math.max(1, Math.min(pages, target))));
    return `/admin?${search.toString()}`;
  };

  const sortUrl = (field) => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    search.set("sort", field);
    search.set("dir", sortField === field && sortDir === "asc" ? "desc" : "asc");
    return `/admin?${search.toString()}`;
  };
  const apiKeys = await query(
    `select k.*, a.label as access_label
       from api_keys k
       join access_keys a on a.id = k.access_key_id
      order by k.last_seen_at desc
      limit 500`,
  );
  const poolKeys = await query(
    `select p.*, (select count(*) from key_assignments x where x.pool_key_id = p.id)::int as assigned_count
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
    `select s.id, p.label as pool_label, p.provider, p.hint, a.label as access_label,
            s.requests_today, s.failures_total, s.counter_date
       from key_assignments s
       join private.key_pool p on p.id = s.pool_key_id
       join access_keys a on a.id = s.access_key_id
      order by a.label, p.created_at`,
  );
  const messages = await query(
    `select m.*, a.label as target_label
       from messages m
       left join access_keys a on a.id = m.target
      order by m.created_at desc
      limit 100`,
  );
  const skills = await query(
    `select * from skills order by updated_at desc limit 200`,
  );

  const jar = await cookies();
  const theme = jar.get("th_theme")?.value === "light" ? "light" : "dark";
  const newKey = params?.created ? jar.get("th_new_key")?.value : null;
  const botStatus = params?.bot ? jar.get("th_bot_status")?.value : null;

  return (
    <main className="shell">
      <div className="topbar">
        <div className="brand">
          <div className="mark">TH</div>
          <div>
            <h1>Token Hub</h1>
            <p className="sub">Управление доступом, ключами, сообщениями и скиллами</p>
          </div>
        </div>
        <div className="row" style={{ margin: 0, gap: 8 }}>
          <a className="buttonlink" href="/admin/analytics">
            Аналитика
          </a>
          <a className="buttonlink" href="/admin/audit">
            Журнал
          </a>
          <ThemeToggle theme={theme} />
          <form action={logout}>
            <button className="ghost" type="submit">
              Выйти
            </button>
          </form>
        </div>
      </div>

      <div className="stat-row">
        <span className="pill ok">онлайн {summary.online}</span>
        <span className="pill">
          аккаунты {summary.accounts_on}/{summary.accounts}
        </span>
        <span className="pill">в хранилище {summary.pool}</span>
        {summary.soon > 0 && <span className="pill warn">истекает: {summary.soon}</span>}
      </div>

      <div className="toolbar">
        <form method="get" className="row" style={{ gap: 8, margin: 0, flex: "1 1 320px" }}>
          <input
            name="q"
            defaultValue={q}
            placeholder="Поиск: имя, ключ, версия, метка хранилища"
            style={{ flex: "1 1 260px" }}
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
        <div className="row" style={{ gap: 8, margin: 0 }}>
          <a className="buttonlink" href="/api/admin/export">
            Экспорт CSV
          </a>
          <form action={checkBot}>
            <button className="ghost" type="submit">
              Проверить бота
            </button>
          </form>
        </div>
        <p className="hint" style={{ marginTop: 8, marginBottom: 0 }}>
          Аватар и описание бота ставятся вручную: @BotFather → /setuserpic →
          @T0kenHub_bot → <span className="mono">panel/public/tokenhub-avatar.png</span>.
        </p>
      </div>

      {botStatus && (
        <p className="hint" style={{ marginTop: -6 }}>
          Telegram: {botStatus}
        </p>
      )}

      {params?.error === "selection" && (
        <p className="hint" style={{ color: "var(--danger)" }}>
          Ничего не выбрано.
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
        <p className="hint" style={{ color: "var(--danger)" }}>
          Проверьте поля формы: чего-то не хватает.
        </p>
      )}

      <section>
        <h2>Ключи доступа</h2>
        <p className="hint" style={{ marginTop: -6 }}>
          Без активного ключа приложение не работает. Ключ хранится здесь, чтобы его можно было
          посмотреть и скопировать в любой момент; в приложении он лежит зашифрованным.
        </p>
        <form id="bulk" action={bulkAccounts} />
        <table>
          <thead>
            <tr>
              <th style={{ width: 26 }} />
              <th>
                <a href={sortUrl("label")}>
                  Название{sortField === "label" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                </a>
              </th>
              <th>Ключ</th>
              <th>
                <a href={sortUrl("status")}>
                  Статус{sortField === "status" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                </a>
              </th>
              <th>
                <a href={sortUrl("version")}>
                  Версия{sortField === "version" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                </a>
              </th>
              <th>
                <a href={sortUrl("seen")}>
                  Последний запуск{sortField === "seen" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                </a>
              </th>
              <th>Подписка</th>
              <th>API-ключей</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {accessKeys.map((row) => (
              <Fragment key={row.id}>
              <tr>
                <td>
                  <input type="checkbox" form="bulk" name="ids" value={row.id} aria-label={`Выбрать ${row.label}`} />
                </td>
                <td>{row.label}</td>
                <td className="mono" style={{ userSelect: "all", wordBreak: "break-all" }}>
                  {keyText(row)}
                </td>
                <td>
                  <span className={row.enabled ? "pill ok" : "pill off"}>
                    {row.enabled ? "активен" : "выключен"}
                  </span>
                </td>
                <td className="mono">{row.app_version || "—"}</td>
                <td>{when(row.last_seen_at)}</td>
                <td>
                  {row.valid_until
                    ? new Date(row.valid_until).toLocaleDateString("ru-RU")
                    : "бессрочно"}
                </td>
                <td>{row.key_count}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <a className="buttonlink" href={`/admin?edit=${row.id}`}>
                    Изменить
                  </a>{" "}
                  <form className="inline" action={toggleAccessKey}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="ghost" type="submit">
                      {row.enabled ? "Выключить" : "Включить"}
                    </button>
                  </form>{" "}
                  <form className="inline" action={deleteAccessKey}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="danger" type="submit">
                      Удалить
                    </button>
                  </form>{" "}
                  <form
                    className="inline"
                    action={rotateAccessKey}
                    title="Новый ключ взамен текущего; приходит администратору в Telegram"
                  >
                    <input type="hidden" name="id" value={row.id} />
                    <button className="ghost" type="submit">
                      Перевыпустить
                    </button>
                  </form>
                </td>
              </tr>
              {editId === row.id && (
                <tr>
                  <td colSpan={9} style={{ background: "rgba(255,255,255,0.02)" }}>
                    <form action={saveAccessKey} className="row" style={{ gap: 10 }}>
                      <input type="hidden" name="id" value={row.id} />
                      <label className="field" style={{ flex: "1 1 220px" }}>
                        Название
                        <input name="label" defaultValue={row.label} />
                      </label>
                      <label className="field" style={{ flex: "0 0 180px" }}>
                        Действует до
                        <input type="date" name="valid_until" defaultValue={dayValue(row.valid_until)} />
                      </label>
                      <label className="field" style={{ flex: "0 0 120px" }}>
                        Включён
                        <input type="checkbox" name="enabled" defaultChecked={row.enabled} />
                      </label>
                      <button className="primary" type="submit">
                        Сохранить
                      </button>
                      <a className="hint" href="/admin?section=accounts">
                        отмена
                      </a>
                    </form>
                    <div className="row" style={{ marginTop: 8, gap: 8 }}>
                      <form className="inline" action={extendAccessKey}>
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="days" value="30" />
                        <button className="ghost" type="submit">
                          +30 дней
                        </button>
                      </form>
                      <form className="inline" action={extendAccessKey}>
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="days" value="90" />
                        <button className="ghost" type="submit">
                          +90 дней
                        </button>
                      </form>
                      <form className="inline" action={clearAccessKeyExpiry}>
                        <input type="hidden" name="id" value={row.id} />
                        <button className="ghost" type="submit">
                          Бессрочно
                        </button>
                      </form>
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
            {accessKeys.length === 0 && (
              <tr>
                <td colSpan={9} className="hint">
                  Ключей пока нет — создайте первый, приложение без него не запустится.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <div className="row" style={{ marginTop: 10, gap: 8, alignItems: "center" }}>
          <span className="hint">
            стр. {page} из {pages} · всего {accountCount}
          </span>
          {page > 1 && (
            <a className="buttonlink" href={pageUrl(page - 1)}>
              ← назад
            </a>
          )}
          {page < pages && (
            <a className="buttonlink" href={pageUrl(page + 1)}>
              вперёд →
            </a>
          )}
        </div>

        <div className="row" style={{ marginTop: 10, gap: 8 }}>
          <button className="ghost" type="submit" form="bulk" name="op" value="on">
            Включить выбранные
          </button>
          <button className="ghost" type="submit" form="bulk" name="op" value="off">
            Выключить выбранные
          </button>
          <button className="danger" type="submit" form="bulk" name="op" value="delete">
            Удалить выбранные
          </button>
        </div>

        <form action={createAccessKey} className="row" style={{ marginTop: 14 }}>
          <label className="field" style={{ flex: "1 1 240px" }}>
            Название
            <input name="label" placeholder="Например, Никита — домашний ПК" />
          </label>
          <label className="field" style={{ flex: "0 0 170px" }}>
            Дней доступа
            <input type="number" name="days" min="0" step="1" placeholder="0 = бессрочно" />
          </label>
          <button className="primary" type="submit">
            Создать ключ
          </button>
        </form>
      </section>

      {archived.length > 0 && (
        <section>
          <h2>Архив аккаунтов</h2>
          <p className="hint" style={{ marginTop: -6 }}>
            Удалённые аккаунты не работают, но ключ не потерян — его можно вернуть.
          </p>
          <table>
            <thead>
              <tr>
                <th>Название</th>
                <th>Ключ</th>
                <th>Удалён</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {archived.map((row) => (
                <tr key={row.id}>
                  <td>{row.label}</td>
                  <td className="mono">…{row.hint}</td>
                  <td>{when(row.deleted_at)}</td>
                  <td style={{ textAlign: "right" }}>
                    <form className="inline" action={restoreAccessKey}>
                      <input type="hidden" name="id" value={row.id} />
                      <button className="ghost" type="submit">
                        Вернуть
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section>
        <h2>API-ключи пользователей</h2>
        <p className="hint" style={{ marginTop: -6 }}>
          Приходят из приложения автоматически. Приложение присылает только отпечаток и
          маску — сами ключи остаются на компьютере. Выключенный ключ пул перестаёт
          использовать при следующей синхронизации.
        </p>
        <table>
          <thead>
            <tr>
              <th>Владелец</th>
              <th>Ключ</th>
              <th>Провайдер</th>
              <th>Статус</th>
              <th>Добавлен</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {apiKeys.map((row) => (
              <tr key={row.id}>
                <td>{row.access_label}</td>
                <td className="mono">{row.label || row.fingerprint.slice(0, 12)}</td>
                <td className="mono">{row.provider}</td>
                <td>
                  <span className={row.enabled ? "pill ok" : "pill off"}>
                    {row.enabled ? "работает" : "выключен"}
                  </span>
                </td>
                <td>{when(row.first_seen_at)}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <form className="inline" action={toggleApiKey}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="ghost" type="submit">
                      {row.enabled ? "Выключить" : "Включить"}
                    </button>
                  </form>{" "}
                  <form className="inline" action={deleteApiKey}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="danger" type="submit">
                      Удалить
                    </button>
                  </form>
                </td>
              </tr>
            ))}
            {apiKeys.length === 0 && (
              <tr>
                <td colSpan={6} className="hint">
                  Пока никто не присылал ключи.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Хранилище ключей</h2>
        <p className="hint" style={{ marginTop: -6 }}>
          Здесь лежат настоящие ключи Token Hub. Панель выдаёт нужные ключи аккаунтам, а
          приложение забирает их и использует, не показывая владельцу.
        </p>
        <table>
          <thead>
            <tr>
              <th>Название</th>
              <th>Ключ</th>
              <th>Провайдер</th>
              <th>Выдан аккаунтам</th>
              <th>Ограничения</th>
              <th>Статус</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {poolKeys.map((row) => {
              const expired = row.expires_at && new Date(row.expires_at) < new Date();
              const badge = expiresBadge(row.expires_at);
              return (
              <Fragment key={row.id}>
              <tr>
                <td>{row.label}</td>
                <td className="mono">{maskHint(row.hint)}</td>
                <td className="mono">{row.provider}</td>
                <td>{row.assigned_count}</td>
                <td className="hint">
                  {quotaText(row)}
                  {row.status && row.status !== "unknown" && <> · проверка: {row.status}</>}
                </td>
                <td>
                  <span className={row.enabled && !expired ? "pill ok" : "pill off"}>
                    {expired ? "истёк" : row.enabled ? "работает" : "выключен"}
                  </span>{" "}
                  {badge && badge.cls === "pill warn" && (
                    <span className={badge.cls}>{badge.text}</span>
                  )}
                </td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <a className="buttonlink" href={`/admin?edit=${row.id}`}>
                    Изменить
                  </a>{" "}
                  <form className="inline" action={togglePoolKey}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="ghost" type="submit">
                      {row.enabled ? "Выключить" : "Включить"}
                    </button>
                  </form>{" "}
                  <form className="inline" action={deletePoolKey}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="danger" type="submit">
                      Удалить
                    </button>
                  </form>
                </td>
              </tr>
              {editId === row.id && (
                <tr>
                  <td colSpan={7} style={{ background: "rgba(255,255,255,0.02)" }}>
                    <form action={savePoolKey} className="row" style={{ gap: 10 }}>
                      <input type="hidden" name="id" value={row.id} />
                      <label className="field" style={{ flex: "1 1 200px" }}>
                        Название
                        <input name="label" defaultValue={row.label} />
                      </label>
                      <label className="field" style={{ flex: "0 0 140px" }}>
                        Провайдер
                        <select name="provider" defaultValue={row.provider}>
                          <option value="tokenharbor">Token Hub</option>
                          <option value="nvidia">NVIDIA</option>
                        </select>
                      </label>
                      <label className="field" style={{ flex: "0 0 160px" }}>
                        Действует до
                        <input type="date" name="expires_at" defaultValue={dayValue(row.expires_at)} />
                      </label>
                      <label className="field" style={{ flex: "0 0 140px" }}>
                        Запросов в день
                        <input type="number" name="daily_limit" min="0" defaultValue={row.daily_limit || 0} />
                      </label>
                      <label className="field" style={{ flex: "1 1 200px" }}>
                        Модели
                        <input name="models" defaultValue={row.models || ""} placeholder="пусто = все" />
                      </label>
                      <button className="primary" type="submit">
                        Сохранить
                      </button>
                      <a className="hint" href="/admin?section=pool">
                        отмена
                      </a>
                    </form>
                  </td>
                </tr>
              )}
              </Fragment>
              );
            })}
            {poolKeys.length === 0 && (
              <tr>
                <td colSpan={7} className="hint">
                  Хранилище пустое — добавьте ключ Token Hub ниже.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <form action={createPoolKey} className="row" style={{ marginTop: 14 }}>
          <label className="field" style={{ flex: "1 1 220px" }}>
            Название
            <input name="label" placeholder="Например, ключ с оплаченным планом" />
          </label>
          <label className="field" style={{ flex: "0 0 160px" }}>
            Провайдер
            <select name="provider" defaultValue="tokenharbor">
              <option value="tokenharbor">Token Hub</option>
              <option value="nvidia">NVIDIA</option>
            </select>
          </label>
          <label className="field" style={{ flex: "2 1 320px" }}>
            Ключ
            <input name="key" required autoComplete="off" placeholder="thk_..." />
          </label>
          <label className="field" style={{ flex: "0 0 170px" }}>
            Действует до
            <input type="date" name="expires_at" />
          </label>
          <label className="field" style={{ flex: "0 0 150px" }}>
            Запросов в день
            <input type="number" name="daily_limit" min="0" step="1" placeholder="0 = без лимита" />
          </label>
          <label className="field" style={{ flex: "1 1 220px" }}>
            Модели (через запятую)
            <input name="models" placeholder="пусто = все" />
          </label>
          <button className="primary" type="submit">
            Добавить в хранилище
          </button>
        </form>
      </section>

      <section>
        <h2>Выдача ключей</h2>
        <p className="hint" style={{ marginTop: -6 }}>
          Выберите аккаунт и ключ из хранилища — приложение получит его при следующей
          синхронизации. Владелец увидит ключ как «выдан панелью» и не сможет его скопировать.
        </p>

        <table>
          <thead>
            <tr>
              <th>Аккаунт</th>
              <th>Ключ</th>
              <th>Использование</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {assignments.map((row) => (
              <tr key={row.id}>
                <td>{row.access_label}</td>
                <td className="mono">
                  {row.pool_label} · {maskHint(row.hint)}
                </td>
                <td className="hint">
                  {row.counter_date
                    ? `${row.requests_today} сегодня · ${row.failures_total ?? 0} ошибок`
                    : "ещё не отчитывался"}
                </td>
                <td style={{ textAlign: "right" }}>
                  <form className="inline" action={unassignKey}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="danger" type="submit">
                      Убрать
                    </button>
                  </form>
                </td>
              </tr>
            ))}
            {assignments.length === 0 && (
              <tr>
                <td colSpan={4} className="hint">
                  Пока никому ничего не выдано.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <form action={assignKey} className="row" style={{ marginTop: 14 }}>
          <label className="field" style={{ flex: "1 1 260px" }}>
            Аккаунт
            <select name="access_key_id" required defaultValue="">
              <option value="" disabled>
                Выберите аккаунт
              </option>
              {allAccounts.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ flex: "1 1 260px" }}>
            Ключи из хранилища (можно несколько)
            <select name="pool_key_id" required multiple size={Math.min(6, Math.max(3, poolKeys.length))}>
              {poolKeys.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label} · {maskHint(row.hint)}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" type="submit">
            Выдать
          </button>
        </form>
      </section>

      <section>
        <h2>Сообщения</h2>
        <p className="hint" style={{ marginTop: -6 }}>
          Появятся в приложении у всех владельцев активного ключа (или у выбранного).
        </p>

        {messages.map((row) => (
          <div key={row.id} className={`msg ${row.severity}`}>
            <strong>{row.title}</strong>{" "}
            <span className="pill">{row.severity}</span>{" "}
            <span className={row.active ? "pill ok" : "pill off"}>
              {row.active ? "показывается" : "скрыто"}
            </span>{" "}
            <span className="hint">
              {row.target_label ? `только «${row.target_label}»` : "всем"} · {when(row.created_at)}
            </span>
            {row.body && <div className="hint" style={{ marginTop: 4 }}>{row.body}</div>}
            <div style={{ marginTop: 8 }}>
              <form className="inline" action={toggleMessage}>
                <input type="hidden" name="id" value={row.id} />
                <button className="ghost" type="submit">
                  {row.active ? "Скрыть" : "Показать"}
                </button>
              </form>{" "}
              <form className="inline" action={deleteMessage}>
                <input type="hidden" name="id" value={row.id} />
                <button className="danger" type="submit">
                  Удалить
                </button>
              </form>
            </div>
          </div>
        ))}

        <form action={saveMessage} style={{ marginTop: 12 }}>
          <div className="grid2">
            <label className="field">
              Заголовок
              <input name="title" required maxLength={160} />
            </label>
            <label className="field">
              Кому
              <select name="target" defaultValue="">
                <option value="">Всем</option>
                {allAccounts.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Важность
              <select name="severity" defaultValue="info">
                <option value="info">Обычное</option>
                <option value="warning">Важное</option>
                <option value="critical">Срочное</option>
              </select>
            </label>
          </div>
          <label className="field" style={{ marginTop: 10 }}>
            Текст
            <textarea name="body" maxLength={4000} />
          </label>
          <button className="primary" type="submit" style={{ marginTop: 10 }}>
            Отправить
          </button>
        </form>
      </section>

      <section>
        <h2>Скиллы</h2>
        <p className="hint" style={{ marginTop: -6 }}>
          Активные скиллы приложение забирает при синхронизации и показывает в разделе
          «Скиллы».
        </p>

        <table>
          <thead>
            <tr>
              <th>Адрес</th>
              <th>Название</th>
              <th>Версия</th>
              <th>Статус</th>
              <th>Обновлён</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {skills.map((row) => (
              <tr key={row.id}>
                <td className="mono">{row.slug}</td>
                <td>
                  {row.title}
                  {row.description && (
                    <div className="hint">{row.description}</div>
                  )}
                </td>
                <td>{row.version}</td>
                <td>
                  <span className={row.active ? "pill ok" : "pill off"}>
                    {row.active ? "активен" : "скрыт"}
                  </span>
                </td>
                <td>{when(row.updated_at)}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <form className="inline" action={toggleSkill}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="ghost" type="submit">
                      {row.active ? "Скрыть" : "Показать"}
                    </button>
                  </form>{" "}
                  <form className="inline" action={deleteSkill}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="danger" type="submit">
                      Удалить
                    </button>
                  </form>
                </td>
              </tr>
            ))}
            {skills.length === 0 && (
              <tr>
                <td colSpan={6} className="hint">
                  Скиллов пока нет.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <form action={saveSkill} style={{ marginTop: 14 }}>
          <div className="grid2">
            <label className="field">
              Адрес (латиницей)
              <input name="slug" required pattern="[a-z0-9-]+" placeholder="clean-code" />
            </label>
            <label className="field">
              Название
              <input name="title" required maxLength={160} />
            </label>
            <label className="field">
              Короткое описание
              <input name="description" maxLength={400} />
            </label>
          </div>
          <label className="field" style={{ marginTop: 10 }}>
            Содержимое (markdown)
            <textarea name="body" maxLength={40000} />
          </label>
          <button className="primary" type="submit" style={{ marginTop: 10 }}>
            Сохранить скилл
          </button>
        </form>
      </section>

      <section>
        <h2>Журнал действий</h2>
        <p className="hint" style={{ marginTop: -6 }}>
          Последние 50 действий администратора.
        </p>
        <table>
          <thead>
            <tr>
              <th>Когда</th>
              <th>Действие</th>
              <th>Детали</th>
            </tr>
          </thead>
          <tbody>
            {auditRows.map((row) => (
              <tr key={row.id}>
                <td>{when(row.at)}</td>
                <td>{row.action}</td>
                <td className="hint">{row.detail}</td>
              </tr>
            ))}
            {auditRows.length === 0 && (
              <tr>
                <td colSpan={3} className="hint">
                  Пока пусто.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </main>
  );
}
