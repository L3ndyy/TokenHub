// Главная для клиентов: панель управления спрятана за /admin, здесь — что это,
// как подключить и где проверить состояние сервиса. Адрес /admin не рекламируем.
import { query } from "../lib/db";
import { parsePlans, planPerMonth, planDiscount } from "../lib/plans";

export const dynamic = "force-dynamic";

const BOT = "https://t.me/T0kenHub_bot";
const STATUS = "https://relay.postroenie.online/status";

export default async function Home() {
  let cfg = {};
  try {
    const rows = await query(
      `select key, value from config
        where key in ('plans', 'price', 'days', 'support_bot_username')`,
    );
    cfg = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  } catch {
    // Лендинг должен открываться даже при недоступной БД — показываем базовый тариф.
  }
  const plans = parsePlans(
    cfg.plans,
    Number.parseInt(cfg.price ?? "500", 10) || 500,
    Number.parseInt(cfg.days ?? "30", 10) || 30,
  );
  const support =
    String(cfg.support_bot_username ?? "T0kenHubsup_bot").replace(/^@/, "").trim() ||
    "T0kenHubsup_bot";
  const supportUrl = `https://t.me/${support}`;
  return (
    <main className="shell landing">
      <header className="landing-top">
        <div className="brand">
          <div className="mark">TH</div>
          <div>
            <h1>Token Hub</h1>
            <p className="sub">Прокси ключей для OpenCode</p>
          </div>
        </div>
        <a className="buttonlink" href={STATUS} target="_blank" rel="noopener noreferrer">
          Состояние сервиса
        </a>
      </header>

      <section className="hero">
        <p className="eyebrow">Доступ к моделям</p>
        <h2>OpenCode работает, пока работает прокси</h2>
        <p className="lead">
          Один ключ доступа — и модели отвечают. Прокси держит соединение сам, обновляет
          ключи и переключается между провайдерами, если один недоступен.
        </p>
        <div className="hero-actions">
          <a className="buttonlink primary" href="/app">
            Открыть приложение
          </a>
          <a className="buttonlink" href={BOT} target="_blank" rel="noopener noreferrer">
            Получить ключ в Telegram
          </a>
        </div>
      </section>

      <div className="landing-grid">
        <section>
          <h3>Как подключить</h3>
          <ol className="steps">
            <li>
              <b>Получите ключ</b>
              <span>В боте после оплаты — он придёт прямо в чат.</span>
            </li>
            <li>
              <b>Вставьте в TokenHub</b>
              <span>Экран активации, поле «Ключ доступа».</span>
            </li>
            <li>
              <b>Работайте</b>
              <span>OpenCode уже настроен на локальный прокси.</span>
            </li>
          </ol>
        </section>

        <section>
          <h3>Что входит</h3>
          <ul className="checks">
            <li>Доступ к моделям OpenCode через один адрес</li>
            <li>Автоматическая замена ключей при сбое</li>
            <li>Статистика запросов в приложении</li>
            <li>Продление в боте, без переустановки</li>
          </ul>
          <p className="price">
            {plans[0].price} ₽ <span>/ {plans[0].days} дней</span>
          </p>
          {plans.length > 1 && (
            <p className="hint">
              Другие сроки:{" "}
              {plans
                .slice(1)
                .map((p) => {
                  const discount = planDiscount(p, plans[0]);
                  return `${p.days} дн. — ${p.price} ₽ (${planPerMonth(p)} ₽/мес${
                    discount > 0 ? `, −${discount}%` : ""
                  })`;
                })
                .join(" · ")}
            </p>
          )}
          <p className="hint">Максимальная сумма одного платежа — 10 000 ₽.</p>
        </section>

        <section>
          <h3>Если что-то не работает</h3>
          <p className="hint">
            Сначала проверьте состояние сервиса: если прокси отвечает — дело в ключе или
            настройках приложения. Не помогло? Напишите в поддержку, ответим в том же чате.
          </p>
          <a className="buttonlink" href={supportUrl} target="_blank" rel="noopener noreferrer">
            Написать в поддержку
          </a>
        </section>
      </div>

      <footer className="landing-foot">
        Token Hub · прокси ключей для OpenCode
        <nav className="legal-nav" aria-label="Документы и поддержка">
          <a href="/legal/privacy">Политика конфиденциальности</a>
          <a href="/legal/offer">Пользовательское соглашение</a>
          <a href={supportUrl} target="_blank" rel="noopener noreferrer">
            Поддержка @{support}
          </a>
        </nav>
        <p className="legal-codeword">Platega test</p>
      </footer>
    </main>
  );
}
