// Сквозная проверка клиентского цикла бота против живого вебхука и рабочей БД:
// /start → заказ → подтверждение админом → ключ создан и привязан → уборка.
//
// Запуск:
//   node scripts/e2e-bot.mjs "https://th.postroenie.online/api/proxy/<SECRET>/panel/api/telegram"
// Перед запуском нужно: .env.local с DATABASE_URL и TELEGRAM_WEBHOOK_SECRET.
import { Client } from "pg";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const webhook = process.argv[2];
assert.ok(webhook, "укажи адрес вебхука аргументом");

const env = readFileSync(join(here, ".env.local"), "utf8").replace(/^\uFEFF/, "");
const read = (key) =>
  (env.match(new RegExp(`^${key}=(.+)`, "m"))?.[1] ?? "").trim().replace(/^["']|["']$/g, "");
const databaseUrl = read("DATABASE_URL");
const tgSecret = read("TELEGRAM_WEBHOOK_SECRET");

const chat = 555000333; // тестовый чат, не существует в Telegram — доставка не нужна
let failures = 0;
const ok = async (name, fn) => {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (e) {
    failures += 1;
    console.error(`  FAIL ${name}: ${e.message}`);
  }
};

const post = (update) =>
  fetch(webhook, {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": tgSecret },
    body: JSON.stringify(update),
  }).then((r) => r.status);

const update = (id, kind, payload) => ({
  update_id: id,
  [kind]: payload,
});
const from = { id: chat, is_bot: false, first_name: "E2E", username: "e2e_client" };
const msg = (id, text) => update(Number(id), "message", {
  message_id: Number(id) + 1000,
  from,
  chat: { id: chat, type: "private" },
  date: 1796500000,
  text,
});
const cb = (id, data) => update(Number(id), "callback_query", {
  id: `c${id}`,
  from,
  message: { message_id: Number(id) + 1000, chat: { id: chat, type: "private" }, date: 1796500000 },
  data,
});

const db = new Client({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false } });

const cleanup = async () => {
  await db.query(`delete from payments where telegram_id = $1`, [chat]);
  await db.query(`delete from access_keys where telegram_id = $1`, [chat]);
  await db.query(`delete from processed_updates where update_id >= 950000 and update_id <= 950099`);
};
const payments = () =>
  db.query(`select id, status from payments where telegram_id = $1 order by created_at desc limit 1`, [chat]);
const account = () =>
  db.query(`select id, telegram_id from access_keys where telegram_id = $1 order by created_at desc limit 1`, [chat]);

await db.connect();
try {
  await cleanup();

  await ok("start отвечает 200", async () => {
    assert.equal(await post(msg("950001", "/start")), 200);
  });

  await ok("заказ создаётся", async () => {
    assert.equal(await post(cb("950002", "c:buy:30")), 200);
    const rows = await payments();
    assert.equal(rows.rows.length, 1);
    assert.equal(rows.rows[0].status, "pending");
  });

  await ok("повторный update_id не создаёт второй заказ", async () => {
    assert.equal(await post(cb("950002", "c:buy:30")), 200);
    const rows = await payments();
    assert.equal(rows.rows.length, 1);
  });

  await ok("подтверждение админом выдаёт ключ с привязкой", async () => {
    const { rows } = await payments();
    const admin = { id: Number(read("TELEGRAM_ADMIN_ID")), is_bot: false, first_name: "Admin" };
    const confirm = update(950003, "callback_query", {
      id: "c950003",
      from: admin,
      message: { message_id: 9503, chat: { id: Number(read("TELEGRAM_ADMIN_ID")), type: "private" }, date: 1796500000 },
      data: `pay:ok:${rows[0].id}`,
    });
    assert.equal(await post(confirm), 200);
    const keys = await account();
    assert.equal(keys.rows.length, 1);
    assert.equal(String(keys.rows[0].telegram_id), String(chat));
  });
} finally {
  await cleanup();
  await db.end();
}

// ---- поддержка (если указан адрес вебхука бота поддержки вторым аргументом) ----
const supportWebhook = process.argv[3];
if (supportWebhook) {
  const supportChat = 555000555;
  const db2 = new Client({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false } });
  const postS = (update) =>
    fetch(supportWebhook, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": read("SUPPORT_WEBHOOK_SECRET") },
      body: JSON.stringify(update),
    }).then((r) => r.status);

  console.log("\nподдержка:");
  const supBase = 970000 + (Date.now() % 5000); // уникальные update_id на каждый прогон
  await db2.connect();
  try {
    await db2.query(`delete from support_tickets where user_chat_id = $1`, [supportChat]);
    await db2.query(`delete from config where key = 'support_replying_to'`);

    const cFrom = { id: supportChat, is_bot: false, first_name: "Sup", username: "sup_client" };
    const aFrom = { id: Number(read("TELEGRAM_ADMIN_ID")), is_bot: false, first_name: "Admin" };
    const adminChat = Number(read("TELEGRAM_ADMIN_ID"));

    await ok("вопрос создаёт тикет", async () => {
      assert.equal(
        await postS(update(supBase, "message", {
          message_id: supBase + 1000, from: cFrom, chat: { id: supportChat, type: "private" }, date: 1796500000, text: "help",
        })),
        200,
      );
      const rows = await db2.query(`select status from support_tickets where user_chat_id = $1`, [supportChat]);
      assert.equal(rows.rows[0]?.status, "open");
    });

    await ok("«Ответить» → ответ уходит клиенту, тикет answered", async () => {
      assert.equal(
        await postS(update(supBase + 1, "callback_query", {
          id: `c${supBase + 1}`, from: aFrom,
          message: { message_id: supBase + 1001, chat: { id: adminChat, type: "private" }, date: 1796500000 },
          data: `s:reply:${supportChat}`,
        })),
        200,
      );
      assert.equal(
        await postS(update(supBase + 2, "message", {
          message_id: supBase + 1002, from: aFrom, chat: { id: adminChat, type: "private" }, date: 1796500000, text: "answer",
        })),
        200,
      );
      const cfg = await db2.query(`select value from config where key = 'support_replying_to'`);
      assert.equal(cfg.rows.length, 0);
      const rows = await db2.query(`select status from support_tickets where user_chat_id = $1`, [supportChat]);
      assert.equal(rows.rows[0]?.status, "answered");
    });
  } finally {
    await db2.query(`delete from support_tickets where user_chat_id = $1`, [supportChat]);
    await db2.query(`delete from config where key = 'support_replying_to'`);
    await db2.query(`delete from processed_updates where update_id between $1 and $2`, [supBase, supBase + 2]);
    await db2.end();
  }
}

if (failures > 0) {
  console.error(`\n${failures} шаг(ов) не прошло`);
  process.exit(1);
}
console.log("\nвсе шаги прошли");
