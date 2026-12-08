import { when } from "../lib/helpers";

export default function AuditSection({ auditRows }) {
  return (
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
              <td colSpan={3} className="hint empty-cell">
                Пока пусто.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
