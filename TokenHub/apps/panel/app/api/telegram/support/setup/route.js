import { NextResponse } from "next/server";
import { query } from "../../../../../lib/db";
import { decryptSecret, sameSecret } from "../../../../../lib/secrets";
import { fetchWithTimeout } from "../../../../../lib/http";

// Настройка вебхука бота поддержки. api.telegram.org из РФ недоступен, поэтому вызов
// выполняется на Vercel; адрес вебхука — публичный релей с секретом панели.
export const dynamic = "force-dynamic";

const TOKEN = process.env.SUPPORT_BOT_TOKEN ?? "";
const SECRET = process.env.SUPPORT_WEBHOOK_SECRET ?? "";
const ADMIN = Number(process.env.TELEGRAM_ADMIN_ID ?? "0");
const API = `https://api.telegram.org/bot${TOKEN}`;

const call = async (method, payload) => {
  const response = await fetchWithTimeout(`${API}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return response.json().catch(() => ({}));
};

export async function POST(request) {
  if (!TOKEN || !SECRET) {
    return NextResponse.json({ ok: false, error: "bot_not_configured" }, { status: 503 });
  }
  // Секрет не принимается в query: он оставался в логах и истории браузера.
  if (!sameSecret(request.headers.get("x-setup-secret"), SECRET)) {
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

  const result = await call("setWebhook", {
    url: target,
    secret_token: SECRET,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });

  const me = await call("getMe");
  const username = String(me?.result?.username ?? "").trim();
  if (username) {
    await query(
      `insert into config (key, value) values ('support_bot_username', $1)
       on conflict (key) do update set value = excluded.value`,
      [username],
    );
  }

  // Клиенту достаточно команды /start; администратору — список вопросов.
  const results = {};
  results.description = await call("setMyDescription", {
    description:
      "Поддержка Token Hub. Напишите вопрос одним сообщением — ответ придёт в этот чат.",
  }).then((r) => Boolean(r.ok));
  results.short = await call("setMyShortDescription", {
    short_description: "Поддержка Token Hub — ответ в этом чате",
  }).then((r) => Boolean(r.ok));
  results.clientCommands = await call("setMyCommands", {
    commands: [{ command: "start", description: "Написать в поддержку" }],
  }).then((r) => Boolean(r.ok));
  if (ADMIN) {
    results.adminCommands = await call("setMyCommands", {
      commands: [
        { command: "start", description: "Меню бота поддержки" },
        { command: "tickets", description: "Открытые вопросы" },
        { command: "cancel", description: "Снять режим ответа" },
      ],
      scope: { type: "chat", chat_id: ADMIN },
    }).then((r) => Boolean(r.ok));
  }

  // URL содержит секрет релея — наружу его не отдаём.
  return NextResponse.json({
    ok: Boolean(result.ok),
    telegram: result,
    commands: results,
    username,
  });
}