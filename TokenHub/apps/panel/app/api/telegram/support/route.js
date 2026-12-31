import { query } from "../../../../lib/db";
import { sameSecret } from "../../../../lib/secrets";
import { fetchWithTimeout } from "../../../../lib/http";

// Бот поддержки: клиент пишет → вопрос уходит администратору (с быстрыми действиями),
// ответ администратора приходит клиенту. История — в support_tickets. Клиенту ничего не
// отправляется автоматически: отвечает сам администратор.
export const dynamic = "force-dynamic";

const TOKEN = process.env.SUPPORT_BOT_TOKEN ?? "";
const SECRET = process.env.SUPPORT_WEBHOOK_SECRET ?? "";
const ADMIN = Number(process.env.TELEGRAM_ADMIN_ID ?? "0");

const esc = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const keyboard = (rows) => ({ inline_keyboard: rows });

async function telegram(method, payload, attempt = 1) {
  const response = await fetchWithTimeout(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));

  // Telegram throttles bots at ~30 messages/s and answers 429 with Retry-After.
  if (!result.ok && result.error_code === 429 && attempt < 4) {
    const wait = Math.max(1, Math.min(15, Number(result.parameters?.retry_after) || 1)) * 1000;
    await new Promise((resolve) => setTimeout(resolve, wait));
    return telegram(method, payload, attempt + 1);
  }

  return result;
}

const send = (chatId, text, rows) =>
  telegram("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(rows ? { reply_markup: keyboard(rows) } : {}),
  });

const clientName = (from) =>
  [from?.first_name, from?.last_name].filter(Boolean).join(" ").trim() || "Клиент";

const clientTag = (from) => (from?.username ? `@${from.username}` : "без username");

const TEMPLATES = {
  key: "Здравствуйте! Ключ доступа выдаётся в панели. Вставьте его в TokenHub на экране активации — он начинается с <code>thub_</code>.",
  pay: "Здравствуйте! Для оплаты нажмите «Продлить» в боте, переведите сумму с копейками и нажмите «Я оплатил». После подтверждения доступ придёт в этот чат.",
  deadline: "Здравствуйте! Срок доступа продлевается кнопкой «Продлить» в боте — после оплаты он продлится автоматически.",
};

async function replyingTo() {
  const rows = await query(`select value from config where key = 'support_replying_to'`);
  return rows[0]?.value ? Number(rows[0].value) : null;
}

async function setReplyingTo(userChatId) {
  await query(
    `insert into config (key, value) values ('support_replying_to', $1)
     on conflict (key) do update set value = excluded.value`,
    [String(userChatId)],
  );
}

async function clearReplyingTo() {
  await query(`delete from config where key = 'support_replying_to'`);
}

/** Простой антиспам: не больше 10 сообщений в минуту с одного чата. */
async function rateLimited(chatId) {
  const key = `support_rate:${chatId}`;
  const now = Date.now();
  const row = (await query(`select value from config where key = $1`, [key]))[0];
  let state = { start: now, count: 0 };
  try {
    const parsed = JSON.parse(row?.value ?? "");
    if (parsed && now - Number(parsed.start) < 60000) {
      state = { start: Number(parsed.start), count: Number(parsed.count) || 0 };
    }
  } catch {
    // повреждённое значение — начинаем окно заново
  }
  state.count += 1;
  await query(
    `insert into config (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value`,
    [key, JSON.stringify(state)],
  );
  return state.count > 10;
}

/** Один активный тикет на клиента: сообщение обновляет его, а не создаёт дубль. */
async function touchTicket(chatId, name, text) {
  const existing = (
    await query(
      `select id from support_tickets
        where user_chat_id = $1 and status <> 'resolved'
        order by id desc limit 1`,
      [chatId],
    )
  )[0];

  if (existing) {
    await query(
      `update support_tickets
          set status = 'open', last_message_at = now(), user_name = $2,
              subject = case when subject = '' then $3 else subject end
        where id = $1`,
      [existing.id, name.slice(0, 120), String(text ?? "").slice(0, 200)],
    );
    return existing;
  }

  const created = await query(
    `insert into support_tickets (user_chat_id, user_name, status, subject, last_message_at)
     values ($1, $2, 'open', $3, now()) returning id, status`,
    [chatId, name.slice(0, 120), String(text ?? "").slice(0, 200)],
  );
  return created[0];
}

