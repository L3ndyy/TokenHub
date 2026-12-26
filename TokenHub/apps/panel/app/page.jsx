// Главная для клиентов: панель управления спрятана за /admin, здесь — что это,
// как подключить и где проверить состояние сервиса. Адрес /admin не рекламируем.
import { query } from "../lib/db";
import { parsePlans, planPerMonth, planDiscount } from "../lib/plans";
import CloudMark from "./components/CloudMark";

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
  const bestIndex = plans.reduce(
    (best, plan, index) => (planPerMonth(plan) < planPerMonth(plans[best]) ? index : best),
    0,
  );
  const support =
    String(cfg.support_bot_username ?? "T0kenHubsup_bot").replace(/^@/, "").trim() ||
    "T0kenHubsup_bot";
  const supportUrl = `https://t.me/${support}`;

  return (
    <main className="shell landing">
      <header className="landing-top">
        <a className="brand" href="/" style={{ textDecoration: "none", color: "inherit" }}>
          <span className="mark">
            <CloudMark />
          </span>
          <span>
            <h1>Token Hub</h1>
            <p className="sub">Прокси ключей для OpenCode</p>
          </span>
        </a>
        <nav className="landing-nav" aria-label="Сервис">
          <a
            className="buttonlink ghost"
            href={STATUS}
            target="_blank"
            rel="noopener noreferrer"
          >
            Состояние сервиса
          </a>
          <a className="buttonlink" href="/app">
            Открыть приложение
          </a>
        </nav>
      </header>

      <section className="hero">
        <div>
          <p className="eyebrow">Доступ к моделям</p>
          <h1>OpenCode работает, пока работает прокси</h1>
          <p className="lead">
            Один ключ доступа — и модели отвечают. Прокси держит соединение сам, обновляет
            ключи и переключается между провайдерами, если один недоступен.
          </p>
          <div className="hero-actions">
            <a
              className="buttonlink primary"
              href={BOT}
              target="_blank"
              rel="noopener noreferrer"
            >
              Получить ключ в Telegram
            </a>
            <a className="buttonlink" href="/app">
              Открыть приложение
            </a>
          </div>
        </div>

        <div className="preview" aria-hidden="true">
          <div className="preview-side knurl">
            <span className="preview-cloud">
              <CloudMark />
            </span>
            <span className="preview-dot on" />
            <span className="preview-dot" />
            <span className="preview-dot short" />
          </div>
          <div className="preview-main">
            <span className="preview-cloud-big">
              <CloudMark />
            </span>
            <span className="preview-status">
              <span className="led ok" /> Подключение активно
            </span>
            <span className="preview-caption">
              OpenCode идёт через локальный прокси Token Hub
            </span>
          </div>
        </div>
      </section>

      <div className="section-label">
        <h2>Тарифы</h2>
        <span className="hint">Оплата и выдача ключа — в Telegram-боте @T0kenHub_bot</span>
      </div>
      <div className="plans">
        {plans.map((plan, index) => {
          const discount = planDiscount(plan, plans[0]);
          return (
            <a
              key={plan.days}
              className={index === bestIndex && plans.length > 1 ? "plan featured" : "plan"}
              href={BOT}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="plan-days">
                {plan.days} дней
                {index === bestIndex && plans.length > 1 && discount > 0 && (
                  <span className="pill warn">−{discount}%</span>
                )}
              </span>
              <span className="plan-price">{plan.price.toLocaleString("ru-RU")} ₽</span>
              <span className="plan-meta">{planPerMonth(plan)} ₽ в месяц</span>
            </a>
          );
        })}
      </div>
      <p className="hint" style={{ margin: "-22px 0 30px" }}>
        Максимальная сумма одного платежа — 10 000 ₽.
      </p>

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
            от {plans[0].price} ₽ <span>/ {plans[0].days} дней</span>
          </p>
        </section>

        <section>
          <h3>Если что-то не работает</h3>
          <p className="hint" style={{ marginBottom: 14 }}>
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
