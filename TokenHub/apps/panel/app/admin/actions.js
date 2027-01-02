"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { hashAccessKey, newAccessKey, query, transaction } from "../../lib/db";
import { decryptSecret, encryptSecret, keyHint } from "../../lib/secrets";
import { esc } from "../../lib/messages";
import { fetchWithTimeout } from "../../lib/http";
import { sendTelegram } from "../../lib/notify";
import { verifyTotpStep } from "../../lib/totp";
import { clientIp as clientIpFromHeaders } from "../../lib/ip";
import {
  cookieName,
  isAdmin,
  passwordMatches,
  sessionCookie,
} from "../../lib/auth";

async function requireAdmin() {
  if (!(await isAdmin())) {
    redirect("/admin?error=locked");
  }
}

const MaxLoginFails = 5;
const MaxGlobalLoginFails = 30;
const LoginWindowMinutes = 15;

async function clientIp() {
  try {
    return clientIpFromHeaders(await headers());
  } catch {
    return "";
  }
}

/**
 * Five failed tries in a quarter of an hour lock the door per IP. The global cap only
 * applies when the IP header is missing, so one attacker cannot lock every admin out.
 */
async function loginThrottled(ip) {
  if (ip) {
    const rows = await query(
      `select count(*)::int as n from login_attempts
        where ok = false and at > now() - make_interval(mins => $1) and ip = $2`,
      [LoginWindowMinutes, ip],
    );
    return (rows[0]?.n ?? 0) >= MaxLoginFails;
  }
  const globalRows = await query(
    `select count(*)::int as n from login_attempts
      where ok = false and at > now() - make_interval(mins => $1)`,
    [LoginWindowMinutes],
  );
  return (globalRows[0]?.n ?? 0) >= MaxGlobalLoginFails;
}

/** Verifies the TOTP code and atomically burns its time step so it cannot be replayed. */
async function consumeTotp(secret, code) {
  const step = verifyTotpStep(secret, code);
  if (step === null) {
    return false;
  }
  const rows = await query(
    `insert into admin_totp_used (step) values ($1)
     on conflict (step) do nothing returning step`,
    [step],
  );
  return rows.length > 0;
}

export async function login(formData) {
  const ip = await clientIp();

  if (await loginThrottled(ip)) {
    await audit("вход заблокирован: слишком много попыток", ip || "ip неизвестен");
    redirect("/admin?error=blocked");
  }

  const passwordOk = passwordMatches(formData.get("password"));
  const totpSecret = process.env.ADMIN_TOTP_SECRET ?? "";
  const totpOk =
    !totpSecret ||
    (passwordOk && (await consumeTotp(totpSecret, String(formData.get("code") ?? ""))));

  if (!passwordOk || !totpOk) {
    // Serialise failures per IP so a burst of parallel guesses cannot slip past the cap.
    const locked = await transaction(async (q) => {
      await q(`select pg_advisory_xact_lock(hashtext($1))`, [`login:${ip || "global"}`]);
      await q(`insert into login_attempts (ip, ok) values ($1, false)`, [ip]);
      const rows = await q(
        `select count(*)::int as n from login_attempts
          where ok = false and at > now() - make_interval(mins => $1)
            and ($2 = '' or ip = $2)`,
        [LoginWindowMinutes, ip],
      );
      return (rows[0]?.n ?? 0) > (ip ? MaxLoginFails : MaxGlobalLoginFails);
    });
    await audit("неудачный вход", `${ip || "ip неизвестен"}${totpSecret ? " · 2FA" : ""}`);
    redirect(
      locked
        ? "/admin?error=blocked"
        : `/admin?error=${!passwordOk ? "password" : "totp"}`,
    );
  }

  // Failed attempts stay in the table as an audit trail and age out by the window.
  await query(`insert into login_attempts (ip, ok) values ($1, true)`, [ip]);
  await audit("вход в панель", ip || "ip неизвестен");
  (await cookies()).set(sessionCookie());
  redirect("/admin");
}

export async function logout() {
  (await cookies()).delete(cookieName);
  redirect("/admin");
}

function text(formData, name, max = 4000) {
  return String(formData.get(name) ?? "").trim().slice(0, max);
}