async function markAnswered(chatId) {
  await query(
    `update support_tickets set status = 'answered', answered_at = now(), last_message_at = now()
      where id = (
        select id from support_tickets
         where user_chat_id = $1 and status in ('open', 'answered')
         order by id desc limit 1
      )`,
    [chatId],
  );
}

async function sendTickets(chatId) {
  const rows = await query(
    `select user_chat_id, user_name, status, last_message_at from support_tickets
      where status <> 'resolved'
      order by last_message_at desc limit 12`,
  );
  const lines = rows.length
    ? rows
        .map((r) => {
          const status = r.status === "open" ? "🟠" : "🟡";
          const when = new Date(r.last_message_at).toLocaleString("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          });
          return `${status} ${esc(r.user_name || "Клиент")} · ${when}`;
        })
        .join("\n")
    : "Открытых вопросов нет.";
  const buttons = rows.map((r) => [
    {
      text: `✉️ ${r.status === "open" ? "Ответить" : "Продолжить"}: ${String(r.user_name || "Клиент").slice(0, 32)}`,
      callback_data: `s:reply:${r.user_chat_id}`,
    },
  ]);
  buttons.push([{ text: "« Меню", callback_data: "s:menu" }]);
  return send(chatId, `<b>Открытые вопросы</b>\n${lines}\n\nВыберите вопрос или нажмите кнопку под сообщением клиента.`, buttons);
}

async function handleAdminMessage(message) {
  const chatId = message.chat?.id;
  const text = String(message.text ?? "").trim();

  if (!chatId) {
    return;
  }

  if (text === "/cancel" || text === "/start") {
    await clearReplyingTo();
    if (text === "/start") {
      return send(
        chatId,
        "<b>Бот поддержки Token Hub</b>\nКлиенты пишут — вы отвечаете.\n/tickets — открытые вопросы.",
        [[{ text: "Открытые вопросы", callback_data: "s:tickets" }]],
      );
    }
    return send(chatId, "Режим ответа снят. Под сообщением клиента — «Ответить», «Готово» или шаблон.");
  }

  if (text.startsWith("/tickets")) {
    return sendTickets(chatId);
  }

  const user = await replyingTo();
  if (!user) {
    if (text) {
      return send(chatId, "Выберите вопрос в /tickets или нажмите «Ответить» под сообщением клиента.");
    }
    return;
  }

  const hasMedia = Boolean(
    message.photo?.length || message.document || message.voice || message.audio || message.video,
  );

  if (text) {
    await send(
      user,
      `<b>Token Hub — поддержка</b>\n\n${esc(text)}`,
      [[{ text: "Написать ещё", callback_data: "s:again" }]],
    );
  } else if (hasMedia) {
    const copied = await telegram("copyMessage", {
      chat_id: user,
      from_chat_id: chatId,
      message_id: message.message_id,
    });
    if (!copied?.ok) {
      return send(chatId, "Не удалось переслать вложение клиенту. Попробуйте ещё раз или отправьте текстом.");
    }
    await send(user, "Вложение от поддержки Token Hub.", [
      [{ text: "Написать ещё", callback_data: "s:again" }],
    ]);
  } else {
    return;
  }

  await clearReplyingTo();
  await markAnswered(user);
  await query(`insert into audit (action, detail) values ('ответ клиенту', $1)`, [String(user)]);
  return send(chatId, "Отправлено клиенту.");
}

async function handleAdminCallback(callback) {
  const chatId = callback.message?.chat?.id;
  const data = String(callback.data ?? "");

  // Telegram keeps the button in a "loading" state until the query is answered;
  // without this every tap looked like the bot had frozen.
  await telegram("answerCallbackQuery", { callback_query_id: callback.id });
  if (!chatId) {
    return;
  }

  if (data === "s:cancel") {
    await clearReplyingTo();
    return send(chatId, "Режим ответа снят.");
  }

  if (data.startsWith("s:reply:")) {
    const user = Number(data.slice("s:reply:".length));
    if (!user) {
      return;
    }
    await setReplyingTo(user);
    const ticket = (
      await query(
        `select user_name from support_tickets
          where user_chat_id = $1 and status <> 'resolved'
          order by id desc limit 1`,
        [user],
      )
    )[0];
    const who = ticket?.user_name ? `«${esc(ticket.user_name)}»` : `#${user}`;
    return send(
      chatId,
      `Вы отвечаете клиенту ${who}.\nНапишите ответ одним сообщением (текст или вложение) — он уйдёт клиенту как «Token Hub — поддержка». /cancel — отменить.`,
      [
        [
          { text: "🪄 Ключ", callback_data: `s:tpl:key:${user}` },
          { text: "🪄 Оплата", callback_data: `s:tpl:pay:${user}` },
          { text: "🪄 Сроки", callback_data: `s:tpl:deadline:${user}` },
        ],
        [{ text: "« Отмена", callback_data: "s:cancel" }],
      ],
    );
  }

  if (data.startsWith("s:tplmenu:")) {
    const user = Number(data.slice("s:tplmenu:".length));
    if (!user) {
      return;
    }
    return send(
      chatId,
      "Выберите готовый ответ — он сразу уйдёт клиенту.",
      [
        [
          { text: "🪄 Ключ", callback_data: `s:tpl:key:${user}` },
          { text: "🪄 Оплата", callback_data: `s:tpl:pay:${user}` },
          { text: "🪄 Сроки", callback_data: `s:tpl:deadline:${user}` },
        ],
        [{ text: "« Отмена", callback_data: "s:cancel" }],
      ],
    );
  }

  if (data.startsWith("s:tpl:")) {
    const [, , key, explicit] = data.split(":");
    const text = TEMPLATES[key];
    if (!text) {
      return;
    }
    const user = explicit ? Number(explicit) : await replyingTo();
    if (!user) {
      return send(chatId, "Сначала нажмите «Ответить» под сообщением клиента.");
    }
    await send(user, `<b>Token Hub — поддержка</b>\n\n${text}`, [
      [{ text: "Написать ещё", callback_data: "s:again" }],
    ]);
    if (Number(await replyingTo()) === Number(user)) {
      await clearReplyingTo();
    }
    await markAnswered(user);
    await query(`insert into audit (action, detail) values ('ответ шаблоном', $1)`, [String(user)]);
    return send(chatId, "Шаблон отправлен клиенту.");
  }

  if (data.startsWith("s:done:")) {
    const user = Number(data.slice("s:done:".length));
    await query(
      `update support_tickets set status = 'resolved' where user_chat_id = $1 and status <> 'resolved'`,
      [user],
    );
    if (Number(await replyingTo()) === Number(user)) {
      await clearReplyingTo();
    }
    await query(`insert into audit (action, detail) values ('вопрос решён', $1)`, [String(user)]);
    return send(chatId, "Вопрос отмечен решённым.");
  }

  if (data === "s:tickets") {
    return sendTickets(chatId);
  }

  if (data === "s:menu") {
    return send(
      chatId,
      "<b>Бот поддержки Token Hub</b>\nКлиенты пишут — вы отвечаете. /tickets — открытые вопросы.",
      [[{ text: "Открытые вопросы", callback_data: "s:tickets" }]],
    );
  }
}

export async function POST(request) {
  if (!TOKEN || !ADMIN || !SECRET) {
    return Response.json({ ok: false, error: "bot_not_configured" }, { status: 503 });
  }

  if (!sameSecret(request.headers.get("x-telegram-bot-api-secret-token"), SECRET)) {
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

  const updateId = Number(update.update_id ?? 0);
  if (Number.isFinite(updateId) && updateId > 0) {
    const claimed = await query(
      `insert into processed_updates (update_id, bot) values ($1, 'support')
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
    if (Number(from.id) === ADMIN) {
      if (update.callback_query) {
        await handleAdminCallback(update.callback_query);
      } else if (update.message) {
        await handleAdminMessage(update.message);
      }
      return Response.json({ ok: true });
    }

    const message = update.message;
    const chatId = message?.chat?.id;

    // A client tap on «Написать ещё»: answer the query and say what to do next.
    if (update.callback_query && !message) {
      await telegram("answerCallbackQuery", { callback_query_id: update.callback_query.id });
      await send(
        from.id,
        "Просто напишите следующий вопрос одним сообщением — он сразу уйдёт в поддержку.",
      );
      return Response.json({ ok: true });
    }

    if (!chatId) {
      return Response.json({ ok: true });
    }

    const name = clientName(from);
    const text = String(message.text ?? "").trim().slice(0, 3800);

    // /start — это приветствие, а не обращение в поддержку.
    if (text.startsWith("/start") || text.startsWith("/help")) {
      const botRows = await query(`select value from config where key = 'bot_username'`);
      const bot = String(botRows[0]?.value ?? "").trim();
      await send(
        chatId,
        "<b>Поддержка Token Hub</b>\n" +
          "Напишите вопрос одним сообщением — он уйдёт администратору, ответ придёт в этот чат.\n" +
          (bot ? `Купить или продлить доступ — @${esc(bot)}.` : ""),
      );
      return Response.json({ ok: true });
    }

    // Секреты не должны оставаться в истории чата поддержки.
    if (/^(thub_|thk_)[A-Za-z0-9_-]+$/.test(text)) {
      await telegram("deleteMessage", { chat_id: chatId, message_id: message.message_id });
      await send(
        chatId,
        "Ключи в чат поддержки присылать не нужно — я удалил сообщение. Ключ доступа приходит в боте после оплаты.",
      );
      return Response.json({ ok: true });
    }

    if (await rateLimited(chatId)) {
      await send(chatId, "Слишком много сообщений подряд. Подождите минуту и повторите.");
      return Response.json({ ok: true });
    }

    const wasOpen = (
      await query(
        `select id from support_tickets where user_chat_id = $1 and status <> 'resolved' limit 1`,
        [chatId],
      )
    ).length > 0;

    await touchTicket(chatId, name, text || (message.caption ?? "вложение"));

    // Silence looked like the message went nowhere. One short confirmation when a
    // conversation starts, then keep quiet so the chat does not fill with echoes.
    if (!wasOpen) {
      await send(chatId, "Сообщение получено. Ответ придёт в этот чат.");
    }

    const replyButtons = [
      [
        { text: "✉️ Ответить", callback_data: `s:reply:${chatId}` },
        { text: "✅ Готово", callback_data: `s:done:${chatId}` },
      ],
      [
        { text: "🗂 Все вопросы", callback_data: "s:tickets" },
        { text: "🪄 Шаблон", callback_data: `s:tplmenu:${chatId}` },
      ],
    ];

    if (text) {
      await send(
        ADMIN,
        `<b>📨 Вопрос</b>\n${esc(name)} (${esc(clientTag(from))})\n` +
          `<a href="tg://user?id=${chatId}">открыть профиль</a>\n\n${esc(text)}`,
        replyButtons,
      );
    } else if (message.photo?.length) {
      await send(ADMIN, `<b>📷 Фото</b>\n${esc(name)} (${esc(clientTag(from))})${message.caption ? `\n\n${esc(message.caption)}` : ""}`, replyButtons);
      await telegram("forwardMessage", { chat_id: ADMIN, from_chat_id: chatId, message_id: message.message_id });
    } else if (message.document) {
      await send(ADMIN, `<b>📄 Документ</b>\n${esc(name)} (${esc(clientTag(from))})\n${esc(message.document.file_name ?? "")}`, replyButtons);
      await telegram("forwardMessage", { chat_id: ADMIN, from_chat_id: chatId, message_id: message.message_id });
    } else if (message.voice || message.audio || message.video) {
      const kind = message.voice ? "🎙 Голосовое" : message.audio ? "🎵 Аудио" : "🎬 Видео";
      await send(ADMIN, `<b>${kind}</b>\n${esc(name)} (${esc(clientTag(from))})`, replyButtons);
      await telegram("forwardMessage", { chat_id: ADMIN, from_chat_id: chatId, message_id: message.message_id });
    }

    await query(`insert into audit (action, detail) values ('вопрос в поддержку', $1)`, [
      `${name}${from.username ? ` @${from.username}` : ""}: обращение в поддержку` +
        (text ? ` (${String(text).length} симв.)` : ", вложение"),
    ]);
  } catch (error) {
    const chatId = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
    if (chatId) {
      await send(
        chatId,
        Number(from.id) === ADMIN
          ? `Ошибка: <code>${esc(String(error?.message ?? error))}</code>`
          : "Не получилось отправить сообщение. Попробуйте ещё раз через минуту.",
      );
    }
  }

  return Response.json({ ok: true });
}

export async function GET() {
  return Response.json({ ok: true });
}
