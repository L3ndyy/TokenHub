import { query } from "../../../../lib/db";

// Бот поддержки: клиенты пишут сюда, сообщения приходят администратору с кнопкой
// «Ответить», и ответ уходит клиенту из того же чата. Отдельный токен (SUPPORT_BOT_TOKEN),
// отдельная очередь update_id (bot = 'support').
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

async function telegram(method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return response.json().catch(() => ({}));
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

async function handleAdminMessage(message) {
  const chatId = message.chat?.id;
  const text = String(message.text ?? "").trim();
  if (!text) {
    return;
  }

  if (text === "/cancel" || text === "/start") {
    await clearReplyingTo();
    return send(chatId, "Режим ответа клиенту снят. Под сообщением клиента жмите «Ответить».");
  }

  const user = await replyingTo();
  if (!user) {
    return;
  }

  await send(
    user,
    `<b>Token Hub — поддержка</b>\n\n${esc(text)}`,
    [[{ text: "Написать ещё", callback_data: "s:again" }]],
  );
  await clearReplyingTo();
  await query(`insert into audit (action, detail) values ('ответ клиенту', $1)`, [String(user)]);
  await send(chatId, `Ответ отправлен клиенту. Чтобы ответить ещё раз — нажмите «Ответить» под его сообщением.`);
}

async function handleAdminCallback(callback) {
  const chatId = callback.message?.chat?.id;
  const data = String(callback.data ?? "");
  if (data.startsWith("s:reply:")) {
    const user = Number(data.slice("s:reply:".length));
    if (!user) {
      return;
    }
    await setReplyingTo(user);
    return send(
      chatId,
      "Напишите ответ одним сообщением — он уйдёт клиенту как «Token Hub — поддержка». /cancel — отменить.",
    );
  }
  if (data === "s:again") {
    return send(chatId, "Откройте бота поддержки и напишите новый вопрос.");
  }
}

export async function POST(request) {
  if (!TOKEN || !ADMIN) {
    return Response.json({ ok: false, error: "bot_not_configured" }, { status: 503 });
  }

  if (SECRET && request.headers.get("x-telegram-bot-api-secret-token") !== SECRET) {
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

    // Клиент: принять вопрос и переслать администратору с кнопкой ответа.
    const message = update.message;
    if (!message || !message.chat?.id) {
      return Response.json({ ok: true });
    }
    const text = String(message.text ?? "").trim();
    if (!text) {
      return Response.json({ ok: true });
    }

    await send(
      message.chat.id,
      "<b>Спасибо!</b> Ваше сообщение передано в поддержку. Ответим в ближайшее время.",
    );

    await send(
      ADMIN,
      `<b>📨 Вопрос в поддержку</b>\n` +
        `${esc(clientName(from))}${from.username ? ` (@${from.username})` : ""}\n` +
        `<a href="tg://user?id=${message.chat.id}">написать</a>\n\n` +
        `${esc(text)}`,
      [[{ text: "✉️ Ответить", callback_data: `s:reply:${message.chat.id}` }]],
    );

    await query(`insert into audit (action, detail) values ('вопрос в поддержку', $1)`, [
      `${clientName(from)}${from.username ? ` @${from.username}` : ""}: ${text.slice(0, 120)}`,
    ]);
  } catch (error) {
    const chatId = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
    if (chatId) {
      await send(chatId, `Ошибка: <code>${String(error?.message ?? error)}</code>`);
    }
  }

  return Response.json({ ok: true });
}

export async function GET() {
  return Response.json({ ok: true, bot: Boolean(TOKEN) });
}
