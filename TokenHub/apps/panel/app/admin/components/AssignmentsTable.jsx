"use client";

import { useOptimistic, useState, useTransition } from "react";
import { assignKey, unassignKey } from "../actions";
import Fold from "./Fold";
import SubmitButton from "./SubmitButton";

/**
 * Assigning and revoking used to wait for the whole dashboard to re-render before the
 * table changed, which took seconds and looked like the button did nothing. The list is
 * optimistic now: the row disappears (and the counter drops) the moment it is clicked,
 * and comes back only if the server rejects the change.
 *
 * The form uses a checkbox grid instead of a multi-select: a list of keys is visible at
 * once, unavailable keys are marked and cannot be picked, and the button names the count.
 */
export default function AssignmentsTable({
  assignments,
  allAccounts,
  poolKeys,
  total = assignments.length,
  page = 1,
  pages = 1,
  filterAccount = "",
  filterQ = "",
  hidden = {},
  prevUrl = null,
  nextUrl = null,
  resetUrl = "/admin#assignments",
}) {
  const [rows, removeRow] = useOptimistic(assignments, (state, id) =>
    state.filter((row) => row.id !== id),
  );
  const [pending, start] = useTransition();
  const [accountId, setAccountId] = useState("");
  const [picked, setPicked] = useState([]);
  const accountOptions = allAccounts.some((row) => row.id === filterAccount)
    ? allAccounts
    : [...allAccounts, { id: filterAccount, label: "Текущий фильтр" }];

  const maskHint = (hint) => (hint ? `••••${hint}` : "••••");

  const toggle = (id) =>
    setPicked((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));

  const remove = (formData) => {
    const id = String(formData.get("id") ?? "");
    start(async () => {
      removeRow(id);
      await unassignKey(formData);
    });
  };

  const submit = async (formData) => {
    await assignKey(formData);
    setPicked([]);
    setAccountId("");
  };

  const now = Date.now();

  return (
    <Fold
      id="assignments"
      title="Выдача ключей"
      count={total}
      defaultOpen
      hint="Выберите аккаунт и отметьте ключи из хранилища — приложение получит их при следующей синхронизации. Владелец увидит ключ как «выдан панелью» и не сможет его скопировать."
    >
      <form action={submit} className="assign-form">
        <div className="assign-row">
          <label className="field">
            Аккаунт
            <select
              name="access_key_id"
              required
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
            >
              <option value="" disabled>
                Выберите аккаунт
              </option>
              {allAccounts.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label}
                  {row.enabled ? "" : " (выключен)"}
                </option>
              ))}
            </select>
          </label>
          <SubmitButton pendingText="Выдаём…" disabled={!accountId || picked.length === 0}>
            {picked.length > 0 ? `Выдать · ${picked.length}` : "Выдать"}
          </SubmitButton>
        </div>

        <fieldset className="key-pick">
          <legend>
            Ключи из хранилища <span className="hint">можно несколько</span>
          </legend>
          {poolKeys.length === 0 ? (
            <p className="hint" style={{ margin: 0 }}>
              Хранилище пустое — сначала добавьте ключ в разделе «Хранилище ключей».
            </p>
          ) : (
            <div className="key-pick-grid">
              {poolKeys.map((row) => {
                const expired =
                  row.expires_at && new Date(row.expires_at).getTime() < now;
                const usable = row.enabled && !expired;
                const active = picked.includes(row.id);
                return (
                  <label
                    key={row.id}
                    className={`key-option${active ? " active" : ""}${
                      usable ? "" : " disabled"
                    }`}
                  >
                    <input
                      type="checkbox"
                      name="pool_key_id"
                      value={row.id}
                      checked={active}
                      disabled={!usable}
                      onChange={() => toggle(row.id)}
                    />
                    <span className="key-option-main">
                      <span className="key-option-label" title={row.label}>
                        {row.label}
                      </span>
                      <span className="key-option-sub">
                        <span className="mono">{maskHint(row.hint)}</span> · {row.provider}
                        {row.assigned_count ? ` · выдано ${row.assigned_count}` : ""}
                      </span>
                    </span>
                    {!usable && (
                      <span className="pill off">{expired ? "истёк" : "выключен"}</span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>
      </form>

      <h3 className="subhead">
        Уже выдано <span className="fold-count">{total}</span>
      </h3>

      <form method="get" action="/admin" className="filter-row">
        {Object.entries(hidden).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={String(value)} />
        ))}
        <select name="assign_account" defaultValue={filterAccount} aria-label="Фильтр по аккаунту">
          <option value="">Все аккаунты</option>
          {accountOptions.map((row) => (
            <option key={row.id} value={row.id}>
              {row.label}
            </option>
          ))}
        </select>
        <input
          name="assign_q"
          defaultValue={filterQ}
          placeholder="Аккаунт или ключ"
          aria-label="Поиск по выданным ключам"
        />
        <button className="ghost" type="submit">
          Применить
        </button>
        {(filterAccount || filterQ) && (
          <a className="hint" href={resetUrl}>
            сбросить
          </a>
        )}
      </form>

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
          {rows.map((row) => (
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
                <form action={remove}>
                  <input type="hidden" name="id" value={row.id} />
                  <button className="danger" type="submit" disabled={pending}>
                    Убрать
                  </button>
                </form>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="hint empty-cell">
                {filterAccount || filterQ
                  ? "Ничего не найдено — измените фильтр."
                  : "Пока никому ничего не выдано."}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {pages > 1 && (
        <div className="table-foot">
          <span className="hint">
            стр. {page} из {pages} · всего {total}
          </span>
          {prevUrl && (
            <a className="buttonlink" href={prevUrl}>
              ← назад
            </a>
          )}
          {nextUrl && (
            <a className="buttonlink" href={nextUrl}>
              вперёд →
            </a>
          )}
        </div>
      )}
    </Fold>
  );
}
