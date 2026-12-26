import { when } from "../lib/helpers";
import Fold from "./Fold";

export default function AuditSection({ auditRows }) {
  return (
    <Fold id="audit" title="Журнал действий" count={auditRows.length} hint="Последние 50 действий администратора.">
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
    </Fold>
  );
}
