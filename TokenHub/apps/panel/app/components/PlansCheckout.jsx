"use client";

// Публичное оформление заказа на главной: выбор тарифа, точная цена и кнопка оплаты.
// Если Platega ещё не подключена, кнопка остаётся активной и показывает заглушку.
import { useState } from "react";
import { planDiscount, planPerMonth } from "../../lib/plans";

function plural(n, forms) {
  const value = Math.abs(Number(n) || 0);
  const tens = value % 100;
  const last = value % 10;
  if (tens > 10 && tens < 20) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

export default function PlansCheckout({ plans, bestIndex, plategaEnabled, supportUrl }) {
  const [selectedDays, setSelectedDays] = useState(plans[0]?.days ?? null);
  const [method, setMethod] = useState("sbp");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const activePlan = plans.find((plan) => plan.days === selectedDays) ?? plans[0];

  const choosePlan = (days) => {
    setSelectedDays(days);
    setMessage("");
    setError("");
  };

  const onPlanKeyDown = (event, index) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
    if (!keys.includes(event.key) || plans.length < 2) return;
    event.preventDefault();
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
    const next = (index + step + plans.length) % plans.length;
    choosePlan(plans[next].days);
    event.currentTarget
      .closest('[role="radiogroup"]')
      ?.querySelectorAll('[role="radio"]')
      [next]?.focus();
  };

  const buy = async () => {
    if (!activePlan || busy) {
      return;
    }
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/pay/order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ days: activePlan.days, method }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        setError(
          result.message ||
            "Не удалось оформить заказ. Попробуйте ещё раз или напишите в поддержку.",
        );
        return;
      }
      if (result.mode === "redirect" && result.redirect) {
        window.location.href = result.redirect;
        return;
      }
      setMessage(
        result.message ||
          "Платёжная система ещё не подключена. Попробуйте позже или напишите в поддержку.",
      );
    } catch {
      setError("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="plans" role="radiogroup" aria-label="Тарифы">
        {plans.map((plan, index) => {
          const discount = planDiscount(plan, plans[0]);
          const selected = plan.days === activePlan?.days;
          return (
            <button
              type="button"
              key={plan.days}
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              className={`plan plan-btn${index === bestIndex && plans.length > 1 ? " featured" : ""}${
                selected ? " selected" : ""
              }`}
              onClick={() => choosePlan(plan.days)}
              onKeyDown={(event) => onPlanKeyDown(event, index)}
            >
              <span className="plan-days">
                {plan.days} {plural(plan.days, ["день", "дня", "дней"])}
                {index === bestIndex && plans.length > 1 && discount > 0 && (
                  <span className="pill warn">−{discount}%</span>
                )}
              </span>
              <span className="plan-price">{plan.price.toLocaleString("ru-RU")} ₽</span>
              <span className="plan-meta">{planPerMonth(plan)} ₽ в месяц</span>
            </button>
          );
        })}
      </div>

      {activePlan && (
        <section className="checkout" aria-label="Оформление заказа">
          <div className="checkout-head">
            <div>
              <h3>Оформление заказа</h3>
              <p>
                Доступ к Token Hub · {activePlan.days}{" "}
                {plural(activePlan.days, ["день", "дня", "дней"])} · OpenCode через прокси
              </p>
            </div>
            <div className="checkout-price">{activePlan.price.toLocaleString("ru-RU")} ₽</div>
          </div>

          {plategaEnabled && (
            <div className="checkout-methods" role="group" aria-label="Способ оплаты">
              {[
                ["sbp", "СБП"],
                ["crypto", "Криптовалюта"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`checkout-method${method === id ? " active" : ""}`}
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
            className="primary checkout-buy"
            disabled={busy}
            onClick={buy}
          >
            {busy
              ? "Создаём заказ…"
              : plategaEnabled
                ? `Оплатить ${activePlan.price.toLocaleString("ru-RU")} ₽`
                : `Купить за ${activePlan.price.toLocaleString("ru-RU")} ₽`}
          </button>

          {message && (
            <div className="checkout-notice" role="status">
              <b>Оплата пока недоступна</b>
              <span>{message}</span>
              {supportUrl && (
                <a href={supportUrl} target="_blank" rel="noopener noreferrer">
                  Написать в поддержку
                </a>
              )}
            </div>
          )}
          {error && (
            <div className="checkout-notice danger" role="alert">
              <b>Не удалось оформить заказ</b>
              <span>{error}</span>
              <span className="checkout-notice-actions">
                <button type="button" onClick={buy} disabled={busy}>
                  Повторить
                </button>
                {supportUrl && (
                  <a href={supportUrl} target="_blank" rel="noopener noreferrer">
                    Написать в поддержку
                  </a>
                )}
              </span>
            </div>
          )}

          <p className="hint">
            Ключ приходит в чат сразу после подтверждения, обычно 1–2 минуты; при ручной проверке —
            до часа. Недельный лимит — 75 млн токенов на ключ, ключ и лимит обновляются раз в
            неделю.
          </p>
        </section>
      )}
    </>
  );
}
