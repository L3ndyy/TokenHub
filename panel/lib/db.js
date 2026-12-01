import crypto from "node:crypto";
import { Pool } from "pg";

// One pool per lambda; Next.js keeps the module alive between invocations.
let pool;

export function db() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 4,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
    });
  }

  return pool;
}

export async function query(text, params) {
  const result = await db().query(text, params);
  return result.rows;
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
