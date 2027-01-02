import { NextResponse } from "next/server";
import { query } from "../../../../lib/db";
import { sameSecret } from "../../../../lib/secrets";
import { fetchWithTimeout } from "../../../../lib/http";

// One-time (and repeatable) webhook setup. api.telegram.org is not reachable from Russia,
// so this runs on Vercel instead: it points Telegram at /api/telegram with the shared
// secret. Guarded by that same secret, never by the bot token in the URL.
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
const ADMIN_ID = Number(process.env.TELEGRAM_ADMIN_ID ?? "0");
const PANEL_URL = (process.env.PANEL_PUBLIC_URL || "https://panel.postroenie.online").replace(/\/+$/, "");
const API = `https://api.telegram.org/bot${TOKEN}`;

const BRAND_NAME = "Token Hub — доступ к OpenCode";
const BRAND_SHORT = "Пул ключей для OpenCode";
const BRAND_DESCRIPTION =
  "Token Hub: доступ к OpenCode, продление в Telegram, веб-кабинет, история оплат и поддержка. Кодовое слово для согласования оплаты: Platega test.";

/** Sets the visible name, descriptions and the avatar; every step is best-effort. */
async function setBrand() {
  const results = {};

  try {
    const name = await fetchWithTimeout(`${API}/setMyName`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: BRAND_NAME.slice(0, 64) }),
    });
    results.name = (await name.json()).ok;
  } catch (error) {
    results.name = String(error?.message ?? error);
  }

  try {
    const short = await fetchWithTimeout(`${API}/setMyShortDescription`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ short_description: BRAND_SHORT.slice(0, 120) }),
    });
    results.short = (await short.json()).ok;
  } catch (error) {
    results.short = String(error?.message ?? error);
  }

  try {
    const description = await fetchWithTimeout(`${API}/setMyDescription`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ description: BRAND_DESCRIPTION.slice(0, 512) }),
    });
    results.description = (await description.json()).ok;
  } catch (error) {
    results.description = String(error?.message ?? error);
  }

  try {
    const photo = await fetchWithTimeout(`${PANEL_URL}/tokenhub-avatar.png`);
    if (!photo.ok) {
      results.photo = false;
    } else {
      const form = new FormData();
      form.append("photo", new Blob([await photo.arrayBuffer()], { type: "image/png" }), "avatar.png");
      const response = await fetchWithTimeout(`${API}/setMyPhoto`, { method: "POST", body: form });
      const json = await response.json().catch(() => ({}));
      results.photo = json.ok ? true : json.description || false;
    }
  } catch (error) {
    results.photo = String(error?.message ?? error);
  }

  return results;
}

export async function POST(request) {
  const url = new URL(request.url);
  if (!TOKEN || !SECRET) {
    return NextResponse.json({ ok: false, error: "bot_not_configured" }, { status: 503 });
  }
  // Секрет больше не принимается в query: он оставался в логах и истории браузера.
  if (!sameSecret(request.headers.get("x-setup-secret"), SECRET)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const target = `${PANEL_URL}/api/telegram`;
  const response = await fetchWithTimeout(`${API}/setWebhook`, {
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

  // Clients see only their own three commands; the administrator's chat keeps the
  // operational ones on top of them.
  const clientCommands = [
    { command: "start", description: "Мой доступ и оплата" },
    { command: "status", description: "Сколько дней осталось" },
    { command: "buy", description: "Купить или продлить доступ" },
    { command: "history", description: "История оплат" },
    { command: "promo", description: "Применить промокод: /promo КОД" },
    { command: "about", description: "О сервисе Token Hub" },
    { command: "help", description: "Помощь и поддержка" },
  ];
  const adminCommands = [
    { command: "start", description: "Меню администратора" },
    { command: "payments", description: "Ожидают оплаты" },
    { command: "order", description: "Новый заказ: /order Имя | 500 | 30" },
    { command: "find", description: "Найти аккаунт" },
    { command: "newacc", description: "Создать аккаунт: /newacc Название" },
    { command: "addkey", description: "Добавить ключ: /addkey Название | ключ" },
    { command: "setplans", description: "Тарифы: /setplans 30:500,60:950,120:1800,240:3400" },
    { command: "setprice", description: "Базовый тариф: /setprice 500 | 30" },
    { command: "setlink", description: "Ссылка на оплату: /setlink https://..." },
    { command: "proxy", description: "Адрес релея: /proxy https://... СЕКРЕТ" },
    { command: "promo", description: "Промокод: /promo КОД СКИДКА% [ЛИМИТ]" },
    { command: "stats", description: "Статистика" },
    { command: "clients", description: "Клиенты и их доступ" },
    { command: "summary", description: "Сводка и здоровье сервиса" },
    { command: "msg", description: "Сообщение во все приложения" },
  ];

  let commands = {};
  try {
    const client = await fetchWithTimeout(`${API}/setMyCommands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ commands: clientCommands }),
    });
    commands.client = (await client.json()).ok;
  } catch (error) {
    commands.client = String(error?.message ?? error);
  }

  if (ADMIN_ID) {
    try {
      const admin = await fetchWithTimeout(`${API}/setMyCommands`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          commands: adminCommands,
          scope: { type: "chat", chat_id: ADMIN_ID },
        }),
      });
      commands.admin = (await admin.json()).ok;
    } catch (error) {
      commands.admin = String(error?.message ?? error);
    }
  }

  const meResponse = await fetchWithTimeout(`${API}/getMe`);
  const me = await meResponse.json().catch(() => ({}));
  const username = String(me?.result?.username ?? "").trim();
  if (username) {
    await query(
      `insert into config (key, value) values ('bot_username', $1)
       on conflict (key) do update set value = excluded.value`,
      [username],
    );
  }

  // Menu button opens the Telegram Web App ("визитка и профиль") instead of the keyboard.
  let menuButton = null;
  try {
    const webappUrl = (process.env.WEBAPP_URL || "https://panel.postroenie.online/app").trim();
    const set = await fetchWithTimeout(`${API}/setChatMenuButton`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        menu_button: { type: "web_app", text: "Кабинет", web_app: { url: webappUrl } },
      }),
    });
    menuButton = await set.json().catch(() => ({}));
  } catch (error) {
    menuButton = { ok: false, error: String(error?.message ?? error) };
  }

  // A test message proves the bot can actually write to the administrator, which the
  // webhook response alone does not.
  let test = null;
  if (ADMIN_ID) {
    const sent = await fetchWithTimeout(`${API}/sendMessage`, {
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

  const brand = url.searchParams.get("brand") === "1" ? await setBrand() : undefined;

  return NextResponse.json({ ok: Boolean(result.ok), webhook: target, telegram: result, commands, me, test, brand, menuButton });
}