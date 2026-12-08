// Главная для клиентов: панель управления спрятана за /admin, здесь видно, что
// прокси и панель отвечают. Администратор знает адрес /admin — его не нужно рекламировать.
export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <main className="shell login">
      <div className="brand" style={{ marginBottom: 20 }}>
        <div className="mark">TH</div>
        <div>
          <h1>Token Hub</h1>
          <p className="sub">Прокси ключей для OpenCode</p>
        </div>
      </div>
      <section>
        <p className="hint">
          Приложение работает через релей. Если ключ активен, OpenCode отвечает —
          ничего дополнительно настраивать не нужно.
        </p>
        <p className="hint" style={{ marginTop: 16, marginBottom: 0 }}>
          Состояние сервиса:{" "}
          <a href="https://tokenhub-relay.tgws-worker.workers.dev/status" target="_blank" rel="noopener noreferrer">
            состояние сервиса
          </a>
        </p>
      </section>
    </main>
  );
}
