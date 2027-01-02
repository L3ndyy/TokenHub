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

function haptic(kind = "light") {
  try {
    const hf = window.Telegram?.WebApp?.HapticFeedback;
    if (!hf) return;
    if (kind === "success" || kind === "error" || kind === "warning") {
      hf.notificationOccurred?.(kind);
    } else {
      hf.impactOccurred?.(kind);
    }
  } catch {
    // Haptics are optional: old clients and browsers without Telegram just ignore them.
  }
}

function parseHex(value) {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || "").trim());
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((char) => char + char)
      .join("");
  }
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

function rgbString(rgb, alpha = 1) {
  return alpha >= 1
    ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
    : `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function rgbHex(rgb) {
  return `#${rgb.map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0")).join("")}`;
}

/** Mixes `weight` of a into b; used to derive borders and soft surfaces from themeParams. */
function mixRgb(a, b, weight) {
  return a.map((value, index) => Math.round(value * weight + b[index] * (1 - weight)));
}

/**
 * Telegram passes the client palette in themeParams. The cabinet follows it (light or
 * dark), and falls back to its own dark palette when the app is opened outside Telegram.
 */
function telegramTheme() {
  const tg = window.Telegram?.WebApp;
  const p = tg?.themeParams || {};
  const bgRgb = parseHex(p.bg_color) || parseHex(p.secondary_bg_color) || [15, 17, 21];
  const bg = rgbString(bgRgb);
  const luminance = (bgRgb[0] * 0.299 + bgRgb[1] * 0.587 + bgRgb[2] * 0.114) / 255;
  const light = luminance > 0.55;

  const cardRgb =
    parseHex(p.section_bg_color) ||
    parseHex(p.secondary_bg_color) ||
    (light ? [255, 255, 255] : [26, 30, 39]);
  const textRgb = parseHex(p.text_color) || (light ? [24, 27, 34] : [232, 234, 240]);
  const mutedRgb =
    parseHex(p.subtitle_text_color) ||
    parseHex(p.hint_color) ||
    (light ? [95, 102, 118] : [153, 161, 179]);
  const accentRgb =
    parseHex(p.button_color) ||
    parseHex(p.accent_text_color) ||
    parseHex(p.link_color) ||
    (light ? [109, 40, 217] : [139, 92, 246]);
  const linkRgb = parseHex(p.link_color) || accentRgb;
  const dangerRgb =
    parseHex(p.destructive_text_color) || (light ? [220, 38, 38] : [248, 113, 113]);
  const okRgb = light ? [4, 120, 87] : [52, 211, 153];
  const warnRgb = light ? [180, 83, 9] : [251, 191, 36];

  const borderRgb = mixRgb(textRgb, bgRgb, light ? 0.14 : 0.16);
  const text2 = mixRgb(textRgb, bgRgb, light ? 0.8 : 0.78);
  const subtle = mixRgb(textRgb, bgRgb, light ? 0.06 : 0.08);
  const strong = mixRgb(textRgb, bgRgb, light ? 0.24 : 0.24);
  const cardRgbSafe = cardRgb;
  const accentSoft = mixRgb(accentRgb, cardRgbSafe, light ? 0.14 : 0.22);

  const vars = {
    "--tg-bg": bg,
    "--tg-card": rgbString(cardRgbSafe),
    "--tg-border": rgbString(borderRgb),
    "--tg-border-strong": rgbString(strong),
    "--tg-text": rgbString(textRgb),
    "--tg-text-2": rgbString(text2),
    "--tg-muted": rgbString(mutedRgb),
    "--tg-accent": rgbString(accentRgb),
    "--tg-accent-strong": rgbString(mixRgb(accentRgb, [0, 0, 0], 0.82)),
    "--tg-accent-text": p.button_text_color || "#fff",
    "--tg-accent-soft": rgbString(accentSoft),
    "--tg-link": rgbString(linkRgb),
    "--tg-ok": rgbString(okRgb),
    "--tg-ok-soft": rgbString(okRgb, light ? 0.1 : 0.12),
    "--tg-ok-border": rgbString(okRgb, light ? 0.32 : 0.28),
    "--tg-on-ok": light ? "#ffffff" : "#052e16",
    "--tg-warn": rgbString(warnRgb),
    "--tg-warn-soft": rgbString(warnRgb, light ? 0.1 : 0.12),
    "--tg-warn-border": rgbString(warnRgb, light ? 0.32 : 0.28),
    "--tg-danger": rgbString(dangerRgb),
    "--tg-danger-soft": rgbString(dangerRgb, light ? 0.1 : 0.12),
    "--tg-danger-border": rgbString(dangerRgb, light ? 0.32 : 0.28),
    "--tg-subtle": rgbString(subtle),
    "--tg-track": rgbString(mixRgb(textRgb, bgRgb, light ? 0.12 : 0.18)),
    "--tg-glow": rgbString(accentRgb, light ? 0.1 : 0.22),
    "--tg-hero-border": rgbString(mixRgb(accentRgb, bgRgb, light ? 0.35 : 0.55)),
    "--tg-hero-bg": `radial-gradient(90% 90% at 100% 0%, ${rgbString(
      accentRgb,
      light ? 0.14 : 0.28,
    )}, transparent 60%), linear-gradient(145deg, ${rgbString(
      mixRgb(accentRgb, cardRgbSafe, light ? 0.12 : 0.22),
    )} 0%, ${rgbString(cardRgbSafe)} 58%, ${rgbString(mixRgb(cardRgbSafe, bgRgb, 0.5))} 100%)`,
    "--tg-hero-danger-bg": `radial-gradient(90% 90% at 100% 0%, ${rgbString(
      dangerRgb,
      light ? 0.12 : 0.18,
    )}, transparent 60%), linear-gradient(145deg, ${rgbString(
      mixRgb(dangerRgb, cardRgbSafe, light ? 0.08 : 0.18),
    )} 0%, ${rgbString(cardRgbSafe)} 58%, ${rgbString(mixRgb(cardRgbSafe, bgRgb, 0.5))} 100%)`,
    "--tg-nav-bg": rgbString(mixRgb(cardRgbSafe, bgRgb, 0.94), 0.92),
    "--tg-warn-text": light ? "#92400e" : "#fde68a",
    "--tg-danger-text": light ? "#991b1b" : "#fecaca",
  };

  try {
    tg?.setHeaderColor?.(rgbHex(bgRgb));
    tg?.setBackgroundColor?.(rgbHex(bgRgb));
  } catch {
    // Older Telegram clients may not support every appearance method.
  }
  if (typeof document !== "undefined") {
    document.body.style.background = bg;
    document.documentElement.style.background = bg;
  }
  return { mode: light ? "light" : "dark", vars };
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
  const [tgTheme, setTgTheme] = useState({ mode: "dark", vars: {} });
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

  // Theme can only be read once the Telegram SDK script has loaded (it is injected after
  // hydration), and it changes when the user flips Telegram's appearance setting.
  useEffect(() => {
    let timer = null;
    let timeout = null;
    let subscribed = null;
    const onChange = () => setTgTheme(telegramTheme());
    const apply = () => {
      const tg = window.Telegram?.WebApp;
      if (!tg) return false;
      setTgTheme(telegramTheme());
      if (subscribed !== tg) {
        try {
          tg.onEvent?.("themeChanged", onChange);
          subscribed = tg;
        } catch {
          // Older clients do not expose theme events.
        }
      }
      return true;
    };
    if (!apply()) {
      timer = setInterval(() => {
        if (apply()) {
          clearInterval(timer);
          timer = null;
        }
      }, 150);
      timeout = setTimeout(() => {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
      }, 5000);
    }
    return () => {
      if (timer) clearInterval(timer);
      if (timeout) clearTimeout(timeout);
      try {
        subscribed?.offEvent?.("themeChanged", onChange);
      } catch {
        // ignore older clients
      }
    };
  }, []);

  // Telegram BackButton: on a secondary tab it returns to Главная, on Главная it hides.
  useEffect(() => {
    const back = window.Telegram?.WebApp?.BackButton;
    if (!back) return;
    if (tab === "home") {
      try {
        back.hide?.();
      } catch {
        // ignore older clients
      }
      return;
    }
    const onBack = () => {
      haptic("light");
      setTab("home");
    };
    try {
      back.show?.();
      back.onClick?.(onBack);
    } catch {
      // ignore older clients
    }
    return () => {
      try {
        back.offClick?.(onBack);
      } catch {
        // ignore older clients
      }
    };
  }, [tab]);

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
    haptic("medium");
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
          haptic("error");
          setBuyError(
            result.message ||
              "Не удалось оформить заказ. Попробуйте ещё раз или напишите в поддержку.",
          );
          return;
        }
        if (result.mode === "redirect" && result.redirect) {
          haptic("success");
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
        haptic("error");
        setBuyError(
          result.message ||
            "Не удалось создать заказ. Попробуйте ещё раз или напишите в поддержку.",
        );
        return;
      }
      if (result.mode === "redirect" && result.redirect) {
        haptic("success");
        openLink(result.redirect);
        return;
      }
      if (result.mode === "bot") {
        openBot(result.bot_start || `buy_${days}`);
        return;
      }
      setBuyError("Не удалось перейти к оплате. Попробуйте ещё раз.");
    } catch {
      haptic("error");
      setBuyError("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.");
    } finally {
      setBuying(false);
    }
  };

  const buyExtra = async () => {
    haptic("medium");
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
      <div className="tgapp" data-tg-theme={tgTheme.mode} style={tgTheme.vars}>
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
              onClick={() => {
                haptic("light");
                setTab(item.id);
              }}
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
  const usedPct = Number(weekly.usedPct);
  const hasPct = Number.isFinite(usedPct);
  const leftPct = hasPct ? Math.max(0, Math.min(100, Math.round(100 - usedPct))) : 0;
  const millions = (value) => {
    const n = Number(value);
    if (n > 0 && n < 100_000) return "меньше 0,1";
    return (n / 1_000_000).toLocaleString("ru-RU", { maximumFractionDigits: 1 });
  };
  const total = millions(weekly.limitTokens);
  const left = millions(weekly.remainingTokens);
  return (
    <section className="tg-card tg-weekly" aria-label="Недельный лимит">
      <div className="tg-pay-top">
        <h3>Недельный лимит</h3>
        <span className={`tg-pill ${weekly.exhausted ? "warn" : "ok"}`}>
          {hasPct ? `${leftPct}%` : "—"}
        </span>
      </div>
      <p className="tg-weekly-value">
        осталось <b>{hasPct ? `${leftPct}%` : "—"}</b> ≈ <b>{left} млн</b> из {total} млн
      </p>
      <div
        className="tg-progress tg-progress-lg"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={leftPct}
        aria-label="Остаток недельного лимита"
      >
        <span style={{ width: `${leftPct}%` }} />
      </div>
      <div className="tg-weekly-foot">
        <span>
          {weekly.resetAt
            ? `Сброс лимита: ${dateText(weekly.resetAt)}`
            : "Ключ обновляется раз в неделю"}
        </span>
        {weekly.keyCount > 1 && <span>ключей: {weekly.keyCount}</span>}
      </div>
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

      <WeeklyCard weekly={data.weekly} />

      {info.tone !== "ok" && (
        <div className={`tg-alert${urgent ? " danger" : ""}`}>
          <div>
            <b>{info.title}</b>
            {info.detail}
          </div>
        </div>
      )}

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
  const bestDiscount = Math.max(0, ...plans.map((plan) => planDiscount(plan, basePlan)));

  const onPlanKeyDown = (event, index) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
    if (!keys.includes(event.key) || plans.length < 2) return;
    event.preventDefault();
    haptic("light");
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
          const savings = Math.max(
            0,
            Math.round((basePlan.price / basePlan.days) * plan.days - plan.price),
          );
          const featured = discount > 0 && discount === bestDiscount;
          const selected = plan.days === activePlan.days;
          return (
            <button
              type="button"
              key={plan.days}
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              className={`tg-plan tg-plan-btn${featured ? " tg-plan-featured" : ""}${
                selected ? " tg-plan-selected" : ""
              }`}
              onClick={() => {
                haptic("light");
                setSelectedDays(plan.days);
              }}
              onKeyDown={(event) => onPlanKeyDown(event, index)}
            >
              <span className="tg-plan-main">
                <span className="tg-plan-days-row">
                  <span className="tg-plan-days">
                    {plan.days} {plural(plan.days, ["день", "дня", "дней"])}
                  </span>
                  {discount > 0 && (
                    <span className="tg-plan-badge">−{discount}% · выгодно</span>
                  )}
                </span>
                <span className="tg-plan-per">{planPerMonth(plan)} ₽/мес</span>
                {savings > 0 && (
                  <span className="tg-plan-save">
                    экономия {savings.toLocaleString("ru-RU")} ₽
                  </span>
                )}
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
                onClick={() => {
                  haptic("light");
                  setMethod(id);
                }}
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
        <HowtoCard openBot={openBot} />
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

      <HowtoCard openBot={openBot} />

      <AboutCard />
    </>
  );
}

function HowtoCard({ openBot }) {
  return (
    <section className="tg-card tg-steps">
      <h3>Как подключить</h3>
      <ol>
        <li>Скопируйте ключ <code>thub_…</code> из чата с ботом — в кабинете он не показывается.</li>
        <li>Откройте TokenHub → экран активации.</li>
        <li>Вставьте ключ и нажмите «Активировать» — приложение подтянет настройки само.</li>
      </ol>
      <button
        type="button"
        className="tg-btn tg-btn-secondary tg-btn-sm"
        style={{ marginTop: 12 }}
        onClick={() => openBot()}
      >
        Открыть бота
      </button>
    </section>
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
