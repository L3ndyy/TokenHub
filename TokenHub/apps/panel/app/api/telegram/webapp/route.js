import crypto from "node:crypto";
import { query } from "../../../../lib/db";
import { parsePlans, planForDays } from "../../../../lib/plans";
import { createPlategaPayment, METHOD_LABELS, plategaConfigured } from "../../../../lib/platega";
import { MAX_PAYMENT_RUB, releasePromo } from "../../../../lib/payments";
import { notify } from "../../../../lib/notify";
import { esc } from "../../../../lib/messages";
import { hitRateLimit, rateLimitResponse } from "../../../../lib/rate-limit";
import { extraKeyState } from "../../../../lib/extra-key";
import { getWeeklyAllowance } from "../../../../lib/allowance";

// The Telegram Web App ("профиль" button in the bot). The page itself is static: the
// bot token never leaves the server, and every profile request is verified here against
// initData, the same way Telegram verifies web-app launches.
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

/** Validates Telegram's initData and returns the verified user, or null. */
function verifyInitData(initData) {
  if (!TOKEN || typeof initData !== "string" || !initData) {
    return null;
  }

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) {
      return null;
    }

    params.delete("hash");
    const dataCheckString = [...params.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");

    const secretKey = hmac("WebAppData", TOKEN);
    const expected = hmac(secretKey, dataCheckString).toString("hex");
    const expectedBuf = Buffer.from(expected, "utf8");
    const hashBuf = Buffer.from(String(hash), "utf8");
    if (
      expectedBuf.length !== hashBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, hashBuf)
    ) {
      return null;
    }

    // Ссылка с initData живёт ограниченное время: старую не принимаем.
    const authDate = Number(params.get("auth_date") ?? 0);
    if (!Number.isFinite(authDate) || Math.abs(Date.now() / 1000 - authDate) > 900) {
      return null;
    }

    const userRaw = params.get("user");
    return userRaw ? JSON.parse(userRaw) : null;
  } catch {
    return null;
  }
}

const dayCount = (until) =>
  until ? Math.ceil((new Date(until).getTime() - Date.now()) / 86400000) : null;

const money = (p) => `${p.amount}${p.kopecks ? `,${String(p.kopecks).padStart(2, "0")}` : ""} ₽`;

const publicPayment = (p) => ({
  id: p.id,
  amount: Number(p.amount),
  kopecks: Number(p.kopecks ?? 0),
  days: Number(p.days),
  status: p.status ?? "pending",
  payment_method: p.payment_method ?? null,
  platega_url: p.platega_url ?? null,
  extra_key: Boolean(p.extra_key),
});