/** Append-only trail of what the administrator did, so a public service stays auditable. */
async function audit(action, detail = "") {
  try {
    await query(`insert into audit (action, detail) values ($1, $2)`, [
      action,
      String(detail ?? "").slice(0, 400),
    ]);
  } catch {
    // Auditing must never break the action itself.
  }
}

/** Asks the provider whether a key works, so a broken one is flagged right away. */
async function probeProvider(provider, key) {
  const url =
    provider === "nvidia"
      ? "https://integrate.api.nvidia.com/v1/models"
      : "https://tokenharbor.ai/v1/models";

  try {
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(6000),
    });
    if (response.ok || response.status === 402 || response.status === 429) {
      return "рабочий";
    }
    if (response.status === 401 || response.status === 403) {
      return "ключ отклонён";
    }
    return `HTTP ${response.status}`;
  } catch {
    return "нет связи";
  }
}

// ---------------------------------------------------------------- access keys

export async function createAccessKey(formData) {
  await requireAdmin();

  const label = text(formData, "label", 120) || "Ключ доступа";
  const key = newAccessKey();

  const rawDays = text(formData, "days", 10);
  const parsedDays = rawDays ? Number.parseInt(rawDays, 10) : 0;
  if (!Number.isFinite(parsedDays) || parsedDays < 0 || parsedDays > 3650) {
    redirect("/admin?error=account");
  }
  const days = parsedDays;
  const until = days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null;

  await query(
    `insert into access_keys (key_hash, hint, label, key_cipher, valid_until)
     values ($1, $2, $3, $4, $5)`,
    [hashAccessKey(key), key.slice(-4), label, encryptSecret(key), until],
  );

  await audit("создан ключ доступа", days > 0 ? `${label} · ${days} дн.` : label);

  (await cookies()).set({
    name: "th_new_key",
    value: key,
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: 120,
  });

  revalidatePath("/admin");
  redirect("/admin?created=1");
}

export async function toggleAccessKey(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`update access_keys set enabled = not enabled where id = $1`, [id]);
  await audit("переключён ключ доступа", id);
  revalidatePath("/admin");
}

export async function deleteAccessKey(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);

  // Soft delete: the account disappears from the lists but can be restored from the archive.
  await query(`update access_keys set deleted_at = now(), enabled = false where id = $1`, [id]);
  await audit("аккаунт в архив", id);
  revalidatePath("/admin");
}

export async function restoreAccessKey(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`update access_keys set deleted_at = null, reminder_stage = 0 where id = $1`, [id]);
  await audit("аккаунт восстановлен", id);
  revalidatePath("/admin");
}

/** Edits the account itself: name, on/off and an absolute expiry date (empty = forever). */
export async function saveAccessKey(formData) {
  await requireAdmin();

  const id = text(formData, "id", 40);
  if (!id) {
    redirect("/admin?error=account");
  }

  const label = text(formData, "label", 120) || "Ключ доступа";
  const enabled = String(formData.get("enabled") ?? "") === "on";
  const raw = text(formData, "valid_until", 40);
  const parsed = raw ? new Date(raw) : null;
  const until = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null;

  await query(
    `update access_keys set label = $2, enabled = $3, valid_until = $4, reminder_stage = 0 where id = $1`,
    [id, label, enabled, until],
  );

  await audit("аккаунт изменён", label);
  revalidatePath("/admin");
}

/** Adds days to the current expiry (or from today when it has already lapsed). */
export async function extendAccessKey(formData) {
  await requireAdmin();

  const id = text(formData, "id", 40);
  const days = Math.min(3650, Math.max(1, Number.parseInt(text(formData, "days", 10) || "30", 10)));

  await query(
    `update access_keys
        set valid_until = greatest(coalesce(valid_until, now()), now()) + ($2 || ' days')::interval,
            enabled = true,
            reminder_stage = 0
      where id = $1`,
    [id, String(days)],
  );

  await audit("доступ продлён", `${id}: +${days} дн.`);
  revalidatePath("/admin");
}

export async function clearAccessKeyExpiry(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`update access_keys set valid_until = null, reminder_stage = 0 where id = $1`, [id]);
  await audit("срок снят (бессрочно)", id);
  revalidatePath("/admin");
}

