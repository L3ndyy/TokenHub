import { hashAccessKey, newAccessKey, query, transaction } from "../../../lib/db";
import { decryptSecret, encryptSecret, keyHint } from "../../../lib/secrets";
import { esc, money, dateText, dayCount } from "../../../lib/messages";

// Telegram admin bot for the panel. Telegram calls this webhook; every update is checked
// against the shared secret header and the single admin user id, so a stranger who finds
// the URL can do nothing.
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const ADMIN_ID = Number(process.env.TELEGRAM_ADMIN_ID ?? "0");
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
const PANEL_URL = (process.env.PANEL_PUBLIC_URL || "https://tokenhub-panel.tgws-worker.workers.dev").replace(/\/+$/, "");

// The Telegram Web App ("визитка + профиль") is served through the RF-reachable relay:
// *.vercel.app is blocked for Russian clients, so the default points at the public /app.
const WEBAPP_URL = (process.env.WEBAPP_URL || "https://tokenhub-panel.tgws-worker.workers.dev/app").trim();

async function telegram(method, payload, attempt = 1) {
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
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

function reply(chatId, text, rows) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(rows ? { reply_markup: keyboard(rows) } : {}),
  });
}

async function edit(chatId, messageId, text, rows) {
  const result = await telegram("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(rows ? { reply_markup: keyboard(rows) } : {}),
  });

  // The menu is a photo, and a photo message has no text to edit: send a fresh message
  // instead of failing silently.
  if (!result?.ok) {
    await reply(chatId, text, rows);
  }
}

/// One place that "replaces the pressed message when possible, otherwise replies" — the
/// rule that keeps the chat free of a new message per button press.
async function answer(chatId, messageId, text, rows) {
  if (messageId) {
    const result = await telegram("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(rows ? { reply_markup: keyboard(rows) } : {}),
    });
    if (result?.ok) {
      return true;
    }

    // "message is not modified" (двойной клик / устаревшая кнопка) — не создаём спам,
    // просто молча соглашаемся.
    if (result?.error_code === 400) {
      return false;
    }
  }

  await reply(chatId, text, rows);
  return false;
}

const menuRows = [
  [{ text: "👤 Аккаунты", callback_data: "accs" }, { text: "🗄 Хранилище", callback_data: "pool" }],
  [{ text: "📊 Статистика", callback_data: "stats" }, { text: "🔄 Версии", callback_data: "vers" }],
  [{ text: "💰 Оплаты", callback_data: "pay" }, { text: "✉️ Сообщение всем", callback_data: "msg" }],
];

async function mainMenu(chatId, messageId) {
  const caption = "<b>Token Hub</b>\nУправление панелью";

  // A return to the menu edits the message the person is looking at (photo caption when
  // it is the banner, text otherwise) instead of stacking another message per press.
  if (messageId) {
    const cap = await telegram("editMessageCaption", {
      chat_id: chatId,
      message_id: messageId,
      caption,
      parse_mode: "HTML",
      reply_markup: keyboard(menuRows),
    });
    if (cap?.ok) {
      return;
    }

    const text = await telegram("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: caption,
      parse_mode: "HTML",
      reply_markup: keyboard(menuRows),
    });
    if (text?.ok) {
      return;
    }
  }

  const photo = await telegram("sendPhoto", {
    chat_id: chatId,
    photo: `${PANEL_URL}/tokenhub-banner.png`,
    caption,
    parse_mode: "HTML",
    reply_markup: keyboard(menuRows),
  });

  if (!photo?.ok) {
    // A blocked or missing banner must never hide the controls.
    await reply(chatId, caption, menuRows);
  }
}

