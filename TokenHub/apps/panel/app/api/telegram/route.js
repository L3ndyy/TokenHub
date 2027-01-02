import { hashAccessKey, newAccessKey, query, transaction } from "../../../lib/db";
import { decryptSecret, encryptSecret, keyHint, sameSecret } from "../../../lib/secrets";
import { esc, money, dateText, dayCount } from "../../../lib/messages";
import { fetchWithTimeout } from "../../../lib/http";
import { LEGAL_TEST_CODEWORD } from "../../../lib/legal";
import { parsePlans, planForDays, planPerMonth, planDiscount } from "../../../lib/plans";
import {
  MAX_PAYMENT_RUB,
  fulfillPendingPayment,
  orderTotalText,
  paymentTotal,
  processPlategaStatus,
  reconcilePendingPlatega,
  releasePromo,
  retryUndeliveredPayments,
  sendPaidNotice,
} from "../../../lib/payments";
import {
  METHOD_LABELS,
  PLATEGA_MAX_RUB,
  createPlategaPayment,
  getPlategaTransaction,
  plategaConfigured,
} from "../../../lib/platega";
import { extraKeyState } from "../../../lib/extra-key";
import { getWeeklyAllowance } from "../../../lib/allowance";
import { hitRateLimit } from "../../../lib/rate-limit";

// Telegram admin bot for the panel. Telegram calls this webhook; every update is checked
// against the shared secret header and the single admin user id, so a stranger who finds
// the URL can do nothing.
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const ADMIN_ID = Number(process.env.TELEGRAM_ADMIN_ID ?? "0");
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
const PANEL_URL = (process.env.PANEL_PUBLIC_URL || "https://panel.postroenie.online").replace(/\/+$/, "");

// The Telegram Web App ("визитка + профиль") is served through the RF-reachable relay:
// *.vercel.app is blocked for Russian clients, so the default points at the public /app.
const WEBAPP_URL = (process.env.WEBAPP_URL || "https://panel.postroenie.online/app").trim();
const PRIVACY_URL = `${PANEL_URL}/legal/privacy`;
const OFFER_URL = `${PANEL_URL}/legal/offer`;

async function telegram(method, payload, attempt = 1) {
  const response = await fetchWithTimeout(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));

  // Telegram throttles bots (~30 msg/s) and answers 429 with Retry-After: back off and retry.
  if (!result.ok && result.error_code === 429 && attempt < 4) {
    const wait = Math.max(1, Math.min(15, Number(result.parameters?.retry_after) || 1)) * 1000;
    await new Promise((resolve) => setTimeout(resolve, wait));
    return telegram(method, payload, attempt + 1);
  }

  return result;
}

const keyboard = (rows) => ({ inline_keyboard: rows });

/** "message is not modified" — harmless double tap; any other 400 must fall back to a reply. */
const isNotModified = (result) =>
  result?.error_code === 400 && /message is not modified/i.test(String(result?.description ?? ""));

function deleteMessage(chatId, messageId) {
  if (!messageId) {
    return Promise.resolve();
  }
  return telegram("deleteMessage", { chat_id: chatId, message_id: messageId }).catch(() => {});
}

function reply(chatId, text, rows) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(rows ? { reply_markup: keyboard(rows) } : {}),
  });
}

const BANNER_URL = `${PANEL_URL}/tokenhub-banner.png`;

/** A branded photo message; falls back to plain text if the banner is unavailable. */
async function sendBanner(chatId, caption, rows) {
  const photo = await telegram("sendPhoto", {
    chat_id: chatId,
    photo: BANNER_URL,
    caption,
    parse_mode: "HTML",
    reply_markup: rows ? keyboard(rows) : undefined,
  });
  if (!photo?.ok) {
    await reply(chatId, caption, rows);
  }
}

/** Edits text or a photo caption, whichever the pressed message actually is. */
async function editAny(chatId, messageId, text, rows) {
  if (!messageId) {
    await reply(chatId, text, rows);
    return false;
  }

  const textResult = await telegram("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(rows ? { reply_markup: keyboard(rows) } : {}),
  });
  if (textResult?.ok) {
    return true;
  }
  if (isNotModified(textResult)) {
    return false;
  }

  // Photo messages (the branded banner) have a caption instead of text.
  const captionResult = await telegram("editMessageCaption", {
    chat_id: chatId,
    message_id: messageId,
    caption: text,
    parse_mode: "HTML",
    ...(rows ? { reply_markup: keyboard(rows) } : {}),
  });
  if (captionResult?.ok) {
    return true;
  }
  if (isNotModified(captionResult)) {
    return false;
  }

  await reply(chatId, text, rows);
  return false;
}

async function edit(chatId, messageId, text, rows) {
  return editAny(chatId, messageId, text, rows);
}

/// One place that "replaces the pressed message when possible, otherwise replies" — the
/// rule that keeps the chat free of a new message per button press.
async function answer(chatId, messageId, text, rows) {
  return editAny(chatId, messageId, text, rows);
}

const menuRows = [
  [{ text: "👥 Клиенты", callback_data: "clients" }, { text: "📊 Сводка", callback_data: "health" }],
  [{ text: "💳 Оплаты", callback_data: "pay" }, { text: "🗄 Хранилище", callback_data: "pool" }],
  [{ text: "👤 Аккаунты", callback_data: "accs" }, { text: "📈 Статистика", callback_data: "stats" }],
  [{ text: "✉️ Рассылка", callback_data: "msg" }, { text: "🔄 Версии", callback_data: "vers" }],
  [
    { text: "🧪 Тест доставки", callback_data: "test:delivery" },
    { text: "🖥 Админка", web_app: { url: `${PANEL_URL}/admin` } },
  ],
];

async function mainMenu(chatId, messageId) {
  const waiting = await query(
    `select key, value from config where key in ('awaiting_message', 'awaiting_client_message')`,
  );
  const awaiting = Object.fromEntries(waiting.map((row) => [row.key, row.value]));
  let pending = "";
  if (awaiting.awaiting_message) {
    const rows = await query(`select label from access_keys where id = $1`, [awaiting.awaiting_message]);
    pending = `\n\n✏️ Ждёт текст для аккаунта «${esc(rows[0]?.label ?? awaiting.awaiting_message)}».`;
  } else if (awaiting.awaiting_client_message) {
    const rows = await query(`select label from access_keys where id = $1`, [awaiting.awaiting_client_message]);
    pending = `\n\n✏️ Ждёт сообщение клиенту «${esc(rows[0]?.label ?? awaiting.awaiting_client_message)}».`;
  }
  const caption = "<b>Token Hub</b>\nУправление панелью" + pending;
  const rows = pending
    ? [...menuRows, [{ text: "✖ Отменить режим ввода", callback_data: "await:cancel" }]]
    : menuRows;

  // A return to the menu edits the message the person is looking at (photo caption when
  // it is the banner, text otherwise) instead of stacking another message per press.
  if (messageId) {
    const cap = await telegram("editMessageCaption", {
      chat_id: chatId,
      message_id: messageId,
      caption,
      parse_mode: "HTML",
      reply_markup: keyboard(rows),
    });
    if (cap?.ok || isNotModified(cap)) {
      return;
    }

    const text = await telegram("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: caption,
      parse_mode: "HTML",
      reply_markup: keyboard(rows),
    });
    if (text?.ok || isNotModified(text)) {
      return;
    }
  }

  const photo = await telegram("sendPhoto", {
    chat_id: chatId,
    photo: `${PANEL_URL}/tokenhub-banner.png`,
    caption,
    parse_mode: "HTML",
    reply_markup: keyboard(rows),
  });

  if (!photo?.ok) {
    // A blocked or missing banner must never hide the controls.
    await reply(chatId, caption, rows);
  }
}

async function sendAccounts(chatId, messageId) {
  const rows = await query(
    `select id, label, enabled, app_version, last_seen_at from access_keys
      where deleted_at is null order by created_at desc`,
  );

  const buttons = rows.map((row) => [
    { text: `${row.enabled ? "🟢" : "🔴"} ${row.label}`, callback_data: `acc:key:${row.id}` },
  ]);
  buttons.push([{ text: "➕ Новый аккаунт", callback_data: "acc:new" }]);
  buttons.push([{ text: "« Меню", callback_data: "menu" }]);

  const text = rows.length
    ? `<b>Аккаунты</b> (${rows.filter((r) => r.enabled).length}/${rows.length} включено)\nНажмите на аккаунт — действия внутри карточки.\nПоиск: <code>/find часть названия</code>`
    : "<b>Аккаунтов нет</b>";

  if (messageId) {
    await edit(chatId, messageId, text, buttons);
  } else {
    await reply(chatId, text, buttons);
  }
}

async function sendPool(chatId, messageId) {
  const rows = await query(
    `select p.id, p.label, p.provider, p.hint, p.enabled, p.daily_limit, p.expires_at,
            (select count(*) from key_assignments a where a.pool_key_id = p.id)::int as assigned
       from private.key_pool p
      order by p.created_at desc`,
  );

  const buttons = rows.map((row) => [
    { text: `${row.enabled ? "🟢" : "🔴"} ${row.label} ••••${row.hint}`, callback_data: `pool:info:${row.id}` },
  ]);
  buttons.push([{ text: "➕ Добавить ключ", callback_data: "pool:new" }]);
  buttons.push([{ text: "« Меню", callback_data: "menu" }]);

  const text = rows.length
    ? `<b>Хранилище</b> (${rows.length} ключей)\nНажмите на ключ — действия внутри карточки.`
    : "<b>Хранилище пустое</b>";

  if (messageId) {
    await edit(chatId, messageId, text, buttons);
  } else {
    await reply(chatId, text, buttons);
  }
}

async function sendStats(chatId, messageId) {
  const accounts = await query(
    `select count(*)::int total,
            count(*) filter (where enabled)::int enabled,
            count(*) filter (where last_seen_at > now() - interval '2 minutes')::int online
       from access_keys where deleted_at is null`,
  );
  const pool = await query(
    `select count(*)::int total, count(*) filter (where enabled)::int enabled from private.key_pool`,
  );
  const usage = await query(
    `select coalesce(sum(requests_today), 0)::int today,
            coalesce(sum(failures_total), 0)::int failures
       from key_assignments
      where counter_date = current_date`,
  );

  const a = accounts[0];
  const p = pool[0];
  const u = usage[0];
  const text =
    `<b>Статистика</b>\n` +
    `Аккаунты: ${a.enabled}/${a.total} включено, ${a.online} онлайн\n` +
    `Хранилище: ${p.enabled}/${p.total} работает\n` +
    `Сегодня: ${u.today} запросов, ${u.failures} ошибок`;

  const rows = [[{ text: "« Меню", callback_data: "menu" }]];
  if (messageId) {
    await edit(chatId, messageId, text, rows);
  } else {
    await reply(chatId, text, rows);
  }
}

async function sendVersions(chatId, messageId) {
  const rows = await query(
    `select coalesce(app_version, 'неизвестно') as version, count(*)::int n
       from access_keys where deleted_at is null group by 1 order by n desc`,
  );
  const text = rows.length
    ? `<b>Версии</b>\n` + rows.map((r) => `${esc(r.version)}: ${r.n}`).join("\n")
    : "<b>Версии</b>\nПока нет данных";
  const buttons = [[{ text: "« Меню", callback_data: "menu" }]];
  if (messageId) {
    await edit(chatId, messageId, text, buttons);
  } else {
    await reply(chatId, text, buttons);
  }
}

// ---------------------------------------------------------------- payments

async function sendPayments(chatId, messageId) {
  const rows = await query(
    `select id, label, amount, kopecks, days, renew_access_key_id, extra_key from payments
      where status = 'pending' order by created_at desc limit 20`,
  );
  const pendingCount = (
    await query(`select count(*)::int as n from payments where status = 'pending'`)
  )[0].n;

  const buttons = rows.map((row) => [
    {
      text: `${row.renew_access_key_id ? "↻" : "＋"} ✅ ${row.label}${row.extra_key ? " (доп. ключ)" : ""} · ${money(row)}`,
      callback_data: `pay:ok:${row.id}`,
    },
    { text: "✖", callback_data: `pay:no:${row.id}` },
  ]);
  buttons.push([{ text: "🔄 Сверить с Platega", callback_data: "pay:reconcile" }]);
  buttons.push([{ text: "➕ Новый заказ", callback_data: "pay:new" }]);
  buttons.push([{ text: "« Меню", callback_data: "menu" }]);

  const text = rows.length
    ? `<b>Ожидают оплаты</b> (${pendingCount})\nНажмите ✅, когда деньги пришли на счёт.`
    : `<b>Оплат нет</b>${pendingCount ? ` · ожидают: ${pendingCount}` : ""}`;

  if (messageId) {
    await edit(chatId, messageId, text, buttons);
  } else {
    await reply(chatId, text, buttons);
  }
}

/** Clients list for the admin bot: a tap opens the usual account card. */
async function sendClients(chatId, messageId) {
  const rows = await query(
    `select id, label, enabled, valid_until, telegram_id
       from access_keys where deleted_at is null
      order by created_at desc limit 15`,
  );
  const total = (
    await query(`select count(*)::int as n from access_keys where deleted_at is null`)
  )[0].n;

  const buttons = rows.map((row) => [
    {
      text: `${row.enabled ? "🟢" : "🔴"} ${row.label}${row.telegram_id ? " · TG" : ""}${
        row.valid_until ? ` · до ${dateText(row.valid_until)}` : ""
      }`,
      callback_data: `acc:key:${row.id}:clients`,
    },
  ]);
  buttons.push([{ text: "« Меню", callback_data: "menu" }]);

  const text = rows.length
    ? `<b>Клиенты</b> (${total})\nНажмите на клиента — продление, сообщение и карточка доступа.\nПоиск: <code>/find имя</code>`
    : "<b>Клиентов нет</b>";

  if (messageId) {
    await edit(chatId, messageId, text, buttons);
  } else {
    await reply(chatId, text, buttons);
  }
}

