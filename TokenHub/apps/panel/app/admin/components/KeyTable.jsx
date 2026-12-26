import Link from "next/link";
import ConfirmButton from "./ConfirmButton";
import Fold from "./Fold";
import SubmitButton from "./SubmitButton";
import AccountRow from "./AccountRow";
import { bulkAccounts, createAccessKey } from "../actions";
import { keyText } from "../lib/helpers";

export default function KeyTable({
  accessKeys,
  q,
  sortField,
  sortDir,
  page,
  pages,
  accountCount,
  pageUrl,
  sortUrl,
  decryptSecret,
}) {
  const rows = accessKeys.map((row) => ({ ...row, key: keyText(row, decryptSecret) }));

  return (
    <Fold
      id="accounts"
      title="Ключи доступа"
      count={accountCount}
      defaultOpen
      hint="Без активного ключа приложение не работает. Ключ хранится здесь, чтобы его можно было посмотреть и скопировать в любой момент; в приложении он лежит зашифрованным."
    >
      <form id="bulk" action={bulkAccounts} />
      <table>
        <thead>
          <tr>
            <th style={{ width: 26 }} />
            <th>
              <Link href={sortUrl("label")} scroll={false}>
                Название{sortField === "label" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
              </Link>
            </th>
            <th>Ключ</th>
            <th>
              <Link href={sortUrl("status")} scroll={false}>
                Статус{sortField === "status" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
              </Link>
            </th>
            <th>
              <Link href={sortUrl("seen")} scroll={false}>
                Запуск{sortField === "seen" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
              </Link>
            </th>
            <th>Доступ</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <AccountRow key={row.id} row={row} />
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={7} className="hint empty-cell">
                {q
                  ? "Ничего не найдено — попробуйте другой запрос."
                  : "Ключей пока нет — создайте первый, приложение без него не запустится."}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="row" style={{ marginTop: 10, gap: 8, alignItems: "center" }}>
        <span className="hint">
          стр. {page} из {pages} · всего {accountCount}
        </span>
        {page > 1 && (
          <Link className="buttonlink" href={pageUrl(page - 1)} scroll={false}>
            ← назад
          </Link>
        )}
        {page < pages && (
          <Link className="buttonlink" href={pageUrl(page + 1)} scroll={false}>
            вперёд →
          </Link>
        )}
      </div>

      <div className="row" style={{ marginTop: 10, gap: 8 }}>
        <button className="ghost" type="submit" form="bulk" name="op" value="on">
          Включить выбранные
        </button>
        <button className="ghost" type="submit" form="bulk" name="op" value="off">
          Выключить выбранные
        </button>
        <ConfirmButton
          className="danger"
          message="Перенести выбранные аккаунты в архив? Ключи перестанут работать."
          form="bulk"
          name="op"
          value="delete"
        >
          Удалить выбранные
        </ConfirmButton>
      </div>

      <form action={createAccessKey} className="row create-form">
        <label className="field" style={{ flex: "1 1 240px" }}>
          Название
          <input name="label" placeholder="Например, Никита — домашний ПК" />
        </label>
        <label className="field" style={{ flex: "0 0 170px" }}>
          Дней доступа
          <input type="number" name="days" min="0" step="1" placeholder="0 = бессрочно" />
        </label>
        <SubmitButton pendingText="Создаём…">Создать ключ</SubmitButton>
      </form>
    </Fold>
  );
}
