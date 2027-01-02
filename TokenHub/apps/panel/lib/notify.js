import { fetchWithTimeout } from "./http";

// One place to message people from server code: the administrator (notify) and the
// clients of a published panel message.
const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const ADMIN = Number(process.env.TELEGRAM_ADMIN_ID ?? "0");

/** Sends one HTML message to one chat. Returns false instead of throwing. */
export async function sendTelegram(chatId, text, rows) {
  if (!TOKEN || !chatId) {
    return false;
  }

  const response = await fetchWithTimeout(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
    }),
  }).catch(() => null);

  return Boolean(response?.ok);
}

/** Edits an existing text message; returns false when Telegram refuses (e.g. a photo). */
export async function editTelegramMessage(chatId, messageId, text, rows) {
  if (!TOKEN || !chatId || !messageId) {
    return false;
  }

  const response = await fetchWithTimeout(`https://api.telegram.org/bot${TOKEN}/editMessageText`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
    }),
  }).catch(() => null);

  return Boolean(response?.ok);
}

export async function notify(text) {
  if (!TOKEN || !ADMIN) {
    return false;
  }

  return sendTelegram(ADMIN, text);
}

/** Sends at most once per day per key, so a busy account does not spam the chat. */
export async function notifyOnce(key, text, query) {
  const today = new Date().toISOString().slice(0, 10);
  // Claim the day atomically before sending: concurrent callers and a failed send can
  // never leave the key marked as sent without a message actually going out.
  const claimed = await query(
    `insert into config (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value
       where config.value is distinct from excluded.value
     returning key`,
    [key, today],
  );
  if (!claimed.length) {
    return false;
  }

  const sent = await notify(text);
  if (!sent) {
    await query(`delete from config where key = $1 and value = $2`, [key, today]);
  }
  return sent;
}
