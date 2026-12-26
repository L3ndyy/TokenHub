import { LEGAL_TEST_CODEWORD, legalConfig } from "../../lib/legal";
import CloudMark from "../components/CloudMark";

export const metadata = {
  title: "Документы — Token Hub",
  description: "Политика конфиденциальности и пользовательское соглашение Token Hub",
};

export default async function LegalLayout({ children }) {
  const { support, supportUrl } = await legalConfig();
  return (
    <main className="shell landing legal">
      <header className="landing-top">
        <a className="brand" href="/" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="mark">
            <CloudMark />
          </div>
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
        <nav className="legal-nav" aria-label="Документы и поддержка">
          <a href="/">На главную</a>
          <a href="/legal/privacy">Политика конфиденциальности</a>
          <a href="/legal/offer">Пользовательское соглашение</a>
          <a href="https://t.me/T0kenHub_bot" target="_blank" rel="noopener noreferrer">
            Telegram-бот
          </a>
          <a href={supportUrl} target="_blank" rel="noopener noreferrer">
            Поддержка @{support}
          </a>
        </nav>
        <p className="legal-codeword">{LEGAL_TEST_CODEWORD}</p>
      </footer>
    </main>
  );
}
