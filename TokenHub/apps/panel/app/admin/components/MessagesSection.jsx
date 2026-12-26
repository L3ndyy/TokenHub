import { when } from "../lib/helpers";
import { toggleMessage, deleteMessage, saveMessage } from "../actions";
import ConfirmButton from "./ConfirmButton";
import Fold from "./Fold";
import SubmitButton from "./SubmitButton";

const SEVERITY = { info: "обычное", warning: "важное", critical: "срочное" };

export default function MessagesSection({ messages, allAccounts }) {
  return (
    <Fold
      id="messages"
      title="Сообщения"
      count={messages.length}
      defaultOpen
      hint="Появятся в приложении у всех владельцев активного ключа (или у выбранного) при следующей синхронизации. Галочка ниже отправляет текст сразу в Telegram — это и есть уведомление без опроса панели."
    >

      {messages.map((row) => (
        <div key={row.id} className={`msg ${row.severity}`}>
          <strong>{row.title}</strong>{" "}
          <span className="pill">{SEVERITY[row.severity] ?? row.severity}</span>{" "}
          <span className={row.active ? "pill ok" : "pill off"}>
            {row.active ? "показывается" : "скрыто"}
          </span>{" "}
          <span className="hint">
            {row.target_label ? `только «${row.target_label}»` : "всем"} · {when(row.created_at)}
          </span>
          {row.body && <div className="hint" style={{ marginTop: 4 }}>{row.body}</div>}
          <div style={{ marginTop: 8 }}>
            <form className="inline" action={toggleMessage}>
              <input type="hidden" name="id" value={row.id} />
              <button className="ghost" type="submit">
                {row.active ? "Скрыть" : "Показать"}
              </button>
            </form>{" "}
            <form className="inline" action={deleteMessage}>
              <input type="hidden" name="id" value={row.id} />
              <ConfirmButton
                className="danger"
                message="Удалить это сообщение? Клиенты перестанут его видеть."
              >
                Удалить
              </ConfirmButton>
            </form>
          </div>
        </div>
      ))}

      <form action={saveMessage} style={{ marginTop: 12 }}>
        <div className="grid2">
          <label className="field">
            Заголовок
            <input name="title" required maxLength={160} />
          </label>
          <label className="field">
            Кому
            <select name="target" defaultValue="">
              <option value="">Всем</option>
              {allAccounts.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Важность
            <select name="severity" defaultValue="info">
              <option value="info">Обычное</option>
              <option value="warning">Важное</option>
              <option value="critical">Срочное</option>
            </select>
          </label>
        </div>
        <label className="field" style={{ marginTop: 10 }}>
          Текст
          <textarea name="body" maxLength={4000} />
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
          <input type="checkbox" name="notify" value="telegram" />
          Отправить в Telegram сразу
        </label>
        <SubmitButton pendingText="Отправляем…" style={{ marginTop: 10 }}>
          Отправить
        </SubmitButton>
      </form>
    </Fold>
  );
}