/** Creates or reuses a pending order from the Mini App and starts a Platega payment. */
async function buyFromWebApp(user, chatId, account, plans, body) {
  const requested = Number.parseInt(body?.days ?? "", 10);
  const plan = planForDays(plans, requested);
  if (!plan) {
    return {
      status: 400,
      body: { ok: false, error: "unknown_plan", message: "Тариф не найден. Обновите страницу." },
    };
  }
  if (plan.price > MAX_PAYMENT_RUB) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "amount_limit",
        message: `Сумма выше лимита одной оплаты (${MAX_PAYMENT_RUB} ₽).`,
      },
    };
  }
  if (account && !account.enabled) {
    return {
      status: 403,
      body: {
        ok: false,
        error: "account_disabled",
        message:
          "Доступ приостановлен. Оплата не включит его автоматически — напишите в поддержку.",
      },
    };
  }
  if (!plategaConfigured()) {
    return {
      status: 200,
      body: { ok: true, mode: "bot", bot_start: `buy_${plan.days}` },
    };
  }

  const method = String(body?.method ?? "sbp");
  if (!METHOD_LABELS[method]) {
    return {
      status: 400,
      body: { ok: false, error: "unknown_method", message: "Выберите способ оплаты." },
    };
  }

  const pending = (
    await query(
      `select id, label, amount, kopecks, days, renew_access_key_id, promo_code, discount_pct,
              chat_message_id, platega_id, platega_url, platega_status, payment_method, telegram_id
         from payments
        where telegram_id = $1 and status = 'pending' and extra_key = false
        order by created_at desc limit 1`,
      [chatId],
    )
  )[0];

  let payment;
  let createdNew = false;
  if (pending && Number(pending.days) === plan.days) {
    payment = pending;
    if (!payment.platega_id && Number(payment.kopecks) > 0) {
      await query(`update payments set kopecks = 0 where id = $1 and status = 'pending'`, [
        payment.id,
      ]);
      payment = { ...payment, kopecks: 0 };
    }
  } else {
    if (pending) {
      await query(`update payments set status = 'cancelled' where id = $1 and status = 'pending'`, [
        pending.id,
      ]);
      await releasePromo(pending);
    }
    // Онлайн-оплата идёт на ровную сумму тарифа — копейки нужны только ручному переводу.
    const kopecks = 0;
    const label = String(
      account?.label ||
        [user.first_name, user.last_name].filter(Boolean).join(" ").trim() ||
        "Клиент",
    ).slice(0, 120);
    const created = await query(
      `insert into payments
         (label, amount, kopecks, days, renew_access_key_id, telegram_id, telegram_username)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [
        label,
        plan.price,
        kopecks,
        plan.days,
        account?.id ?? null,
        chatId,
        String(user.username ?? "").slice(0, 64),
      ],
    );
    payment = {
      id: created[0].id,
      label,
      amount: plan.price,
      kopecks,
      days: plan.days,
      renew_access_key_id: account?.id ?? null,
      telegram_id: chatId,
      platega_id: null,
      platega_url: null,
      platega_status: null,
      payment_method: null,
    };
    createdNew = true;
  }

  if (payment.platega_url && payment.platega_id && payment.payment_method === method) {
    return {
      status: 200,
      body: {
        ok: true,
        mode: "redirect",
        redirect: payment.platega_url,
        payment: publicPayment(payment),
      },
    };
  }

  try {
    const created = await createPlategaPayment({ payment, method });
    await query(
      `update payments
          set platega_id = $2, platega_url = $3, platega_status = 'PENDING', payment_method = $4
        where id = $1 and status = 'pending'`,
      [payment.id, created.id, created.redirect, method],
    );
    if (createdNew) {
      await notify(
        `<b>Новый заказ из веб-кабинета</b>\n` +
          `${esc(payment.label)} · ${esc(user.username ? `@${user.username}` : "без username")}\n` +
          `${payment.days} дн. · <b>${money(payment)}</b>\n` +
          `Способ: ${esc(METHOD_LABELS[method])}. Доступ активируется автоматически после подтверждения.`,
      );
    }
    return {
      status: 200,
      body: {
        ok: true,
        mode: "redirect",
        redirect: created.redirect,
        payment: publicPayment({
          ...payment,
          platega_id: created.id,
          platega_url: created.redirect,
          platega_status: "PENDING",
          payment_method: method,
        }),
      },
    };
  } catch (error) {
    if (createdNew) {
      await query(`update payments set status = 'cancelled' where id = $1 and status = 'pending'`, [
        payment.id,
      ]);
    }
    await notify(
      `<b>Platega: не удалось создать платёж из веб-кабинета</b>\n` +
        `Заказ #${payment.id} · ${esc(payment.label)} · ${plan.days} дн. · ${plan.price} ₽\n` +
        `Способ: ${esc(METHOD_LABELS[method])}\n` +
        `<code>${esc(String(error?.message ?? error))}</code>`,
    );
    return {
      status: 502,
      body: {
        ok: false,
        error: "platega_failed",
        message:
          "Платёжная система не ответила. Попробуйте ещё раз через минуту или напишите в поддержку.",
      },
    };
  }
}

