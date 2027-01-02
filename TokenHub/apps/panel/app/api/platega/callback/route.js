import { query } from "../../../../lib/db";
import { esc } from "../../../../lib/messages";
import { orderTotalText, processPlategaStatus, sendPaidNotice } from "../../../../lib/payments";
import { notify, sendTelegram } from "../../../../lib/notify";
import { sameSecret } from "../../../../lib/secrets";

// Platega payment webhook. Every callback is authenticated by the merchant headers and
// applied idempotently: repeated delivery of CONFIRMED never issues a second key.
// The public HTTPS URL (https://panel.postroenie.online/api/platega/callback) is set in
// the Platega dashboard; the request itself does not carry it.
export const dynamic = "force-dynamic";

export async function POST(request) {
  const merchant = process.env.PLATEGA_MERCHANT_ID ?? "";
  const secret = process.env.PLATEGA_SECRET ?? "";
  if (!merchant || !secret) {
    return Response.json({ ok: false, error: "platega_not_configured" }, { status: 503 });
  }

  if (
    !sameSecret(request.headers.get("x-merchantid"), merchant) ||
    !sameSecret(request.headers.get("x-secret"), secret)
  ) {
    return Response.json({ ok: false }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }

  const plategaId = String(body?.id ?? "").trim();
  const payload = String(body?.payload ?? "");
  const paymentId = payload.startsWith("th:") ? payload.slice(3) : "";

  let rows = [];
  if (plategaId) {
    rows = await query(`select * from payments where platega_id = $1 limit 1`, [plategaId]);
  }
  if (!rows.length && paymentId) {
    rows = await query(`select * from payments where id::text = $1 limit 1`, [paymentId]);
  }
  if (!rows.length) {
    await notify(
      `<b>Platega: неизвестный платёж</b>\n` +
        `id: <code>${esc(plategaId || "—")}</code>\n` +
        `payload: <code>${esc(payload || "—")}</code>\n` +
        `status: <b>${esc(body?.status ?? "—")}</b>`,
    );
    return Response.json({ ok: true, matched: false });
  }

  let payment = rows[0];
  if (!payment.platega_id && plategaId) {
    try {
      await query(
        `update payments set platega_id = $2 where id = $1 and platega_id is null`,
        [payment.id, plategaId],
      );
      payment = { ...payment, platega_id: plategaId };
    } catch (error) {
      // A concurrent callback already linked this transaction to another order.
      if (error?.code !== "23505") throw error;
      const linked = await query(`select * from payments where platega_id = $1 limit 1`, [
        plategaId,
      ]);
      if (linked.length) payment = linked[0];
    }
  }

  const outcome = await processPlategaStatus(payment, body);

  if (outcome.outcome === "paid") {
    await sendPaidNotice(outcome);
  } else if (outcome.outcome === "cancelled") {
    if (outcome.payment?.telegram_id) {
      await sendTelegram(
        outcome.payment.telegram_id,
        `<b>Платёж не прошёл</b>\nЗаказ #${outcome.payment.id} отменён платёжной системой.\n\n` +
          `Деньги не списаны. Можно попробовать ещё раз или выбрать другой способ оплаты.`,
        [[{ text: "Попробовать снова", callback_data: `c:buy:${outcome.payment.days}` }]],
      );
    }
  } else if (outcome.outcome === "amount_mismatch") {
    await notify(
      `<b>Platega: сумма не совпадает</b>\n` +
        `Заказ #${payment.id} · ${esc(payment.label)}\n` +
        `Ожидалось: ${esc(orderTotalText(payment))}, пришло: ${esc(body?.amount ?? "—")} ${esc(body?.currency ?? "")}\n` +
        `Статус: <b>${esc(body?.status ?? "—")}</b>. Доступ не выдан — проверьте платёж вручную.`,
    );
  } else if (outcome.outcome === "not_pending") {
    await notify(
      `<b>Platega: оплата по закрытому заказу</b>\n` +
        `Заказ #${payment.id} · ${esc(payment.label)} · ${esc(orderTotalText(payment))}\n` +
        `Статус заказа: <b>${esc(payment.status)}</b>, Platega: <b>${esc(body?.status ?? "—")}</b>.\n` +
        `Доступ не выдан автоматически — проверьте вручную.`,
    );
  } else if (
    outcome.outcome === "noted" &&
    outcome.status &&
    outcome.status !== "PENDING" &&
    outcome.status !== "CHARGEBACKED" &&
    outcome.status !== "PARTIALLY_REFUNDED"
  ) {
    await notify(
      `<b>Platega: статус платежа</b>\n` +
        `Заказ #${payment.id} · ${esc(payment.label)} · ${esc(orderTotalText(payment))}\n` +
        `Статус: <b>${esc(outcome.status)}</b>.`,
    );
  }

  return Response.json({ ok: true });
}

export async function GET() {
  return Response.json({ ok: true });
}
