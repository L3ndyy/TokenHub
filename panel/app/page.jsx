// A neutral door: the panel is private, so the root page does not advertise itself as an
// admin console. Everything below /admin asks for the password first.
export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <main className="shell login">
      <div className="brand" style={{ marginBottom: 20 }}>
        <div className="mark">TH</div>
        <div>
          <h1>Token Hub</h1>
          <p className="sub">Пул ключей и управление доступом</p>
        </div>
      </div>
      <section>
        <p className="hint">
          Это служебный сервис. Доступ к управлению есть только у администратора.
        </p>
        <p>
          <a className="buttonlink" href="/admin">
            Вход для администратора
          </a>
        </p>
        <p className="hint" style={{ marginTop: 16, marginBottom: 0 }}>
          Состояние сервиса:{" "}
          <a href="https://th.postroenie.online/status" target="_blank" rel="noopener noreferrer">
            th.postroenie.online/status
          </a>
        </p>
      </section>
    </main>
  );
}