/** Buys or renews the additional key attached to the account from the Mini App. */
async function buyExtraFromWebApp(user, chatId, account, body) {
  if (!account) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "no_account",
        message: "Сначала оформите доступ — дополнительный ключ подключается к активному аккаунту.",
      },
    };
  }
  if (!account.enabled) {
    return {
      status: 403,
      body: {
        ok: false,
        error: "account_disabled",
        message: "Доступ приостановлен — дополнительный ключ не подключить. Напишите в поддержку.",
      },
    };
  }
  if (account.valid_until && new Date(account.valid_until) < new Date()) {
    return {
      status: 403,
      body: {
        ok: false,
        error: "account_expired",
        message: "Срок доступа закончился — сначала продлите доступ, потом подключайте дополнительный ключ.",
      },
    };
  }
  if (!plategaConfigured()) {
    return { status: 200, body: { ok: true, mode: "bot", bot_start: "extra" } };
  }

  const state = await extraKeyState(account.id);
  if (!state.available) {
    return {
      status: 409,
      body: {
        ok: false,
        error: "no_keys",
        message: "Свободных дополнительных ключей сейчас нет. Напишите в поддержку — сообщим, когда появятся.",
      },
    };
  }

  const method = String(body?.method ?? "sbp");
  if (!METHOD_LABELS[method]) {
    return {
      status: 400,
      body: { ok: false, error: "unknown_method", message: "Выберите способ оплаты." },
    };
  }

  const pending = (
    await query(
      `select id, label, amount, kopecks, days, renew_access_key_id, promo_code, discount_pct,
              chat_message_id, platega_id, platega_url, platega_status, payment_method, telegram_id, extra_key
         from payments
        where telegram_id = $1 and status = 'pending' and extra_key = true
        order by created_at desc limit 1`,
      [chatId],
    )
  )[0];

  let payment;
  let createdNew = false;
  if (
    pending &&
    Number(pending.amount) === state.price &&
    Number(pending.days) === state.days &&
    Number(pending.renew_access_key_id) === Number(account.id)
  ) {
    payment = pending;
  } else {
    if (pending) {
      await query(`update payments set status = 'cancelled' where id = $1 and status = 'pending'`, [
        pending.id,
      ]);
      await releasePromo(pending);
    }
    const label = `Доп. ключ · ${account.label}`.slice(0, 120);
    const created = await query(
      `insert into payments
         (label, amount, kopecks, days, renew_access_key_id, telegram_id, telegram_username, extra_key)
       values ($1, $2, 0, $3, $4, $5, $6, true) returning id`,
      [
        label,
        state.price,
        state.days,
        account.id,
        chatId,
        String(user.username ?? "").slice(0, 64),
      ],
    );
    payment = {
      id: created[0].id,
      label,
      amount: state.price,
      kopecks: 0,
      days: state.days,
      renew_access_key_id: account.id,
      telegram_id: chatId,
      platega_id: null,
      platega_url: null,
      platega_status: null,
      payment_method: null,
      extra_key: true,
    };
    createdNew = true;
  }

  if (payment.platega_url && payment.platega_id && payment.payment_method === method) {
    return {
      status: 200,
      body: {
        ok: true,
        mode: "redirect",
        redirect: payment.platega_url,
        payment: publicPayment(payment),
      },
    };
  }

  try {
    const created = await createPlategaPayment({ payment, method });
    await query(
      `update payments
          set platega_id = $2, platega_url = $3, platega_status = 'PENDING', payment_method = $4
        where id = $1 and status = 'pending'`,
      [payment.id, created.id, created.redirect, method],
    );
    if (createdNew) {
      await notify(
        `<b>Новый заказ из веб-кабинета</b> (дополнительный ключ)\n` +
          `${esc(payment.label)} · ${esc(user.username ? `@${user.username}` : "без username")}\n` +
          `${payment.days} дн. · <b>${money(payment)}</b>\n` +
          `Способ: ${esc(METHOD_LABELS[method])}. ${state.renewal ? "Продление" : "Первый месяц"} дополнительного ключа.`,
      );
    }
    return {
      status: 200,
      body: {
        ok: true,
        mode: "redirect",
        redirect: created.redirect,
        payment: publicPayment({
          ...payment,
          platega_id: created.id,
          platega_url: created.redirect,
          platega_status: "PENDING",
          payment_method: method,
        }),
      },
    };
  } catch (error) {
    if (createdNew) {
      await query(`update payments set status = 'cancelled' where id = $1 and status = 'pending'`, [
        payment.id,
      ]);
    }
    await notify(
      `<b>Platega: не удалось создать платёж из веб-кабинета</b>\n` +
        `Заказ #${payment.id} · ${esc(payment.label)} · ${payment.days} дн. · ${payment.amount} ₽\n` +
        `Способ: ${esc(METHOD_LABELS[method])}\n` +
        `<code>${esc(String(error?.message ?? error))}</code>`,
    );
    return {
      status: 502,
      body: {
        ok: false,
        error: "platega_failed",
        message:
          "Платёжная система не ответила. Попробуйте ещё раз через минуту или напишите в поддержку.",
      },
    };
  }
}