/** Manual health digest: the same numbers as the weekly summary, on demand. */
async function sendHealthSummary(chatId, messageId) {
  const data = (
    await query(
      `select
         (select count(*)::int from access_keys
           where deleted_at is null and enabled
             and (valid_until is null or valid_until > now())) as active,
         (select count(*)::int from access_keys
           where deleted_at is null and enabled
             and (last_seen_at is null or last_seen_at < now() - interval '1 day')) as offline,
         (select count(*)::int from access_keys
           where deleted_at is null and enabled and valid_until is not null
             and valid_until > now() and valid_until < now() + interval '7 days') as lapsing,
         (select count(*)::int from private.key_pool
           where expires_at is not null and expires_at > now()
             and expires_at < now() + interval '3 days') as pool_soon,
         (select count(*)::int from payments where status = 'pending') as pending,
         (select count(*)::int from payments
           where status = 'paid' and delivered_at is null
             and paid_at > now() - interval '3 days') as undelivered,
         (select coalesce(sum(amount + kopecks / 100.0), 0)::float from payments
           where status = 'paid' and paid_at > now() - interval '7 days') as rev7,
         (select count(*)::int from payments
           where status = 'paid' and paid_at > now() - interval '7 days') as n7,
         (select coalesce(sum(amount + kopecks / 100.0), 0)::float from payments
           where status = 'paid' and paid_at > now() - interval '30 days') as rev30,
         (select count(*)::int from payments
           where status = 'paid' and paid_at > now() - interval '30 days') as n30`,
    )
  )[0];
  const rub = (value) =>
    Number(value || 0).toLocaleString("ru-RU", { maximumFractionDigits: 0 });

  const text =
    `<b>Сводка Token Hub</b>\n\n` +
    `<blockquote>💰 Выручка 7 дн.: <b>${rub(data.rev7)} ₽</b> (${data.n7})\n` +
    `💰 Выручка 30 дн.: <b>${rub(data.rev30)} ₽</b> (${data.n30})\n` +
    `🔑 Активных доступов: <b>${data.active}</b>\n` +
    `⏳ Не выходили сутки: <b>${data.offline}</b>\n` +
    `📅 Доступ истекает за 7 дн.: <b>${data.lapsing}</b>\n` +
    `🗄 Ключи пула истекают за 3 дн.: <b>${data.pool_soon}</b>\n` +
    `💳 Ждут оплаты: <b>${data.pending}</b>\n` +
    `📨 Не доставлено ключей: <b>${data.undelivered}</b></blockquote>`;

  await answer(chatId, messageId, text, [
    [{ text: "🔄 Обновить", callback_data: "health" }],
    [{ text: "« Меню", callback_data: "menu" }],
  ]);
}

async function runDeliveryTest(chatId, messageId) {
  const result = await retryUndeliveredPayments(5);
  const lines = [
    `<b>🧪 Тест доставки</b>`,
    `Проверено: ${result.checked}`,
    `Доставлено: ${result.delivered}`,
    `Ошибок: ${result.failed}`,
    `Застряло: ${result.stuck}`,
  ];
  if (result.checked === 0) {
    lines.push("", "Недоставленных оплат нет — доставка в порядке.");
  }
  await answer(chatId, messageId, lines.join("\n"), [
    [{ text: "🔄 Повторить", callback_data: "test:delivery" }],
    [{ text: "« Меню", callback_data: "menu" }],
  ]);
}

async function reconcileFromBot(chatId, messageId) {
  const result = await reconcilePendingPlatega();
  if (!result.configured) {
    return answer(
      chatId,
      messageId,
      "<b>Сверка с Platega</b>\n\nПлатёжная система не подключена — сверять нечего.",
      [[{ text: "« К оплатам", callback_data: "pay" }]],
    );
  }
  return answer(
    chatId,
    messageId,
    "<b>Сверка с Platega</b>\n\n" +
      `Проверено заказов: <b>${result.checked}</b>\n` +
      `Оплачено: <b>${result.paid}</b>\n` +
      `Ошибок: <b>${result.failed}</b>`,
    [
      [{ text: "🔄 Повторить", callback_data: "pay:reconcile" }],
      [{ text: "« К оплатам", callback_data: "pay" }],
    ],
  );
}

async function paymentLink() {
  const rows = await query(`select value from config where key = 'payment_link'`);
  return rows[0]?.value || process.env.PAYMENT_LINK || "";
}

async function configValue(key, fallback) {
  const rows = await query(`select value from config where key = $1`, [key]);
  return rows[0]?.value || fallback;
}

/** Единый источник тарифов: config.plans, с запасным вариантом из price/days. */
const plansList = async () => {
  const rows = await query(
    `select key, value from config where key in ('plans', 'price', 'days')`,
  );
  const cfg = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  const fallbackPrice = Number.parseInt(cfg.price ?? "500", 10) || 500;
  const fallbackDays = Number.parseInt(cfg.days ?? "30", 10) || 30;
  return parsePlans(cfg.plans, fallbackPrice, fallbackDays);
};

const defaultPlan = async () => (await plansList())[0];

/** Username бота поддержки: из config, из env или один раз через getMe. */
async function supportBotUsername() {
  const stored = String(
    await configValue("support_bot_username", process.env.SUPPORT_BOT_USERNAME || ""),
  )
    .replace(/^@/, "")
    .trim();
  if (stored) {
    return stored;
  }

  const token = process.env.SUPPORT_BOT_TOKEN;
  if (!token) {
    return "";
  }
  try {
    const response = await fetchWithTimeout(`https://api.telegram.org/bot${token}/getMe`);
    const result = await response.json().catch(() => ({}));
    const username = String(result?.result?.username ?? "").replace(/^@/, "").trim();
    if (username) {
      await query(
        `insert into config (key, value) values ('support_bot_username', $1)
         on conflict (key) do update set value = excluded.value`,
        [username],
      );
    }
    return username;
  } catch {
    return "";
  }
}

const supportBotRows = async (extra = []) => {
  const username = await supportBotUsername();
  return username
    ? [...extra, [{ text: "💬 Поддержка", url: `https://t.me/${username}` }]]
    : extra;
};

function plategaUsable(payment) {
  return plategaConfigured() && paymentTotal(payment) <= PLATEGA_MAX_RUB;
}

function methodRows(payment, extra = []) {
  return [
    [
      { text: "СБП", callback_data: `c:pm:sbp:${payment.id}` },
      { text: "Криптовалюта", callback_data: `c:pm:crypto:${payment.id}` },
    ],
    ...extra,
  ];
}

/** The order card: online methods with Platega, or the legacy manual link flow. */
function orderScene(payment, label, manualLink = "") {
  const total = orderTotal(payment);
  const head =
    `<b>Счёт на оплату</b> · заказ #${payment.id}\n\n` +
    `<blockquote>📦 ${payment.extra_key ? "Доп. ключ" : "Доступ"}: <b>${payment.days} дней</b>${payment.extra_key ? "" : payment.renew_access_key_id ? " (продление)" : ""}\n` +
    (payment.renew_access_key_id ? `🔑 Аккаунт: <b>${esc(label)}</b>\n` : "") +
    `💳 К оплате: <b>${total}</b>` +
    (payment.promo_code
      ? `\n🎟 Промокод: <b>${esc(payment.promo_code)}</b> (−${payment.discount_pct}%)`
      : "") +
    `</blockquote>\n\n`;

  const waitBlock =
    `<blockquote>⏱ <b>Активация ключа</b>\n` +
    `${ACTIVATION_PROMISE}</blockquote>\n\n`;

  if (payment.platega_url && payment.platega_id) {
    const method = METHOD_LABELS[payment.payment_method] ?? "онлайн";
    return {
      text:
        head +
        `Способ оплаты: <b>${esc(method)}</b>\n` +
        `Нажмите «Оплатить» — доступ активируется автоматически после подтверждения платежа.\n\n` +
        waitBlock +
        `Есть промокод? Отправьте <code>/promo КОД</code>.`,
      kb: [
        [{ text: `Оплатить ${total} →`, url: payment.platega_url }],
        [
          { text: "🔄 Проверить оплату", callback_data: `c:check:${payment.id}` },
          { text: "Мой доступ", callback_data: "c:home" },
        ],
        [
          { text: "Сменить способ", callback_data: `c:methods:${payment.id}` },
          { text: "Отменить заказ", callback_data: `c:cancel:${payment.id}` },
        ],
      ],
    };
  }

  if (plategaUsable(payment)) {
    return {
      text:
        head +
        `Выберите способ оплаты — доступ активируется автоматически после подтверждения платежа.\n\n` +
        waitBlock +
        `Есть промокод? Отправьте <code>/promo КОД</code>.`,
      kb: methodRows(payment, [
        [{ text: "Отменить заказ", callback_data: `c:cancel:${payment.id}` }],
      ]),
    };
  }

  if (!plategaConfigured()) {
    return {
      text:
        head +
        `<b>Оплата пока недоступна</b>\n` +
        `Платёжная система ещё не подключена. Попробуйте позже или напишите в поддержку.\n\n` +
        waitBlock +
        `Есть промокод? Отправьте <code>/promo КОД</code>.`,
      kb: [
        [{ text: "Мой доступ", callback_data: "c:home" }],
        [{ text: "Отменить заказ", callback_data: `c:cancel:${payment.id}` }],
      ],
    };
  }

  const kb = [];
  if (manualLink) {
    kb.push([{ text: `Оплатить ${total} →`, url: manualLink }]);
  }
  kb.push([
    { text: "Я оплатил", callback_data: `c:paid:${payment.id}` },
    { text: "Мой доступ", callback_data: "c:home" },
  ]);
  kb.push([{ text: "Отменить заказ", callback_data: `c:cancel:${payment.id}` }]);
  return {
    text:
      head +
      (manualLink
        ? `Переведите ровно эту сумму по кнопке ниже — копейки нужны, чтобы найти именно ваш перевод.\n\n`
        : `Ссылку на оплату пришлёт администратор.\n\n`) +
      `После оплаты нажмите «Я оплатил» — проверю и пришлю ключ в этот чат.\n` +
      waitBlock +
      `Есть промокод? Отправьте <code>/promo КОД</code>.`,
    kb,
  };
}

/** Client applies a promo code to their last pending order. Usage is reserved atomically. */
async function applyPromo(chatId, code) {
  const value = String(code ?? "").trim();
  if (!value) {
    return reply(chatId, "Формат: <code>/promo КОД</code>");
  }

  const payment = (
    await query(
      `select id, label, amount, kopecks, days, status, renew_access_key_id, promo_code,
              discount_pct, chat_message_id, platega_id, platega_url, payment_method
         from payments
        where telegram_id = $1 and status = 'pending' and extra_key = false
        order by created_at desc limit 1`,
      [chatId],
    )
  )[0];

  if (!payment) {
    return reply(chatId, "Сначала выберите тариф и создайте заказ, затем отправьте промокод.");
  }

  if (payment.promo_code) {
    return reply(chatId, `К заказу уже применён промокод <b>${esc(payment.promo_code)}</b>.`);
  }

  let applied;
  try {
    await transaction(async (q) => {
      const promo = (
        await q(
          `update promo_codes
              set used = used + 1
            where upper(code) = upper($1)
              and (max_uses is null or used < max_uses)
              and (expires_at is null or expires_at > now())
          returning code, discount_pct`,
          [value],
        )
      )[0];
      if (!promo) {
        throw new Error("promo_unavailable");
      }

      const discounted = Math.max(1, Math.round((payment.amount * (100 - promo.discount_pct)) / 100));
      // Сумма изменилась — старую ссылку Platega больше нельзя использовать,
      // поэтому заказ снова попросит выбрать способ оплаты.
      const updated = await q(
        `update payments
            set amount = $2, promo_code = $3, discount_pct = $4,
                platega_id = null, platega_url = null, platega_status = null, payment_method = null
          where id = $1 and status = 'pending' and promo_code is null
          returning id`,
        [payment.id, discounted, promo.code, promo.discount_pct],
      );
      if (!updated.length) {
        throw new Error("promo_payment_changed");
      }
      applied = { ...promo, discounted };
    });
  } catch (error) {
    const message = String(error?.message ?? error);
    if (message === "promo_unavailable") {
      return reply(chatId, "Промокод не найден, истёк или уже использован.");
    }
    if (message === "promo_payment_changed") {
      return reply(chatId, "Заказ уже изменился. Создайте его заново и примените промокод.");
    }
    throw error;
  }

  const updatedPayment = {
    ...payment,
    amount: applied.discounted,
    promo_code: applied.code,
    discount_pct: applied.discount_pct,
    platega_id: null,
    platega_url: null,
    payment_method: null,
  };
  await sendClientOrder(
    chatId,
    updatedPayment,
    payment.label,
    await paymentLink(),
    payment.chat_message_id,
  );

  return reply(
    chatId,
    `<b>Промокод применён</b>\nСкидка ${applied.discount_pct}%. Новая сумма: <b>${orderTotalText(updatedPayment)}</b>.`,
  );
}

