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
export async function query(text, params) {
  const { url, direct } = connection();
  const pool = new Pool({
    connectionString: url,
    // Direct Postgres needs TLS; Hyperdrive already terminates it for us.
    ...(direct ? { ssl: { rejectUnauthorized: false } } : {}),
    max: 4,
    connectionTimeoutMillis: 15_000,
  });

  try {
    const result = await pool.query(text, params);
    return result.rows;
  } catch (error) {
    console.error("db-fail", direct ? "direct" : "hyperdrive", error?.code ?? "-", error?.message ?? "-");
    throw error;
  } finally {
    await pool.end().catch(() => {});
  }
}

/** Access keys are stored only as a salted hash; the plaintext is shown once. */
export function hashAccessKey(key) {
  const pepper = process.env.APP_PEPPER ?? "";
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
