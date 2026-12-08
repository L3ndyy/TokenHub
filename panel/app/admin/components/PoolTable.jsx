import { Fragment } from "react";
import ConfirmButton from "./ConfirmButton";
import { maskHint, quotaText, expiresBadge, dayValue } from "../lib/helpers";
import {
  togglePoolKey,
  deletePoolKey,
  savePoolKey,
  createPoolKey,
} from "../actions";

export default function PoolTable({ poolKeys, editId }) {
  return (
    <section id="pool">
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
                      <ConfirmButton
                        className="danger"
                        message={`Удалить ключ «${row.label}» из пула? Действие необратимо.`}
                      >
                        Удалить
                      </ConfirmButton>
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
                        <a className="hint" href="/admin#pool">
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
              <td colSpan={7} className="hint empty-cell">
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
  );
}
