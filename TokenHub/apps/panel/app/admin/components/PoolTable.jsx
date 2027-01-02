import Fold from "./Fold";
import SubmitButton from "./SubmitButton";
import PoolRow from "./PoolRow";
import { createPoolKey } from "../actions";

export default function PoolTable({
  poolKeys,
  count = poolKeys.length,
  page = 1,
  pages = 1,
  status = "all",
  q = "",
  hidden = {},
  prevUrl = null,
  nextUrl = null,
  resetUrl = "/admin#pool",
}) {
  const filtered = Boolean(q) || status !== "all";

  return (
    <Fold
      id="pool"
      title="Хранилище ключей"
      count={count}
      defaultOpen
      hint="Здесь лежат настоящие ключи Token Hub. Панель выдаёт нужные ключи аккаунтам, а приложение забирает их и использует, не показывая владельцу."
    >
      <form method="get" action="/admin" className="filter-row">
        {Object.entries(hidden).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={String(value)} />
        ))}
        <input
          name="q"
          defaultValue={q}
          placeholder="Название или метка ключа"
          aria-label="Поиск по хранилищу"
        />
        <select name="pool_status" defaultValue={status} aria-label="Статус ключей">
          <option value="all">Все статусы</option>
          <option value="active">Активные</option>
          <option value="off">Выключенные</option>
          <option value="soon">Истекают за 3 дня</option>
        </select>
        <button className="ghost" type="submit">
          Применить
        </button>
        {filtered && (
          <a className="hint" href={resetUrl}>
            сбросить
          </a>
        )}
      </form>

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
                {filtered
                  ? "Ничего не найдено — измените фильтр."
                  : "Хранилище пустое — добавьте ключ Token Hub ниже."}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {pages > 1 && (
        <div className="table-foot">
          <span className="hint">
            стр. {page} из {pages} · всего {count}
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
