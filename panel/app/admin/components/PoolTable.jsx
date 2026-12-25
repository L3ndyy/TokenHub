import Fold from "./Fold";
import SubmitButton from "./SubmitButton";
import PoolRow from "./PoolRow";
import { createPoolKey } from "../actions";

export default function PoolTable({ poolKeys }) {
  return (
    <Fold
      id="pool"
      title="Хранилище ключей"
      count={poolKeys.length}
      defaultOpen
      hint="Здесь лежат настоящие ключи Token Hub. Панель выдаёт нужные ключи аккаунтам, а приложение забирает их и использует, не показывая владельцу."
    >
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
          {poolKeys.map((row) => (
            <PoolRow key={row.id} row={row} />
          ))}
          {poolKeys.length === 0 && (
            <tr>
              <td colSpan={7} className="hint empty-cell">
                Хранилище пустое — добавьте ключ Token Hub ниже.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <form action={createPoolKey} className="row create-form">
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
        <SubmitButton pendingText="Проверяем и добавляем…">Добавить в хранилище</SubmitButton>
      </form>
    </Fold>
  );
}
