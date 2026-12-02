import { cookies } from "next/headers";
import { query } from "../../lib/db";
import { isAdmin } from "../../lib/auth";
import {
  assignKey,
  createAccessKey,
  createPoolKey,
  deleteAccessKey,
  deleteApiKey,
  deleteMessage,
  deletePoolKey,
  deleteSkill,
  login,
  logout,
  saveMessage,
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

export default async function AdminPage({ searchParams }) {
  const params = await searchParams;
  const admin = await isAdmin();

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
            <button className="primary" type="submit">
              Войти
            </button>
            {params?.error === "password" && (
              <p className="hint" style={{ color: "var(--danger)" }}>
                Пароль не подошёл.
              </p>
            )}
          </form>
        </section>
      </main>
    );
  }

  const accessKeys = await query(
    `select a.*, (select count(*) from api_keys k where k.access_key_id = a.id)::int as key_count
       from access_keys a
      order by a.created_at desc`,
  );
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
      order by p.created_at desc
      limit 500`,
  );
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

  const newKey = params?.created ? (await cookies()).get("th_new_key")?.value : null;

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
        <form action={logout}>
          <button className="ghost" type="submit">
            Выйти
          </button>
        </form>
      </div>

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
        <table>
          <thead>
            <tr>
              <th>Название</th>
              <th>Ключ</th>
              <th>Статус</th>
              <th>Версия</th>
              <th>Последний запуск</th>
              <th>API-ключей</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {accessKeys.map((row) => (
              <tr key={row.id}>
                <td>{row.label}</td>
                <td className="mono" style={{ userSelect: "all", wordBreak: "break-all" }}>
                  {row.key_plain || `…${row.hint}`}
                </td>
                <td>
                  <span className={row.enabled ? "pill ok" : "pill off"}>
                    {row.enabled ? "активен" : "выключен"}
                  </span>
                </td>
                <td className="mono">{row.app_version || "—"}</td>
                <td>{when(row.last_seen_at)}</td>
                <td>{row.key_count}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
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
                  </form>
                </td>
              </tr>
            ))}
            {accessKeys.length === 0 && (
              <tr>
                <td colSpan={7} className="hint">
                  Ключей пока нет — создайте первый, приложение без него не запустится.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <form action={createAccessKey} className="row" style={{ marginTop: 14 }}>
          <label className="field" style={{ flex: "1 1 240px" }}>
            Название
            <input name="label" placeholder="Например, Никита — домашний ПК" />
          </label>
          <button className="primary" type="submit">
            Создать ключ
          </button>
        </form>
      </section>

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
              return (
              <tr key={row.id}>
                <td>{row.label}</td>
                <td className="mono">{maskHint(row.hint)}</td>
                <td className="mono">{row.provider}</td>
                <td>{row.assigned_count}</td>
                <td className="hint">{quotaText(row)}</td>
                <td>
                  <span className={row.enabled && !expired ? "pill ok" : "pill off"}>
                    {expired ? "истёк" : row.enabled ? "работает" : "выключен"}
                  </span>
                </td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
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
              {accessKeys.map((row) => (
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
                {accessKeys.map((row) => (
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
    </main>
  );
}