/** Выпускает новый ключ доступа вместо текущего и присылает его администратору в Telegram. */
export async function rotateAccessKey(formData) {
  await requireAdmin();

  const id = text(formData, "id", 40);
  const rows = await query(
    `select label from access_keys where id = $1 and deleted_at is null`,
    [id],
  );
  if (!rows.length) {
    redirect("/admin#accounts");
  }

  const key = newAccessKey();
  await query(
    `update access_keys set key_hash = $2, hint = $3, key_cipher = $4 where id = $1`,
    [id, hashAccessKey(key), key.slice(-4), encryptSecret(key)],
  );
  await audit("ключ перевыпущен", rows[0].label);

  const token = process.env.TELEGRAM_BOT_TOKEN ?? "";
  const admin = Number(process.env.TELEGRAM_ADMIN_ID ?? "0");
  if (token && admin) {
    try {
      await fetchWithTimeout(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: admin,
          text: `<b>Ключ перевыпущен</b>\n«${esc(rows[0].label)}»\n<code>${key}</code>\nПередайте клиенту.`,
          parse_mode: "HTML",
        }),
      });
    } catch {
      // The key is already rotated; the bot message is a convenience, not the audit trail.
    }
  }

  revalidatePath("/admin");
}

/** Sends the account key to the client's Telegram chat again (or to the admin when not linked). */
export async function resendAccessKey(formData) {
  await requireAdmin();

  const id = text(formData, "id", 40);
  const account = (
    await query(
      `select label, enabled, telegram_id, valid_until, key_cipher
         from access_keys where id = $1 and deleted_at is null`,
      [id],
    )
  )[0];
  if (!account) {
    redirect("/admin#accounts");
  }
  if (!account.enabled) {
    redirect("/admin?error=resend#accounts");
  }

  let key = "";
  try {
    key = decryptSecret(account.key_cipher);
  } catch {
    key = "";
  }
  if (!key) {
    redirect("/admin?error=resend#accounts");
  }

  const until = account.valid_until
    ? new Date(account.valid_until).toLocaleDateString("ru-RU")
    : "бессрочно";
  const linked = Boolean(account.telegram_id);
  const chat = account.telegram_id ?? Number(process.env.TELEGRAM_ADMIN_ID ?? "0");
  const body = linked
    ? `<b>Ваш ключ доступа</b>\nАккаунт «${esc(account.label)}»\n<code>${esc(key)}</code>\n\n` +
      `Действует до <b>${esc(until)}</b>. Вставьте ключ в TokenHub на экране активации.`
    : `<b>Ключ клиента «${esc(account.label)}»</b>\nTelegram не привязан — передайте клиенту вручную:\n<code>${esc(key)}</code>`;

  const sent = await sendTelegram(chat, body, [
    ...(linked ? [[{ text: "Мой доступ", callback_data: "c:home" }]] : []),
  ]);
  await audit(
    "ключ отправлен повторно",
    `${account.label}: ${sent ? (linked ? "клиенту" : "администратору") : "ошибка отправки"}`,
  );
  revalidatePath("/admin");
  redirect(
    sent
      ? `/admin?resent=${linked ? "1" : "admin"}#accounts`
      : "/admin?error=resend#accounts",
  );
}

// ---------------------------------------------------------------- api keys

export async function toggleApiKey(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`update api_keys set enabled = not enabled where id = $1`, [id]);
  await audit("переключён API-ключ", id);
  revalidatePath("/admin");
}

export async function deleteApiKey(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`delete from api_keys where id = $1`, [id]);
  await audit("API-ключ удалён", id);
  revalidatePath("/admin");
}

// ---------------------------------------------------------------- key pool

