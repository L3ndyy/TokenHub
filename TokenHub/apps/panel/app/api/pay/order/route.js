import { query } from "../../../../lib/db";
import { parsePlans, planForDays } from "../../../../lib/plans";
import { createPlategaPayment, METHOD_LABELS, plategaConfigured } from "../../../../lib/platega";
import { MAX_PAYMENT_RUB } from "../../../../lib/payments";
import { notify } from "../../../../lib/notify";
import { esc } from "../../../../lib/messages";

// Public checkout from the landing page. While Platega credentials are not configured
// the endpoint only logs the attempt and returns the placeholder message — no real
// transaction is created. Once configured, it creates a pending order and a Platega
// payment (the webhook then issues the key).
export const dynamic = "force-dynamic";

const PLACEHOLDER_MESSAGE =
  "Платёжная система ещё не подключена. Попробуйте позже или напишите в поддержку.";

export async function POST(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  let cfg = {};
  try {
    const rows = await query(
      `select key, value from config where key in ('plans', 'price', 'days')`,
    );
    cfg = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  } catch {
    // Как и главная: при недоступной БД используем базовый тариф.
  }
  const plans = parsePlans(
    cfg.plans,
    Number.parseInt(cfg.price ?? "500", 10) || 500,
    Number.parseInt(cfg.days ?? "30", 10) || 30,
  );
  const requested = Number.parseInt(body?.days ?? "", 10);
  const plan = planForDays(plans, requested);
  if (!plan) {
    return Response.json(
      { ok: false, error: "unknown_plan", message: "Тариф не найден. Обновите страницу." },
      { status: 400 },
    );
  }
  if (plan.price > MAX_PAYMENT_RUB) {
    return Response.json(
      {
        ok: false,
        error: "amount_limit",
        message: `Сумма выше лимита одной оплаты (${MAX_PAYMENT_RUB} ₽).`,
      },
      { status: 400 },
    );
  }

  const configured = plategaConfigured();
  console.log(`[checkout] attempt plan=${plan.days}d price=${plan.price} platega=${configured ? "on" : "off"}`);

  if (!configured) {
    return Response.json({
      ok: true,
      mode: "placeholder",
      message: PLACEHOLDER_MESSAGE,
      days: plan.days,
      price: plan.price,
    });
  }

  const method = String(body?.method ?? "sbp");
  if (!METHOD_LABELS[method]) {
    return Response.json(
      { ok: false, error: "unknown_method", message: "Выберите способ оплаты." },
      { status: 400 },
    );
  }

  let paymentId = null;
  try {
    const created = await query(
      `insert into payments (label, amount, kopecks, days) values ($1, $2, $3, $4) returning id`,
      ["Покупка с сайта", plan.price, 0, plan.days],
    );
    paymentId = created[0].id;
    const payment = {
      id: paymentId,
      label: "Покупка с сайта",
      amount: plan.price,
      kopecks: 0,
      days: plan.days,
    };
    const transaction = await createPlategaPayment({ payment, method });
    await query(
      `update payments
          set platega_id = $2, platega_url = $3, platega_status = 'PENDING', payment_method = $4
        where id = $1 and status = 'pending'`,
      [paymentId, transaction.id, transaction.redirect, method],
    );
    await notify(
      `<b>Новый заказ с сайта</b>\n` +
        `Заказ #${paymentId} · ${plan.days} дн. · <b>${plan.price} ₽</b>\n` +
        `Способ: ${esc(METHOD_LABELS[method])}. Доступ активируется автоматически после подтверждения; ` +
        `ключ придёт администратору для передачи клиенту.`,
    );
    return Response.json({ ok: true, mode: "redirect", redirect: transaction.redirect });
  } catch (error) {
    if (paymentId) {
      await query(`update payments set status = 'cancelled' where id = $1 and status = 'pending'`, [
        paymentId,
      ]).catch(() => {});
    }
    await notify(
      `<b>Platega: не удалось создать платёж с сайта</b>\n` +
        `Заказ #${paymentId ?? "—"} · ${plan.days} дн. · ${plan.price} ₽\n` +
        `<code>${esc(String(error?.message ?? error))}</code>`,
    );
    return Response.json(
      {
        ok: false,
        error: "platega_failed",
        message:
          "Платёжная система не ответила. Попробуйте ещё раз через минуту или напишите в поддержку.",
      },
      { status: 502 },
    );
  }
}
