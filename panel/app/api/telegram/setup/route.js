import { NextResponse } from "next/server";

// One-time (and repeatable) webhook setup. api.telegram.org is not reachable from Russia,
// so this runs on Vercel instead: it points Telegram at /api/telegram with the shared
// secret. Guarded by that same secret, never by the bot token in the URL.
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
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
  return NextResponse.json({ ok: Boolean(result.ok), webhook: target, telegram: result });
}