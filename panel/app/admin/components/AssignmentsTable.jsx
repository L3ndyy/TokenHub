"use client";

import { useOptimistic, useTransition } from "react";
import { assignKey, unassignKey } from "../actions";
import Fold from "./Fold";

/**
 * Assigning and revoking used to wait for the whole dashboard to re-render before the
 * table changed, which took seconds and looked like the button did nothing. The list is
 * optimistic now: the row disappears (and the counter drops) the moment it is clicked,
 * and comes back only if the server rejects the change.
 */
export default function AssignmentsTable({ assignments, allAccounts, poolKeys }) {
  const [rows, removeRow] = useOptimistic(assignments, (state, id) =>
    state.filter((row) => row.id !== id),
  );
  const [pending, start] = useTransition();

  const maskHint = (hint) => (hint ? `••••${hint}` : "••••");

  const remove = (formData) => {
    const id = String(formData.get("id") ?? "");
    start(async () => {
      removeRow(id);
      await unassignKey(formData);
    });
  };

  return (
    <Fold
      id="assignments"
      title="Выдача ключей"
      count={rows.length}
      defaultOpen
      hint="Выберите аккаунт и ключ из хранилища — приложение получит его при следующей синхронизации. Владелец увидит ключ как «выдан панелью» и не сможет его скопировать."
    >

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
    </Fold>
  );
}
