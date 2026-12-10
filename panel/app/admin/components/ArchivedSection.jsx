import { when } from "../lib/helpers";
import { restoreAccessKey } from "../actions";
import Fold from "./Fold";

export default function ArchivedSection({ archived }) {
  if (archived.length === 0) {
    return null;
  }

  return (
    <Fold
      id="archive"
      title="Архив аккаунтов"
      count={archived.length}
      hint="Удалённые аккаунты не работают, но ключ не потерян — его можно вернуть."
    >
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
    </Fold>
  );
}
