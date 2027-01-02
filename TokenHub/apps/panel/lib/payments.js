import { hashAccessKey, newAccessKey, query, transaction } from "./db";
import { decryptSecret, encryptSecret } from "./secrets";
import { esc, dateText } from "./messages";
import { editTelegramMessage, notify, notifyOnce, sendTelegram } from "./notify";
import { getPlategaTransaction, plategaConfigured } from "./platega";

export const MAX_PAYMENT_RUB = 10000;
export const APP_DOWNLOAD_URL = "https://github.com/L3ndyy/TokenHub/releases/latest";
export const EXTRA_KEY_FIRST_RUB = 200;
export const EXTRA_KEY_RENEW_RUB = 100;
export const EXTRA_KEY_DAYS = 30;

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

      if (current.extra_key) {
        // Additional key attached to the same account: adds another upstream pool key
        // (another 75M weekly limit). The first purchase creates the assignment, a
        // renewal extends the paid expiry of that assignment.
        const accountId = current.renew_access_key_id;
        if (!accountId) {
          throw new Error("extra_key_without_account");
        }
        const existing = (
          await q(
            `select id from key_assignments
              where access_key_id = $1 and expires_at is not null
              order by expires_at desc limit 1 for update`,
            [accountId],
          )
        )[0];
        let until;
        if (existing) {
          const extended = (
            await q(
              `update key_assignments
                  set expires_at = greatest(coalesce(expires_at, now()), now()) + ($2 || ' days')::interval
                where id = $1
                returning expires_at`,
              [existing.id, String(current.days)],
            )
          )[0];
          until = extended?.expires_at ? new Date(extended.expires_at) : null;
        } else {
          const pool = (
            await q(
              `select p.id from private.key_pool p
                where p.enabled
                  and (p.expires_at is null or p.expires_at > now())
                  and not exists (select 1 from key_assignments a where a.pool_key_id = p.id)
                order by p.created_at
                limit 1
                for update of p skip locked`,
            )
          )[0];
          if (!pool) {
            throw new Error("no_pool_key");
          }
          until = new Date(Date.now() + current.days * 86400000);
          await q(
            `insert into key_assignments (pool_key_id, access_key_id, expires_at)
             values ($1, $2, $3)`,
            [pool.id, accountId, until.toISOString()],
          );
        }
        await q(`update payments set status = 'paid', paid_at = now() where id = $1`, [current.id]);
        const acc = (
          await q(`select label, valid_until, telegram_id from access_keys where id = $1`, [accountId])
        )[0];
        result = {
          payment: current,
          account: acc ?? { label: current.label, telegram_id: current.telegram_id },
          until,
          key: null,
          extraKey: true,
        };
        return;
      }

      if (current.renew_access_key_id) {
        // Продление не включает ключ, выключенный администратором: он остаётся под
        // контролем админа, иначе оплата обходила бы блокировку.
        const updated = await q(
          `update access_keys
              set valid_until = greatest(coalesce(valid_until, now()), now()) + ($2 || ' days')::interval,
                  reminder_stage = 0
            where id = $1 and deleted_at is null
            returning id, label, valid_until, telegram_id`,
          [current.renew_access_key_id, String(current.days)],
        );
        if (!updated.length) {
          // The account disappeared between checkout and payment: roll the order back
          // instead of marking a deleted key as paid.
          throw new Error("renew_account_missing");
        }
        await q(`update payments set status = 'paid', paid_at = now() where id = $1`, [current.id]);
        const acc = updated[0];
        result = {
          payment: current,
          account: acc,
          until: acc.valid_until ? new Date(acc.valid_until) : null,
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
    const message = String(error?.message ?? error);
    if (message === "already_processed") {
      return null;
    }
    if (message === "renew_account_missing") {
      return { missingAccount: true };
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
    if (result.missingAccount) {
      await notify(
        `<b>Platega: оплата по удалённому ключу</b>\n` +
          `Заказ #${payment.id} · ${esc(payment.label ?? "")} · ${esc(orderTotalText(payment))}\n` +
          `Связанный аккаунт удалён — доступ не выдан. Проверьте платёж вручную.`,
      );
      return { outcome: "account_missing", payment };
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
    // The status transition and the revocation commit together: a repeated callback sees
    // the new status and does nothing, while a failure mid-way rolls back and lets the
    // next retry finish the job instead of leaving the access active.
    let result = null;
    await transaction(async (q) => {
      const updated = await q(
        `update payments set status = $2
          where id = $1 and status is distinct from $2
          returning id`,
        [payment.id, nextStatus],
      );
      if (!updated.length) {
        return;
      }

      if (payment.extra_key) {
        let revokedExtra = null;
        if (payment.renew_access_key_id) {
          revokedExtra =
            (
              await q(
                `update key_assignments
                    set expires_at = least(coalesce(expires_at, now()), now())
                  where access_key_id = $1 and expires_at is not null and expires_at > now()
                  returning id`,
                [payment.renew_access_key_id],
              )
            )[0] ?? null;
        }
        result = { revokedExtra };
        return;
      }

      let keyId = payment.renew_access_key_id ?? payment.access_key_id ?? null;
      if (!keyId && payment.telegram_id) {
        keyId =
          (
            await q(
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
            await q(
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
      result = { revoked };
    });
    if (!result) {
      return { outcome: "already_handled", payment, status };
    }

    const reason = status === "CHARGEBACKED" ? "chargeback (возврат платежа)" : "частичный возврат";
    const headline =
      `<b>Platega: ${reason}</b>\n` +
      `Заказ #${esc(payment.id)} · ${esc(payment.label ?? "")} · ${esc(orderTotalText(payment))}\n`;
    if (payment.extra_key) {
      await notify(
        headline +
          (result.revokedExtra
            ? "Дополнительный ключ отключён."
            : "Активный дополнительный ключ не найден — проверьте платёж вручную."),
      );
      return {
        outcome: status === "CHARGEBACKED" ? "chargeback" : "refund",
        payment,
        status,
        revokedExtra: result.revokedExtra,
      };
    }

    await notify(
      headline +
        (result.revoked
          ? `Доступ отозван: аккаунт «${esc(result.revoked.label)}» выключен.`
          : "Связанный аккаунт не найден — проверьте платёж вручную."),
    );
    return {
      outcome: status === "CHARGEBACKED" ? "chargeback" : "refund",
      payment,
      status,
      revoked: result.revoked,
    };
  }

  // DISPUTED, pending and other statuses: record and let the admin decide.
  return { outcome: "noted", payment, status };
}

async function recordDelivery(payment, delivered) {
  if (!payment?.id) return;
  try {
    if (delivered) {
      await query(
        `update payments set delivered_at = now(), delivery_attempts = delivery_attempts + 1
          where id = $1 and delivered_at is null`,
        [payment.id],
      );
    } else {
      await query(
        `update payments set delivery_attempts = delivery_attempts + 1
          where id = $1 and delivered_at is null`,
        [payment.id],
      );
    }
  } catch {
    // Delivery bookkeeping must not break the payment flow.
  }
}

/** Sends the key/renewal result to the client and the receipt note to the admin. */
export async function sendPaidNotice({ payment, account, until, key, source = "Platega" }) {
  const untilText = until ? new Date(until).toLocaleDateString("ru-RU") : dateText(until);
  const clientChat = payment.telegram_id ?? account?.telegram_id ?? null;
  const homeRows = [
    [{ text: "⬇️ Скачать приложение", url: APP_DOWNLOAD_URL }],
    [{ text: "Мой доступ", callback_data: "c:home" }],
  ];

  if (payment.extra_key) {
    const adminText =
      `<b>Оплачен дополнительный ключ</b> (${source})\n` +
      `${esc(account?.label ?? payment.label ?? "")} · ${esc(orderTotalText(payment))} · ${payment.days} дн.\n` +
      `Действует до ${untilText}.\n` +
      `Чек: «Мой налог» → ${esc(orderTotalText(payment))}.`;
    let delivered;
    if (clientChat) {
      const text =
        `<b>✅ Дополнительный ключ подключён</b>\n` +
        `К аккаунту <b>${esc(account?.label ?? payment.label ?? "")}</b> добавлен ещё один ключ — недельный лимит увеличен.\n` +
        `Оплачен до <b>${untilText}</b>.\n\n` +
        `<a href="${APP_DOWNLOAD_URL}">Скачать приложение</a>\n\n` +
        `Продление дополнительного ключа — ${EXTRA_KEY_RENEW_RUB} ₽/мес в разделе «Мой доступ».`;
      const edited = payment.chat_message_id
        ? await editTelegramMessage(clientChat, payment.chat_message_id, text, homeRows)
        : false;
      delivered = edited || (await sendTelegram(clientChat, text, homeRows));
      await notify(adminText);
    } else {
      delivered = await notify(adminText);
    }
    await recordDelivery(payment, delivered);
    return delivered;
  }

  if (payment.renew_access_key_id) {
    const adminText =
      `<b>Оплата получена</b> (${source})\n` +
      `${esc(account?.label ?? payment.label ?? "")} · ${esc(orderTotalText(payment))} · ${payment.days} дн.\n` +
      `Продлено до ${untilText}.\n` +
      `Чек: «Мой налог» → ${esc(orderTotalText(payment))}.`;
    let delivered;
    if (clientChat) {
      const text =
        `<b>✅ Оплачено</b>\n` +
        `Доступ «${esc(account?.label ?? payment.label ?? "")}» продлён до <b>${untilText}</b>.\n\n` +
        `<a href="${APP_DOWNLOAD_URL}">Скачать последнюю версию приложения</a>\n\n` +
        `Спасибо!`;
      const edited = payment.chat_message_id
        ? await editTelegramMessage(clientChat, payment.chat_message_id, text, homeRows)
        : false;
      delivered = edited || (await sendTelegram(clientChat, text, homeRows));
      await notify(adminText);
    } else {
      delivered = await notify(adminText);
    }
    await recordDelivery(payment, delivered);
    return delivered;
  }

  let delivered;
  const adminText =
    `<b>Оплата подтверждена</b> (${source})\n` +
    `${esc(payment.label)} · ${esc(orderTotalText(payment))}\n` +
    (clientChat
      ? "Ключ автоматически отправлен клиенту в Telegram.\n"
      : `Ключ доступа (отправьте клиенту): <code>${esc(key)}</code>\n`) +
    `Действует до ${untilText}.\n` +
    `Чек: «Мой налог» → ${esc(orderTotalText(payment))}.`;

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
    delivered = edited || (await sendTelegram(clientChat, text, homeRows));
    await notify(adminText);
  } else {
    delivered = await notify(adminText);
  }
  await recordDelivery(payment, delivered);
  return delivered;
}

/**
 * Retries delivery of paid orders whose Telegram message never reached the client.
 * Runs from the daily cron; alerts the admin once an order failed three attempts.
 */
export async function retryUndeliveredPayments(limit = 20) {
  const rows = await query(
    `select * from payments
      where status = 'paid' and delivered_at is null
        and paid_at > now() - interval '3 days'
      order by paid_at
      limit $1`,
    [limit],
  );
  let delivered = 0;
  let failed = 0;
  for (const payment of rows) {
    try {
      const accountId = payment.renew_access_key_id ?? payment.access_key_id ?? null;
      const account = accountId
        ? (
            await query(
              `select id, label, valid_until, telegram_id, key_cipher
                 from access_keys where id = $1`,
              [accountId],
            )
          )[0] ?? null
        : null;
      if (!account) {
        failed += 1;
        continue;
      }
      let until = account.valid_until ? new Date(account.valid_until) : null;
      if (payment.extra_key) {
        const extra = (
          await query(
            `select expires_at from key_assignments
              where access_key_id = $1 and expires_at is not null
              order by expires_at desc limit 1`,
            [accountId],
          )
        )[0];
        until = extra?.expires_at ? new Date(extra.expires_at) : null;
      }
      let key = null;
      if (!payment.extra_key && !payment.renew_access_key_id && account.key_cipher) {
        try {
          key = decryptSecret(account.key_cipher);
        } catch {
          key = null;
        }
      }
      const ok = await sendPaidNotice({
        payment,
        account,
        until,
        key,
        source: "Повтор",
      });
      if (ok) delivered += 1;
      else failed += 1;
    } catch {
      failed += 1;
    }
  }

  const stuck = await query(
    `select id, label, amount, kopecks, delivery_attempts
       from payments
      where status = 'paid' and delivered_at is null
        and paid_at > now() - interval '3 days'
        and delivery_attempts >= 3
      order by paid_at
      limit 20`,
  );
  for (const row of stuck) {
    await notifyOnce(
      `undelivered:${row.id}`,
      `<b>Не доставлено клиенту</b>\n` +
        `Заказ #${row.id} · ${esc(row.label)} · ${esc(orderTotalText(row))}\n` +
        `Попыток: ${row.delivery_attempts}. Проверьте чат с ботом и отправьте ключ вручную.`,
      query,
    );
  }
  return { checked: rows.length, delivered, failed, stuck: stuck.length };
}

/**
 * Reconciles PENDING orders that have a Platega transaction id by asking Platega for
 * the current status. Covers lost webhooks; CONFIRMED still goes through the same
 * idempotent processPlategaStatus path.
 */
export async function reconcilePendingPlatega({
  limit = 20,
  minAgeMinutes = 5,
  maxAgeHours = 48,
} = {}) {
  if (!plategaConfigured()) {
    return { configured: false, checked: 0, paid: 0, failed: 0 };
  }
  const rows = await query(
    `select * from payments
      where status = 'pending' and platega_id is not null
        and created_at < now() - ($1 || ' minutes')::interval
        and created_at > now() - ($2 || ' hours')::interval
      order by created_at
      limit $3`,
    [String(minAgeMinutes), String(maxAgeHours), limit],
  );
  let checked = 0;
  let paid = 0;
  let failed = 0;
  for (const payment of rows) {
    try {
      const tx = await getPlategaTransaction(payment.platega_id);
      checked += 1;
      const outcome = await processPlategaStatus(payment, tx);
      if (outcome.outcome === "paid") {
        await sendPaidNotice({ ...outcome, source: "Platega (сверка)" });
        paid += 1;
      } else if (outcome.outcome === "amount_mismatch") {
        await notifyOnce(
          `reconcile-mismatch:${payment.id}`,
          `<b>Platega: сумма не совпадает</b>\n` +
            `Заказ #${payment.id} · ${esc(payment.label)}\n` +
            `Ожидалось: ${esc(orderTotalText(payment))}, пришло: ${esc(tx?.amount ?? tx?.paymentDetails?.amount ?? "-")} ${esc(tx?.currency ?? tx?.paymentDetails?.currency ?? "")}.\n` +
            `Заказ не выдан — проверьте вручную.`,
          query,
        );
      }
    } catch {
      failed += 1;
    }
  }
  return { configured: true, checked, paid, failed };
}
