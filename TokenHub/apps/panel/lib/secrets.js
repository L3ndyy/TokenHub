import crypto from "node:crypto";

// Provider keys in the panel's warehouse are stored encrypted at rest (AES-256-GCM).
// The table lives in a `private` schema that anon/authenticated cannot read, and the
// master key stays in the Vercel environment, never in the database or the repo.
const MASTER = Buffer.from(process.env.POOL_ENCRYPTION_KEY ?? "", "base64");

function masterKey() {
  if (MASTER.length !== 32) {
    throw new Error("POOL_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  }
  return MASTER;
}

/** Returns "v1:<iv>:<tag>:<ciphertext>", every part base64. */
export function encryptSecret(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey(), iv);
  const body = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(":");
}

/** Reverses encryptSecret. Throws when the payload or the master key is wrong. */
export function decryptSecret(payload) {
  const [version, iv, tag, body] = String(payload ?? "").split(":");
  if (version !== "v1" || !iv || !tag || !body) {
    throw new Error("bad cipher payload");
  }

  const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
}

/** Last four characters, kept for the masked display in the admin panel. */
export function keyHint(text) {
  const value = String(text ?? "");
  return value.length >= 4 ? value.slice(-4) : value;
}

/** Constant-time comparison for shared secrets; empty expected values never match. */
export function sameSecret(actual, expected) {
  const a = Buffer.from(String(actual ?? ""), "utf8");
  const b = Buffer.from(String(expected ?? ""), "utf8");
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}