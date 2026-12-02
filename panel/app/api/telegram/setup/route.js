import { NextResponse } from "next/server";

// One-time (and repeatable) webhook setup. api.telegram.org is not reachable from Russia,
// so this runs on Vercel instead: it points Telegram at /api/telegram with the shared
// secret. Guarded by that same secret, never by the bot token in the URL.
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
const ADMIN_ID = Number(process.env.TELEGRAM_ADMIN_ID ?? "0");
const PANEL_URL = (process.env.PANEL_PUBLIC_URL || "https://tokenhub-panel.vercel.app").replace(/\/+$/, "");

export async function GET(request) {
  const url = new URL(request.url);
  if (!TOKEN || !SECRET) {
    return NextResponse.json({ ok: false, error: "bot_not_configured" }, { status: 503 });
  }
  if (url.searchParams.get("key") !== SECRET) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const target = `${PANEL_URL}/api/telegram`;
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/setWebhook`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      url: target,
      secret_token: SECRET,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: true,
    }),
  });

  const result = await response.json().catch(() => ({}));

  const meResponse = await fetch(`https://api.telegram.org/bot${TOKEN}/getMe`);
  const me = await meResponse.json().catch(() => ({}));

  // A test message proves the bot can actually write to the administrator, which the
  // webhook response alone does not.
  let test = null;
  if (ADMIN_ID) {
    const sent = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: ADMIN_ID,
        text: "✅ <b>Token Hub</b>: бот подключён. Откройте /start для меню.",
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[{ text: "Открыть меню", callback_data: "menu" }]] },
      }),
    });
    test = await sent.json().catch(() => ({}));
  }

  return NextResponse.json({ ok: Boolean(result.ok), webhook: target, telegram: result, me, test });
}