/** A renewal order: the same account gets extra days instead of a brand-new key. */
async function createRenewal(chatId, accessKeyId) {
  const rows = await query(
    `select id, label, telegram_id, enabled from access_keys where id = $1 and deleted_at is null`,
    [accessKeyId],
  );
  if (!rows.length) {
    return reply(chatId, "Аккаунт не найден.");
  }

  const account = rows[0];
  const plan = await defaultPlan();
  if (plan.price > MAX_PAYMENT_RUB) {
    return reply(
      chatId,
      `Тариф ${plan.price} ₽ выше лимита одной оплаты (${MAX_PAYMENT_RUB} ₽). Уменьшите цену: /setprice.`,
    );
  }
  const kopecks = plan.price >= MAX_PAYMENT_RUB ? 0 : Math.floor(Math.random() * 99) + 1;
  const created = await query(
    `insert into payments (label, amount, kopecks, days, renew_access_key_id, telegram_id)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [account.label, plan.price, kopecks, plan.days, accessKeyId, account.telegram_id ?? null],
  );
  const paymentId = created[0].id;
  const total = `${plan.price},${String(kopecks).padStart(2, "0")} ₽`;
  const link = await paymentLink();
  const payment = {
    id: paymentId,
    label: account.label,
    amount: plan.price,
    kopecks,
    days: plan.days,
    renew_access_key_id: accessKeyId,
    telegram_id: account.telegram_id ?? null,
  };

  if (account.telegram_id) {
    await sendClientOrder(account.telegram_id, payment, account.label, link);
    return reply(
      chatId,
      `<b>Заказ на продление создан</b>: ${esc(account.label)} · ${plan.days} дн. · ${total}\n` +
        (account.enabled
          ? ""
          : "⚠️ Аккаунт выключен — после оплаты срок продлится, но доступ останется выключенным до включения вручную.\n") +
        (plategaUsable(payment)
          ? "Клиент выберет СБП или криптовалюту — доступ продлится автоматически после подтверждения."
          : link
            ? "Отправлен клиенту в Telegram."
            : "Ссылка на оплату не задана: /setlink https://..."),
      [[{ text: "« Оплаты", callback_data: "pay" }]],
    );
  }

  return reply(
    chatId,
    `<b>Продление</b>: ${esc(account.label)}\n` +
      `Сумма: <b>${total}</b> · ${plan.days} дн.\n\n` +
      `Ссылка: ${link ? esc(link) : "(задайте /setlink)"}\n\n` +
      (account.enabled ? "" : "⚠️ Аккаунт выключен: после оплаты доступ останется выключенным.\n\n") +
      `Telegram клиента не привязан — передайте реквизиты вручную, затем «Оплаты» → ✅.`,
    [[{ text: "« Оплаты", callback_data: "pay" }]],
  );
}

async function setPrice(chatId, args) {
  const [pricePart, daysPart] = args.split("|").map((part) => part?.trim());
  const price = Number.parseInt(pricePart || "0", 10);
  const days = Number.parseInt(daysPart || "30", 10);

  if (!price || price <= 0) {
    return reply(chatId, "Формат: <code>/setprice 500 | 30</code> — цена и дней по умолчанию.");
  }
  if (price > MAX_PAYMENT_RUB) {
    return reply(chatId, `Цена выше лимита одной онлайн-оплаты — максимум ${MAX_PAYMENT_RUB} ₽.`);
  }
  const planDays = days > 0 ? days : 30;
  const currentPlans = await plansList();
  const first = currentPlans[0];
  const nextPlans = [
    { days: planDays, price },
    ...currentPlans.filter((p) => p !== first && p.days !== planDays),
  ];
  const plansRaw = nextPlans.map((p) => `${p.days}:${p.price}`).join(",");

  await query(
    `insert into config (key, value) values ('price', $1)
     on conflict (key) do update set value = excluded.value`,
    [String(price)],
  );
  await query(
    `insert into config (key, value) values ('days', $1)
     on conflict (key) do update set value = excluded.value`,
    [String(planDays)],
  );
  await query(
    `insert into config (key, value) values ('plans', $1)
     on conflict (key) do update set value = excluded.value`,
    [plansRaw],
  );

  await reply(chatId, `Базовый тариф сохранён: ${price} ₽ / ${planDays} дн.`);
}

async function setLink(chatId, args) {
  const url = args.trim();
  if (!/^https?:\/\//i.test(url)) {
    return reply(chatId, "Формат: <code>/setlink https://...</code> — ваша ссылка на сбор в Т-Банке.");
  }

  await query(
    `insert into config (key, value) values ('payment_link', $1)
     on conflict (key) do update set value = excluded.value`,
    [url],
  );
  await reply(chatId, "Ссылка на оплату сохранена. Теперь она будет в каждом заказе.", [
    [{ text: "« Оплаты", callback_data: "pay" }],
  ]);
}

async function setProxy(chatId, args) {
  const [basePart, secretPart] = args.split("|").map((part) => part?.trim());
  if (!/^https?:\/\//i.test(basePart || "") || !secretPart || secretPart.length < 8) {
    return reply(
      chatId,
      "Формат: <code>/setproxy https://хост/api/proxy | новый-секрет</code>\n" +
        "Сначала поставьте тот же секрет в прокси как PROXY_SECRET, старый — в PROXY_SECRET_PREVIOUS.",
    );
  }

  await query(
    `insert into config (key, value) values ('proxy_base', $1)
     on conflict (key) do update set value = excluded.value`,
    [basePart.replace(/\/+$/, "")],
  );
  await query(
    `insert into config (key, value) values ('proxy_secret', $1)
     on conflict (key) do update set value = excluded.value`,
    [encryptSecret(secretPart)],
  );

  await reply(chatId, "Адрес релея сохранён. Приложения переключатся на следующей синхронизации.");
}

async function createOrder(chatId, args) {
  const [labelPart, amountPart, daysPart] = args.split("|").map((part) => part?.trim());
  const amount = Number.parseInt(amountPart || "0", 10);
  const days = Number.parseInt(daysPart || "30", 10);

  if (!labelPart || !amount || amount <= 0) {
    return reply(chatId, "Формат: <code>/order Имя | 500 | 30</code> — имя, сумма, дней доступа.");
  }
  if (amount > MAX_PAYMENT_RUB) {
    return reply(chatId, `Сумма выше лимита одной онлайн-оплаты — максимум ${MAX_PAYMENT_RUB} ₽.`);
  }

  const kopecks = amount >= MAX_PAYMENT_RUB ? 0 : Math.floor(Math.random() * 99) + 1;
  await query(`insert into payments (label, amount, kopecks, days) values ($1, $2, $3, $4)`, [
    labelPart,
    amount,
    kopecks,
    Number.isFinite(days) && days > 0 ? days : 30,
  ]);

  const link = await paymentLink();
  await reply(
    chatId,
    `<b>Заказ создан</b>: ${esc(labelPart)}\n` +
      `Сумма: <b>${amount},${String(kopecks).padStart(2, "0")} ₽</b> · ${days || 30} дн.\n\n` +
      `Ссылка на оплату: ${link ? esc(link) : "(задайте: /setlink https://...)"}\n\n` +
      `После перевода откройте «Оплаты» и нажмите ✅ напротив заказа — бот выдаст ключ.`,
    [[{ text: "« Оплаты", callback_data: "pay" }]],
  );
}

async function confirmPayment(chatId, messageId, id) {
  let result;
  try {
    result = await fulfillPendingPayment(id);
  } catch (error) {
    return answer(
      chatId,
      messageId,
      `Ошибка при подтверждении оплаты: <code>${esc(String(error?.message ?? error))}</code>`,
      [[{ text: "« Оплаты", callback_data: "pay" }]],
    );
  }
  if (!result) {
    return answer(chatId, messageId, "Заказ не найден или уже обработан.");
  }

  const { payment, until, key } = result;
  await sendPaidNotice({ ...result, source: "вручную" });
  const untilText = until ? new Date(until).toLocaleDateString("ru-RU") : "бессрочно";

  return answer(
    chatId,
    messageId,
    `<b>Оплата подтверждена</b>: ${esc(payment.label)} · ${money(payment)}\n` +
      (payment.renew_access_key_id
        ? `Продлено до ${untilText}.\n`
        : payment.telegram_id
          ? `Ключ отправлен клиенту. Действует до ${untilText}.\n`
          : `Ключ доступа (отправьте клиенту):\n<code>${key}</code>\nДействует до ${untilText}.\n`) +
      `Чек: «Мой налог» → ${money(payment)}.`,
    [[{ text: "« Оплаты", callback_data: "pay" }]],
  );
}

async function cancelPayment(chatId, messageId, id) {
  const rows = await query(
    `update payments set status = 'cancelled'
      where id = $1 and status = 'pending'
      returning telegram_id, label, days, promo_code`,
    [id],
  );
  const payment = rows[0];
  await releasePromo(payment);

  // The client used to be left on the "checking the payment" screen forever: the
  // administrator cancelled the order and only the admin chat learned about it.
  if (payment?.telegram_id) {
    await reply(
      payment.telegram_id,
      `<b>Заказ отменён</b>\n${esc(payment.label)} · ${payment.days} дн.\n\n` +
        `Деньги не списывались. Открыть новый заказ можно в любой момент.`,
      [[{ text: "« Мой доступ", callback_data: "c:home" }]],
    );
  }

  return sendPayments(chatId, messageId);
}

// ---------------------------------------------------------------- clients

const clientName = (from) =>
  [from?.first_name, from?.last_name].filter(Boolean).join(" ").trim() || "Клиент";

const clientTag = (from) => (from?.username ? `@${from.username}` : "без username");

const clientLabel = (from) => `${clientName(from)}${from?.username ? ` (@${from.username})` : ""}`;

/** Меняет адрес релея в панели: /proxy https://домен /api/proxy СЕКРЕТ. Приложения
    подхватят новый адрес при следующем синке; после этого переустановите вебхуки ботов. */
async function adminProxy(chatId, rest) {
  const parts = String(rest ?? "").trim().split(/\s+/).filter(Boolean);
  const base = parts[0] ?? "";
  const secret = parts[1] ?? "";
  if (!/^https?:\/\/.+/.test(base) || !secret) {
    return reply(chatId, "Формат: <code>/proxy https://домен/api/proxy СЕКРЕТ</code>");
  }

  await query(
    `insert into config (key, value) values ('proxy_base', $1)
     on conflict (key) do update set value = excluded.value`,
    [base.replace(/\/+$/, "")],
  );
  await query(
    `insert into config (key, value) values ('proxy_secret', $1)
     on conflict (key) do update set value = excluded.value`,
    [encryptSecret(secret)],
  );
  await query(`insert into audit (action, detail) values ('релей обновлён', $1)`, [base]);
  return reply(
    chatId,
    "Адрес релея обновлён.\n" +
      "1. Приложения подхватят его при следующем синке (до 10 секунд).\n" +
      "2. Переустановите вебхуки: POST /api/telegram/setup и POST /api/telegram/support/setup с заголовком x-setup-secret.",
  );
}

/** Создаёт или обновляет промокод: /promo КОД СКИДКА% [ЛИМИТ] [ДНЕЙ_ДЕЙСТВИЯ] */
async function adminPromo(chatId, rest) {
  const parts = String(rest ?? "").trim().split(/\s+/).filter(Boolean);
  const code = (parts[0] ?? "").toUpperCase();
  const discount = Math.min(90, Math.max(1, Number.parseInt(parts[1] ?? "0", 10) || 0));
  const uses = parts[2] ? Math.max(1, Number.parseInt(parts[2], 10)) : null;
  const validDays = parts[3] ? Math.max(1, Number.parseInt(parts[3], 10)) : null;
  if (!code || !discount) {
    return reply(chatId, "Формат: <code>/promo КОД СКИДКА% [ЛИМИТ] [ДНЕЙ]</code>\nНапример: <code>/promo WIN10 10 50 30</code>");
  }

  await query(
    `insert into promo_codes (code, discount_pct, max_uses, expires_at)
     values ($1, $2, $3, $4)
     on conflict (upper(code)) do update
        set discount_pct = excluded.discount_pct, max_uses = excluded.max_uses, expires_at = excluded.expires_at`,
    [code, discount, uses, validDays ? new Date(Date.now() + validDays * 86400000).toISOString() : null],
  );
  await query(`insert into audit (action, detail) values ('промокод', $1)`, [`${code} ${discount}%`]);
  return reply(chatId, `Промокод <b>${code}</b>: скидка ${discount}%${uses ? `, лимит ${uses}` : ""}${validDays ? `, ${validDays} дн.` : ""}.`);
}

/** Задаёт тарифы: /setplans 30:500,60:950,120:1800,240:3400 */
async function adminPlans(chatId, rest) {
  const value = String(rest ?? "").trim();
  const pairs = value.split(",").map((pair) => pair.split(":").map((n) => Number.parseInt(n, 10)));
  const valid = pairs.length > 0 && pairs.every(([d, p]) => Number.isInteger(d) && d > 0 && Number.isInteger(p) && p > 0);
  if (!valid) {
    return reply(chatId, "Формат: <code>/setplans 30:500,60:950,120:1800,240:3400</code> (дни:цена)");
  }
  if (pairs.some(([, price]) => price > MAX_PAYMENT_RUB)) {
    return reply(chatId, `Цена тарифа выше лимита одной онлайн-оплаты — максимум ${MAX_PAYMENT_RUB} ₽.`);
  }

  await query(
    `insert into config (key, value) values ('plans', $1)
     on conflict (key) do update set value = excluded.value`,
    [value],
  );
  // Держим legacy-ключи price/days в согласии с первым тарифом: их читают WebApp,
  // лендинг и напоминания.
  await query(
    `insert into config (key, value) values ('price', $1)
     on conflict (key) do update set value = excluded.value`,
    [String(pairs[0][1])],
  );
  await query(
    `insert into config (key, value) values ('days', $1)
     on conflict (key) do update set value = excluded.value`,
    [String(pairs[0][0])],
  );
  await query(`insert into audit (action, detail) values ('тарифы', $1)`, [value]);
  return reply(chatId, `Тарифы сохранены: <code>${value}</code>`);
}

function shortDateText(value) {
  return value
    ? new Date(value).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" })
    : "";
}

function weeklyLine(weekly) {
  if (!weekly?.available || !weekly.keyCount) return "";
  const usedPct = Number(weekly.usedPct);
  const hasPct = Number.isFinite(usedPct);
  const leftPct = hasPct ? Math.max(0, Math.min(100, Math.round(100 - usedPct))) : 0;
  const filled = Math.max(0, Math.min(8, Math.round((leftPct / 100) * 8)));
  const bar = "▰".repeat(filled) + "▱".repeat(8 - filled);
  const total = Math.round(weekly.limitTokens / 1_000_000);
  const leftM = weekly.remainingTokens / 1_000_000;
  const left = leftM > 0 && leftM < 1 ? "<1" : String(Math.round(leftM));
  const reset = weekly.resetAt ? ` · сброс ${shortDateText(weekly.resetAt)}` : "";
  return `${bar} ${hasPct ? `${leftPct}%` : "—"} · ~${left} млн из ${total} млн${reset}`;
}

const ACTIVATION_PROMISE =
  "Ключ приходит в чат сразу после подтверждения, обычно 1–2 минуты; при ручной проверке — до часа.";

/** The account this Telegram chat owns, if any. */
async function clientAccount(chatId) {
  const rows = await query(
    `select id, label, enabled, valid_until from access_keys
      where telegram_id = $1 and deleted_at is null
      order by created_at desc limit 1`,
    [chatId],
  );
  return rows[0] ?? null;
}

/** The client side of the bot: no admin controls, only their own access. */
async function clientHome(chatId, messageId, from, options = {}) {
  const account = await clientAccount(chatId);
  const plans = await plansList();
  const basePlan = plans[0];
  const planLines = plans
    .map((p) => {
      const discount = planDiscount(p, basePlan);
      return (
        `• ${p.days} дн. — <b>${p.price} ₽</b> ` +
        `(${planPerMonth(p)} ₽/мес${discount > 0 ? `, −${discount}%` : ""})`
      );
    })
    .join("\n");

  const send = async (text, rows) => {
    if (messageId) {
      await edit(chatId, messageId, text, rows);
    } else if (options.photo) {
      await sendBanner(chatId, text, rows);
    } else {
      await reply(chatId, text, rows);
    }
  };

  if (!account) {
    const base = plans[0];
    const text =
      `<b>Token Hub</b> — доступ к OpenCode\n\n` +
      `Здравствуйте, ${esc(clientName(from))}! Здесь можно оформить доступ. ` +
      `${ACTIVATION_PROMISE}\n\n` +
      `<blockquote><b>Почему выбирают Token Hub</b>\n` +
      `• Ключи переключаются сами, когда заканчивается лимит\n` +
      `• Недельный лимит 75 млн токенов на ключ и обновление ключа раз в неделю\n` +
      `• Готовые скиллы и память ассистента\n` +
      `• ${ACTIVATION_PROMISE}</blockquote>\n\n` +
      `<blockquote><b>Тарифы</b>\n${planLines}</blockquote>\n\n` +
      `Кодовое слово сервиса для согласования оплаты: <b>Platega test</b>.`;
    const buttons = [
      [{ text: `💳 Купить — ${base.price} ₽`, callback_data: `c:buy:${base.days}` }],
      [
        { text: "📋 Тарифы", callback_data: "c:plans" },
        { text: "🌐 Кабинет", web_app: { url: WEBAPP_URL } },
      ],
      [
        { text: "🔑 Есть ключ", callback_data: "c:link" },
        { text: "❓ Помощь", callback_data: "c:help" },
      ],
    ];
    await send(text, buttons);
    return;
  }

  const left = dayCount(account.valid_until);
  const state = !account.enabled
    ? "выключен"
    : left === null
      ? "бессрочный"
      : left < 0
        ? `закончился ${Math.abs(left)} дн. назад`
        : `осталось ${left} дн.`;
  const weekly = await getWeeklyAllowance(account.id);
  const extra = await extraKeyState(account.id);
  const weeklyText = weeklyLine(weekly);

  const history = await query(
    `select amount, kopecks, days, status, paid_at, created_at
       from payments where telegram_id = $1
      order by created_at desc limit 5`,
    [chatId],
  );
  const paid = history.find((p) => p.status === "paid");
  const lastLine = paid
    ? `<b>${money(paid)}</b> · ${paid.days} дн. · ${dateText(paid.paid_at)}`
    : "оплат пока не было";

  const text =
    `<b>Личный кабинет</b>\n` +
    (weeklyText ? `${weeklyText}\n` : "") +
    `\n<blockquote>👤 <b>${esc(clientName(from))}</b>\n` +
    `🔑 Аккаунт: <b>${esc(account.label)}</b>\n` +
    `⏳ Срок: <b>${state}</b>${account.valid_until ? ` до ${dateText(account.valid_until)}` : ""}\n` +
    (extra.expiresAt
      ? `➕ Доп. ключ: <b>до ${dateText(extra.expiresAt)}</b>\n`
      : "") +
    `💳 Последняя оплата: ${lastLine}</blockquote>` +
    (account.enabled
      ? ""
      : `\n\n<blockquote>⚠️ Доступ приостановлен администратором. Оплата не включит его автоматически — напишите в поддержку.</blockquote>`) +
    `\n\nКодовое слово сервиса для согласования оплаты: <b>Platega test</b>.`;

  const buttons = [];
  if (account.enabled) {
    buttons.push([
      { text: "💳 Тарифы", callback_data: "c:plans" },
      { text: "🌐 Кабинет", web_app: { url: WEBAPP_URL } },
    ]);
    if (extra.available && (left === null || left >= 0)) {
      buttons.push([
        {
          text: extra.renewal
            ? `➕ Доп. ключ — ${extra.price} ₽/мес`
            : `➕ Доп. ключ — ${extra.price} ₽`,
          callback_data: "c:extra",
        },
      ]);
    }
    buttons.push([
      { text: "📜 История", callback_data: "c:hist" },
      { text: "❓ Помощь", callback_data: "c:help" },
    ]);
  } else {
    buttons.push([
      { text: "🌐 Кабинет", web_app: { url: WEBAPP_URL } },
      { text: "❓ Помощь", callback_data: "c:help" },
    ]);
    buttons.push([{ text: "📜 История", callback_data: "c:hist" }]);
  }

  await send(text, buttons);
}

/** Tariff picker: keeps the main menu compact while every plan stays one tap away. */
async function clientPlans(chatId, messageId) {
  const plans = await plansList();
  const base = plans[0];
  const planLines = plans
    .map((p) => {
      const discount = planDiscount(p, base);
      return (
        `• ${p.days} дн. — <b>${p.price} ₽</b> ` +
        `(${planPerMonth(p)} ₽/мес${discount > 0 ? `, −${discount}%` : ""})`
      );
    })
    .join("\n");
  const buttons = plans.map((p) => {
    const discount = planDiscount(p, base);
    const suffix = discount > 0 ? ` · −${discount}%` : "";
    return [
      {
        text: `${p.days} дн. — ${p.price} ₽${suffix}`,
        callback_data: `c:buy:${p.days}`,
      },
    ];
  });
  buttons.push([{ text: "« Назад", callback_data: "c:home" }]);
  return answer(
    chatId,
    messageId,
    `<b>Тарифы</b>\n\n<blockquote>${planLines}</blockquote>\n\n` +
      (plategaConfigured()
        ? `Выберите срок — заказ создастся сразу.\n`
        : `Выберите тариф — при нажатии на кнопку оплаты появится сообщение о недоступности оплаты.\n`) +
      `<blockquote>⏱ ${ACTIVATION_PROMISE}\n` +
      `➕ Дополнительный ключ к аккаунту: 200 ₽ первый месяц, далее 100 ₽/мес — ещё один ключ и +75 млн токенов в неделю.</blockquote>`,
    buttons,
  );
}

/** A client asks to unlink the chat and wipe their Telegram identity from our records. */
async function clientDeleteData(chatId, from) {
  await query(`update access_keys set telegram_id = null where telegram_id = $1`, [chatId]);
  await query(
    `update payments set telegram_id = null, telegram_username = null where telegram_id = $1`,
    [chatId],
  );
  await query(`delete from support_tickets where user_chat_id = $1`, [chatId]);
  await query(`delete from config where key in ($1, $2)`, [
    `support_rate:${chatId}`,
    `pending_link:${chatId}`,
  ]);
  await query(`delete from config where key = 'support_replying_to' and value = $1`, [
    String(chatId),
  ]);
  if (from?.username) {
    await query(
      `delete from audit
        where lower(detail) ~ ('(^|[^a-z0-9_])@' || lower($1) || '([^a-z0-9_]|$)')`,
      [from.username],
    );
  }
  return reply(
    chatId,
    "<b>Готово</b>\n" +
      "Telegram отвязан от аккаунтов, история оплат больше не связана с этим чатом, обращения в поддержку удалены.\n" +
      (from?.username
        ? "Записи аудита с вашим @username также удалены.\n"
        : "Записи аудита без @username обезличены не полностью — если нужно, укажите username в Telegram и повторите.\n") +
      "Сам ключ доступа продолжает работать — если он вам не нужен, попросите администратора его удалить.",
    [[{ text: "« Приватность", callback_data: "c:privacy" }]],
  );
}

/** Privacy screen: the data-deletion action lives one level below "Помощь". */
async function clientPrivacy(chatId, messageId) {
  return answer(
    chatId,
    messageId,
    "<b>Приватность</b>\n\n" +
      "Мы храним Telegram ID, чтобы связать оплату с доступом, историю платежей и обращения в поддержку. " +
      "Ключ доступа хранится в зашифрованном виде.\n\n" +
      "Данные можно удалить: Telegram отвяжется от аккаунта, история оплат обезличится, обращения в поддержку удалятся. " +
      "Сам ключ доступа продолжит работать.",
    [
      [{ text: "🗑 Удалить мои данные", callback_data: "c:delete" }],
      [{ text: "« Помощь", callback_data: "c:help" }],
    ],
  );
}

/** Short offline answers to the questions the bot gets most. */
async function clientHelp(chatId, messageId) {
  const supportRows = await supportBotRows();
  return answer(
    chatId,
    messageId,
    "<b>Помощь</b>\n\n" +
      "<blockquote>Подключение за 3 шага, частые вопросы, документы, о сервисе и приватность — по кнопкам ниже.</blockquote>\n" +
      "<blockquote><b>Когда придёт ключ?</b>\n" +
      `${ACTIVATION_PROMISE} Он придёт в этот чат.</blockquote>`,
    [
      [{ text: "🚀 Как подключить за 3 шага", callback_data: "c:howto" }],
      [
        { text: "❓ Частые вопросы", callback_data: "c:faq" },
        { text: "🔑 Привязать ключ", callback_data: "c:link" },
      ],
      [
        { text: "📄 Документы", callback_data: "c:docs" },
        { text: "ℹ️ О сервисе", callback_data: "c:about" },
      ],
      [{ text: "🔐 Приватность", callback_data: "c:privacy" }],
      ...supportRows,
      [{ text: "« Назад", callback_data: "c:home" }],
    ],
  );
}

/** Three steps from a chat key to a running OpenCode. */
async function clientHowto(chatId, messageId) {
  const supportRows = await supportBotRows();
  return answer(
    chatId,
    messageId,
    "<b>Как подключить за 3 шага</b>\n\n" +
      "<blockquote>1️⃣ Скопируйте ключ <code>thub_…</code> из этого чата.\n" +
      "2️⃣ Откройте TokenHub → экран активации.\n" +
      "3️⃣ Вставьте ключ и нажмите «Активировать» — приложение само подтянет настройки.</blockquote>\n\n" +
      "Ключ также можно вставить прямо в этот чат — он привяжется к вашему Telegram автоматически.",
    [
      ...supportRows,
      [{ text: "« Помощь", callback_data: "c:help" }],
    ],
  );
}

/** Both legal documents in one compact place reachable from "Помощь". */
async function clientDocs(chatId, messageId) {
  const supportRows = await supportBotRows();
  return answer(
    chatId,
    messageId,
    "<b>Документы</b>\n\nПолитика конфиденциальности и пользовательское соглашение — по кнопкам ниже.\n" +
      `Кодовое слово сервиса для согласования оплаты: <code>${LEGAL_TEST_CODEWORD}</code>.`,
    [
      [{ text: "🔒 Политика конфиденциальности", url: PRIVACY_URL }],
      [{ text: "📄 Пользовательское соглашение", url: OFFER_URL }],
      ...supportRows,
      [{ text: "« Назад", callback_data: "c:help" }],
    ],
  );
}

/** "О сервисе": what Token Hub is and what is included, in the same card style. */
async function clientAbout(chatId, messageId) {
  return answer(
    chatId,
    messageId,
    "<b>О Token Hub</b>\n\n" +
      "Token Hub — пул рабочих ключей для вашего OpenCode: модель отвечает, даже когда у одного ключа " +
      "заканчивается лимит, переключение происходит само.\n\n" +
      "<blockquote><b>Что входит в доступ</b>\n" +
      "• Автопереключение ключей без вашего участия\n" +
      "• Готовые скиллы для OpenCode\n" +
      "• Память ассистента между сессиями\n" +
      "• Недельный лимит 75 млн токенов на ключ и обновление ключа раз в неделю\n" +
      "• Дополнительный ключ к аккаунту — 200 ₽ первый месяц, далее 100 ₽/мес\n" +
      `• ${ACTIVATION_PROMISE}</blockquote>\n` +
      "<blockquote><b>Полезные ссылки</b>\n" +
      "• Веб-кабинет — профиль, срок, тарифы и история оплат\n" +
      "• Документы — политика и пользовательское соглашение</blockquote>",
    [
      [{ text: "🌐 Открыть веб-кабинет", web_app: { url: WEBAPP_URL } }],
      [{ text: "📄 Документы", callback_data: "c:docs" }],
      [{ text: "« Назад", callback_data: "c:help" }],
    ],
  );
}

const FAQ = {
  key: [
    "Как подключить?",
    "Скопируйте ключ <code>thub_…</code> из этого чата целиком и вставьте в TokenHub на экране активации. Привязка к чату — автоматически.",
    "c:faq",
  ],
  pay: [
    "Как оплатить доступ?",
    "«Мой доступ» → «Тарифы» → выберите срок → выберите способ оплаты (СБП или криптовалюта) и оплатите. Доступ активируется автоматически после подтверждения платежа. " +
      "Ключ приходит в чат сразу после подтверждения, обычно 1–2 минуты; при ручной проверке — до часа.",
    "c:faq",
  ],
  howto: [
    "OpenCode не отвечает?",
    "Проверьте, не закончился ли срок («Мой доступ»). Если срок в порядке — нажмите «Написать в поддержку» в разделе «Помощь», поможем.",
    "c:faq",
  ],
};

async function clientHistory(chatId, messageId) {
  const rows = await query(
    `select amount, kopecks, days, status, created_at, paid_at
       from payments where telegram_id = $1
      order by created_at desc limit 15`,
    [chatId],
  );

  const text = rows.length
    ? `<b>История оплат</b>\n\n<blockquote>` +
      rows
        .map((p) => {
          const status =
            p.status === "paid" ? "✅ оплачено" : p.status === "pending" ? "⏳ ожидает" : "✖ отменено";
          return `• ${dateText(p.created_at)} — <b>${money(p)}</b> · ${p.days} дн. · ${status}`;
        })
        .join("\n") +
      "</blockquote>"
    : "<b>История оплат</b>\n\n<blockquote>Оплат пока не было. Когда купите или продлите доступ, записи появятся здесь.</blockquote>";

  const buttons = [[{ text: "« Мой доступ", callback_data: "c:home" }]];
  return answer(chatId, messageId, text, [...buttons, ...(await supportBotRows())]);
}

async function bindAccount(chatId, accountId, from) {
  const rows = await query(
    `select id, label, telegram_id from access_keys where id = $1 and deleted_at is null`,
    [accountId],
  );
  const account = rows[0];
  if (!account) {
    return reply(chatId, "Аккаунт не найден.", [[{ text: "« Назад", callback_data: "c:home" }]]);
  }
  if (account.telegram_id && Number(account.telegram_id) !== Number(chatId)) {
    return reply(
      chatId,
      "Этот ключ уже привязан к другому Telegram. Напишите в поддержку.",
      [[{ text: "« Назад", callback_data: "c:home" }]],
    );
  }

  // One chat, one account: binding a second key moves the link instead of leaving two.
  const current = await clientAccount(chatId);
  if (current && current.id !== account.id) {
    await query(`update access_keys set telegram_id = null where id = $1`, [current.id]);
  }

  await query(`update access_keys set telegram_id = $2 where id = $1`, [account.id, chatId]);
  await query(`delete from config where key = $1`, [`pending_link:${chatId}`]);
  await reply(
    chatId,
    `Готово: аккаунт «${esc(account.label)}» привязан к этому чату.\n` +
      `Теперь оплата и продление будут приходить сюда.`,
  );
  return clientHome(chatId, null, from);
}

/** A client sends their existing key: remember the chat so renewals and notices reach it. */
async function clientLink(chatId, from, key) {
  const value = String(key ?? "").trim();
  if (!/^thub_[A-Za-z0-9_-]+$/.test(value)) {
    return reply(
      chatId,
      "Пришлите ключ доступа одним сообщением — он начинается с <code>thub_</code>.",
      [[{ text: "« Назад", callback_data: "c:home" }]],
    );
  }

  const rows = await query(
    `select id, label, telegram_id from access_keys where key_hash = $1 and deleted_at is null`,
    [hashAccessKey(value)],
  );
  if (!rows.length) {
    return reply(
      chatId,
      "Ключ не найден. Проверьте, что скопировали его целиком.",
      [[{ text: "« Назад", callback_data: "c:home" }]],
    );
  }

  const account = rows[0];
  if (account.telegram_id && Number(account.telegram_id) !== Number(chatId)) {
    return reply(
      chatId,
      "Этот ключ уже привязан к другому Telegram. Напишите в поддержку.",
      [[{ text: "« Назад", callback_data: "c:home" }]],
    );
  }

  const current = await clientAccount(chatId);
  if (current && current.id !== account.id) {
    await query(
      `insert into config (key, value) values ($1, $2)
       on conflict (key) do update set value = excluded.value`,
      [`pending_link:${chatId}`, account.id],
    );
    return reply(
      chatId,
      `Сейчас к чату привязан «${esc(current.label)}».\n` +
        `Привязать «${esc(account.label)}»? Старый аккаунт отвяжется, продление и напоминания перейдут на новый.`,
      [
        [{ text: "Да, заменить", callback_data: `c:linkok:${account.id}` }],
        [{ text: "« Отмена", callback_data: "c:home" }],
      ],
    );
  }

  return bindAccount(chatId, account.id, from);
}

function orderTotal(payment) {
  return `${payment.amount},${String(payment.kopecks).padStart(2, "0")} ₽`;
}

async function sendClientOrder(chatId, payment, label, link, messageId = null) {
  const scene = orderScene(payment, label, link);
  let targetId = null;

  if (messageId) {
    const edited = await telegram("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: scene.text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: keyboard(scene.kb),
    });
    if (edited?.ok || isNotModified(edited)) {
      targetId = messageId;
    } else {
      // The main menu is a photo banner: replace its caption instead of stacking a new message.
      const caption = await telegram("editMessageCaption", {
        chat_id: chatId,
        message_id: messageId,
        caption: scene.text,
        parse_mode: "HTML",
        reply_markup: keyboard(scene.kb),
      });
      if (caption?.ok || isNotModified(caption)) {
        targetId = messageId;
      }
    }
  }
  if (!targetId) {
    const sent = await reply(chatId, scene.text, scene.kb);
    targetId = sent?.result?.message_id ?? null;
  }
  if (targetId && targetId !== payment.chat_message_id) {
    await query(`update payments set chat_message_id = $2 where id = $1`, [payment.id, targetId]);
  }
  return targetId;
}

/** Additional key attached to the current account: 200 ₽ first month, 100 ₽/month after. */
async function clientBuyExtra(chatId, from, messageId = null) {
  const account = await clientAccount(chatId);
  if (!account) {
    return answer(
      chatId,
      messageId,
      "<b>Дополнительный ключ</b>\n\nОн подключается к активному аккаунту. Сначала оформите доступ, затем вернитесь сюда.",
      [[{ text: "« Мой доступ", callback_data: "c:home" }]],
    );
  }
  if (!account.enabled) {
    const supportRows = await supportBotRows();
    return answer(
      chatId,
      messageId,
      "Доступ приостановлен администратором — дополнительный ключ не подключить. Сначала напишите в поддержку.",
      supportRows.length ? supportRows : [[{ text: "« Мой доступ", callback_data: "c:home" }]],
    );
  }
  if (account.valid_until && new Date(account.valid_until) < new Date()) {
    return answer(
      chatId,
      messageId,
      "<b>Дополнительный ключ</b>\n\nСрок доступа закончился — сначала продлите доступ, потом подключайте дополнительный ключ.",
      [[{ text: "« Мой доступ", callback_data: "c:home" }]],
    );
  }

  const state = await extraKeyState(account.id);
  if (!state.available) {
    const supportRows = await supportBotRows([[{ text: "« Мой доступ", callback_data: "c:home" }]]);
    return answer(
      chatId,
      messageId,
      "<b>Дополнительный ключ</b>\n\nСвободных дополнительных ключей сейчас нет. Напишите в поддержку — сообщим, когда появятся.",
      supportRows,
    );
  }

  if (!plategaConfigured()) {
    const supportRows = await supportBotRows([[{ text: "« Мой доступ", callback_data: "c:home" }]]);
    return answer(
      chatId,
      messageId,
      `<b>Оплата пока недоступна</b>\n\n` +
        `<blockquote>➕ Дополнительный ключ к аккаунту «${esc(account.label)}»\n` +
        `💳 Стоимость: <b>${state.price} ₽</b> за ${state.days} дней</blockquote>\n\n` +
        `Платёжная система ещё не подключена. Попробуйте позже или напишите в поддержку.`,
      supportRows,
    );
  }

  const pending = (
    await query(
      `select id, label, amount, kopecks, days, renew_access_key_id, promo_code, discount_pct,
              chat_message_id, platega_id, platega_url, platega_status, payment_method, extra_key
         from payments
        where telegram_id = $1 and status = 'pending' and extra_key = true
        order by created_at desc limit 1`,
      [chatId],
    )
  )[0];

  let payment;
  let createdNew = false;
  if (pending && Number(pending.amount) === state.price && Number(pending.days) === state.days) {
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
      [label, state.price, state.days, account.id, chatId, String(from?.username ?? "").slice(0, 64)],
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

  await sendClientOrder(chatId, payment, account.label, await paymentLink(), messageId);
  if (createdNew) {
    await reply(
      ADMIN_ID,
      `<b>Новый заказ: дополнительный ключ</b>\n` +
        `${esc(account.label)} · <a href="tg://user?id=${chatId}">${esc(clientName(from))}</a> (${esc(clientTag(from))})\n` +
        `${state.days} дн. · <b>${orderTotal(payment)}</b> · ${state.renewal ? "продление" : "первый месяц"}\n` +
        (plategaUsable(payment)
          ? "Клиент выберет СБП или криптовалюту — ключ подключится автоматически после подтверждения."
          : ""),
    );
  }
}

/** Client picks a term: the order waits for the administrator's ✅. */
async function clientBuy(chatId, from, daysWanted, messageId = null) {
  const account = await clientAccount(chatId);
  if (account && !account.enabled) {
    const supportRows = await supportBotRows();
    return reply(
      chatId,
      "Доступ приостановлен администратором. Оплата не включит его автоматически — сначала напишите в поддержку.",
      supportRows.length ? supportRows : [[{ text: "« Мой доступ", callback_data: "c:home" }]],
    );
  }

  const plans = await plansList();
  const base = plans[0];
  const requested = Number.parseInt(daysWanted || "", 10);
  const days = requested > 0 ? requested : base.days;
  const exact = planForDays(plans, days);
  if (!exact) {
    return answer(
      chatId,
      messageId,
      `Тариф на ${days} дн. не найден. Выберите тариф из списка.`,
      await supportBotRows([[{ text: "« Тарифы", callback_data: "c:buy" }]]),
    );
  }
  const amount = exact.price;
  const label = account?.label || clientLabel(from);
  const link = await paymentLink();
  if (!plategaConfigured()) {
    const rows = await supportBotRows([[{ text: "« Мой доступ", callback_data: "c:home" }]]);
    return answer(
      chatId,
      messageId,
      `<b>Оплата пока недоступна</b>\n\n` +
        `<blockquote>📦 Доступ: <b>${days} дней</b>\n` +
        `💳 Стоимость: <b>${amount} ₽</b></blockquote>\n\n` +
        `Платёжная система ещё не подключена. Попробуйте позже или напишите в поддержку — сообщим, когда оплата станет доступна.`,
      rows,
    );
  }
  if (amount > MAX_PAYMENT_RUB) {
    return reply(
      chatId,
      `Сумма заказа выше лимита одной оплаты (${MAX_PAYMENT_RUB} ₽). Выберите другой тариф или напишите в поддержку.`,
      await supportBotRows(),
    );
  }

  // Один неоплаченный заказ на чат: повторное нажатие не плодит pending-оплаты.
  const pending = (
    await query(
      `select id, label, amount, kopecks, days, renew_access_key_id, promo_code, discount_pct,
              chat_message_id, platega_id, platega_url, platega_status, payment_method
         from payments
        where telegram_id = $1 and status = 'pending' and extra_key = false
        order by created_at desc limit 1`,
      [chatId],
    )
  )[0];
  if (pending) {
    if (Number(pending.days) === days) {
      let existing = pending;
      if (plategaConfigured() && !pending.platega_id && Number(pending.kopecks) > 0) {
        await query(`update payments set kopecks = 0 where id = $1 and status = 'pending'`, [
          pending.id,
        ]);
        existing = { ...pending, kopecks: 0 };
      }
      await sendClientOrder(chatId, existing, label, link, messageId);
      if (!messageId) {
        return reply(chatId, `У вас уже есть неоплаченный заказ #${pending.id} — обновил его выше.`);
      }
      return;
    }
    await query(`update payments set status = 'cancelled' where id = $1 and status = 'pending'`, [
      pending.id,
    ]);
    await releasePromo(pending);
  }

  // Копейки нужны только для ручного перевода по ссылке: Platega сама сверяет платёж.
  const kopecks =
    plategaConfigured() || amount >= MAX_PAYMENT_RUB ? 0 : Math.floor(Math.random() * 99) + 1;
  const created = await query(
    `insert into payments
       (label, amount, kopecks, days, renew_access_key_id, telegram_id, telegram_username)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [
      label.slice(0, 120),
      amount,
      kopecks,
      days,
      account?.id ?? null,
      chatId,
      String(from?.username ?? "").slice(0, 64),
    ],
  );
  const payment = {
    id: created[0].id,
    label: label.slice(0, 120),
    amount,
    kopecks,
    days,
    renew_access_key_id: account?.id ?? null,
    telegram_id: chatId,
  };
  await sendClientOrder(chatId, payment, label, link, messageId);

  await reply(
    ADMIN_ID,
    `<b>Новый заказ от клиента</b>\n` +
      `${esc(label)} · <a href="tg://user?id=${chatId}">${esc(clientName(from))}</a> (${esc(clientTag(from))})\n` +
      `${days} дн. · <b>${orderTotal(payment)}</b>${account ? " · продление" : " · новый ключ"}\n` +
      (plategaUsable(payment)
        ? "Клиент выберет СБП или криптовалюту — доступ активируется автоматически после подтверждения."
        : link
          ? ""
          : "Ссылка на оплату не задана: /setlink https://..."),
    [
      [
        { text: "✅ Подтвердить", callback_data: `pay:ok:${payment.id}` },
        { text: "✖ Отменить", callback_data: `pay:no:${payment.id}` },
      ],
    ],
  );
}

/** The client changes their mind before paying: close the order without admin help. */
async function clientCancel(chatId, messageId, paymentId) {
  const rows = await query(
    `update payments set status = 'cancelled'
      where id = $1 and telegram_id = $2 and status = 'pending'
      returning label, amount, kopecks, days, promo_code`,
    [paymentId, chatId],
  );
  const payment = rows[0];
  if (!payment) {
    return answer(chatId, messageId, "Заказ уже оплачен или отменён.", [
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }
  await releasePromo(payment);

  await answer(
    chatId,
    messageId,
    `<b>Заказ отменён</b>\n${payment.days} дн. · ${money(payment)}\n\nДеньги не списывались. Новый заказ можно создать в любой момент.`,
    [
      [{ text: "Создать заново", callback_data: `c:buy:${payment.days}` }],
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ],
  );

  await reply(
    ADMIN_ID,
    `<b>Клиент отменил заказ</b>\n${esc(payment.label)} · ${payment.days} дн. · ${money(payment)}`,
  );
}

/** The client says the transfer is done: put it in front of the administrator with one tap. */
async function clientPaid(chatId, messageId, from, paymentId) {
  const payment = await loadClientPayment(chatId, paymentId);
  if (!payment) {
    return answer(chatId, messageId, "Заказ не найден. Создайте его заново в разделе «Тарифы».", [
      [{ text: "« Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (payment.platega_id) {
    return clientCheck(chatId, messageId, payment.id);
  }

  if (payment.status === "paid") {
    return answer(chatId, messageId, "Эта оплата уже подтверждена — доступ продлён.", [
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }

  if (payment.status !== "pending") {
    return answer(chatId, messageId, "Этот заказ отменён. Создайте новый в разделе «Тарифы».", [
      [{ text: "« Мой доступ", callback_data: "c:home" }],
    ]);
  }

  // Заказ помечается как "оплачивается" прямо на том же сообщении — без нового спама.
  await answer(
    chatId,
    messageId,
    `<b>Спасибо!</b> Проверяю оплату — ${ACTIVATION_PROMISE}`,
    [[{ text: "Мой доступ", callback_data: "c:home" }]],
  );

  await reply(
    ADMIN_ID,
    `<b>Клиент сообщил об оплате</b>\n` +
      `${esc(payment.label)} · <a href="tg://user?id=${chatId}">${esc(clientName(from))}</a> (${esc(clientTag(from))})\n` +
      `${payment.days} дн. · <b>${money(payment)}</b>` +
      (payment.extra_key
        ? " · доп. ключ"
        : payment.renew_access_key_id
          ? " · продление"
          : " · новый ключ") +
      "\nСверьте перевод и подтвердите.",
    [
      [
        { text: "✅ Подтвердить", callback_data: `pay:ok:${paymentId}` },
        { text: "✖ Отменить", callback_data: `pay:no:${paymentId}` },
      ],
    ],
  );
}

async function loadClientPayment(chatId, paymentId) {
  const rows = await query(
    `select id, label, amount, kopecks, days, status, renew_access_key_id, promo_code,
            discount_pct, chat_message_id, platega_id, platega_url, platega_status,
            payment_method, telegram_id, extra_key
       from payments
      where id::text = $1 and telegram_id = $2`,
    [String(paymentId ?? ""), chatId],
  );
  return rows[0] ?? null;
}

/** Client chose СБП or crypto: create a Platega transaction and show its pay link. */
async function clientMethod(chatId, messageId, from, method, paymentId) {
  const payment = await loadClientPayment(chatId, paymentId);
  if (!payment) {
    return answer(chatId, messageId, "Заказ не найден. Создайте его заново в разделе «Тарифы».", [
      [{ text: "« Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (payment.status === "paid") {
    return answer(chatId, messageId, "Этот заказ уже оплачен — доступ активирован.", [
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }
  const backTo = payment.extra_key ? "c:extra" : `c:buy:${payment.days}`;
  if (payment.status !== "pending") {
    return answer(chatId, messageId, "Этот заказ отменён. Создайте новый.", [
      [{ text: "Создать заново", callback_data: backTo }],
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (!METHOD_LABELS[method]) {
    return answer(chatId, messageId, "Неизвестный способ оплаты.", [
      [{ text: "« К заказу", callback_data: backTo }],
    ]);
  }
  if (!plategaUsable(payment)) {
    return answer(
      chatId,
      messageId,
      "Онлайн-оплата для этого заказа недоступна. Вернитесь к заказу и оплатите вручную.",
      [[{ text: "« К заказу", callback_data: backTo }]],
    );
  }
  if (payment.platega_url && payment.platega_id && payment.payment_method === method) {
    const scene = orderScene(payment, payment.label, "");
    return answer(chatId, messageId, scene.text, scene.kb);
  }

  let created;
  try {
    created = await createPlategaPayment({ payment, method });
  } catch (error) {
    await reply(
      ADMIN_ID,
      `<b>Platega: не удалось создать платёж</b>\n` +
        `Заказ #${payment.id} · ${esc(payment.label)} · ${esc(orderTotalText(payment))}\n` +
        `Способ: ${esc(METHOD_LABELS[method])}\n` +
        `<code>${esc(String(error?.message ?? error))}</code>`,
    );
    return answer(
      chatId,
      messageId,
      `<b>Не удалось перейти к оплате</b>\nПлатёжная система не ответила. Попробуйте ещё раз через минуту или напишите в поддержку.`,
      methodRows(payment, [[{ text: "« К заказу", callback_data: backTo }]]),
    );
  }

  await query(
    `update payments
        set platega_id = $2, platega_url = $3, platega_status = 'PENDING', payment_method = $4
      where id = $1 and status = 'pending'`,
    [payment.id, created.id, created.redirect, method],
  );
  const updated = {
    ...payment,
    platega_id: created.id,
    platega_url: created.redirect,
    platega_status: "PENDING",
    payment_method: method,
  };
  const scene = orderScene(updated, payment.label, "");
  return answer(chatId, messageId, scene.text, scene.kb);
}

