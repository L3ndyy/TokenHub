"use client";

// Telegram Mini App: личный кабинет Token Hub. Данные приходят с сервера только после
// проверки initData; ключ доступа и токен бота на клиент не попадают.
import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { planDiscount, planPerMonth } from "../../lib/plans";

const DEFAULT_BOT = "T0kenHub_bot";
const DEFAULT_SUPPORT = "T0kenHubsup_bot";
const FALLBACK_PLANS = [
  { days: 30, price: 500 },
  { days: 60, price: 950 },
  { days: 120, price: 1800 },
  { days: 240, price: 3400 },
];

const TABS = [
  { id: "home", label: "Главная", icon: "home" },
  { id: "plans", label: "Тарифы", icon: "plans" },
  { id: "history", label: "История", icon: "history" },
  { id: "profile", label: "Профиль", icon: "user" },
];

const ICONS = {
  home: ["M3 10.5 12 3l9 7.5", "M5 9.5V21h14V9.5", "M9.5 21v-6h5v6"],
  plans: ["M3 6h18v12H3z", "M3 10h18", "M7 15h4"],
  history: ["M4 12a8 8 0 1 0 2.5-5.8", "M4 4v4h4", "M12 8v4l3 2"],
  user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4 21a8 8 0 0 1 16 0"],
  support: ["M4 5h16v11H8l-4 4z", "M8 9h8", "M8 12.5h5"],
  arrow: ["M5 12h14", "M13 6l6 6-6 6"],
  card: ["M3 6h18v12H3z", "M3 10h18"],
  check: ["M5 12.5 10 17l9-10"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7v5l3 2"],
};

function Icon({ name, size = 18 }) {
  const paths = ICONS[name] ?? ICONS.check;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** initData прямо из адресной строки (Telegram кладёт его в фрагмент или query), на случай
    если скрипт SDK с telegram.org недоступен. */
function readInitData() {
  try {
    if (typeof window === "undefined") return "";
    const source = (window.location.hash || "").slice(1) || (window.location.search || "").slice(1);
    const params = new URLSearchParams(source);
    const value = params.get("tgWebAppData");
    return value ? value : "";
  } catch {
    return "";
  }
}

const money = (p) =>
  `${p?.amount ?? 0}${p?.kopecks ? `,${String(p.kopecks).padStart(2, "0")}` : ""} ₽`;

function plural(n, forms) {
  const value = Math.abs(Number(n) || 0);
  const tens = value % 100;
  const last = value % 10;
  if (tens > 10 && tens < 20) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

function dateText(value, short = false) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(
    "ru-RU",
    short ? { day: "numeric", month: "short" } : { day: "numeric", month: "long", year: "numeric" },
  );
}

function statusInfo(account) {
  const days = account.days_left;
  if (!account.enabled) {
    return {
      tone: "off",
      short: "Приостановлен",
      title: "Доступ приостановлен",
      detail: "Оплата не включит его автоматически — напишите в поддержку.",
    };
  }
  if (days === null) {
    return {
      tone: "ok",
      short: "Бессрочный",
      title: "Бессрочный доступ активен",
      detail: "Срок действия не ограничен.",
    };
  }
  if (days < 0) {
    const n = Math.abs(days);
    return {
      tone: "danger",
      short: "Истёк",
      title: `Доступ закончился ${n} ${plural(n, ["день", "дня", "дней"])} назад`,
      detail: "Продлите доступ, чтобы снова пользоваться OpenCode через Token Hub.",
    };
  }
  if (days === 0) {
    return {
      tone: "warn",
      short: "Истекает сегодня",
      title: "Доступ заканчивается сегодня",
      detail: "Продлите заранее, чтобы ключи не перестали работать.",
    };
  }
  if (days <= 3) {
    return {
      tone: "warn",
      short: `Осталось ${days} ${plural(days, ["день", "дня", "дней"])}`,
      title: `Осталось ${days} ${plural(days, ["день", "дня", "дней"])}`,
      detail: "Совсем немного — продлите доступ, чтобы не терять подключение.",
    };
  }
  return {
    tone: "ok",
    short: "Активен",
    title: "Доступ активен",
    detail: "Всё работает. Ключи переключаются автоматически.",
  };
}

function paymentStatus(payment) {
  if (payment.status === "paid") return { tone: "ok", label: "Оплачено" };
  if (payment.status === "pending") return { tone: "warn", label: "Ожидает оплаты" };
  return { tone: "off", label: "Отменено" };
}

export default function AppPage() {
  const [phase, setPhase] = useState("loading");
  const [data, setData] = useState(null);
  const [tab, setTab] = useState("home");
  const [selectedDays, setSelectedDays] = useState(null);
  const [method, setMethod] = useState("sbp");
  const [buying, setBuying] = useState(false);
  const [buyError, setBuyError] = useState("");
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const modalRef = useRef(null);

  useEffect(() => {
    let stopped = false;
    let timer = null;
    let timeout = null;
    let started = false;

    const load = () => {
      const tg = window.Telegram?.WebApp;
      try {
        tg?.ready?.();
        tg?.expand?.();
        tg?.setHeaderColor?.("#0f1115");
        tg?.setBackgroundColor?.("#0f1115");
      } catch {
        // Older Telegram clients may not support every appearance method.
      }
      const initData = tg?.initData || readInitData();
      if (!initData) {
        setPhase("done");
        return;
      }
      fetch("/api/telegram/webapp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ initData }),
      })
        .then((r) => r.json())
        .then((j) => {
          if (stopped) return;
          if (j.ok) {
            setData(j);
            setLoadError("");
          } else {
            setData(null);
            setLoadError(
              j.message ||
                "Не удалось подтвердить вход через Telegram. Откройте кабинет заново из бота.",
            );
          }
          setPhase("done");
        })
        .catch(() => {
          if (!stopped) {
            setLoadError("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.");
            setPhase("done");
          }
        });
    };

    const ready = () => Boolean(window.Telegram?.WebApp?.initData || readInitData());
    const start = () => {
      if (started || stopped) return;
      started = true;
      if (timer) clearInterval(timer);
      if (timeout) clearTimeout(timeout);
      load();
    };

    if (ready()) {
      start();
    } else {
      timer = setInterval(() => {
        if (ready()) start();
      }, 150);
      timeout = setTimeout(() => {
        if (!started && !stopped) {
          started = true;
          clearInterval(timer);
          setPhase("done");
        }
      }, 4000);
    }

    const onVisible = () => {
      if (document.visibilityState === "visible" && ready()) {
        load();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      if (timeout) clearTimeout(timeout);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refreshKey]);

  const bot = data?.bot_username || DEFAULT_BOT;
  const support = data?.support_bot_username || DEFAULT_SUPPORT;
  const plans = data?.plans?.length > 0 ? data.plans : FALLBACK_PLANS;
  const payments = data?.payments ?? [];
  const account = data?.account ?? null;
  const pending = payments.find((p) => p.status === "pending") ?? null;
  const activePlan = plans.find((p) => p.days === selectedDays) ?? plans[0];

  const openLink = (url) => {
    const tg = window.Telegram?.WebApp;
    if (/^https?:\/\/(t\.me|telegram\.me)\//i.test(url) && tg?.openTelegramLink) {
      tg.openTelegramLink(url);
    } else if (tg?.openLink) {
      tg.openLink(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };
  const openBot = (startParam) =>
    openLink(`https://t.me/${bot}${startParam ? `?start=${encodeURIComponent(startParam)}` : ""}`);
  const openSupport = () => openLink(`https://t.me/${support}`);
  const refresh = () => setRefreshKey((value) => value + 1);

  const buy = async (days, paymentMethod) => {
    setBuying(true);
    setBuyError("");
    setNotice("");
    try {
      // Без подключённой Platega (и вне Telegram) — публичный checkout с заглушкой:
      // заказ не создаётся, показывается сообщение о недоступности оплаты.
      if (!data || !data.platega_enabled) {
        const response = await fetch("/api/pay/order", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ days, method: paymentMethod }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) {
          setBuyError(
            result.message ||
              "Не удалось оформить заказ. Попробуйте ещё раз или напишите в поддержку.",
          );
          return;
        }
        if (result.mode === "redirect" && result.redirect) {
          openLink(result.redirect);
          return;
        }
        setNotice(
          result.message ||
            "Оплата пока недоступна: платёжная система ещё не подключена. Попробуйте позже или напишите в поддержку.",
        );
        return;
      }
      const initData = window.Telegram?.WebApp?.initData || readInitData();
      const response = await fetch("/api/telegram/webapp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ initData, action: "buy", days, method: paymentMethod }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        setBuyError(
          result.message ||
            "Не удалось создать заказ. Попробуйте ещё раз или напишите в поддержку.",
        );
        return;
      }
      if (result.mode === "redirect" && result.redirect) {
        openLink(result.redirect);
        return;
      }
      if (result.mode === "bot") {
        openBot(result.bot_start || `buy_${days}`);
        return;
      }
      setBuyError("Не удалось перейти к оплате. Попробуйте ещё раз.");
    } catch {
      setBuyError("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.");
    } finally {
      setBuying(false);
    }
  };

  const buyExtra = async () => {
    setBuying(true);
    setBuyError("");
    setNotice("");
    try {
      if (!data || !data.platega_enabled) {
        setNotice(
          "Оплата пока недоступна: платёжная система ещё не подключена. Попробуйте позже или напишите в поддержку.",
        );
        return;
      }
      const initData = window.Telegram?.WebApp?.initData || readInitData();
      const response = await fetch("/api/telegram/webapp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ initData, action: "buy_extra", method }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        setBuyError(
          result.message ||
            "Не удалось создать заказ. Попробуйте ещё раз или напишите в поддержку.",
        );
        return;
      }
      if (result.mode === "redirect" && result.redirect) {
        openLink(result.redirect);
        return;
      }
      if (result.mode === "bot") {
        openBot(result.bot_start || "extra");
        return;
      }
      setBuyError("Не удалось перейти к оплате. Попробуйте ещё раз.");
    } catch {
      setBuyError("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.");
    } finally {
      setBuying(false);
    }
  };

  const initial = (data?.user?.name || "TH").trim().slice(0, 1).toUpperCase();
  const headerStatus = data && account ? statusInfo(account).short : null;
  const payModalOpen = Boolean(notice || buyError);
  const closePayModal = () => {
    setNotice("");
    setBuyError("");
  };

  useEffect(() => {
    if (!payModalOpen) return;
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setNotice("");
        setBuyError("");
        return;
      }
      if (event.key !== "Tab") return;
      const nodes = modalRef.current?.querySelectorAll("button, a[href]");
      if (!nodes?.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const timer = setTimeout(() => {
      modalRef.current?.querySelector("button")?.focus();
    }, 0);
    return () => {
      document.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [payModalOpen]);

  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />
      <div className="tgapp">
        <h1 className="tg-visually-hidden">Token Hub — личный кабинет</h1>
        <header className="tg-top">
          <div className="tg-brand">
            <div className="tg-mark">TH</div>
            <div>
              <strong>Token Hub</strong>
              <span>Пул ключей для OpenCode</span>
            </div>
          </div>
          {data?.user ? (
            <div className="tg-avatar" aria-label={data.user.name || "Профиль"}>
              {initial}
            </div>
          ) : headerStatus ? (
            <span className={`tg-status ${statusInfo(account).tone}`}>{headerStatus}</span>
          ) : null}
        </header>

        <main className="tg-main">
          {phase === "loading" ? (
            <div className="tg-loading" aria-label="Загрузка">
              <div className="tg-skeleton" />
              <div className="tg-skeleton short" />
              <div className="tg-skeleton short" />
            </div>
          ) : loadError && !data ? (
            <section className="tg-empty" role="alert">
              <div className="tg-empty-icon">
                <Icon name="support" size={20} />
              </div>
              <h2>Не удалось загрузить кабинет</h2>
              <p>{loadError}</p>
              <div className="tg-actions">
                <button
                  type="button"
                  className="tg-btn tg-btn-primary tg-btn-sm"
                  onClick={refresh}
                >
                  Повторить
                </button>
                <button
                  type="button"
                  className="tg-btn tg-btn-secondary tg-btn-sm"
                  onClick={() => openBot()}
                >
                  Открыть бота
                </button>
                <button
                  type="button"
                  className="tg-btn tg-btn-secondary tg-btn-sm"
                  onClick={openSupport}
                >
                  Поддержка
                </button>
              </div>
            </section>
          ) : tab === "home" ? (
            <HomeTab
              data={data}
              account={account}
              plans={plans}
              pending={pending}
              openBot={openBot}
              openLink={openLink}
              openSupport={openSupport}
              setTab={setTab}
              setSelectedDays={setSelectedDays}
              buy={buy}
              buying={buying}
              refresh={refresh}
              buyExtra={buyExtra}
            />
          ) : tab === "plans" ? (
            <PlansTab
              data={data}
              account={account}
              plans={plans}
              pending={pending}
              openBot={openBot}
              openLink={openLink}
              selectedDays={activePlan?.days}
              setSelectedDays={setSelectedDays}
              method={method}
              setMethod={setMethod}
              buy={buy}
              buying={buying}
              refresh={refresh}
            />
          ) : tab === "history" ? (
            <HistoryTab payments={payments} setTab={setTab} />
          ) : (
            <ProfileTab
              data={data}
              account={account}
              openBot={openBot}
              openSupport={openSupport}
              buying={buying}
              buyExtra={buyExtra}
            />
          )}
        </main>

        <footer className="tg-site-foot">
          <nav className="tg-legal" aria-label="Документы и поддержка">
            <a href="/legal/privacy" target="_blank" rel="noopener noreferrer">
              Политика конфиденциальности
            </a>
            <a href="/legal/offer" target="_blank" rel="noopener noreferrer">
              Пользовательское соглашение
            </a>
            <button type="button" className="tg-foot-link" onClick={openSupport}>
              Поддержка @{support}
            </button>
          </nav>
          <span className="tg-codeword">Platega test</span>
        </footer>

        <nav className="tg-nav" aria-label="Разделы кабинета">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tg-tab${tab === item.id ? " active" : ""}`}
              aria-current={tab === item.id ? "page" : undefined}
              onClick={() => setTab(item.id)}
            >
              <Icon name={item.icon} size={20} />
              {item.label}
            </button>
          ))}
        </nav>

        {payModalOpen && (
          <div
            className="tg-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="tg-pay-modal-title"
            aria-describedby="tg-pay-modal-text"
            onClick={closePayModal}
          >
            <div
              className="tg-modal"
              ref={modalRef}
              onClick={(event) => event.stopPropagation()}
            >
              <h3 id="tg-pay-modal-title">
                {buyError ? "Не удалось оформить заказ" : "Оплата пока недоступна"}
              </h3>
              <p id="tg-pay-modal-text">
                {buyError ||
                  notice ||
                  "Платёжная система ещё не подключена. Попробуйте позже или напишите в поддержку."}
              </p>
              <div className="tg-modal-actions">
                <button
                  type="button"
                  className="tg-btn tg-btn-primary tg-btn-block"
                  onClick={closePayModal}
                >
                  Понятно
                </button>
                <button
                  type="button"
                  className="tg-btn tg-btn-secondary tg-btn-block"
                  onClick={() => {
                    closePayModal();
                    openSupport();
                  }}
                >
                  Написать в поддержку
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function WeeklyCard({ weekly }) {
  if (!weekly?.available || !weekly.keyCount) return null;
  const leftPct = Math.max(0, 100 - (weekly.usedPct ?? 0));
  const millions = (value) =>
    (Number(value) / 1_000_000).toLocaleString("ru-RU", { maximumFractionDigits: 1 });
  return (
    <section className="tg-card" aria-label="Недельный лимит">
      <div className="tg-pay-top">
        <h3>Недельный лимит</h3>
        <span className={`tg-pill ${weekly.exhausted ? "warn" : "ok"}`}>осталось {leftPct}%</span>
      </div>
      <p style={{ marginTop: 8 }}>
        ≈ <b>{millions(weekly.remainingTokens)}</b> из {millions(weekly.limitTokens)} млн токенов
        {weekly.keyCount > 1 ? ` · ключей: ${weekly.keyCount}` : ""}
      </p>
      <div
        className="tg-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={leftPct}
        aria-label="Остаток недельного лимита"
      >
        <span style={{ width: `${leftPct}%` }} />
      </div>
      <p className="tg-note" style={{ marginTop: 10 }}>
        {weekly.resetAt
          ? `Обновление ключа и лимита: ${dateText(weekly.resetAt)}.`
          : "Ключ обновляется раз в неделю."}
      </p>
    </section>
  );
}

function ExtraKeyCard({ extra, account, buying, buyExtra, openSupport }) {
  if (!account || !extra) return null;
  const expired =
    account.valid_until && new Date(account.valid_until).getTime() < Date.now();
  if (!account.enabled || expired) return null;
  return (
    <section className="tg-card" aria-label="Дополнительный ключ">
      <div className="tg-pay-top">
        <h3>Доп. ключ к аккаунту</h3>
        <span className="tg-pill">
          {extra.renewal ? `${extra.price} ₽/мес` : `${extra.price} ₽`}
        </span>
      </div>
      <p style={{ marginTop: 8 }}>
        Ещё один ключ в пуле — недельный лимит увеличивается на 75 млн токенов.
        {extra.expiresAt
          ? ` Подключён до ${dateText(extra.expiresAt)}.`
          : ` Первый месяц — ${extra.price} ₽, далее ${extra.renewal ? extra.price : 100} ₽/мес.`}
      </p>
      {extra.available ? (
        <div className="tg-actions">
          <button
            type="button"
            className="tg-btn tg-btn-primary tg-btn-block"
            disabled={buying}
            onClick={buyExtra}
          >
            {buying
              ? "Создаём заказ…"
              : extra.renewal
                ? `Продлить доп. ключ — ${extra.price} ₽/мес`
                : `Подключить доп. ключ — ${extra.price} ₽`}
          </button>
        </div>
      ) : (
        <p className="tg-note" style={{ marginTop: 8 }}>
          Свободных дополнительных ключей сейчас нет.{" "}
          <button type="button" className="tg-foot-link" onClick={openSupport}>
            Напишите в поддержку
          </button>{" "}
          — сообщим, когда появятся.
        </p>
      )}
    </section>
  );
}

function HomeTab({
  data,
  account,
  plans,
  pending,
  openBot,
  openLink,
  openSupport,
  setTab,
  setSelectedDays,
  buy,
  buying,
  refresh,
  buyExtra,
}) {
  const chooseDefault = () => {
    setSelectedDays(plans[0].days);
    setTab("plans");
  };

  if (!data) {
    return (
      <>
        <section className="tg-hero">
          <div className="tg-hero-head">
            <span className="tg-kicker">Token Hub</span>
          </div>
          <h2 style={{ marginTop: 10 }}>Доступ к OpenCode без простоев</h2>
          <p className="tg-hero-text">
            Пул рабочих ключей: когда у одного заканчивается лимит, подключение само
            переходит на следующий. Плюс готовые скиллы и память ассистента.
          </p>
          <div className="tg-actions">
            <button type="button" className="tg-btn tg-btn-primary" onClick={chooseDefault}>
              Выбрать тариф
              <Icon name="arrow" size={17} />
            </button>
            <button type="button" className="tg-btn tg-btn-secondary" onClick={() => openBot()}>
              Открыть бота
            </button>
          </div>
        </section>

        <section className="tg-card">
          <h3>Почему Token Hub</h3>
          <ul className="tg-benefits">
            <li>Ключи переключаются автоматически — работа не прерывается.</li>
            <li>Готовые скиллы для OpenCode подключаются в один шаг.</li>
            <li>Память ассистента сохраняет контекст проекта между сессиями.</li>
          </ul>
        </section>

        <p className="tg-note">
          Профиль, срок действия и история оплат появятся, когда вы откроете кабинет из бота —
          Telegram подтвердит вход автоматически.
        </p>

        <SupportCard openSupport={openSupport} />
      </>
    );
  }

  const name = data.user?.name?.split(" ")[0] || "друг";

  if (!account) {
    return (
      <>
        <section className="tg-hero">
          <div className="tg-hero-head">
            <span className="tg-kicker">Личный кабинет</span>
            <span className="tg-status warn">Нет доступа</span>
          </div>
          <h2 style={{ marginTop: 12 }}>Привет, {name}!</h2>
          <p className="tg-hero-text">
            Доступ ещё не активирован. Выберите тариф и оплатите прямо здесь или привяжите
            существующий ключ <code>thub_…</code> — после этого здесь появится срок и история
            оплат.
          </p>
          <div className="tg-actions">
            <button type="button" className="tg-btn tg-btn-primary" onClick={chooseDefault}>
              Купить доступ
              <Icon name="arrow" size={17} />
            </button>
            <button
              type="button"
              className="tg-btn tg-btn-secondary"
              onClick={() => openBot("link")}
            >
              У меня есть ключ
            </button>
          </div>
        </section>

        <section className="tg-card">
          <h3>Что даёт доступ</h3>
          <ul className="tg-benefits">
            <li>Автопереключение ключей, когда заканчивается лимит.</li>
            <li>Готовые скиллы и память ассистента между сессиями.</li>
            <li>Продление в Telegram — новый срок без ручного ввода.</li>
          </ul>
        </section>

        <SupportCard openSupport={openSupport} />
      </>
    );
  }

  const info = statusInfo(account);
  const days = account.days_left;
  const heroValue =
    !account.enabled ? "—" : days === null ? "∞" : days < 0 ? "0" : String(days);
  const heroLabel =
    !account.enabled
      ? "доступ на паузе"
      : days === null
        ? "бессрочный доступ"
        : days < 0
          ? `истёк ${Math.abs(days)} ${plural(Math.abs(days), ["день", "дня", "дней"])} назад`
          : `${plural(days, ["день", "дня", "дней"])} осталось`;
  const urgent = info.tone === "danger" || info.tone === "off";

  return (
    <>
      <section className={`tg-hero${urgent ? " tg-hero-danger" : ""}`}>
        <div className="tg-hero-head">
          <span className="tg-kicker">Ваш доступ</span>
          <span className={`tg-status ${info.tone}`}>{info.short}</span>
        </div>
        <div className="tg-hero-main">
          <div className="tg-hero-value">{heroValue}</div>
          <div className="tg-hero-label">{heroLabel}</div>
        </div>
        <p className="tg-hero-text">
          Аккаунт <b>{account.label}</b>
          {account.valid_until ? ` · действует до ${dateText(account.valid_until)}` : ""}
        </p>
        <div className="tg-actions">
          {account.enabled ? (
            <>
              <button type="button" className="tg-btn tg-btn-primary" onClick={chooseDefault}>
                Продлить подписку
                <Icon name="arrow" size={17} />
              </button>
              <button type="button" className="tg-btn tg-btn-secondary" onClick={openSupport}>
                Поддержка
              </button>
            </>
          ) : (
            <>
              <button type="button" className="tg-btn tg-btn-primary" onClick={openSupport}>
                Написать в поддержку
                <Icon name="arrow" size={17} />
              </button>
              <button
                type="button"
                className="tg-btn tg-btn-secondary"
                onClick={() => setTab("history")}
              >
                История
              </button>
            </>
          )}
        </div>
      </section>

      {info.tone !== "ok" && (
        <div className={`tg-alert${urgent ? " danger" : ""}`}>
          <div>
            <b>{info.title}</b>
            {info.detail}
          </div>
        </div>
      )}

      <WeeklyCard weekly={data.weekly} />
      <ExtraKeyCard
        extra={data.extra_key}
        account={account}
        buying={buying}
        buyExtra={buyExtra}
        openSupport={openSupport}
      />

      {pending && (
        <section className="tg-card">
          <div className="tg-pay-top">
            <h3>Заказ ожидает подтверждения</h3>
            <span className="tg-pill warn">Ожидает</span>
          </div>
          <p style={{ marginTop: 8 }}>
            {money(pending)} · {pending.days} дн. Завершите оплату — после подтверждения срок
            обновится здесь.
          </p>
          <div className="tg-actions">
            <button
              type="button"
              className="tg-btn tg-btn-primary tg-btn-block"
              disabled={buying}
              onClick={() =>
                pending.platega_url
                  ? openLink(pending.platega_url)
                  : buy(pending.days, pending.payment_method || "sbp")
              }
            >
              {buying ? "Создаём заказ…" : "Продолжить оплату"}
            </button>
            <button type="button" className="tg-btn tg-btn-secondary" onClick={refresh}>
              Обновить
            </button>
          </div>
        </section>
      )}

      <section className="tg-card tg-menu">
        <button type="button" className="tg-link-row" onClick={() => setTab("plans")}>
          <span className="tg-link-row-main">
            <Icon name="plans" size={18} />
            <span>
              Тарифы и продление
              <small>Выбрать срок и перейти к оплате</small>
            </span>
          </span>
          <span className="tg-chevron">
            <Icon name="arrow" size={16} />
          </span>
        </button>
        <button type="button" className="tg-link-row" onClick={() => setTab("history")}>
          <span className="tg-link-row-main">
            <Icon name="history" size={18} />
            <span>
              История оплат
              <small>Все покупки и продления</small>
            </span>
          </span>
          <span className="tg-chevron">
            <Icon name="arrow" size={16} />
          </span>
        </button>
        <button type="button" className="tg-link-row" onClick={openSupport}>
          <span className="tg-link-row-main">
            <Icon name="support" size={18} />
            <span>
              Поддержка
              <small>Поможем с доступом и оплатой</small>
            </span>
          </span>
          <span className="tg-chevron">
            <Icon name="arrow" size={16} />
          </span>
        </button>
      </section>

      <section className="tg-card">
        <h3>Почему Token Hub</h3>
        <ul className="tg-benefits">
          <li>Ключи переключаются сами, когда заканчивается лимит.</li>
          <li>Готовые скиллы и память ассистента между сессиями.</li>
          <li>Ключ доступа хранится в чате с ботом и не показывается в кабинете.</li>
        </ul>
      </section>
    </>
  );
}

function PlansTab({
  data,
  account,
  plans,
  pending,
  openBot,
  openLink,
  selectedDays,
  setSelectedDays,
  method,
  setMethod,
  buy,
  buying,
  refresh,
}) {
  const basePlan = plans[0];
  const activePlan = plans.find((p) => p.days === selectedDays) ?? basePlan;

  const onPlanKeyDown = (event, index) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
    if (!keys.includes(event.key) || plans.length < 2) return;
    event.preventDefault();
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
    const next = (index + step + plans.length) % plans.length;
    setSelectedDays(plans[next].days);
    event.currentTarget
      .closest('[role="radiogroup"]')
      ?.querySelectorAll('[role="radio"]')
      [next]?.focus();
  };

  return (
    <>
      <div className="tg-section-head">
        <h2>Тарифы</h2>
        <p>Один доступ — все возможности Token Hub. Срок можно продлить в любой момент.</p>
      </div>

      {account && !account.enabled && (
        <div className="tg-alert danger">
          <div>
            <b>Доступ приостановлен</b>
            Оплата не включит его автоматически — сначала напишите в поддержку.
          </div>
        </div>
      )}

      <div className="tg-plans" role="radiogroup" aria-label="Тарифы">
        {plans.map((plan, index) => {
          const discount = planDiscount(plan, basePlan);
          const selected = plan.days === activePlan.days;
          return (
            <button
              type="button"
              key={plan.days}
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              className={`tg-plan tg-plan-btn${selected ? " tg-plan-selected" : ""}`}
              onClick={() => setSelectedDays(plan.days)}
              onKeyDown={(event) => onPlanKeyDown(event, index)}
            >
              <span className="tg-plan-main">
                <span className="tg-plan-days">
                  {plan.days} {plural(plan.days, ["день", "дня", "дней"])}
                </span>
                <span className="tg-plan-per">
                  {planPerMonth(plan)} ₽/мес{discount > 0 ? ` · −${discount}%` : ""}
                </span>
              </span>
              <span className="tg-plan-side">
                <span className="tg-plan-price">{plan.price} ₽</span>
                <span className={`tg-plan-radio${selected ? " active" : ""}`} aria-hidden="true">
                  {selected ? <Icon name="check" size={14} /> : null}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {pending && (
        <section className="tg-card tg-pending">
          <div className="tg-pay-top">
            <h3>Заказ ожидает оплаты</h3>
            <span className="tg-pill warn">Ожидает</span>
          </div>
          <p style={{ marginTop: 8 }}>
            {money(pending)} · {pending.days} дн.
          </p>
          <div className="tg-actions">
            <button
              type="button"
              className="tg-btn tg-btn-primary tg-btn-block"
              disabled={buying}
              onClick={() =>
                pending.platega_url
                  ? openLink(pending.platega_url)
                  : buy(pending.days, pending.payment_method || method)
              }
            >
              {buying ? "Создаём заказ…" : "Продолжить оплату"}
            </button>
            <button type="button" className="tg-btn tg-btn-secondary" onClick={refresh}>
              Обновить
            </button>
          </div>
        </section>
      )}

      <section className="tg-card tg-checkout">
        <div className="tg-checkout-head">
          <div>
            <h3>Оформление</h3>
            <p>
              {activePlan.days} {plural(activePlan.days, ["день", "дня", "дней"])} · доступ к
              OpenCode
            </p>
          </div>
          <div className="tg-plan-price">{activePlan.price} ₽</div>
        </div>

        {data?.platega_enabled && (
          <div className="tg-methods" role="group" aria-label="Способ оплаты">
            {[
              ["sbp", "СБП"],
              ["crypto", "Криптовалюта"],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`tg-method${method === id ? " active" : ""}`}
                aria-pressed={method === id}
                onClick={() => setMethod(id)}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          className="tg-btn tg-btn-primary tg-btn-block"
          disabled={buying}
          onClick={() => buy(activePlan.days, method)}
        >
          {buying
            ? "Создаём заказ…"
            : data?.platega_enabled
              ? `Оплатить ${activePlan.price} ₽`
              : `Купить доступ — ${activePlan.price} ₽`}
        </button>

        <div className="tg-activation">
          <span className="tg-activation-icon">
            <Icon name="clock" size={18} />
          </span>
          <div>
            <b>Ключ приходит в чат сразу после подтверждения</b>
            <p>Обычно 1–2 минуты; при ручной проверке — до часа.</p>
          </div>
        </div>
      </section>

      <section className="tg-card tg-steps">
        <h3>Как проходит оплата</h3>
        <ol>
          <li>Выберите срок — сумма пересчитается автоматически.</li>
          <li>
            Оплатите СБП или криптовалютой — доступ активируется автоматически. Если оплата
            временно недоступна, сообщение появится прямо здесь.
          </li>
          <li>
            Ключ приходит в чат сразу после подтверждения, обычно 1–2 минуты; при ручной
            проверке — до часа.
          </li>
        </ol>
      </section>
    </>
  );
}

function HistoryTab({ payments, setTab }) {
  return (
    <>
      <div className="tg-section-head">
        <h2>История оплат</h2>
        <p>Последние покупки и продления, привязанные к вашему Telegram.</p>
      </div>

      {payments.length === 0 ? (
        <section className="tg-empty">
          <div className="tg-empty-icon">
            <Icon name="history" size={20} />
          </div>
          <h3>Оплат пока нет</h3>
          <p>Когда вы купите или продлите доступ, записи появятся здесь.</p>
          <button
            type="button"
            className="tg-btn tg-btn-secondary tg-btn-sm"
            onClick={() => setTab("plans")}
          >
            Посмотреть тарифы
          </button>
        </section>
      ) : (
        <div className="tg-list">
          {payments.map((payment, index) => {
            const status = paymentStatus(payment);
            return (
              <article key={index} className="tg-pay">
                <div className="tg-pay-icon">
                  <Icon name="card" size={18} />
                </div>
                <div className="tg-pay-body">
                  <div className="tg-pay-top">
                    <b>{money(payment)}</b>
                    <span className={`tg-pill ${status.tone}`}>{status.label}</span>
                  </div>
                  <span className="tg-pay-sub">
                    {payment.days} дн. · {dateText(payment.paid_at || payment.created_at, true)}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}

function ProfileTab({ data, account, openBot, openSupport, buying, buyExtra }) {
  if (!data) {
    return (
      <>
        <div className="tg-section-head">
          <h2>Профиль</h2>
          <p>Откройте кабинет из бота, чтобы увидеть свой доступ и историю оплат.</p>
        </div>
        <section className="tg-empty">
          <div className="tg-empty-icon">
            <Icon name="user" size={20} />
          </div>
          <h3>Вход через Telegram</h3>
          <p>Нажмите «Открыть бота», затем кнопку «Кабинет» в меню бота.</p>
          <button type="button" className="tg-btn tg-btn-primary tg-btn-sm" onClick={() => openBot()}>
            Открыть бота
          </button>
        </section>
        <SupportCard openSupport={openSupport} />
        <AboutCard />
      </>
    );
  }

  const info = account ? statusInfo(account) : null;

  return (
    <>
      <section className="tg-profile-head">
        <div className="tg-avatar">
          {(data.user?.name || "TH").trim().slice(0, 1).toUpperCase()}
        </div>
        <div>
          <h2>{data.user?.name || "Клиент Token Hub"}</h2>
          <p>{data.user?.username ? `@${data.user.username}` : "Telegram-аккаунт"}</p>
        </div>
      </section>

      <section className="tg-card">
        <h3>Доступ</h3>
        {account ? (
          <dl className="tg-kv">
            <div>
              <dt>Аккаунт</dt>
              <dd>{account.label}</dd>
            </div>
            <div>
              <dt>Статус</dt>
              <dd>
                <span className={`tg-status ${info.tone}`}>{info.short}</span>
              </dd>
            </div>
            <div>
              <dt>Действует до</dt>
              <dd>{account.valid_until ? dateText(account.valid_until) : "бессрочно"}</dd>
            </div>
            {account.last_payment && (
              <div>
                <dt>Последняя оплата</dt>
                <dd>
                  {money(account.last_payment)} · {account.last_payment.days} дн.
                </dd>
              </div>
            )}
          </dl>
        ) : (
          <p>Доступ ещё не привязан. Его можно купить или привязать существующий ключ в боте.</p>
        )}
      </section>

      {account && (
        <>
          <WeeklyCard weekly={data.weekly} />
          <ExtraKeyCard
            extra={data.extra_key}
            account={account}
            buying={buying}
            buyExtra={buyExtra}
            openSupport={openSupport}
          />
        </>
      )}

      <section className="tg-card tg-menu">
        <button type="button" className="tg-link-row" onClick={openSupport}>
          <span className="tg-link-row-main">
            <Icon name="support" size={18} />
            <span>
              Поддержка
              <small>Ответим в чате поддержки</small>
            </span>
          </span>
          <span className="tg-chevron">
            <Icon name="arrow" size={16} />
          </span>
        </button>
        <button type="button" className="tg-link-row" onClick={() => openBot()}>
          <span className="tg-link-row-main">
            <Icon name="user" size={18} />
            <span>
              Открыть бота
              <small>Доступ, оплата и чат с поддержкой</small>
            </span>
          </span>
          <span className="tg-chevron">
            <Icon name="arrow" size={16} />
          </span>
        </button>
        <button type="button" className="tg-link-row" onClick={() => openBot("link")}>
          <span className="tg-link-row-main">
            <Icon name="plans" size={18} />
            <span>
              Привязать другой ключ
              <small>Перенести продление на другой аккаунт</small>
            </span>
          </span>
          <span className="tg-chevron">
            <Icon name="arrow" size={16} />
          </span>
        </button>
      </section>

      <AboutCard />
    </>
  );
}

function AboutCard() {
  return (
    <section className="tg-card tg-about">
      <h3>О Token Hub</h3>
      <p>
        Token Hub — пул рабочих ключей для OpenCode: модель отвечает, даже когда у одного ключа
        заканчивается лимит, переключение происходит само.
      </p>
      <ul className="tg-benefits">
        <li>Автопереключение ключей без вашего участия.</li>
        <li>Готовые скиллы и память ассистента между сессиями.</li>
        <li>Ключ приходит в чат сразу после подтверждения, обычно 1–2 минуты; при ручной проверке — до часа.</li>
      </ul>
      <p className="tg-muted">
        Ключ доступа не показывается в кабинете — он хранится в чате с ботом.
      </p>
      <nav className="tg-legal" aria-label="Документы">
        <a href="/legal/privacy" target="_blank" rel="noopener noreferrer">
          Политика конфиденциальности
        </a>
        <a href="/legal/offer" target="_blank" rel="noopener noreferrer">
          Пользовательское соглашение
        </a>
      </nav>
    </section>
  );
}

function SupportCard({ openSupport }) {
  return (
    <section className="tg-support">
      <div>
        <h3>Нужна помощь?</h3>
        <p>Ответим на вопросы по доступу и оплате.</p>
      </div>
      <button
        type="button"
        className="tg-btn tg-btn-secondary tg-btn-sm"
        onClick={openSupport}
      >
        Написать
      </button>
    </section>
  );
}
