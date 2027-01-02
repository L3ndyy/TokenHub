"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import ConfirmButton from "./ConfirmButton";
import KeyCell from "./KeyCell";
import {
  toggleAccessKey,
  deleteAccessKey,
  rotateAccessKey,
  resendAccessKey,
  saveAccessKey,
  extendAccessKey,
  clearAccessKeyExpiry,
} from "../actions";
import { MSK, when, dayValue } from "../lib/helpers";

function weeklyText(weekly) {
  if (!weekly?.available || !weekly.keyCount) return "лимит: —";
  const leftPct = Math.max(0, Math.min(100, 100 - (weekly.usedPct ?? 0)));
  const left = Math.round(weekly.remainingTokens / 1_000_000);
  const total = Math.round(weekly.limitTokens / 1_000_000);
  return `лимит: ${leftPct}% · ~${left} из ${total} млн`;
}

function extraKeyText(extraUntil) {
  if (!extraUntil) return "доп. ключа нет";
  const until = new Date(extraUntil);
  const date = until.toLocaleDateString("ru-RU", { timeZone: MSK });
  return until.getTime() > Date.now() ? `доп. ключ до ${date}` : `доп. ключ истёк ${date}`;
}

/**
 * One account row plus its editor. Editing used to be a link to `?edit=…`, which reloaded
 * the whole page and threw the administrator back to the top; the editor now opens in
 * place and collapses after saving.
 */
export default function AccountRow({ row }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const save = (formData) =>
    startTransition(async () => {
      await saveAccessKey(formData);
      setOpen(false);
      router.refresh();
    });

  return (
    <>
      <tr className={open ? "row-open" : undefined}>
        <td>
          <input
            type="checkbox"
            form="bulk"
            name="ids"
            value={row.id}
            aria-label={`Выбрать ${row.label}`}
          />
        </td>
        <td className="label-cell" title={row.label}>
          {row.label}
        </td>
        <td>
          <KeyCell text={row.key} />
        </td>
        <td>
          <span className={row.enabled ? "pill ok" : "pill off"}>
            {row.enabled ? "активен" : "выключен"}
          </span>
        </td>
        <td>
          <span className="mono">{row.app_version || "—"}</span>
          <span className="cell-sub">{when(row.last_seen_at)}</span>
        </td>
        <td>
          {row.valid_until
            ? new Date(row.valid_until).toLocaleDateString("ru-RU", { timeZone: MSK })
            : "бессрочно"}
          <span className="cell-sub">{weeklyText(row.weekly)}</span>
          <span className="cell-sub">
            {extraKeyText(row.extra_until)}
            {row.telegram_id ? " · TG" : ""} · {row.key_count ?? 0} API
          </span>
        </td>
        <td className="actions">
          <button
            type="button"
            className="buttonlink"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Свернуть" : "Изменить"}
          </button>{" "}
          <form className="inline" action={toggleAccessKey}>
            <input type="hidden" name="id" value={row.id} />
            <button className="ghost" type="submit">
              {row.enabled ? "Заблокировать" : "Разблокировать"}
            </button>
          </form>
        </td>
      </tr>

      {open && (
        <tr className="edit-row">
          <td colSpan={7}>
            <form action={save} className="row edit-form">
              <input type="hidden" name="id" value={row.id} />
              <label className="field" style={{ flex: "1 1 240px" }}>
                Название
                <input name="label" defaultValue={row.label} autoFocus />
              </label>
              <label className="field" style={{ flex: "0 0 180px" }}>
                Действует до
                <input type="date" name="valid_until" defaultValue={dayValue(row.valid_until)} />
              </label>
              <label className="field check-field">
                <input type="checkbox" name="enabled" defaultChecked={row.enabled} />
                Включён
              </label>
              <button className="primary" type="submit" disabled={pending}>
                {pending ? "Сохраняем…" : "Сохранить"}
              </button>
              <button type="button" className="ghost" onClick={() => setOpen(false)}>
                Отмена
              </button>
            </form>

            <div className="edit-tools">
              <div className="row" style={{ gap: 8 }}>
                <form className="inline" action={extendAccessKey}>
                  <input type="hidden" name="id" value={row.id} />
                  <label className="hint" htmlFor={`days-${row.id}`}>
                    Продлить на
                  </label>
                  <input
                    id={`days-${row.id}`}
                    className="days-input"
                    type="number"
                    name="days"
                    min="1"
                    max="3650"
                    defaultValue="30"
                    aria-label={`На сколько дней продлить ${row.label}`}
                  />
                  <button className="ghost" type="submit">
                    Продлить вручную
                  </button>
                </form>
                <form className="inline" action={clearAccessKeyExpiry}>
                  <input type="hidden" name="id" value={row.id} />
                  <button className="ghost" type="submit">
                    Бессрочно
                  </button>
                </form>
              </div>

              <div className="row" style={{ gap: 8 }}>
                <form
                  className="inline"
                  action={resendAccessKey}
                  title="Отправить ключ клиенту в Telegram ещё раз"
                >
                  <input type="hidden" name="id" value={row.id} />
                  <button className="ghost" type="submit">
                    Переотправить ключ
                  </button>
                </form>
                <form
                  className="inline"
                  action={rotateAccessKey}
                  title="Новый ключ взамен текущего; приходит администратору в Telegram"
                >
                  <input type="hidden" name="id" value={row.id} />
                  <button className="ghost" type="submit">
                    Перевыпустить ключ
                  </button>
                </form>
                <form className="inline" action={deleteAccessKey}>
                  <input type="hidden" name="id" value={row.id} />
                  <ConfirmButton
                    className="danger"
                    message={`Перенести «${row.label}» в архив? Ключ перестанет работать, восстановить можно из архива.`}
                  >
                    Удалить
                  </ConfirmButton>
                </form>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