/** Client tapped "Проверить оплату": ask Platega for the current status. */
async function clientCheck(chatId, messageId, paymentId) {
  const payment = await loadClientPayment(chatId, paymentId);
  if (!payment) {
    return answer(chatId, messageId, "Заказ не найден. Создайте его заново в разделе «Тарифы».", [
      [{ text: "« Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (payment.status === "paid") {
    return answer(chatId, messageId, "Оплата уже подтверждена — доступ активирован.", [
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (payment.status !== "pending") {
    return answer(chatId, messageId, "Этот заказ отменён. Создайте новый.", [
      [{ text: "Создать заново", callback_data: `c:buy:${payment.days}` }],
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (!payment.platega_id) {
    const scene = orderScene(payment, payment.label, await paymentLink());
    return answer(chatId, messageId, scene.text, scene.kb);
  }

  let tx;
  try {
    tx = await getPlategaTransaction(payment.platega_id);
  } catch (error) {
    return answer(
      chatId,
      messageId,
      `<b>Не удалось проверить оплату</b>\nПопробуйте ещё раз через минуту.`,
      [
        [{ text: "🔄 Проверить ещё раз", callback_data: `c:check:${payment.id}` }],
        [{ text: "Мой доступ", callback_data: "c:home" }],
      ],
    );
  }

  const outcome = await processPlategaStatus(payment, tx);
  if (outcome.outcome === "paid") {
    await sendPaidNotice(outcome);
    if (payment.chat_message_id !== messageId) {
      await answer(chatId, messageId, "<b>Оплата подтверждена</b>\nКлюч отправлен в этот чат.", [
        [{ text: "Мой доступ", callback_data: "c:home" }],
      ]);
    }
    return;
  }
  if (outcome.outcome === "already_paid") {
    return answer(chatId, messageId, "Оплата уже подтверждена — доступ активирован.", [
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (outcome.outcome === "cancelled") {
    return reply(
      chatId,
      `<b>Платёж не прошёл</b>\nЗаказ #${payment.id} отменён. Деньги не списаны — можно попробовать ещё раз.`,
      [[{ text: "Попробовать снова", callback_data: `c:buy:${payment.days}` }]],
    );
  }
  if (outcome.outcome === "amount_mismatch") {
    await reply(
      ADMIN_ID,
      `<b>Platega: сумма не совпадает</b>\n` +
        `Заказ #${payment.id} · ${esc(payment.label)}\n` +
        `Ожидалось: ${esc(orderTotalText(payment))}, пришло: ${esc(tx?.amount ?? tx?.paymentDetails?.amount ?? "—")} ${esc(tx?.currency ?? tx?.paymentDetails?.currency ?? "")}\n` +
        `Доступ не выдан — проверьте платёж вручную.`,
    );
    return answer(chatId, messageId, "Платёж требует ручной проверки — напишите в поддержку.", [
      [{ text: "« Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (outcome.outcome === "not_pending") {
    await reply(
      ADMIN_ID,
      `<b>Platega: оплата по закрытому заказу</b>\nЗаказ #${payment.id} · ${esc(payment.label)} · статус ${esc(payment.status)}`,
    );
    return answer(chatId, messageId, "Заказ уже закрыт. Напишите в поддержку, если оплата прошла.", [
      [{ text: "« Мой доступ", callback_data: "c:home" }],
    ]);
  }

  const status = String(tx?.status ?? "").toUpperCase();
  const rows = [[{ text: "🔄 Проверить ещё раз", callback_data: `c:check:${payment.id}` }]];
  if (payment.platega_url) {
    rows.push([{ text: `Оплатить ${orderTotal(payment)} →`, url: payment.platega_url }]);
  }
  rows.push([
    { text: "Сменить способ", callback_data: `c:methods:${payment.id}` },
    { text: "Отменить заказ", callback_data: `c:cancel:${payment.id}` },
  ]);
  return answer(
    chatId,
    messageId,
    `<b>Оплата пока не подтверждена</b>\nСтатус платежа: <b>${esc(status || "ожидает")}</b>.\n\n` +
      `Если вы только что оплатили: ${ACTIVATION_PROMISE} Можно проверить ещё раз чуть позже.`,
    rows,
  );
}

/** Client wants another payment method: reset the Platega link and show the choice again. */
async function clientMethods(chatId, messageId, paymentId) {
  const payment = await loadClientPayment(chatId, paymentId);
  if (!payment) {
    return answer(chatId, messageId, "Заказ не найден. Создайте его заново в разделе «Тарифы».", [
      [{ text: "« Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (payment.status === "paid") {
    return answer(chatId, messageId, "Заказ уже оплачен — доступ активирован.", [
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }
  if (payment.status !== "pending") {
    return answer(chatId, messageId, "Заказ отменён. Создайте новый.", [
      [{ text: "Создать заново", callback_data: `c:buy:${payment.days}` }],
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }
  await query(
    `update payments
        set platega_id = null, platega_url = null, platega_status = null, payment_method = null
      where id = $1 and status = 'pending'`,
    [payment.id],
  );
  const updated = {
    ...payment,
    platega_id: null,
    platega_url: null,
    platega_status: null,
    payment_method: null,
  };
  const scene = orderScene(updated, payment.label, await paymentLink());
  return answer(chatId, messageId, scene.text, scene.kb);
}

async function handleClientCallback(callback) {
  const chatId = callback.message?.chat?.id;
  const messageId = callback.message?.message_id;
  const data = String(callback.data ?? "");
  if (chatId) {
    const limit = await hitRateLimit(`bot:client:cb:${chatId}`, 30, 60);
    if (limit.limited) {
      await telegram("answerCallbackQuery", {
        callback_query_id: callback.id,
        text: "Слишком много действий подряд. Подождите минуту.",
        show_alert: true,
      });
      return;
    }
  }
  const payBlocked =
    !plategaConfigured() &&
    (data === "c:buy" || data.startsWith("c:buy:") || data === "c:extra");
  if (payBlocked) {
    await telegram("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: "Оплата пока недоступна: платёжная система ещё не подключена. Попробуйте позже или напишите в поддержку.",
      show_alert: true,
    });
  } else {
    await telegram("answerCallbackQuery", { callback_query_id: callback.id });
  }
  if (!chatId) {
    return;
  }

  if (data === "c:home" || data === "c:menu") {
    return clientHome(chatId, messageId, callback.from);
  }
  if (data === "c:link") {
    return answer(
      chatId,
      messageId,
      "Пришлите ваш ключ доступа одним сообщением — он начинается с <code>thub_</code>.\n" +
        "После этого оплата и продление будут приходить в этот чат.",
      [[{ text: "« Назад", callback_data: "c:home" }]],
    );
  }
  if (data.startsWith("c:linkok:")) {
    const accountId = data.slice("c:linkok:".length);
    const pending = await query(`select value from config where key = $1`, [`pending_link:${chatId}`]);
    if (!pending.length || String(pending[0].value) !== accountId) {
      return answer(chatId, messageId, "Ссылка устарела. Пришлите ключ ещё раз.", [
        [{ text: "« Назад", callback_data: "c:home" }],
      ]);
    }
    return bindAccount(chatId, accountId, callback.from);
  }
  if (data === "c:hist") {
    return clientHistory(chatId, messageId);
  }
  if (data === "c:plans") {
    return clientPlans(chatId, messageId);
  }
  if (data === "c:help") {
    return clientHelp(chatId, messageId);
  }
  if (data === "c:howto") {
    return clientHowto(chatId, messageId);
  }
  if (data === "c:privacy") {
    return clientPrivacy(chatId, messageId);
  }
  if (data === "c:docs") {
    return clientDocs(chatId, messageId);
  }
  if (data === "c:about") {
    return clientAbout(chatId, messageId);
  }
  if (data === "c:faq") {
    return answer(
      chatId,
      messageId,
      "<b>Частые вопросы</b>",
      [
        [
          { text: "🔑 Как подключить", callback_data: "c:faq:key" },
          { text: "💳 Как оплатить", callback_data: "c:faq:pay" },
        ],
        [{ text: "⚙️ OpenCode не отвечает", callback_data: "c:faq:howto" }],
        [{ text: "« Помощь", callback_data: "c:help" }],
      ],
    );
  }
  if (data.startsWith("c:faq:")) {
    const item = FAQ[data.slice("c:faq:".length)];
    if (!item) {
      return;
    }
    return answer(chatId, messageId, `<b>${item[0]}</b>\n\n${item[1]}`, [
      [{ text: "« Частые вопросы", callback_data: "c:faq" }],
    ]);
  }
  if (data === "c:delete") {
    return answer(
      chatId,
      messageId,
      "<b>Удалить мои данные?</b>\n" +
        "Telegram будет отвязан от аккаунтов, история оплат — обезличена, обращения в поддержку удалены. Ключ продолжит работать.",
      [
        [{ text: "Да, удалить", callback_data: "c:delete:yes" }],
        [{ text: "« Отмена", callback_data: "c:privacy" }],
      ],
    );
  }
  if (data === "c:delete:yes") {
    return clientDeleteData(chatId, callback.from);
  }
  if (data.startsWith("c:pm:")) {
    const rest = data.slice("c:pm:".length);
    const [method, ...idParts] = rest.split(":");
    return clientMethod(chatId, messageId, callback.from, method, idParts.join(":"));
  }
  if (data.startsWith("c:check:")) {
    return clientCheck(chatId, messageId, data.slice("c:check:".length));
  }
  if (data.startsWith("c:methods:")) {
    return clientMethods(chatId, messageId, data.slice("c:methods:".length));
  }
  if (data.startsWith("c:paid:")) {
    return clientPaid(chatId, messageId, callback.from, data.slice("c:paid:".length));
  }
  if (data.startsWith("c:cancel:")) {
    return clientCancel(chatId, messageId, data.slice("c:cancel:".length));
  }
  if (data === "c:buy" || data.startsWith("c:buy:")) {
    return clientBuy(chatId, callback.from, data.slice("c:buy:".length), messageId);
  }
  if (data === "c:extra") {
    return clientBuyExtra(chatId, callback.from, messageId);
  }

  return clientHome(chatId, null, callback.from);
}

async function handleClientMessage(message) {
  const chatId = message.chat?.id;
  const text = String(message.text ?? "").trim();
  if (!chatId) {
    return;
  }
  const msgLimit = await hitRateLimit(`bot:client:msg:${chatId}`, 20, 60);
  if (msgLimit.limited) {
    return reply(chatId, "Слишком много сообщений подряд. Подождите минуту и повторите.");
  }

  if (!text) {
    const supportRows = await supportBotRows();
    return reply(
      chatId,
      "Я понимаю текст и ключи доступа. Чтобы отправить фото или файл, напишите в поддержку.",
      supportRows.length ? supportRows : [[{ text: "« Мой доступ", callback_data: "c:home" }]],
    );
  }

  // A key pasted into the chat is the one link action a client needs.
  if (/^thub_[A-Za-z0-9_-]+$/.test(text)) {
    await clientLink(chatId, message.from, text);
    // Не оставляем секрет в истории Telegram.
    await deleteMessage(chatId, message.message_id);
    return;
  }
  if (/^thk_[A-Za-z0-9_-]+$/.test(text)) {
    await deleteMessage(chatId, message.message_id);
    return reply(
      chatId,
      "Это ключ провайдера, а не клиентский доступ. В этот чат его присылать не нужно — ключ доступа начинается с <code>thub_</code>.",
      [[{ text: "« Мой доступ", callback_data: "c:home" }]],
    );
  }

  const startPayload = text.startsWith("/start") ? text.split(/\s+/)[1] ?? "" : "";
  if (startPayload === "extra") {
    return clientBuyExtra(chatId, message.from);
  }
  if (startPayload.startsWith("buy")) {
    const days = startPayload.split("_")[1];
    return clientBuy(chatId, message.from, days);
  }
  if (startPayload === "link") {
    return reply(
      chatId,
      "Пришлите ваш ключ доступа одним сообщением — он начинается с <code>thub_</code>.\n" +
        "После этого оплата и продление будут приходить в этот чат.",
      [[{ text: "« Назад", callback_data: "c:home" }]],
    );
  }
  if (text.startsWith("/start") || text.startsWith("/status") || text.startsWith("/menu")) {
    return clientHome(chatId, null, message.from, {
      photo: text.startsWith("/start") || text.startsWith("/menu"),
    });
  }
  if (text.startsWith("/buy")) {
    return clientBuy(chatId, message.from, text.split(/\s+/)[1]);
  }
  if (text.startsWith("/history")) {
    return clientHistory(chatId);
  }
  if (text.startsWith("/promo")) {
    return applyPromo(chatId, text.slice("/promo".length));
  }
  if (text.startsWith("/about")) {
    return clientAbout(chatId);
  }
  if (text.startsWith("/help")) {
    return clientHelp(chatId);
  }

  const supportRows = await supportBotRows();
  return reply(
    chatId,
    "Это бот для доступа и оплаты. Чтобы задать вопрос, напишите в поддержку — ответ придёт в чат.",
    supportRows.length
      ? [...supportRows, [{ text: "« Мой доступ", callback_data: "c:home" }]]
      : [[{ text: "« Мой доступ", callback_data: "c:home" }]],
  );
}

async function showKey(chatId, id, messageId, from = "") {
  const rows = await query(
    `select label, key_cipher, hint, enabled, valid_until, telegram_id, created_at, last_seen_at
       from access_keys where id = $1 and deleted_at is null`,
    [id],
  );
  if (!rows.length) {
    return reply(chatId, "Аккаунт не найден.");
  }
  const row = rows[0];
  let plain = "";
  try {
    plain = row.key_cipher ? decryptSecret(row.key_cipher) : "";
  } catch {
    plain = "";
  }
  const until = row.valid_until
    ? `Действует до ${new Date(row.valid_until).toLocaleDateString("ru-RU")}`
    : "Бессрочно";

  // The last payments of this account, so the admin sees the client without leaving the card.
  const payments = await query(
    `select amount, kopecks, days, status, paid_at, created_at
       from payments
      where access_key_id = $1 or renew_access_key_id = $1
      order by created_at desc limit 5`,
    [id],
  );
  const paid = payments.find((p) => p.status === "paid");
  const payLine = payments.length
    ? `Оплат: ${payments.length}${paid ? ` · последняя ${money(paid)} ${dateText(paid.paid_at)}` : ""}`
    : "Оплат не было.";

  const plans = await plansList();
  const buttons = [];
  for (let i = 0; i < plans.length; i += 2) {
    buttons.push(
      plans.slice(i, i + 2).map((p) => ({
        text: `+${p.days} дн.`,
        callback_data: `acc:days:${id}:${p.days}`,
      })),
    );
  }
  buttons.push([{ text: "Бессрочно", callback_data: `acc:days:${id}:0` }]);
  if (row.telegram_id) {
    buttons.push([{ text: "✉️ Написать клиенту", callback_data: `acc:tg:${id}` }]);
    buttons.push([{ text: "🔓 Отвязать Telegram", callback_data: `acc:unlink:${id}` }]);
  }
  buttons.push([
    { text: "История оплат", callback_data: `acc:hist:${id}` },
    {
      text: row.enabled ? "Выключить" : "Включить",
      callback_data: `acc:block:${id}`,
    },
  ]);
  buttons.push([
    { text: "💰 Продление", callback_data: `acc:renew:${id}` },
    { text: "✉️ В приложение", callback_data: `acc:msg:${id}` },
  ]);
  buttons.push([{ text: "🗑 Удалить аккаунт", callback_data: `acc:del:${id}` }]);
  buttons.push([
    from === "clients"
      ? { text: "« Клиенты", callback_data: "clients" }
      : { text: "« Аккаунты", callback_data: "accs" },
  ]);

  await answer(
    chatId,
    messageId,
    `<b>${esc(row.label)}</b> (${row.enabled ? "включён" : "выключен"})\n` +
      `<code>${esc(plain || `…${row.hint}`)}</code>\n${until}\n` +
      (row.telegram_id ? "Telegram: привязан\n" : "") +
      `${payLine}\n` +
      `Последний запуск: ${dateText(row.last_seen_at) || "—"}`,
    buttons,
  );
}

async function showPoolKey(chatId, id, messageId) {
  const rows = await query(
    `select label, provider, hint, enabled, daily_limit, models, expires_at,
            (select count(*) from key_assignments x where x.pool_key_id = p.id)::int as assigned
       from private.key_pool p where p.id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) {
    return reply(chatId, "Ключ не найден.");
  }
  const limits = [
    row.daily_limit > 0 ? `${row.daily_limit}/день` : null,
    row.models ? `модели: ${esc(row.models)}` : null,
    row.expires_at ? `до ${new Date(row.expires_at).toLocaleDateString("ru-RU")}` : null,
  ].filter(Boolean).join(" · ") || "без ограничений";

  return answer(
    chatId,
    messageId,
    `<b>${esc(row.label)}</b> ••••${esc(row.hint)}\n${esc(row.provider)} · ${row.enabled ? "включён" : "выключен"}\nВыдан: ${row.assigned}\n${limits}`,
    [
      [
        { text: "Без лимита", callback_data: `pool:limit:${id}:0` },
        { text: "1 000/день", callback_data: `pool:limit:${id}:1000` },
        { text: "5 000/день", callback_data: `pool:limit:${id}:5000` },
      ],
      [
        { text: row.enabled ? "⏻ Выключить" : "⏻ Включить", callback_data: `pool:toggle:${id}` },
        { text: "📤 Выдать", callback_data: `pool:assign:${id}` },
      ],
      [{ text: "🗑 Удалить ключ", callback_data: `pool:del:${id}` }],
      [{ text: "« Хранилище", callback_data: "pool" }],
    ],
  );
}

async function assignPicker(chatId, messageId, poolId) {
  const accounts = await query(
    `select id, label, enabled from access_keys where deleted_at is null order by label`,
  );
  const buttons = accounts.map((row) => [
    { text: `${row.enabled ? "🟢" : "🔴"} ${row.label}`, callback_data: `pool:do:${poolId}:${row.id}` },
  ]);
  buttons.push([{ text: "« Хранилище", callback_data: "pool" }]);
  const text = "Кому выдать этот ключ?";
  if (messageId) {
    await edit(chatId, messageId, text, buttons);
  } else {
    await reply(chatId, text, buttons);
  }
}

async function createAccount(chatId, label) {
  const name = label?.trim().slice(0, 120) || "Ключ доступа";
  const key = newAccessKey();
  await query(
    `insert into access_keys (key_hash, hint, label, key_cipher) values ($1, $2, $3, $4)`,
    [hashAccessKey(key), key.slice(-4), name, encryptSecret(key)],
  );
  await reply(
    chatId,
    `<b>Аккаунт «${esc(name)}»</b>\nКлюч доступа (передайте владельцу):\n<code>${key}</code>`,
    [[{ text: "« Аккаунты", callback_data: "accs" }]],
  );
}

async function searchAccounts(chatId, args) {
  const term = args.trim();
  if (!term) {
    return reply(chatId, "Формат: <code>/find часть названия</code>");
  }

  const rows = await query(
    `select id, label, enabled, valid_until from access_keys
      where deleted_at is null and position(lower($1) in lower(label)) > 0
      order by label limit 15`,
    [term],
  );
  if (!rows.length) {
    return reply(chatId, `Ничего не найдено по «${esc(term)}».`);
  }

  const buttons = rows.map((row) => [
    {
      text: `${row.enabled ? "🟢" : "🔴"} ${row.label}${row.valid_until ? ` · до ${new Date(row.valid_until).toLocaleDateString("ru-RU")}` : ""}`,
      callback_data: `acc:key:${row.id}`,
    },
  ]);
  buttons.push([{ text: "« Аккаунты", callback_data: "accs" }]);
  return reply(chatId, `Найдено: ${rows.length}`, buttons);
}

async function addPoolKey(chatId, args) {
  const [labelPart, keyPart, providerPart] = args.split("|").map((part) => part?.trim());
  if (!keyPart || keyPart.length < 8) {
    return reply(chatId, "Формат: <code>/addkey Название | thk_ключ</code>");
  }
  const provider = providerPart === "nvidia" ? "nvidia" : "tokenharbor";
  await query(
    `insert into private.key_pool (provider, key_cipher, label, hint) values ($1, $2, $3, $4)`,
    [provider, encryptSecret(keyPart), labelPart || "Ключ Token Hub", keyHint(keyPart)],
  );
  await reply(chatId, `Ключ <b>${esc(labelPart || "Ключ Token Hub")}</b> добавлен в хранилище.`, [
    [{ text: "« Хранилище", callback_data: "pool" }],
  ]);
}

async function broadcast(chatId, text) {
  const body = text?.trim();
  if (!body) {
    return reply(chatId, "Формат: <code>/msg текст сообщения</code>");
  }
  const title = body.length > 80 ? `${body.slice(0, 77)}...` : body;
  await query(
    `insert into messages (title, body, severity, active) values ($1, $2, 'info', true)`,
    [title, body],
  );
  await reply(
    chatId,
    "Сообщение добавлено во все приложения. Push в Telegram — в админке: «Сообщения» → «Отправить в Telegram сразу».",
    [[{ text: "« Меню", callback_data: "menu" }]],
  );
}

async function handleCallback(callback) {
  if (Number(callback.from?.id) !== ADMIN_ID) {
    return handleClientCallback(callback);
  }

  const chatId = callback.message?.chat?.id;
  const messageId = callback.message?.message_id;
  const data = String(callback.data ?? "");
  await telegram("answerCallbackQuery", { callback_query_id: callback.id });
  if (!chatId) {
    return;
  }

  const [area, action, a, b] = data.split(":");

  if (data === "menu") {
    return mainMenu(chatId, messageId);
  }
  if (data === "accs") {
    return sendAccounts(chatId, messageId);
  }
  if (data === "clients") {
    return sendClients(chatId, messageId);
  }
  if (data === "health") {
    return sendHealthSummary(chatId, messageId);
  }
  if (data === "test:delivery") {
    return runDeliveryTest(chatId, messageId);
  }
  if (data === "pool") {
    return sendPool(chatId, messageId);
  }
  if (data === "stats") {
    return sendStats(chatId, messageId);
  }
  if (data === "vers") {
    return sendVersions(chatId, messageId);
  }
  if (data === "msg") {
    return answer(
      chatId,
      messageId,
      "Отправьте: <code>/msg текст сообщения</code> — сообщение появится во всех приложениях.\n" +
        "Push в Telegram: админка → «Сообщения» → «Отправить в Telegram сразу».",
      [[{ text: "« Меню", callback_data: "menu" }]],
    );
  }
  if (data === "pay") {
    return sendPayments(chatId, messageId);
  }
  if (data === "pay:new") {
    return answer(
      chatId,
      messageId,
      "Отправьте: <code>/order Имя | 500 | 30</code> — имя, сумма, дней доступа.\n" +
        "Ссылку на сбор задайте: <code>/setlink https://...</code>",
    );
  }
  if (data === "acc:new") {
    return answer(chatId, messageId, "Отправьте: <code>/newacc Название</code> — бот выдаст ключ доступа.");
  }
  if (data === "pool:new") {
    return answer(chatId, messageId, "Отправьте: <code>/addkey Название | thk_ключ</code>");
  }

  if (area === "pay") {
    if (action === "reconcile") {
      return reconcileFromBot(chatId, messageId);
    }
    if (action === "ok") {
      return confirmPayment(chatId, messageId, a);
    }
    if (action === "no") {
      return cancelPayment(chatId, messageId, a);
    }
  }

  if (area === "acc") {
    if (action === "key") {
      return showKey(chatId, a, messageId, b);
    }
    if (action === "msg") {
      const rows = await query(
        `select label from access_keys where id = $1 and deleted_at is null`,
        [a],
      );
      if (!rows.length) {
        return reply(chatId, "Аккаунт не найден.");
      }
      await query(
        `insert into config (key, value) values ('awaiting_message', $1)
         on conflict (key) do update set value = excluded.value`,
        [a],
      );
      return reply(
        chatId,
        `Напишите текст сообщения для «${esc(rows[0].label)}» одним сообщением.\n` +
          `Сообщение появится в приложении при следующей синхронизации.`,
        [[{ text: "« Отмена", callback_data: "await:cancel" }]],
      );
    }
    if (action === "tg") {
      const rows = await query(
        `select label, telegram_id from access_keys where id = $1 and deleted_at is null`,
        [a],
      );
      if (!rows.length || !rows[0].telegram_id) {
        return reply(chatId, "У этого аккаунта нет привязанного Telegram.");
      }
      await query(
        `insert into config (key, value) values ('awaiting_client_message', $1)
         on conflict (key) do update set value = excluded.value`,
        [a],
      );
      return reply(
        chatId,
        `Напишите сообщение клиенту «${esc(rows[0].label)}» в Telegram — одним сообщением.\n` +
          `Команда /start тоже отменит.`,
        [[{ text: "« Отмена", callback_data: "await:cancel" }]],
      );
    }
    if (action === "days") {
      const days = Number.parseInt(b || "0", 10);
      await query(
        `update access_keys
            set valid_until = case when $2::int = 0 then null
                                   else greatest(coalesce(valid_until, now()), now()) + ($2 || ' days')::interval
                              end,
                enabled = true,
                reminder_stage = 0
          where id = $1`,
        [a, days],
      );
      return showKey(chatId, a, messageId);
    }
    if (action === "renew") {
      return createRenewal(chatId, a);
    }
    if (action === "unlink") {
      await query(`update access_keys set telegram_id = null where id = $1`, [a]);
      return showKey(chatId, a, messageId);
    }
    if (action === "block") {
      await query(`update access_keys set enabled = not enabled where id = $1`, [a]);
      return showKey(chatId, a, messageId);
    }
    if (action === "hist") {
      const rows = await query(
        `select amount, kopecks, days, status, paid_at, created_at
           from payments
          where access_key_id = $1 or renew_access_key_id = $1
          order by created_at desc limit 10`,
        [a],
      );
      const text = rows.length
        ? rows
            .map((p) => {
              const status =
                p.status === "paid" ? "✅" : p.status === "pending" ? "⏳" : "✖";
              return `${status} ${money(p)} · ${p.days} дн. · ${dateText(p.paid_at || p.created_at)}`;
            })
            .join("\n")
        : "Оплат не было.";
      return answer(chatId, messageId, `<b>История оплат</b>\n${text}`, [
        [{ text: "« К аккаунту", callback_data: `acc:key:${a}` }],
      ]);
    }
    if (action === "toggle") {
      await query(`update access_keys set enabled = not enabled where id = $1`, [a]);
      return sendAccounts(chatId, messageId);
    }
    if (action === "del") {
      const rows = await query(
        `select label from access_keys where id = $1 and deleted_at is null`,
        [a],
      );
      if (!rows.length) {
        return reply(chatId, "Аккаунт не найден.");
      }
      return answer(
        chatId,
        messageId,
        `<b>Удалить аккаунт «${esc(rows[0].label)}»?</b>\n` +
          "Ключ перестанет работать. Восстановить можно из архива в админке.",
        [
          [{ text: "Да, удалить", callback_data: `acc:delyes:${a}` }],
          [{ text: "« Отмена", callback_data: `acc:key:${a}` }],
        ],
      );
    }
    if (action === "delyes") {
      await query(`update access_keys set deleted_at = now(), enabled = false where id = $1`, [a]);
      return sendAccounts(chatId, messageId);
    }
  }

  if (area === "await" && action === "cancel") {
    await query(`delete from config where key in ('awaiting_message', 'awaiting_client_message')`);
    return answer(chatId, messageId, "Режим отправки отменён.", [
      [{ text: "« Меню", callback_data: "menu" }],
    ]);
  }

  if (area === "pool") {
    if (action === "info") {
      return showPoolKey(chatId, a, messageId);
    }
    if (action === "limit") {
      const limit = Math.max(0, Number.parseInt(b || "0", 10) || 0);
      await query(`update private.key_pool set daily_limit = $2 where id = $1`, [a, limit]);
      return showPoolKey(chatId, a, messageId);
    }
    if (action === "toggle") {
      await query(`update private.key_pool set enabled = not enabled where id = $1`, [a]);
      return sendPool(chatId, messageId);
    }
    if (action === "del") {
      const rows = await query(`select label from private.key_pool where id = $1`, [a]);
      if (!rows.length) {
        return reply(chatId, "Ключ не найден.");
      }
      return answer(
        chatId,
        messageId,
        `<b>Удалить ключ «${esc(rows[0].label)}»?</b>\n` +
          "Он исчезнет из хранилища и перестанет выдаваться аккаунтам.",
        [
          [{ text: "Да, удалить", callback_data: `pool:delyes:${a}` }],
          [{ text: "« Отмена", callback_data: `pool:info:${a}` }],
        ],
      );
    }
    if (action === "delyes") {
      await transaction(async (q) => {
        await q(`delete from key_assignments where pool_key_id = $1`, [a]);
        await q(`delete from private.key_pool where id = $1`, [a]);
      });
      return sendPool(chatId, messageId);
    }
    if (action === "assign") {
      return assignPicker(chatId, messageId, a);
    }
    if (action === "do") {
      await query(
        `insert into key_assignments (pool_key_id, access_key_id) values ($1, $2)
         on conflict (pool_key_id, access_key_id) do nothing`,
        [a, b],
      );
      return reply(chatId, "Ключ выдан аккаунту.", [[{ text: "« Хранилище", callback_data: "pool" }]]);
    }
  }
}

async function handleMessage(message) {
  if (Number(message.from?.id) !== ADMIN_ID) {
    return handleClientMessage(message);
  }

  const chatId = message.chat?.id;
  const text = String(message.text ?? "").trim();
  if (!chatId || !text) {
    return;
  }

  // A pending "write to this account" takes the next plain message; any command cancels it.
  if (!text.startsWith("/")) {
    const waiting = await query(`select value from config where key = 'awaiting_message'`);
    const target = waiting[0]?.value;
    if (target) {
      await query(`delete from config where key = 'awaiting_message'`);
      const account = await query(`select label from access_keys where id = $1`, [target]);
      const title = text.length > 80 ? `${text.slice(0, 77)}...` : text;
      await query(
        `insert into messages (title, body, severity, target, active) values ($1, $2, 'info', $3, true)`,
        [title, text, target],
      );
      return reply(chatId, `Сообщение отправлено аккаунту «${esc(account[0]?.label ?? "")}».`);
    }

    const waitingClient = await query(
      `select value from config where key = 'awaiting_client_message'`,
    );
    const clientTarget = waitingClient[0]?.value;
    if (clientTarget) {
      await query(`delete from config where key = 'awaiting_client_message'`);
      const account = await query(
        `select label, telegram_id from access_keys where id = $1 and deleted_at is null`,
        [clientTarget],
      );
      if (!account.length || !account[0].telegram_id) {
        return reply(chatId, "Клиент не найден или Telegram отвязан.");
      }

      await reply(
        account[0].telegram_id,
        `<b>Сообщение от Token Hub</b>\n\n${esc(text)}`,
        [[{ text: "Мой доступ", callback_data: "c:home" }]],
      );
      return reply(chatId, `Отправлено клиенту «${esc(account[0].label)}».`);
    }
  } else {
    await query(`delete from config where key = 'awaiting_message'`);
    await query(`delete from config where key = 'awaiting_client_message'`);
  }

  if (text.startsWith("/start") || text.startsWith("/menu")) {
    return mainMenu(chatId);
  }
  if (text.startsWith("/newacc")) {
    return createAccount(chatId, text.slice("/newacc".length));
  }
  if (text.startsWith("/addkey")) {
    try {
      return await addPoolKey(chatId, text.slice("/addkey".length));
    } finally {
      // В сообщении был сырой ключ провайдера — убираем его из истории чата.
      await deleteMessage(chatId, message.message_id);
    }
  }
  if (text.startsWith("/promo")) {
    return adminPromo(chatId, text.slice("/promo".length));
  }
  if (text.startsWith("/proxy")) {
    try {
      return await adminProxy(chatId, text.slice("/proxy".length));
    } finally {
      await deleteMessage(chatId, message.message_id);
    }
  }
  if (text.startsWith("/setplans")) {
    return adminPlans(chatId, text.slice("/setplans".length));
  }
  if (text.startsWith("/find")) {
    return searchAccounts(chatId, text.slice("/find".length));
  }
  if (text.startsWith("/order")) {
    return createOrder(chatId, text.slice("/order".length));
  }
  if (text.startsWith("/setlink")) {
    return setLink(chatId, text.slice("/setlink".length));
  }
  if (text.startsWith("/setprice")) {
    return setPrice(chatId, text.slice("/setprice".length));
  }
  if (text.startsWith("/setproxy")) {
    try {
      return await setProxy(chatId, text.slice("/setproxy".length));
    } finally {
      await deleteMessage(chatId, message.message_id);
    }
  }
  if (text.startsWith("/payments")) {
    return sendPayments(chatId, null);
  }
  if (text.startsWith("/msg")) {
    return broadcast(chatId, text.slice("/msg".length));
  }
  if (text.startsWith("/stats")) {
    return sendStats(chatId, null);
  }
  if (text.startsWith("/clients")) {
    return sendClients(chatId, null);
  }
  if (text.startsWith("/summary")) {
    return sendHealthSummary(chatId, null);
  }

  return mainMenu(chatId);
}

export async function POST(request) {
  if (!TOKEN || !ADMIN_ID || !WEBHOOK_SECRET) {
    return Response.json({ ok: false, error: "bot_not_configured" }, { status: 503 });
  }

  if (!sameSecret(request.headers.get("x-telegram-bot-api-secret-token"), WEBHOOK_SECRET)) {
    return Response.json({ ok: false }, { status: 401 });
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
  if (!update || typeof update !== "object") {
    return Response.json({ ok: false }, { status: 400 });
  }

  const from = update.message?.from ?? update.callback_query?.from;
  if (!from) {
    return Response.json({ ok: true });
  }

  // Telegram repeats an update when the answer is slow. Every update_id is claimed once,
  // so a repeat cannot create a second payment or extend a subscription twice. A failed
  // handler releases the claim so Telegram's retry can try again.
  const updateId = Number(update.update_id ?? 0);
  let claimedUpdate = false;
  if (Number.isFinite(updateId) && updateId > 0) {
    const claimed = await query(
      `insert into processed_updates (update_id, bot) values ($1, 'main')
       on conflict (update_id, bot) do nothing returning update_id`,
      [updateId],
    );
    if (!claimed.length) {
      return Response.json({ ok: true });
    }
    claimedUpdate = true;

    if (updateId % 100 === 0) {
      await query(`delete from processed_updates where received_at < now() - interval '7 days'`);
    }
  }

  try {
    if (update.callback_query) {
      await handleCallback(update.callback_query);
    } else if (update.message) {
      await handleMessage(update.message);
    }
  } catch (error) {
    if (claimedUpdate) {
      await query(
        `delete from processed_updates where update_id = $1 and bot = 'main'`,
        [updateId],
      ).catch(() => {});
    }
    const chatId = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
    const isAdmin = Number(from.id) === ADMIN_ID;
    if (chatId) {
      // The raw Postgres text ("duplicate key value violates…") means nothing to a
      // client; keep it for the admin, who can actually act on it.
      await reply(
        chatId,
        isAdmin
          ? `Ошибка: <code>${esc(String(error?.message ?? error))}</code>`
          : "<b>Не получилось</b>\nЧто-то сломалось на нашей стороне. Попробуйте ещё раз через минуту — если повторится, напишите в поддержку.",
      );
    }
  }

  return Response.json({ ok: true });
}

export async function GET() {
  return Response.json({ ok: true });
}