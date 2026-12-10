import { assignKey, unassignKey } from "../actions";
import Fold from "./Fold";

export default function AssignmentsTable({ assignments, allAccounts, poolKeys }) {
  const maskHint = (hint) => (hint ? `••••${hint}` : "••••");

  return (
    <Fold
      id="assignments"
      title="Выдача ключей"
      count={assignments.length}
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