export async function createPoolKey(formData) {
  await requireAdmin();

  const provider = text(formData, "provider", 32) === "nvidia" ? "nvidia" : "tokenharbor";
  const key = text(formData, "key", 400);
  const label = text(formData, "label", 120) || "Ключ Token Hub";
  const models = text(formData, "models", 400);
  const dailyLimit = Math.max(0, Number.parseInt(text(formData, "daily_limit", 10) || "0", 10) || 0);
  const expiresRaw = text(formData, "expires_at", 40);
  const expires = expiresRaw ? new Date(expiresRaw) : null;

  if (key.length < 8) {
    redirect("/admin?error=pool");
  }

  const status = await probeProvider(provider, key);

  await query(
    `insert into private.key_pool (provider, key_cipher, label, hint, expires_at, daily_limit, models, status, status_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
    [
      provider,
      encryptSecret(key),
      label,
      keyHint(key),
      expires && !Number.isNaN(expires.getTime()) ? expires.toISOString() : null,
      dailyLimit,
      models,
      status,
    ],
  );

  await audit("ключ добавлен в хранилище", `${label}: ${status}`);

  revalidatePath("/admin");
}

export async function togglePoolKey(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`update private.key_pool set enabled = not enabled where id = $1`, [id]);
  await audit("переключён ключ хранилища", id);
  revalidatePath("/admin");
}

export async function deletePoolKey(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`delete from private.key_pool where id = $1`, [id]);
  await audit("ключ хранилища удалён", id);
  revalidatePath("/admin");
}

export async function assignKey(formData) {
  await requireAdmin();

  const poolKeyIds = formData
    .getAll("pool_key_id")
    .map((value) => String(value))
    .filter(Boolean);
  const accessKeyId = text(formData, "access_key_id", 40);
  if (poolKeyIds.length === 0 || !accessKeyId) {
    redirect("/admin?error=assign");
  }

  for (const poolKeyId of poolKeyIds) {
    await query(
      `insert into key_assignments (pool_key_id, access_key_id) values ($1, $2)
       on conflict (pool_key_id, access_key_id) do nothing`,
      [poolKeyId, accessKeyId],
    );
  }

  await audit("ключи выданы аккаунту", `${poolKeyIds.length} → ${accessKeyId}`);

  revalidatePath("/admin");
}

export async function unassignKey(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`delete from key_assignments where id = $1`, [id]);
  await audit("выдача снята", id);
  revalidatePath("/admin");
}

// ---------------------------------------------------------------- pool editing

export async function savePoolKey(formData) {
  await requireAdmin();

  const id = text(formData, "id", 40);
  if (!id) {
    redirect("/admin?error=pool");
  }

  const provider = text(formData, "provider", 32) === "nvidia" ? "nvidia" : "tokenharbor";
  const label = text(formData, "label", 120) || "Ключ Token Hub";
  const models = text(formData, "models", 400);
  const dailyLimit = Math.max(0, Number.parseInt(text(formData, "daily_limit", 10) || "0", 10) || 0);
  const expiresRaw = text(formData, "expires_at", 40);
  const expires = expiresRaw ? new Date(expiresRaw) : null;

  await query(
    `update private.key_pool
        set label = $2, provider = $3, models = $4, daily_limit = $5, expires_at = $6
      where id = $1`,
    [
      id,
      label,
      provider,
      models,
      dailyLimit,
      expires && !Number.isNaN(expires.getTime()) ? expires.toISOString() : null,
    ],
  );

  await audit("ключ хранилища изменён", label);

  revalidatePath("/admin");
}

// ---------------------------------------------------------------- bulk accounts

export async function bulkAccounts(formData) {
  await requireAdmin();

  const ids = formData.getAll("ids").map((value) => String(value)).filter(Boolean);
  const op = text(formData, "op", 12);
  if (ids.length === 0) {
    redirect("/admin?error=selection");
  }

  if (op === "delete") {
    // Archive, exactly like the single-key delete: the row used to be removed for
    // good here, so a mistaken "select all" could not be undone.
    await query(
      `update access_keys set deleted_at = now(), enabled = false where id = any($1::uuid[]) and deleted_at is null`,
      [ids],
    );
  } else if (op === "on" || op === "off") {
    await query(`update access_keys set enabled = $2 where id = any($1::uuid[])`, [ids, op === "on"]);
  } else {
    redirect("/admin?error=selection");
  }
  await audit(
    op === "delete" ? "аккаунты в архив" : op === "on" ? "аккаунты включены" : "аккаунты выключены",
    `${ids.length}: ${ids.join(", ").slice(0, 300)}`,
  );

  revalidatePath("/admin");
}

// ---------------------------------------------------------------- bot status

export async function checkBot() {
  await requireAdmin();

  let status = "бот не настроен";
  try {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      throw new Error("нет TELEGRAM_BOT_TOKEN");
    }
    const response = await fetchWithTimeout(`https://api.telegram.org/bot${token}/getWebhookInfo`);
    const data = await response.json();
    const info = data?.result;
    status = info?.url
      ? `ok · ${info.pending_update_count ?? 0} в очереди${info.last_error_message ? " · ошибка: " + info.last_error_message : ""}`
      : "вебхук не установлен";
  } catch (error) {
    status = "ошибка: " + String(error?.message ?? error);
  }

  (await cookies()).set({
    name: "th_bot_status",
    value: status,
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: 60,
  });

  revalidatePath("/admin");
  redirect("/admin?bot=1");
}

