"use client";

// The Telegram Web App: a short "что такое Token Hub" визитка, а под ней — профиль
// клиента (срок, последняя оплата, история), когда окно открыто из бота. Данные
// приходят с сервера после проверки initData; сам бот-токен на клиент не попадает.
import Script from "next/script";
import { useEffect, useState } from "react";

const DEFAULT_BOT = "T0kenHub_bot";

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

export default function AppPage() {
  const [phase, setPhase] = useState("loading");
  const [data, setData] = useState(null);

  useEffect(() => {
    let stopped = false;
    const load = () => {
      const tg = window.Telegram?.WebApp;
      tg?.ready?.();
      tg?.expand?.();
      if (tg?.colorScheme) {
        document.documentElement.dataset.theme = tg.colorScheme;
      }
      const initData = tg?.initData ?? readInitData();
      fetch("/api/telegram/webapp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ initData }),
      })
        .then((r) => r.json())
        .then((j) => {
          if (stopped) return;
          setData(j.ok ? j : null);
          setPhase("done");
        })
        .catch(() => {
          if (!stopped) setPhase("done");
        });
    };

    const tryLoad = () => {
      if (window.Telegram?.WebApp || readInitData()) {
        load();
      }
    };

    if (typeof window !== "undefined" && (window.Telegram || readInitData())) {
      load();
    } else {
      const timer = setInterval(() => {
        if (window.Telegram?.WebApp || readInitData()) {
          clearInterval(timer);
          load();
        }
      }, 150);
      setTimeout(() => clearInterval(timer), 6000);
    }

    return () => {
      stopped = true;
    };
  }, []);

  const bot = data?.bot_username || DEFAULT_BOT;
  const openBot = (start) => {
    const tg = window.Telegram?.WebApp;
    const url = `https://t.me/${bot}${start ? `?start=${encodeURIComponent(start)}` : ""}`;
    if (tg?.openTelegramLink) {
      tg.openTelegramLink(url);
    } else {
      window.open(url, "_blank");
    }
  };

  const plans =
    data?.plans?.length > 0
      ? data.plans
      : [{ days: data?.days ?? 30, price: data?.price ?? 690 }];
  const account = data?.account ?? null;

  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />
      <main className="shell" style={{ maxWidth: 760 }}>
        <div className="brand" style={{ marginBottom: 18 }}>
          <div className="mark">TH</div>
          <div>
            <h1>Token Hub</h1>
            <p className="sub">Пул ключей для OpenCode</p>
          </div>
        </div>

        <section>
          <h2>Что это такое</h2>
          <p style={{ margin: 0 }}>
            Token Hub — это пул рабочих ключей для вашего OpenCode: модель отвечает, когда
            у одного ключа заканчивается лимит, переключение происходит само. Вместе с
            доступом вы получаете набор скиллов для ассистента и память между сессиями.
          </p>
          <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
            {[
              ["Непрерывная работа", "Ключи переключаются автоматически, без вашего участия."],
              ["Готовые скиллы", "Проверенные инструкции для OpenCode — одним нажатием."],
              ["Память ассистента", "Контекст проекта сохраняется между сессиями."],
            ].map(([title, text]) => (
              <div key={title}>
                <b>{title}.</b> {text}
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2>Тарифы</h2>
          {plans.map((plan) => (
            <p key={plan.days} style={{ margin: 0 }}>
              <b>{plan.price} ₽</b> · {plan.days} дней доступа.
            </p>
          ))}
          <p style={{ margin: "8px 0 0", opacity: 0.75 }}>
            Продление — в боте, оплата по ссылке, ключ приходит в чат после подтверждения.
          </p>
          <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
            {plans.map((plan) => (
              <button
                key={plan.days}
                className="primary"
                onClick={() => openBot(`buy_${plan.days}`)}
              >
                Купить · {plan.days} дн. — {plan.price} ₽
              </button>
            ))}
          </div>
        </section>

        <section>
          <h2>Профиль</h2>
          {phase === "loading" && <p className="hint">Открыто из бота — загружаю ваш доступ…</p>}

          {phase === "done" && !data && (
            <p className="hint">
              Это окно открыто напрямую, без бота. Чтобы увидеть свой доступ, откройте его
              кнопкой «Профиль» в боте.
            </p>
          )}

          {phase === "done" && data && !account && (
            <>
              <p style={{ margin: 0 }}>
                Привет, <b>{data.user?.name || "клиент"}</b>! У вас пока не привязан ключ.
              </p>
              <p className="hint" style={{ marginTop: 8 }}>
                Напишите боту <code>/start</code> и вставьте ключ доступа — тогда здесь
                появится ваш срок и история.
              </p>
              <p style={{ marginTop: 12 }}>
                <button className="primary" onClick={() => openBot(`buy_${plans[0].days}`)}>
                  Открыть бота и купить
                </button>
              </p>
            </>
          )}

          {phase === "done" && data && account && (
            <Profile account={account} payments={data.payments} plans={plans} openBot={openBot} />
          )}
        </section>
      </main>
    </>
  );
}

function Profile({ account, payments, plans, openBot }) {
  const days = account.days_left;
  const state =
    !account.enabled
      ? "выключен"
      : days === null
        ? "бессрочный"
        : days < 0
          ? `закончился ${Math.abs(days)} дн. назад`
          : days === 0
            ? "заканчивается сегодня"
            : days <= 3
              ? `осталось ${days} дн.`
              : `осталось ${days} дн.`;

  return (
    <>
      <p style={{ margin: 0 }}>
        <b>{account.label}</b> · <span className={days !== null && days <= 3 ? "pill warn" : "pill ok"}>{state}</span>
      </p>
      {account.valid_until && (
        <p className="hint" style={{ margin: "8px 0 0" }}>
          Действует до {new Date(account.valid_until).toLocaleDateString("ru-RU")}
        </p>
      )}

      {account.last_payment && (
        <p className="hint" style={{ margin: "4px 0 0" }}>
          Последняя оплата:{" "}
          {account.last_payment.amount} ₽ · {account.last_payment.days} дн. ·{" "}
          {new Date(account.last_payment.paid_at).toLocaleDateString("ru-RU")}
        </p>
      )}

      {payments.length > 0 && (
        <table style={{ marginTop: 14 }}>
          <thead>
            <tr>
              <th>Сумма</th>
              <th>Дней</th>
              <th>Статус</th>
              <th>Дата</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p, index) => (
              <tr key={index}>
                <td className="mono">{p.amount} ₽</td>
                <td>{p.days}</td>
                <td>{p.status === "paid" ? "оплачено" : p.status === "pending" ? "ожидает" : "отменено"}</td>
                <td>{new Date(p.paid_at || p.created_at).toLocaleDateString("ru-RU")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
        {plans.map((plan) => (
          <button
            key={plan.days}
            className="primary"
            onClick={() => openBot(`buy_${plan.days}`)}
          >
            Продлить · {plan.days} дн. — {plan.price} ₽
          </button>
        ))}
      </div>
    </>
  );
}
