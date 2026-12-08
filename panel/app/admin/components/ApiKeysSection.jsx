import { when } from "../lib/helpers";
import { toggleApiKey, deleteApiKey } from "../actions";
import ConfirmButton from "./ConfirmButton";

export default function ApiKeysSection({ apiKeys }) {
  return (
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
                  <ConfirmButton
                    className="danger"
                    message="Удалить этот ключ клиента? Он исчезнет из списка без возможности восстановления."
                  >
                    Удалить
                  </ConfirmButton>
                </form>
              </td>
            </tr>
          ))}
          {apiKeys.length === 0 && (
            <tr>
              <td colSpan={6} className="hint empty-cell">
                Пока никто не присылал ключи.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
