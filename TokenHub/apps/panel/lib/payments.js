import { hashAccessKey, newAccessKey, query, transaction } from "./db";
import { encryptSecret } from "./secrets";
import { esc, dateText } from "./messages";
import { editTelegramMessage, notify, sendTelegram } from "./notify";

export const MAX_PAYMENT_RUB = 10000;
export const APP_DOWNLOAD_URL = "https://github.com/L3ndyy/TokenHub/releases/latest";

export const paymentTotal = (payment) =>
  Math.round(Number(payment.amount) * 100 + Number(payment.kopecks || 0)) / 100;

export const orderTotalText = (payment) =>
  `${payment.amount}${payment.kopecks ? `,${String(payment.kopecks).padStart(2, "0")}` : ""} ₽`;

/**
 * Marks a pending order as paid and gives the client access. One DB transaction with a
 * row lock: a repeated callback or double tap can never issue two keys or extend twice.
 * Returns null when the order was already handled.
 */
export async function fulfillPendingPayment(paymentId) {
  let result = null;
  try {
    await transaction(async (q) => {
      const current = (
        await q(`select * from payments where id = $1 and status = 'pending' for update`, [paymentId])
      )[0];
      if (!current) {
        throw new Error("already_processed");
      }

      if (current.renew_access_key_id) {
        // Продление не включает ключ, выключенный администратором: он остаётся под
        // контролем админа, иначе оплата обходила бы блокировку.
        await q(
          `update access_keys
              set valid_until = greatest(coalesce(valid_until, now()), now()) + ($2 || ' days')::interval,
                  reminder_stage = 0
            where id = $1`,
          [current.renew_access_key_id, String(current.days)],
        );
        await q(`update payments set status = 'paid', paid_at = now() where id = $1`, [current.id]);
        const acc = (
          await q(`select label, valid_until, telegram_id from access_keys where id = $1`, [
            current.renew_access_key_id,
          ])
        )[0];
        result = {
          payment: current,
          account: acc ?? { label: current.label, telegram_id: current.telegram_id },
          until: acc?.valid_until ? new Date(acc.valid_until) : null,
          key: null,
        };
        return;
      }

      const key = newAccessKey();
      const until = new Date(Date.now() + current.days * 86400000);
      const created = await q(
        `insert into access_keys (key_hash, hint, label, key_cipher, valid_until, telegram_id)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [
          hashAccessKey(key),
          key.slice(-4),
          current.label,
          encryptSecret(key),
          until.toISOString(),
          current.telegram_id ?? null,
        ],
      );
      await q(
        `update payments set status = 'paid', paid_at = now(), access_key_id = $2 where id = $1`,
        [current.id, created[0]?.id],
      );
      result = {
        payment: current,
        account: { label: current.label, telegram_id: current.telegram_id, valid_until: until },
        until,
        key,
      };
    });
  } catch (error) {
    if (String(error?.message ?? error) === "already_processed") {
      return null;
    }
    throw error;
  }
  return result;
}

export async function releasePromo(payment) {
  if (payment?.promo_code) {
    await query(
      `update promo_codes set used = greatest(0, used - 1) where upper(code) = upper($1)`,
      [payment.promo_code],
    );
  }
}

/**
 * Applies a Platega status to an order idempotently. CONFIRMED credits the order once
 * (and only when the amount/currency match exactly); CANCELED closes a pending order;
 * CHARGEBACKED/PARTIALLY_REFUNDED revoke the linked account once and notify the admin;
 * other final statuses are recorded for the administrator.
 */
export async function processPlategaStatus(payment, tx) {
  const status = String(tx?.status ?? "").toUpperCase();
  if (status) {
    await query(`update payments set platega_status = $2 where id = $1`, [payment.id, status]);
  }

  if (status === "CONFIRMED") {
    // Callback carries amount/currency at the top level, GET /transaction/{id} nests
    // them in paymentDetails — support both shapes. Fail closed: missing/foreign
    // currency or a missing/non-numeric amount never credits the order.
    const details = tx?.paymentDetails ?? {};
    const currency = String(tx?.currency ?? details.currency ?? "").trim().toUpperCase();
    const amountValue = tx?.amount ?? details.amount;
    const expected = paymentTotal(payment);
    const received =
      amountValue === null || amountValue === undefined || amountValue === ""
        ? NaN
        : Number(amountValue);
    if (
      currency !== "RUB" ||
      !Number.isFinite(expected) ||
      expected <= 0 ||
      !Number.isFinite(received) ||
      Math.abs(received - expected) > 0.005
    ) {
      return {
        outcome: "amount_mismatch",
        payment,
        expected,
        received: Number.isFinite(received) ? received : amountValue ?? null,
        currency,
      };
    }
    if (payment.status === "paid") {
      return { outcome: "already_paid", payment };
    }
    if (payment.status !== "pending") {
      return { outcome: "not_pending", payment };
    }
    const result = await fulfillPendingPayment(payment.id);
    if (!result) {
      return { outcome: "already_paid", payment };
    }
    return { outcome: "paid", ...result };
  }

  if (status === "CANCELED") {
    const rows = await query(
      `update payments set status = 'cancelled'
        where id = $1 and status = 'pending'
        returning telegram_id, label, days, promo_code`,
      [payment.id],
    );
    await releasePromo(rows[0]);
    const current = rows[0] ?? payment;
    return {
      outcome: rows[0] ? "cancelled" : "already_processed",
      payment: { ...payment, ...current },
    };
  }

  if (status === "CHARGEBACKED" || status === "PARTIALLY_REFUNDED") {
    const nextStatus = status === "CHARGEBACKED" ? "chargebacked" : "refunded";
    // A status transition is the idempotency guard: repeated callbacks do nothing.
    const updated = await query(
      `update payments set status = $2
        where id = $1 and status is distinct from $2
        returning id`,
      [payment.id, nextStatus],
    );
    if (!updated.length) {
      return { outcome: "already_handled", payment, status };
    }

    let keyId = payment.renew_access_key_id ?? payment.access_key_id ?? null;
    if (!keyId && payment.telegram_id) {
      keyId =
        (
          await query(
            `select id from access_keys
              where telegram_id = $1 and deleted_at is null
              order by created_at desc limit 1`,
            [payment.telegram_id],
          )
        )[0]?.id ?? null;
    }

    let revoked = null;
    if (keyId) {
      revoked =
        (
          await query(
            `update access_keys
                set enabled = false,
                    valid_until = case
                      when valid_until is null then null
                      else least(valid_until, now())
                    end
              where id = $1 and deleted_at is null
              returning id, label, telegram_id`,
            [keyId],
          )
        )[0] ?? null;
    }

    await notify(
      `<b>Platega: ${status === "CHARGEBACKED" ? "chargeback (возврат платежа)" : "частичный возврат"}</b>\n` +
        `Заказ #${esc(payment.id)} · ${esc(payment.label ?? "")} · ${esc(orderTotalText(payment))}\n` +
        (revoked
          ? `Доступ отозван: аккаунт «${esc(revoked.label)}» выключен.`
          : "Связанный аккаунт не найден — проверьте платёж вручную."),
    );
    return {
      outcome: status === "CHARGEBACKED" ? "chargeback" : "refund",
      payment,
      status,
      revoked,
    };
  }

  // DISPUTED, pending and other statuses: record and let the admin decide.
  return { outcome: "noted", payment, status };
}

/** Sends the key/renewal result to the client and the receipt note to the admin. */
export async function sendPaidNotice({ payment, account, until, key, source = "Platega" }) {
  const untilText = until ? new Date(until).toLocaleDateString("ru-RU") : dateText(until);
  const clientChat = payment.telegram_id ?? account?.telegram_id ?? null;
  const homeRows = [
    [{ text: "⬇️ Скачать приложение", url: APP_DOWNLOAD_URL }],
    [{ text: "Мой доступ", callback_data: "c:home" }],
  ];

  if (payment.renew_access_key_id) {
    if (clientChat) {
      const text =
        `<b>✅ Оплачено</b>\n` +
        `Доступ «${esc(account?.label ?? payment.label ?? "")}» продлён до <b>${untilText}</b>.\n\n` +
        `<a href="${APP_DOWNLOAD_URL}">Скачать последнюю версию приложения</a>\n\n` +
        `Спасибо!`;
      const edited = payment.chat_message_id
        ? await editTelegramMessage(clientChat, payment.chat_message_id, text, homeRows)
        : false;
      if (!edited) {
        await sendTelegram(clientChat, text, homeRows);
      }
    }

    await notify(
      `<b>Оплата получена</b> (${source})\n` +
        `${esc(account?.label ?? payment.label ?? "")} · ${esc(orderTotalText(payment))} · ${payment.days} дн.\n` +
        `Продлено до ${untilText}.\n` +
        `Чек: «Мой налог» → ${esc(orderTotalText(payment))}.`,
    );
    return;
  }

  if (clientChat) {
    const text =
      `<b>✅ Оплачено</b>\n` +
      `Ваш ключ доступа:\n<code>${key}</code>\n\n` +
      `Действует до <b>${untilText}</b>. ` +
      `Вставьте его в TokenHub на экране активации.\n\n` +
      `<a href="${APP_DOWNLOAD_URL}">Скачать последнюю версию приложения</a>`;
    const edited = payment.chat_message_id
      ? await editTelegramMessage(clientChat, payment.chat_message_id, text, homeRows)
      : false;
    if (!edited) {
      await sendTelegram(clientChat, text, homeRows);
    }
  }

  await notify(
    `<b>Оплата подтверждена</b> (${source})\n` +
      `${esc(payment.label)} · ${esc(orderTotalText(payment))}\n` +
      (clientChat
        ? "Ключ автоматически отправлен клиенту в Telegram.\n"
        : `Ключ доступа (отправьте клиенту): <code>${esc(key)}</code>\n`) +
      `Действует до ${untilText}.\n` +
      `Чек: «Мой налог» → ${esc(orderTotalText(payment))}.`,
  );
}
