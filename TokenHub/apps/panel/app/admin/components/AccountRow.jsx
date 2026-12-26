"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import ConfirmButton from "./ConfirmButton";
import KeyCell from "./KeyCell";
import {
  toggleAccessKey,
  deleteAccessKey,
  rotateAccessKey,
  saveAccessKey,
  extendAccessKey,
  clearAccessKeyExpiry,
} from "../actions";
import { when, dayValue } from "../lib/helpers";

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
          {row.valid_until ? new Date(row.valid_until).toLocaleDateString("ru-RU") : "бессрочно"}
          <span className="cell-sub">{row.key_count ?? 0} API</span>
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
              {row.enabled ? "Выключить" : "Включить"}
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
                <span className="hint">Продлить:</span>
                {[30, 90].map((days) => (
                  <form key={days} className="inline" action={extendAccessKey}>
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="days" value={days} />
                    <button className="ghost" type="submit">
                      +{days} дней
                    </button>
                  </form>
                ))}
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
