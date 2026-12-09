import { Fragment } from "react";
import ConfirmButton from "./ConfirmButton";
import KeyCell from "./KeyCell";
import {
  toggleAccessKey,
  deleteAccessKey,
  rotateAccessKey,
  saveAccessKey,
  extendAccessKey,
  clearAccessKeyExpiry,
  bulkAccounts,
  createAccessKey,
} from "../actions";
import { when, keyText, dayValue } from "../lib/helpers";

export default function KeyTable({
  accessKeys,
  q,
  sortField,
  sortDir,
  page,
  pages,
  accountCount,
  editId,
  pageUrl,
  sortUrl,
  decryptSecret,
}) {
  const like = q.length ? `%${q}%` : null;

  return (
    <section id="accounts">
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
                <td>
                  <KeyCell text={keyText(row, decryptSecret)} />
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
                <td>{row.key_count ?? 0}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <a className="buttonlink" href={`/admin?edit=${row.id}`}>
                    Изменить
                  </a>{" "}
                  <form className="inline" action={toggleAccessKey}>
                    <input type="hidden" name="id" value={row.id} />
                    <button className="ghost" type="submit">
                      {row.enabled ? "Выключить" : "Включить"}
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
                      <a className="hint" href="/admin#accounts">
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
                    <div className="row" style={{ marginTop: 8, gap: 8 }}>
                      <form
                        className="inline"
                        action={rotateAccessKey}
                        title="Новый ключ взамен текущего; приходит администратору в Telegram"
                      >
                        <input type="hidden" name="id" value={row.id} />
                        <button className="ghost" type="submit">
                          Перевыпустить ключ
                        </button>
                      </form>
                      <form className="inline" action={deleteAccessKey}>
                        <input type="hidden" name="id" value={row.id} />
                        <ConfirmButton
                          className="danger"
                          message={`Перенести «${row.label}» в архив? Ключ перестанет работать, восстановить можно из архива.`}
                        >
                          Удалить
                        </ConfirmButton>
                      </form>
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
          ))}
          {accessKeys.length === 0 && (
            <tr>
              <td colSpan={9} className="hint empty-cell">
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
        <ConfirmButton
          className="danger"
          message="Перенести выбранные аккаунты в архив? Ключи перестанут работать."
          form="bulk"
          name="op"
          value="delete"
        >
          Удалить выбранные
        </ConfirmButton>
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
  );
}
