import { NextResponse } from "next/server";
import { query } from "../../../../../lib/db";
import { decryptSecret } from "../../../../../lib/secrets";

// Настройка вебхука бота поддержки. api.telegram.org из РФ недоступен, поэтому вызов
// выполняется на Vercel; адрес вебхука — публичный релей с секретом панели.
export const dynamic = "force-dynamic";

const TOKEN = process.env.SUPPORT_BOT_TOKEN ?? "";
const SECRET = process.env.SUPPORT_WEBHOOK_SECRET ?? "";

export async function GET(request) {
  const url = new URL(request.url);
  if (url.searchParams.get("key") !== SECRET || !TOKEN) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  // Прокси-секрет лежит в config (зашифрован) — им закрыт путь /api/proxy/<secret>/panel/...
  const rows = await query(`select key, value from config where key = 'proxy_secret'`);
  const proxySecret = rows[0]?.value ? decryptSecret(rows[0].value) : "";
  if (!proxySecret) {
    return NextResponse.json({ ok: false, error: "proxy_secret_missing" }, { status: 500 });
  }

  const relay = await query(`select value from config where key = 'proxy_base'`);
  const base = (relay[0]?.value ?? "https://th.postroenie.online/api/proxy").replace(/\/+$/, "");
  const target = `${base}/${encodeURIComponent(proxySecret)}/panel/api/telegram/support`;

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
  const result = await response.json();

  return NextResponse.json({ ok: Boolean(result.ok), webhook: target, telegram: result });
}
