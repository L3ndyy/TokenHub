"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import ConfirmButton from "./ConfirmButton";
import { maskHint, quotaText, expiresBadge, dayValue } from "../lib/helpers";
import { togglePoolKey, deletePoolKey, savePoolKey } from "../actions";

/** A pool key row with its editor opening in place instead of reloading the page. */
export default function PoolRow({ row }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const expired = row.expires_at && new Date(row.expires_at) < new Date();
  const badge = expiresBadge(row.expires_at);

  const save = (formData) =>
    startTransition(async () => {
      await savePoolKey(formData);
      setOpen(false);
      router.refresh();
    });

  return (
    <>
      <tr className={open ? "row-open" : undefined}>
        <td className="label-cell" title={row.label}>
          {row.label}
        </td>
        <td className="mono">{maskHint(row.hint)}</td>
        <td className="mono">{row.provider}</td>
        <td>{row.assigned_count}</td>
        <td className="hint">
          {quotaText(row)}
          {row.status && row.status !== "unknown" && <> · проверка: {row.status}</>}
        </td>
        <td>
          <span className={row.enabled && !expired ? "pill ok" : "pill off"}>
            {expired ? "истёк" : row.enabled ? "работает" : "выключен"}
          </span>{" "}
          {badge && badge.cls === "pill warn" && <span className={badge.cls}>{badge.text}</span>}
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
          <form className="inline" action={togglePoolKey}>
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
              <label className="field" style={{ flex: "1 1 200px" }}>
                Название
                <input name="label" defaultValue={row.label} autoFocus />
              </label>
              <label className="field" style={{ flex: "0 0 140px" }}>
                Провайдер
                <select name="provider" defaultValue={row.provider}>
                  <option value="tokenharbor">Token Hub</option>
                  <option value="nvidia">NVIDIA</option>
                </select>
              </label>
              <label className="field" style={{ flex: "0 0 160px" }}>
                Действует до
                <input type="date" name="expires_at" defaultValue={dayValue(row.expires_at)} />
              </label>
              <label className="field" style={{ flex: "0 0 140px" }}>
                Запросов в день
                <input type="number" name="daily_limit" min="0" defaultValue={row.daily_limit || 0} />
              </label>
              <label className="field" style={{ flex: "1 1 200px" }}>
                Модели
                <input name="models" defaultValue={row.models || ""} placeholder="пусто = все" />
              </label>
              <button className="primary" type="submit" disabled={pending}>
                {pending ? "Сохраняем…" : "Сохранить"}
              </button>
              <button type="button" className="ghost" onClick={() => setOpen(false)}>
                Отмена
              </button>
            </form>

            <div className="edit-tools">
              <span className="hint">
                Удаление необратимо: аккаунты, которым выдан этот ключ, останутся без него.
              </span>
              <form className="inline" action={deletePoolKey}>
                <input type="hidden" name="id" value={row.id} />
                <ConfirmButton
                  className="danger"
                  message={`Удалить ключ «${row.label}» из пула? Действие необратимо.`}
                >
                  Удалить из хранилища
                </ConfirmButton>
              </form>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