// ---------------------------------------------------------------- messages

/**
 * The same message goes to the clients' Telegram chats when the administrator asks for
 * it. That is the push channel: a running app does not poll the panel, so without this a
 * note would only appear on the next manual sync.
 */
async function broadcastMessage(title, body, target) {
  const rows = target
    ? await query(
        `select telegram_id from access_keys
          where id = $1 and telegram_id is not null and deleted_at is null`,
        [target],
      )
    : await query(
        `select telegram_id from access_keys
          where telegram_id is not null and deleted_at is null`,
      );

  const message = `<b>${esc(title)}</b>` + (body ? `\n${esc(body)}` : "");
  let sent = 0;
  for (const row of rows) {
    if (await sendTelegram(row.telegram_id, message)) {
      sent += 1;
    }
  }
  return sent;
}

export async function saveMessage(formData) {
  await requireAdmin();

  const id = text(formData, "id", 40);
  const title = text(formData, "title", 160);
  const body = text(formData, "body", 4000);
  const severity = ["info", "warning", "critical"].includes(text(formData, "severity", 20))
    ? text(formData, "severity", 20)
    : "info";
  const target = text(formData, "target", 40) || null;
  const toTelegram = formData.get("notify") === "telegram";

  if (!title) {
    redirect("/admin?error=message");
  }

  if (id) {
    await query(
      `update messages set title = $2, body = $3, severity = $4, target = $5 where id = $1`,
      [id, title, body, severity, target],
    );
  } else {
    await query(
      `insert into messages (title, body, severity, target) values ($1, $2, $3, $4)`,
      [title, body, severity, target],
    );
  }

  await audit("сообщение сохранено", title);

  if (toTelegram) {
    const sent = await broadcastMessage(title, body, target);
    await audit("сообщение отправлено в Telegram", `${title} · получателей: ${sent}`);
  }

  revalidatePath("/admin");
}

export async function toggleMessage(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`update messages set active = not active where id = $1`, [id]);
  await audit("переключено сообщение", id);
  revalidatePath("/admin");
}

export async function deleteMessage(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`delete from messages where id = $1`, [id]);
  await audit("сообщение удалено", id);
  revalidatePath("/admin");
}

// ---------------------------------------------------------------- skills

export async function saveSkill(formData) {
  await requireAdmin();

  const slug = text(formData, "slug", 64)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const title = text(formData, "title", 160);
  const description = text(formData, "description", 400);
  const body = text(formData, "body", 40_000);

  if (!slug || !title) {
    redirect("/admin?error=skill");
  }

  await query(
    `insert into skills (slug, title, description, body)
     values ($1, $2, $3, $4)
     on conflict (slug) do update
        set title = excluded.title,
            description = excluded.description,
            body = excluded.body,
            version = skills.version + 1,
            updated_at = now()`,
    [slug, title, description, body],
  );

  await audit("скилл сохранён", slug);

  revalidatePath("/admin");
}

export async function toggleSkill(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`update skills set active = not active where id = $1`, [id]);
  await audit("переключён скилл", id);
  revalidatePath("/admin");
}

export async function deleteSkill(formData) {
  await requireAdmin();
  const id = text(formData, "id", 40);
  await query(`delete from skills where id = $1`, [id]);
  await audit("скилл удалён", id);
  revalidatePath("/admin");
}
