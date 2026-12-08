import { when } from "../lib/helpers";
import { toggleSkill, deleteSkill, saveSkill } from "../actions";
import ConfirmButton from "./ConfirmButton";

export default function SkillsSection({ skills }) {
  return (
    <section id="skills">
      <h2>Скиллы</h2>
      <p className="hint" style={{ marginTop: -6 }}>
        Активные скиллы приложение забирает при синхронизации и показывает в разделе
        «Скиллы».
      </p>

      <table>
        <thead>
          <tr>
            <th>Адрес</th>
            <th>Название</th>
            <th>Версия</th>
            <th>Статус</th>
            <th>Обновлён</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {skills.map((row) => (
            <tr key={row.id}>
              <td className="mono">{row.slug}</td>
              <td>
                {row.title}
                {row.description && (
                  <div className="hint">{row.description}</div>
                )}
              </td>
              <td>{row.version}</td>
              <td>
                <span className={row.active ? "pill ok" : "pill off"}>
                  {row.active ? "активен" : "скрыт"}
                </span>
              </td>
              <td>{when(row.updated_at)}</td>
              <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                <form className="inline" action={toggleSkill}>
                  <input type="hidden" name="id" value={row.id} />
                  <button className="ghost" type="submit">
                    {row.active ? "Скрыть" : "Показать"}
                  </button>
                </form>{" "}
                <form className="inline" action={deleteSkill}>
                  <input type="hidden" name="id" value={row.id} />
                  <ConfirmButton
                    className="danger"
                    message={`Удалить скилл «${row.title ?? row.slug ?? ""}»? Клиенты перестанут его видеть.`}
                  >
                    Удалить
                  </ConfirmButton>
                </form>
              </td>
            </tr>
          ))}
          {skills.length === 0 && (
            <tr>
              <td colSpan={6} className="hint empty-cell">
                Скиллов пока нет.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <form action={saveSkill} style={{ marginTop: 14 }}>
        <div className="grid2">
          <label className="field">
            Адрес (латиницей)
            <input name="slug" required pattern="[a-z0-9-]+" placeholder="clean-code" />
          </label>
          <label className="field">
            Название
            <input name="title" required maxLength={160} />
          </label>
          <label className="field">
            Короткое описание
            <input name="description" maxLength={400} />
          </label>
        </div>
        <label className="field" style={{ marginTop: 10 }}>
          Содержимое (markdown)
          <textarea name="body" maxLength={40000} />
        </label>
        <button className="primary" type="submit" style={{ marginTop: 10 }}>
          Сохранить скилл
        </button>
      </form>
    </section>
  );
}
