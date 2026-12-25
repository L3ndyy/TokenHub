import crypto from "node:crypto";
import { query } from "../../../../lib/db";
import { parsePlans } from "../../../../lib/plans";

// The Telegram Web App ("профиль" button in the bot). The page itself is static: the
// bot token never leaves the server, and every profile request is verified here against
// initData, the same way Telegram verifies web-app launches.
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

/** Validates Telegram's initData and returns the verified user, or null. */
function verifyInitData(initData) {
  if (!TOKEN || typeof initData !== "string" || !initData) {
    return null;
  }

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) {
      return null;
    }

    params.delete("hash");
    const dataCheckString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");

    const secretKey = hmac("WebAppData", TOKEN);
    const expected = hmac(secretKey, dataCheckString).toString("hex");
    const expectedBuf = Buffer.from(expected, "utf8");
    const hashBuf = Buffer.from(String(hash), "utf8");
    if (
      expectedBuf.length !== hashBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, hashBuf)
    ) {
      return null;
    }

    // Ссылка с initData живёт ограниченное время: старую не принимаем.
    const authDate = Number(params.get("auth_date") ?? 0);
    if (!Number.isFinite(authDate) || Math.abs(Date.now() / 1000 - authDate) > 86400) {
      return null;
    }

    const userRaw = params.get("user");
    return userRaw ? JSON.parse(userRaw) : null;
  } catch {
    return null;
  }
}

const dayCount = (until) =>
  until ? Math.ceil((new Date(until).getTime() - Date.now()) / 86400000) : null;

const money = (p) => `${p.amount}${p.kopecks ? `,${String(p.kopecks).padStart(2, "0")}` : ""} ₽`;

export async function POST(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const user = verifyInitData(String(body?.initData ?? ""));
  if (!user || !user.id) {
    return Response.json({ ok: false, error: "init_failed" }, { status: 401 });
  }

  const chatId = Number(user.id);
  const account = (
    await query(
      `select id, label, enabled, valid_until from access_keys
        where telegram_id = $1 and deleted_at is null
        order by created_at desc limit 1`,
      [chatId],
    )
  )[0] ?? null;

  const payments = await query(
    `select amount, kopecks, days, status, created_at, paid_at, payment_method, platega_url
       from payments
      where telegram_id = $1 or access_key_id = $2 or renew_access_key_id = $2
      order by created_at desc limit 10`,
    [chatId, account?.id ?? null],
  );

  const cfgRows = await query(
    `select key, value from config
      where key in ('plans', 'price', 'days', 'bot_username', 'support_bot_username')`,
  );
  const cfg = Object.fromEntries(cfgRows.map((row) => [row.key, row.value]));
  const plans = parsePlans(
    cfg.plans,
    Number.parseInt(cfg.price ?? "690", 10) || 690,
    Number.parseInt(cfg.days ?? "30", 10) || 30,
  );
  const price = plans[0].price;
  const days = plans[0].days;

  return Response.json({
    ok: true,
    user: {
      id: user.id,
      name: [user.first_name, user.last_name].filter(Boolean).join(" "),
      username: user.username ?? "",
    },
    account: account
      ? {
          id: account.id,
          label: account.label,
          enabled: account.enabled,
          valid_until: account.valid_until,
          days_left: dayCount(account.valid_until),
          last_payment: payments.find((p) => p.status === "paid") ?? null,
        }
      : null,
    payments: payments.map((p) => ({
      ...p,
      text: `${money(p)} · ${p.days} дн. · ${p.status === "paid" ? "оплачено" : p.status === "pending" ? "ожидает" : "отменено"}`,
    })),
    price,
    days,
    plans,
    platega_enabled: Boolean(process.env.PLATEGA_MERCHANT_ID && process.env.PLATEGA_SECRET),
    max_payment: 10000,
    bot_username: String(cfg.bot_username ?? "").trim(),
    support_bot_username: String(cfg.support_bot_username ?? "").trim(),
  });
}