async function sendAccounts(chatId, messageId) {
  const rows = await query(
    `select id, label, enabled, app_version, last_seen_at from access_keys
      where deleted_at is null order by created_at desc`,
  );

  const buttons = rows.map((row) => [
    { text: `${row.enabled ? "🟢" : "🔴"} ${row.label}`, callback_data: `acc:key:${row.id}` },
    { text: row.enabled ? "⏻ выкл" : "⏻ вкл", callback_data: `acc:toggle:${row.id}` },
    { text: "✉️", callback_data: `acc:msg:${row.id}` },
    { text: "💰", callback_data: `acc:renew:${row.id}` },
    { text: "🗑", callback_data: `acc:del:${row.id}` },
  ]);
  buttons.push([{ text: "➕ Новый аккаунт", callback_data: "acc:new" }]);
  buttons.push([{ text: "« Меню", callback_data: "menu" }]);

  const text = rows.length
    ? `<b>Аккаунты</b> (${rows.filter((r) => r.enabled).length}/${rows.length} включено)\nПоиск: <code>/find часть названия</code>`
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
    { text: "⏻", callback_data: `pool:toggle:${row.id}` },
    { text: "📤", callback_data: `pool:assign:${row.id}` },
    { text: "🗑", callback_data: `pool:del:${row.id}` },
  ]);
  buttons.push([{ text: "➕ Добавить ключ", callback_data: "pool:new" }]);
  buttons.push([{ text: "« Меню", callback_data: "menu" }]);

  const text = rows.length
    ? `<b>Хранилище</b> (${rows.length} ключей)`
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
    ? `<b>Версии</b>\n` + rows.map((r) => `${r.version}: ${r.n}`).join("\n")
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
    `select id, label, amount, kopecks, days, renew_access_key_id from payments
      where status = 'pending' order by created_at desc limit 20`,
  );

  const buttons = rows.map((row) => [
    {
      text: `${row.renew_access_key_id ? "↻" : "＋"} ✅ ${row.label} · ${money(row)}`,
      callback_data: `pay:ok:${row.id}`,
    },
    { text: "✖", callback_data: `pay:no:${row.id}` },
  ]);
  buttons.push([{ text: "➕ Новый заказ", callback_data: "pay:new" }]);
  buttons.push([{ text: "« Меню", callback_data: "menu" }]);

  const text = rows.length
    ? `<b>Ожидают оплаты</b> (${rows.length})\nНажмите ✅, когда деньги пришли на счёт.`
    : "<b>Оплат нет</b>";

  if (messageId) {
    await edit(chatId, messageId, text, buttons);
  } else {
    await reply(chatId, text, buttons);
  }
}

async function paymentLink() {
  const rows = await query(`select value from config where key = 'payment_link'`);
  return rows[0]?.value || process.env.PAYMENT_LINK || "";
}

async function configValue(key, fallback) {
  const rows = await query(`select value from config where key = $1`, [key]);
  return rows[0]?.value || fallback;
}

/** Тарифы: "30:690,90:1800,365:5990" — дни:цена. Первый — базовый (по умолчанию). */
const plansList = async () => {
  const raw = (await configValue("plans", "30:690,90:1800,365:5990")).trim();
  return raw
    .split(",")
    .map((pair) => {
      const [days, price] = pair.split(":").map((n) => Number.parseInt(n, 10));
      return { days: Math.max(1, days || 30), price: Math.max(1, price || 690) };
    })
    .filter((p) => Number.isFinite(p.days) && Number.isFinite(p.price));
};

const planPrice = async (days) =>
  (await plansList()).find((p) => p.days === days)?.price ?? null;

/** Client applies a promo code to their last pending order. */
async function applyPromo(chatId, code) {
  const value = String(code ?? "").trim();
  if (!value) {
    return reply(chatId, "Формат: <code>/promo КОД</code>");
  }

  const promo = (
    await query(
      `select id, code, discount_pct, max_uses, used, expires_at
         from promo_codes
        where upper(code) = upper($1)
          and (max_uses is null or used < max_uses)
          and (expires_at is null or expires_at > now())
        limit 1`,
      [value],
    )
  )[0];

  if (!promo) {
    return reply(chatId, "Промокод не найден, истёк или уже использован.");
  }

  const payment = (
    await query(
      `select id, amount, kopecks, days, status from payments
        where telegram_id = $1 and status = 'pending'
        order by created_at desc limit 1`,
      [chatId],
    )
  )[0];

  if (!payment) {
    return reply(chatId, "Сначала создайте заказ кнопкой «Продлить», затем отправьте промокод.");
  }

  const discounted = Math.max(1, Math.round((payment.amount * (100 - promo.discount_pct)) / 100));
  await query(
    `update payments set amount = $2, promo_code = $3, discount_pct = $4 where id = $1`,
    [payment.id, discounted, promo.code, promo.discount_pct],
  );

  return reply(chatId, `<b>Промокод применён</b>\nСкидка ${promo.discount_pct}%. Новая сумма: <b>${discounted},${String(payment.kopecks).padStart(2, "0")} ₽</b>.`, [
    [{ text: "Я оплатил", callback_data: `c:paid:${payment.id}` }],
  ]);
}

