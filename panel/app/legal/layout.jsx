export const metadata = {
  title: "Документы — Token Hub",
  description: "Политика конфиденциальности и пользовательское соглашение Token Hub",
};

export default function LegalLayout({ children }) {
  return (
    <main className="shell landing legal">
      <header className="landing-top">
        <a className="brand" href="/" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="mark">TH</div>
          <div>
            <h1>Token Hub</h1>
            <p className="sub">Документы сервиса</p>
          </div>
        </a>
        <nav className="legal-nav" aria-label="Документы">
          <a href="/legal/privacy">Политика конфиденциальности</a>
          <a href="/legal/offer">Пользовательское соглашение</a>
        </nav>
      </header>
      {children}
      <footer className="landing-foot">
        Token Hub · прокси ключей для OpenCode
        <div className="legal-nav">
          <a href="/">На главную</a>
          <a href="https://t.me/T0kenHub_bot" target="_blank" rel="noopener noreferrer">
            Telegram-бот
          </a>
        </div>
      </footer>
    </main>
  );
}