export async function POST(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const user = verifyInitData(String(body?.initData ?? ""));
  if (!user || !user.id) {
    return Response.json({ ok: false, error: "init_failed" }, { status: 401 });
  }

  const chatId = Number(user.id);

  const action = String(body?.action ?? "");
  if (action === "buy" || action === "buy_extra") {
    const limit = await hitRateLimit(`webapp:buy:${chatId}`, 5, 600);
    if (limit.limited) {
      return rateLimitResponse(
        "Слишком много попыток создать заказ. Подождите несколько минут и попробуйте снова.",
        limit.retryAfter,
      );
    }
  }

  const account = (
    await query(
      `select id, label, enabled, valid_until from access_keys
        where telegram_id = $1 and deleted_at is null
        order by created_at desc limit 1`,
      [chatId],
    )
  )[0] ?? null;

  const payments = await query(
    `select amount, kopecks, days, status, created_at, paid_at, payment_method, platega_url, extra_key
       from payments
      where telegram_id = $1 or access_key_id = $2 or renew_access_key_id = $2
      order by created_at desc limit 10`,
    [chatId, account?.id ?? null],
  );

  const cfgRows = await query(
    `select key, value from config
      where key in ('plans', 'price', 'days', 'bot_username', 'support_bot_username')`,
  );
  const cfg = Object.fromEntries(cfgRows.map((row) => [row.key, row.value]));
  const plans = parsePlans(
    cfg.plans,
    Number.parseInt(cfg.price ?? "500", 10) || 500,
    Number.parseInt(cfg.days ?? "30", 10) || 30,
  );
  const price = plans[0].price;
  const days = plans[0].days;

  if (action === "buy") {
    const result = await buyFromWebApp(user, chatId, account, plans, body);
    return Response.json(result.body, { status: result.status });
  }
  if (action === "buy_extra") {
    const result = await buyExtraFromWebApp(user, chatId, account, body);
    return Response.json(result.body, { status: result.status });
  }

  const weekly = account ? await getWeeklyAllowance(account.id) : { available: false, keyCount: 0 };
  const extraKey = account ? await extraKeyState(account.id) : null;

  return Response.json({
    ok: true,
    user: {
      id: user.id,
      name: [user.first_name, user.last_name].filter(Boolean).join(" "),
      username: user.username ?? "",
    },
    account: account
      ? {
          id: account.id,
          label: account.label,
          enabled: account.enabled,
          valid_until: account.valid_until,
          days_left: dayCount(account.valid_until),
          last_payment: payments.find((p) => p.status === "paid") ?? null,
        }
      : null,
    payments: payments.map((p) => ({
      ...p,
      text: `${money(p)} · ${p.days} дн. · ${p.status === "paid" ? "оплачено" : p.status === "pending" ? "ожидает" : "отменено"}`,
    })),
    price,
    days,
    plans,
    weekly,
    extra_key: extraKey,
    platega_enabled: Boolean(process.env.PLATEGA_MERCHANT_ID && process.env.PLATEGA_SECRET),
    max_payment: 10000,
    bot_username: String(cfg.bot_username ?? "").trim(),
    support_bot_username: String(cfg.support_bot_username ?? "").trim(),
  });
}