/** A renewal order: the same account gets extra days instead of a brand-new key. */
async function createRenewal(chatId, accessKeyId) {
  const rows = await query(
    `select id, label, telegram_id from access_keys where id = $1 and deleted_at is null`,
    [accessKeyId],
  );
  if (!rows.length) {
    return reply(chatId, "Аккаунт не найден.");
  }

  const price = Number.parseInt(await configValue("price", "690"), 10);
  const days = Number.parseInt(await configValue("days", "30"), 10);
  const kopecks = Math.floor(Math.random() * 99) + 1;

  await query(
    `insert into payments (label, amount, kopecks, days, renew_access_key_id, telegram_id)
     values ($1, $2, $3, $4, $5, $6)`,
    [rows[0].label, price, kopecks, days, accessKeyId, rows[0].telegram_id ?? null],
  );

  const link = await paymentLink();
  await reply(
    chatId,
    `<b>Продление</b>: ${esc(rows[0].label)}\n` +
      `Сумма: <b>${price},${String(kopecks).padStart(2, "0")} ₽</b> · ${days} дн.\n\n` +
      `Ссылка: ${link ? esc(link) : "(задайте /setlink)"}\n\n` +
      `Попросите перевести ровно эту сумму, затем «Оплаты» → ✅.`,
    [[{ text: "« Оплаты", callback_data: "pay" }]],
  );
}

