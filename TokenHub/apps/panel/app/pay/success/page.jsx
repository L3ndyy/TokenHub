export const metadata = {
  title: "Оплата проходит — Token Hub",
  robots: { index: false, follow: false },
};

const BOT = "https://t.me/T0kenHub_bot";

export default function PaySuccessPage() {
  return (
    <main className="shell landing legal">
      <section className="hero">
        <p className="eyebrow">Оплата</p>
        <h2>Платёж принят</h2>
        <p className="lead">
          Платёжная система подтверждает оплату. Ключ приходит в чат сразу после подтверждения,
          обычно 1–2 минуты; при ручной проверке — до часа. Если сообщение не появилось, откройте
          заказ в боте и нажмите «Проверить оплату».
        </p>
        <div className="hero-actions">
          <a className="buttonlink primary" href={BOT} target="_blank" rel="noopener noreferrer">
            Открыть бота
          </a>
          <a className="buttonlink" href="/">
            На главную
          </a>
        </div>
      </section>
      <footer className="landing-foot">
        Token Hub · прокси ключей для OpenCode
        <nav className="legal-nav" aria-label="Документы и поддержка">
          <a href="/legal/privacy">Политика конфиденциальности</a>
          <a href="/legal/offer">Пользовательское соглашение</a>
          <a href="https://t.me/T0kenHubsup_bot" target="_blank" rel="noopener noreferrer">
            Поддержка @T0kenHubsup_bot
          </a>
        </nav>
        <p className="legal-codeword">Platega test</p>
      </footer>
    </main>
  );
}
