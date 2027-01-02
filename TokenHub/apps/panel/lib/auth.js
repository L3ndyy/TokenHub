import crypto from "node:crypto";
import { cookies } from "next/headers";

const COOKIE = "th_admin";
const TTL = 60 * 60 * 12; // half a day

// Checked when a session is actually signed or verified, not at import time: a missing
// secret must break the admin login only, never the whole panel's module graph.
function sign(payload) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET is required for admin session signing");
  }

  return crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
}

export function createSession() {
  const expires = Date.now() + TTL * 1000;
  const payload = `admin.${expires}`;
  return `${payload}.${sign(payload)}`;
}

export async function isAdmin() {
  const raw = (await cookies()).get(COOKIE)?.value ?? "";
  const [who, expires, signature] = raw.split(".");
  if (who !== "admin" || !expires || !signature) {
    return false;
  }

  if (Number(expires) < Date.now()) {
    return false;
  }

  try {
    const expected = sign(`${who}.${expires}`);
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    // A misconfigured secret means "not signed in", not a crashed page.
    return false;
  }
}

export function sessionCookie() {
  return {
    name: COOKIE,
    value: createSession(),
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: TTL,
  };
}

export const cookieName = COOKIE;

export function passwordMatches(value) {
  const expected = process.env.ADMIN_PASSWORD ?? "";
  if (!expected) {
    return false;
  }

  const a = crypto.createHash("sha256").update(String(value ?? "")).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