async function setPrice(chatId, args) {
  const [pricePart, daysPart] = args.split("|").map((part) => part?.trim());
  const price = Number.parseInt(pricePart || "0", 10);
  const days = Number.parseInt(daysPart || "30", 10);

  if (!price || price <= 0) {
    return reply(chatId, "Формат: <code>/setprice 690 | 30</code> — цена и дней по умолчанию.");
  }

  await query(
    `insert into config (key, value) values ('price', $1)
     on conflict (key) do update set value = excluded.value`,
    [String(price)],
  );
  await query(
    `insert into config (key, value) values ('days', $1)
     on conflict (key) do update set value = excluded.value`,
    [String(days || 30)],
  );

  await reply(chatId, `Тариф сохранён: ${price} ₽ / ${days || 30} дн.`);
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
    return reply(chatId, "Формат: <code>/order Имя | 690 | 30</code> — имя, сумма, дней доступа.");
  }

  const kopecks = Math.floor(Math.random() * 99) + 1;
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
  const rows = await query(`select * from payments where id = $1 and status = 'pending'`, [id]);
  const payment = rows[0];
  if (!payment) {
    return answer(chatId, messageId, "Заказ не найден или уже обработан.");
  }

  // Все изменения БД — в одной транзакции: либо promo + ключ + оплата применяются вместе,
  // либо не применяются вообще. Иначе при сбое между запросами клиент может получить
  // ключ дважды или оплата останется «висеть» без ключа.
  let account, until, key;
  try {
    await transaction(async (q) => {
      if (payment.promo_code) {
        await q(
          `update promo_codes set used = used + 1 where upper(code) = upper($1)`,
          [payment.promo_code],
        );
      }

      if (payment.renew_access_key_id) {
        await q(
          `update access_keys
              set valid_until = greatest(coalesce(valid_until, now()), now()) + ($2 || ' days')::interval,
                  enabled = true,
                  reminder_stage = 0
            where id = $1`,
          [payment.renew_access_key_id, String(payment.days)],
        );
        await q(
          `update payments set status = 'paid', paid_at = now() where id = $1`,
          [payment.id],
        );
        const acc = await q(
          `select label, valid_until, telegram_id from access_keys where id = $1`,
          [payment.renew_access_key_id],
        );
        account = acc[0];
        until = new Date(account.valid_until).toLocaleDateString("ru-RU");
        return;
      }

      key = newAccessKey();
      until = new Date(Date.now() + payment.days * 86400000);
      const created = await q(
        `insert into access_keys (key_hash, hint, label, key_cipher, valid_until, telegram_id)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [
          hashAccessKey(key),
          key.slice(-4),
          payment.label,
          encryptSecret(key),
          until.toISOString(),
          payment.telegram_id ?? null,
        ],
      );
      await q(
        `update payments set status = 'paid', paid_at = now(), access_key_id = $2 where id = $1`,
        [payment.id, created[0]?.id],
      );
    });
  } catch (error) {
    return answer(
      chatId,
      messageId,
      `Ошибка при подтверждении оплаты: <code>${String(error?.message ?? error)}</code>`,
      [[{ text: "« Оплаты", callback_data: "pay" }]],
    );
  }

  // A renewal extends the account that is already in use; nothing new to send.
  if (payment.renew_access_key_id) {
    if (account?.telegram_id) {
      const status = `<b>✅ Оплачено</b>\nДоступ «${esc(account.label)}» продлён до <b>${until}</b>.\n\nСпасибо!`;
      if (payment.chat_message_id) {
        await telegram("editMessageText", {
          chat_id: account.telegram_id,
          message_id: payment.chat_message_id,
          text: status,
          parse_mode: "HTML",
          reply_markup: keyboard([[{ text: "Мой доступ", callback_data: "c:home" }]]),
        });
      } else {
        await reply(account.telegram_id, status, [[{ text: "Мой доступ", callback_data: "c:home" }]]);
      }
    }

    await answer(
      chatId,
      messageId,
      `<b>Продлено</b>: ${esc(account?.label ?? "")} до ${until}.\n` +
        (account?.telegram_id ? "Клиент уведомлён в Telegram.\n" : "") +
        `Чек: «Мой налог» → ${money(payment)}.`,
      [[{ text: "« Оплаты", callback_data: "pay" }]],
    );
    return;
  }

  if (payment.telegram_id) {
    const status =
      `<b>✅ Оплачено</b>\n` +
      `Ваш ключ доступа:\n<code>${key}</code>\n\n` +
      `Действует до <b>${until.toLocaleDateString("ru-RU")}</b>. ` +
      `Вставьте его в TokenHub на экране активации.`;
    if (payment.chat_message_id) {
      await telegram("editMessageText", {
        chat_id: payment.telegram_id,
        message_id: payment.chat_message_id,
        text: status,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: keyboard([[{ text: "Мой доступ", callback_data: "c:home" }]]),
      });
    } else {
      await reply(payment.telegram_id, status, [[{ text: "Мой доступ", callback_data: "c:home" }]]);
    }
  }

  await answer(
    chatId,
    messageId,
    `<b>Оплата подтверждена</b>: ${esc(payment.label)} · ${money(payment)}\n` +
      (payment.telegram_id
        ? "Ключ автоматически отправлен клиенту в Telegram.\n\n"
        : "\nКлюч доступа (отправьте клиенту):\n") +
      (payment.telegram_id ? "" : `<code>${key}</code>\n\n`) +
      `Действует до ${until.toLocaleDateString("ru-RU")}.\n` +
      `Чек: «Мой налог» → ${money(payment)}.`,
    [[{ text: "« Оплаты", callback_data: "pay" }]],
  );
}

async function cancelPayment(chatId, messageId, id) {
  const rows = await query(
    `update payments set status = 'cancelled'
      where id = $1 and status = 'pending'
      returning telegram_id, label, days`,
    [id],
  );
  const payment = rows[0];

  // The client used to be left on the "checking the payment" screen forever: the
  // administrator cancelled the order and only the admin chat learned about it.
  if (payment?.telegram_id) {
    await reply(
      payment.telegram_id,
      `<b>Заказ отменён</b>\n${esc(payment.label)} ·
        ${payment.days} дн.\n\nДеньги не списывались. Открыть новый заказ можно в любой момент.`,
      [[{ text: "Продлить доступ", callback_data: "c:home" }]],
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
      "2. Переустановите вебхуки: главный — setup?key=…, поддержка — support/setup?key=…",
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

/** Задаёт тарифы: /setplans 30:690,90:1800,365:5990 */
async function adminPlans(chatId, rest) {
  const value = String(rest ?? "").trim();
  const pairs = value.split(",").map((pair) => pair.split(":").map((n) => Number.parseInt(n, 10)));
  const valid = pairs.every(([d, p]) => Number.isInteger(d) && d > 0 && Number.isInteger(p) && p > 0);
  if (!valid) {
    return reply(chatId, "Формат: <code>/setplans 30:690,90:1800,365:5990</code> (дни:цена)");
  }

  await query(
    `insert into config (key, value) values ('plans', $1)
     on conflict (key) do update set value = excluded.value`,
    [value],
  );
  await query(`insert into audit (action, detail) values ('тарифы', $1)`, [value]);
  return reply(chatId, `Тарифы сохранены: <code>${value}</code>`);
}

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
async function clientHome(chatId, messageId, from) {
  const account = await clientAccount(chatId);
  const price = Number.parseInt(await configValue("price", "690"), 10);
  const days = Number.parseInt(await configValue("days", "30"), 10);

  if (!account) {
    const text =
      `<b>Token Hub</b>\n` +
      `Здравствуйте, ${esc(clientName(from))}!\n\n` +
      `Здесь можно купить доступ и продлить его. После оплаты ключ придёт прямо в этот чат — ` +
      `ничего вводить вручную не нужно.\n\n` +
      `Тариф: <b>${price} ₽</b> · ${days} дней.`;
    const buttons = [
      [{ text: `Купить · ${price} ₽`, callback_data: `c:buy:${days}` }],
      [{ text: "У меня уже есть ключ", callback_data: "c:link" }],
      [
        { text: "🌐 О Token Hub", web_app: { url: WEBAPP_URL } },
        { text: "❓ Помощь", callback_data: "c:help" },
      ],
    ];
    if (messageId) {
      await edit(chatId, messageId, text, buttons);
    } else {
      await reply(chatId, text, buttons);
    }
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

  const history = await query(
    `select amount, kopecks, days, status, paid_at, created_at
       from payments where telegram_id = $1
      order by created_at desc limit 5`,
    [chatId],
  );
  const paid = history.find((p) => p.status === "paid");
  const lastLine = paid
    ? `Последняя оплата: <b>${money(paid)}</b> · ${paid.days} дн. · ${dateText(paid.paid_at)}`
    : "Оплат пока не было.";

  const historyText = history.length
    ? "\n\n" +
      history
        .map((p) => {
          const status =
            p.status === "paid" ? "оплачено" : p.status === "pending" ? "ожидает" : "отменено";
          return `• ${money(p)} · ${p.days} дн. · ${status}${p.paid_at ? " " + dateText(p.paid_at) : ""}`;
        })
        .join("\n")
    : "";

  const text =
    `<b>Доступ ${state === "выключен" ? "выключен" : state.startsWith("закончился") ? "закончился" : "активен"}</b>\n` +
    `Аккаунт: ${esc(account.label)}\n` +
    `Статус: ${state}` +
    (account.valid_until ? ` (до ${dateText(account.valid_until)})` : "") +
    `\nТариф: ${price} ₽ · ${days} дней\n` +
    lastLine +
    historyText;

  const buttons = [];
  const plans = await plansList();
  if (plans.length > 0) {
    // Two per row: three tariff buttons in one line get squeezed into unreadable
    // slivers on a phone, which is where this keyboard is actually used.
    for (let i = 0; i < plans.length; i += 2) {
      buttons.push(
        plans.slice(i, i + 2).map((p) => ({
          text: `Продлить · ${p.days} дн. — ${p.price} ₽`,
          callback_data: `c:buy:${p.days}`,
        })),
      );
    }
  }
  buttons.push(
    [{ text: "У меня другой ключ", callback_data: "c:link" }],
    [
      { text: "🌐 Визитка и профиль", web_app: { url: WEBAPP_URL } },
      { text: "❓ Помощь", callback_data: "c:help" },
    ],
  );

  if (messageId) {
    await edit(chatId, messageId, text, buttons);
  } else {
    await reply(chatId, text, buttons);
  }
}

/** A client asks to unlink the chat and wipe their Telegram identity from our records. */
async function clientDeleteData(chatId) {
  await query(`update access_keys set telegram_id = null where telegram_id = $1`, [chatId]);
  await query(
    `update payments set telegram_id = null, telegram_username = null where telegram_id = $1`,
    [chatId],
  );
  return reply(
    chatId,
    "<b>Готово</b>\n" +
      "Telegram отвязан от аккаунтов, а история оплат больше не связана с этим чатом.\n" +
      "Сам ключ доступа продолжает работать — если он вам не нужен, попросите администратора его удалить.",
    [[{ text: "« Назад", callback_data: "c:home" }]],
  );
}

/** Short offline answers to the questions the bot gets most. */
async function clientHelp(chatId, messageId) {
  return answer(
    chatId,
    messageId,
    "<b>Помощь</b>\n" +
      "• <b>Как подключить?</b> Скопируйте ключ <code>thub_…</code> из этого чата и вставьте в TokenHub на экране активации.\n" +
      "• <b>Как продлить?</b> «Мой доступ» → «Продлить», переведите сумму с копейками и нажмите «Я оплатил».\n" +
      "• <b>Когда придёт ключ?</b> После подтверждения оплаты — сразу в этот чат.\n" +
      "• <b>Ключ не подходит?</b> Проверьте, что скопирован целиком; если не помогло — напишите администратору.",
    [
      [{ text: "Мой доступ", callback_data: "c:home" }, { text: "История", callback_data: "c:hist" }],
      [{ text: "❓ Частые вопросы", callback_data: "c:faq" }],
      [{ text: "🌐 Открыть визитку", web_app: { url: WEBAPP_URL } }],
      [{ text: "🗑 Удалить мои данные", callback_data: "c:delete" }],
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
    "Как продлить?",
    "«Мой доступ» → выберите тариф → переведите сумму с копейками и нажмите «Я оплатил». После подтверждения срок продлится, а статус обновится прямо в этом сообщении.",
    "c:faq",
  ],
  howto: [
    "OpenCode не отвечает?",
    "Проверьте, не закончился ли срок («Мой доступ»). Если срок в порядке — напишите в поддержку, поможем.",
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
    ? `<b>История оплат</b>\n` +
      rows
        .map((p) => {
          const status =
            p.status === "paid" ? "✅ оплачено" : p.status === "pending" ? "⏳ ожидает" : "✖ отменено";
          return `• ${money(p)} · ${p.days} дн. · ${status} · ${dateText(p.created_at)}`;
        })
        .join("\n")
    : "<b>История оплат</b>\nПока пусто.";

  return answer(chatId, messageId, text, [[{ text: "« Мой доступ", callback_data: "c:home" }]]);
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
      "Этот ключ уже привязан к другому Telegram. Напишите администратору.",
      [[{ text: "« Назад", callback_data: "c:home" }]],
    );
  }

  // One chat, one account: binding a second key moves the link instead of leaving two.
  const current = await clientAccount(chatId);
  if (current && current.id !== account.id) {
    await query(`update access_keys set telegram_id = null where id = $1`, [current.id]);
  }

  await query(`update access_keys set telegram_id = $2 where id = $1`, [account.id, chatId]);
  await reply(
    chatId,
    `Готово: аккаунт «${esc(account.label)}» привязан к этому чату.\n` +
      `Теперь оплата и продление будут приходить сюда.`,
  );
  return clientHome(chatId, null, from);
}

/** Client picks a term: the order waits for the administrator's ✅. */
async function clientBuy(chatId, from, daysWanted) {
  const account = await clientAccount(chatId);
  const basePrice = Number.parseInt(await configValue("price", "690"), 10);
  const baseDays = Math.max(1, Number.parseInt(await configValue("days", "30"), 10));
  const days = Math.max(1, Number.parseInt(daysWanted || String(baseDays), 10));
  const exact = await planPrice(days);
  const amount = exact ?? Math.max(1, Math.round((basePrice * days) / baseDays));
  const kopecks = Math.floor(Math.random() * 99) + 1;
  const label = account?.label || clientLabel(from);
  const link = await paymentLink();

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
  const paymentId = created[0].id;
  const total = `${amount},${String(kopecks).padStart(2, "0")} ₽`;
  const kb = [];
  if (link) {
    kb.push([{ text: `Оплатить ${total} →`, url: link }]);
  }
  kb.push([
    { text: "Я оплатил", callback_data: `c:paid:${paymentId}` },
    { text: "Мой доступ", callback_data: "c:home" },
  ]);
  kb.push([{ text: "Отменить заказ", callback_data: `c:cancel:${paymentId}` }]);

  await reply(
    chatId,
    `<b>Ждём оплату</b> — заказ #${paymentId}\n` +
      `Доступ: <b>${days} дней</b>${account ? " (продление)" : ""}\n` +
      `К оплате: <b>${total}</b>\n\n` +
      (link
        ? `Переведите ровно эту сумму по кнопке ниже.\n`
        : `Ссылку на оплату пришлёт администратор.\n`) +
      `Копейки нужны, чтобы найти именно ваш перевод.\n\n` +
      `После оплаты нажмите «Я оплатил» — проверю и пришлю ключ в этот чат.\n` +
      `Есть промокод? Отправьте <code>/promo КОД</code>.`,
    kb,
  ).then((result) => {
    // Запомнить сообщение заказа, чтобы потом показать в нём же статус «оплачено».
    const messageId = result?.result?.message_id;
    if (messageId) {
      return query(`update payments set chat_message_id = $2 where id = $1`, [paymentId, messageId]);
    }
  });

  await reply(
    ADMIN_ID,
    `<b>Новый заказ от клиента</b>\n` +
      `${esc(label)} · <a href="tg://user?id=${chatId}">${esc(clientName(from))}</a> (${esc(clientTag(from))})\n` +
      `${days} дн. · <b>${total}</b>${account ? " · продление" : " · новый ключ"}\n` +
      (link ? "" : "Ссылка на оплату не задана: /setlink https://..."),
    [
      [
        { text: "✅ Подтвердить", callback_data: `pay:ok:${paymentId}` },
        { text: "✖ Отменить", callback_data: `pay:no:${paymentId}` },
      ],
    ],
  );
}

/** The client changes their mind before paying: close the order without admin help. */
async function clientCancel(chatId, messageId, paymentId) {
  const rows = await query(
    `update payments set status = 'cancelled'
      where id = $1 and telegram_id = $2 and status = 'pending'
      returning label, amount, kopecks, days`,
    [paymentId, chatId],
  );
  const payment = rows[0];
  if (!payment) {
    return answer(chatId, messageId, "Заказ уже оплачен или отменён.", [
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }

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
  const rows = await query(
    `select id, label, amount, kopecks, days, status, renew_access_key_id
       from payments where id = $1 and telegram_id = $2`,
    [paymentId, chatId],
  );
  const payment = rows[0];
  if (!payment) {
    return answer(chatId, messageId, "Заказ не найден. Создайте его заново кнопкой «Продлить».", [
      [{ text: "« Мой доступ", callback_data: "c:home" }],
    ]);
  }

  if (payment.status === "paid") {
    return answer(chatId, messageId, "Эта оплата уже подтверждена — доступ продлён.", [
      [{ text: "Мой доступ", callback_data: "c:home" }],
    ]);
  }

  if (payment.status !== "pending") {
    return answer(chatId, messageId, "Этот заказ отменён. Создайте новый кнопкой «Продлить».", [
      [{ text: "« Мой доступ", callback_data: "c:home" }],
    ]);
  }

  // Заказ помечается как "оплачивается" прямо на том же сообщении — без нового спама.
  await answer(
    chatId,
    messageId,
    "<b>Спасибо!</b> Проверяю оплату — подтверждение и ключ придут в этот чат.",
    [[{ text: "Мой доступ", callback_data: "c:home" }]],
  );

  await reply(
    ADMIN_ID,
    `<b>Клиент сообщил об оплате</b>\n` +
      `${esc(payment.label)} · <a href="tg://user?id=${chatId}">${esc(clientName(from))}</a> (${esc(clientTag(from))})\n` +
      `${payment.days} дн. · <b>${money(payment)}</b>` +
      (payment.renew_access_key_id ? " · продление" : " · новый ключ") +
      "\nСверьте перевод и подтвердите.",
    [
      [
        { text: "✅ Подтвердить", callback_data: `pay:ok:${paymentId}` },
        { text: "✖ Отменить", callback_data: `pay:no:${paymentId}` },
      ],
    ],
  );
}

async function handleClientCallback(callback) {
  const chatId = callback.message?.chat?.id;
  const messageId = callback.message?.message_id;
  const data = String(callback.data ?? "");
  await telegram("answerCallbackQuery", { callback_query_id: callback.id });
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
  if (data === "c:hist") {
    return clientHistory(chatId, messageId);
  }
  if (data === "c:help") {
    return clientHelp(chatId, messageId);
  }
  if (data === "c:faq") {
    return answer(
      chatId,
      messageId,
      "<b>Частые вопросы</b>",
      [
        [
          { text: "🔑 Как подключить", callback_data: "c:faq:key" },
          { text: "💳 Как продлить", callback_data: "c:faq:pay" },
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
        "Telegram будет отвязан от аккаунтов, а история оплат — обезличена. Ключ продолжит работать.",
      [
        [{ text: "Да, удалить", callback_data: "c:delete:yes" }],
        [{ text: "« Отмена", callback_data: "c:home" }],
      ],
    );
  }
  if (data === "c:delete:yes") {
    return clientDeleteData(chatId);
  }
  if (data.startsWith("c:paid:")) {
    return clientPaid(chatId, messageId, callback.from, data.slice("c:paid:".length));
  }
  if (data.startsWith("c:cancel:")) {
    return clientCancel(chatId, messageId, data.slice("c:cancel:".length));
  }
  if (data.startsWith("c:buy:")) {
    return clientBuy(chatId, callback.from, data.slice("c:buy:".length));
  }

  return clientHome(chatId, null, callback.from);
}

async function handleClientMessage(message) {
  const chatId = message.chat?.id;
  const text = String(message.text ?? "").trim();
  if (!chatId || !text) {
    return;
  }

  // A key pasted into the chat is the one link action a client needs.
  if (/^thub_[A-Za-z0-9_-]+$/.test(text)) {
    return clientLink(chatId, message.from, text);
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
  if (text.startsWith("/help")) {
    return clientHelp(chatId);
  }

  return clientHome(chatId, null, message.from);
}

async function showKey(chatId, id, messageId) {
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

  const buttons = [
    [
      { text: "+30 дней", callback_data: `acc:days:${id}:30` },
      { text: "+90 дней", callback_data: `acc:days:${id}:90` },
    ],
    [{ text: "Бессрочно", callback_data: `acc:days:${id}:0` }],
  ];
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
  buttons.push([{ text: "« Аккаунты", callback_data: "accs" }]);

  await answer(
    chatId,
    messageId,
    `<b>${esc(row.label)}</b> (${row.enabled ? "включён" : "выключен"})\n` +
      `<code>${plain || `…${row.hint}`}</code>\n${until}\n` +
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
    row.models ? `модели: ${row.models}` : null,
    row.expires_at ? `до ${new Date(row.expires_at).toLocaleDateString("ru-RU")}` : null,
  ].filter(Boolean).join(" · ") || "без ограничений";

  return answer(
    chatId,
    messageId,
    `<b>${esc(row.label)}</b> ••••${row.hint}\n${row.provider} · ${row.enabled ? "включён" : "выключен"}\nВыдан: ${row.assigned}\n${limits}`,
    [
      [
        { text: "Без лимита", callback_data: `pool:limit:${id}:0` },
        { text: "1 000/день", callback_data: `pool:limit:${id}:1000` },
        { text: "5 000/день", callback_data: `pool:limit:${id}:5000` },
      ],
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
      where deleted_at is null and label ilike $1
      order by label limit 15`,
    [`%${term}%`],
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
  await reply(chatId, "Сообщение отправлено во все приложения.", [
    [{ text: "« Меню", callback_data: "menu" }],
  ]);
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
    return answer(chatId, messageId, "Отправьте: <code>/msg текст сообщения</code> — увидят все приложения.");
  }
  if (data === "pay") {
    return sendPayments(chatId, messageId);
  }
  if (data === "pay:new") {
    return answer(
      chatId,
      messageId,
      "Отправьте: <code>/order Имя | 690 | 30</code> — имя, сумма, дней доступа.\n" +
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
    if (action === "ok") {
      return confirmPayment(chatId, messageId, a);
    }
    if (action === "no") {
      return cancelPayment(chatId, messageId, a);
    }
  }

  if (area === "acc") {
    if (action === "key") {
      return showKey(chatId, a, messageId);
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
          `Команда /start отменит.`,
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
          `Команда /start отменит.`,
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
      await query(`update access_keys set deleted_at = now(), enabled = false where id = $1`, [a]);
      return sendAccounts(chatId, messageId);
    }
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
      await query(`delete from private.key_pool where id = $1`, [a]);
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
    return addPoolKey(chatId, text.slice("/addkey".length));
  }
  if (text.startsWith("/promo")) {
    return adminPromo(chatId, text.slice("/promo".length));
  }
  if (text.startsWith("/proxy")) {
    return adminProxy(chatId, text.slice("/proxy".length));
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
    return setProxy(chatId, text.slice("/setproxy".length));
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

  return mainMenu(chatId);
}

export async function POST(request) {
  if (!TOKEN || !ADMIN_ID) {
    return Response.json({ ok: false, error: "bot_not_configured" }, { status: 503 });
  }

  if (WEBHOOK_SECRET && request.headers.get("x-telegram-bot-api-secret-token") !== WEBHOOK_SECRET) {
    return Response.json({ ok: false }, { status: 401 });
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }

  const from = update.message?.from ?? update.callback_query?.from;
  if (!from) {
    return Response.json({ ok: true });
  }

  // Telegram repeats an update when the answer is slow. Every update_id is claimed once,
  // so a repeat cannot create a second payment or extend a subscription twice.
  const updateId = Number(update.update_id ?? 0);
  if (Number.isFinite(updateId) && updateId > 0) {
    const claimed = await query(
      `insert into processed_updates (update_id, bot) values ($1, 'main')
       on conflict (update_id, bot) do nothing returning update_id`,
      [updateId],
    );
    if (!claimed.length) {
      return Response.json({ ok: true });
    }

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
  return Response.json({ ok: true, bot: Boolean(TOKEN) });
}