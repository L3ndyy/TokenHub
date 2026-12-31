import crypto from "node:crypto";
import { Pool } from "pg";
import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * Where Postgres lives. On Cloudflare the connection goes through Hyperdrive,
 * which hands out its own pooled connection string; the real database URL never
 * reaches the Worker. Locally and on plain Node it is DATABASE_URL.
 */
function connection() {
  try {
    const { env } = getCloudflareContext();
    if (env?.HYPERDRIVE?.connectionString) {
      return { url: env.HYPERDRIVE.connectionString, direct: false };
    }
  } catch {
    // Not running inside a Worker (next dev/build or a Node host): fall through.
  }

  return { url: process.env.DATABASE_URL, direct: true };
}

/**
 * A pool per query. Cloudflare destroys the request's I/O context when the
 * response is sent, so a socket opened during one request can never be reused
 * by the next one ("Connection terminated unexpectedly"). Hyperdrive keeps the
 * real database connections warm; only this short hop is new each time.
 */
function sslConfig(direct) {
  if (!direct) {
    return {};
  }
  // Direct Postgres needs verified TLS. The explicit opt-out exists only for local
  // debugging against a self-signed server.
  const rejectUnauthorized = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false";
  return { ssl: { rejectUnauthorized } };
}

/** Network/connection-class errors worth one retry; SQL and data errors are not. */
function isRetryableDbError(error) {
  const code = String(error?.code ?? "");
  if (
    ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN"].includes(code)
  ) {
    return true;
  }
  if (/^(08|57P0[123]|53300)/.test(code)) {
    return true;
  }
  return /connection terminated|connection timeout|timeout expired|socket hang up|network/i.test(
    String(error?.message ?? ""),
  );
}

export async function query(text, params) {
  const { url, direct } = connection();

  // A cold Hyperdrive hop drops the first socket now and then, and that used to surface
  // as a bare 500 on whichever page happened to ask. One fresh attempt costs a few
  // milliseconds and turns "half the pages break" into "everything answers". Only
  // transport-level failures are retried, never SQL/constraint errors.
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    const pool = new Pool({
      connectionString: url,
      ...sslConfig(direct),
      max: 4,
      connectionTimeoutMillis: 15_000,
    });

    try {
      const result = await pool.query(text, params);
      return result.rows;
    } catch (error) {
      lastError = error;
      if (attempt === 1 || !isRetryableDbError(error)) {
        break;
      }
    } finally {
      await pool.end().catch(() => {});
    }
  }

  throw lastError;
}

/**
 * Запускает колбэк внутри одной транзакции. Пул всё равно создаётся на запрос
 * (Cloudflare уничтожает I/O-контекст после ответа), но внутри вызова все
 * запросы ходят по одному клиенту и либо все применяются, либо все откатываются.
 */
export async function transaction(callback) {
  const { url, direct } = connection();
  const pool = new Pool({
    connectionString: url,
    ...sslConfig(direct),
    max: 4,
    connectionTimeoutMillis: 15_000,
  });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback((text, params) =>
      client.query(text, params).then((result) => result.rows),
    );
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

/** Access keys are stored only as a salted hash; the plaintext is shown once. */
export function hashAccessKey(key) {
  const pepper = process.env.APP_PEPPER;
  if (!pepper) {
    throw new Error("APP_PEPPER is required for access key hashing");
  }
  return crypto.createHash("sha256").update(pepper).update(key).digest("hex");
}

export function newAccessKey() {
  return "thub_" + crypto.randomBytes(18).toString("base64url");
}

/** Fingerprints arrive already hashed by the app; normalise and bound them. */
export function normaliseFingerprint(value) {
  const text = String(value ?? "").trim().toLowerCase();
  return /^[a-f0-9]{16,128}$/.test(text) ? text : "";
}
