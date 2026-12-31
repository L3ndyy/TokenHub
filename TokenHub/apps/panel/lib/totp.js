import crypto from "node:crypto";

// RFC 6238 TOTP: a 6-digit code that changes every 30 seconds, verified against a shared
// secret. Used as the second factor for the panel login when ADMIN_TOTP_SECRET is set.
const STEP = 30;
const WINDOW = 1; // accept the previous and the next step too, so the clock drift is kind

function base32Decode(value) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = String(value ?? "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const char of clean) {
    const index = alphabet.indexOf(char);
    if (index < 0) {
      continue;
    }
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function hotp(secret, counter) {
  const key = typeof secret === "string" ? base32Decode(secret) : secret;
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(BigInt(counter), 0);
  const digest = crypto.createHmac("sha1", key).update(counterBytes).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(binary % 1000000).padStart(6, "0");
}

/** The code that is valid right now (or for a given offset). Used by tests; never shown in UI. */
export function totpCode(secret, stepOffset = 0) {
  const step = Math.floor(Date.now() / 1000 / STEP) + stepOffset;
  return hotp(secret, step);
}

/** Returns the matched time step (or null), comparing codes in constant time. */
export function verifyTotpStep(secret, code) {
  const expected = String(code ?? "").replace(/\s+/g, "").trim();
  if (!/^\d{6}$/.test(expected)) {
    return null;
  }

  const expectedBuf = Buffer.from(expected, "utf8");
  const step = Math.floor(Date.now() / 1000 / STEP);
  for (let drift = -WINDOW; drift <= WINDOW; drift++) {
    const candidate = step + drift;
    const candidateBuf = Buffer.from(hotp(secret, candidate), "utf8");
    if (
      candidateBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      return candidate;
    }
  }

  return null;
}

/** True when the 6-digit code matches the secret now (or one step either way). */
export function verifyTotp(secret, code) {
  return verifyTotpStep(secret, code) !== null;
}
