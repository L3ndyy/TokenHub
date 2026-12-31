/** Normalises an IP address from a proxy header; returns "" when it does not look valid. */
export function normaliseIp(value) {
  let ip = String(value ?? "").trim().toLowerCase();
  if (!ip) {
    return "";
  }
  if (ip.startsWith("[")) {
    const end = ip.indexOf("]");
    if (end > 0) {
      ip = ip.slice(1, end);
    }
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.replace(/:\d+$/, "");
  }
  if (ip.length > 64 || !/^[0-9a-f:.]+$/.test(ip)) {
    return "";
  }
  return ip;
}

/**
 * Client IP from a request's headers: Cloudflare's CF-Connecting-IP wins, otherwise the
 * last (trusted, closest) address in X-Forwarded-For.
 */
export function clientIp(headers) {
  const cf = String(headers?.get?.("cf-connecting-ip") ?? "").trim();
  if (cf) {
    return normaliseIp(cf);
  }
  const forwarded = String(headers?.get?.("x-forwarded-for") ?? "");
  const parts = forwarded
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return normaliseIp(parts[parts.length - 1] ?? "");
}
