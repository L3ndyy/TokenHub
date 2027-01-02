import { query } from "./db";
import { decryptSecret } from "./secrets";
import { fetchWithTimeout } from "./http";

// Weekly limit of one upstream account. The public UI never names the upstream provider:
// it only shows the limit, the estimated remainder and the reset date.
export const WEEKLY_LIMIT_PER_KEY = 75_000_000;
const UPSTREAM = String(process.env.TOKENHARBOR_ORIGIN || "https://tokenharbor.ai").replace(
  /\/+$/,
  "",
);
const TTL_MS = 60_000;
const cache = new Map();

function clampPct(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(100, Math.max(0, Math.round(number)));
}

function summarise(answers, totalKeys = answers.length) {
  if (!answers.length) return { available: false, keyCount: totalKeys };
  let usedSum = 0;
  let remaining = 0;
  let resetAt = null;
  let exhausted = false;
  for (const item of answers) {
    const used = clampPct(item.used_pct);
    usedSum += used;
    remaining += ((100 - used) / 100) * WEEKLY_LIMIT_PER_KEY;
    if (item.exhausted || item.free_unavailable || used >= 100) exhausted = true;
    const reset = item.reset_at || item.period_ends_at;
    if (reset && (!resetAt || new Date(reset).getTime() < new Date(resetAt).getTime())) {
      resetAt = reset;
    }
  }
  const keyCount = Math.max(answers.length, totalKeys);
  // Keys whose upstream check failed still count toward the limit and are treated as
  // exhausted for the estimate, so a partial outage never overstates the remainder.
  const missing = keyCount - answers.length;
  return {
    available: true,
    keyCount,
    limitTokens: keyCount * WEEKLY_LIMIT_PER_KEY,
    remainingTokens: Math.max(0, Math.round(remaining)),
    usedPct: Math.min(100, Math.round((usedSum + missing * 100) / keyCount)),
    resetAt,
    exhausted,
  };
}

/**
 * Reads the current 7-day allowance for every key attached to the account. Upstream only
 * returns percentages; the token figure is an estimate of the 75M weekly limit.
 */
export async function getWeeklyAllowance(accessKeyId) {
  const id = String(accessKeyId ?? "");
  if (!id) return { available: false, keyCount: 0 };
  const cached = cache.get(id);
  if (cached && Date.now() - cached.at < TTL_MS) {
    return cached.value;
  }

  let keys = [];
  try {
    const rows = await query(
      `select p.provider, p.key_cipher
         from key_assignments a
         join private.key_pool p on p.id = a.pool_key_id
        where a.access_key_id = $1
          and p.enabled
          and (p.expires_at is null or p.expires_at > now())
          and (a.expires_at is null or a.expires_at > now())`,
      [id],
    );
    keys = rows
      .filter((row) => row.provider === "tokenharbor")
      .slice(0, 10)
      .map((row) => {
        try {
          return decryptSecret(row.key_cipher);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    // A database hiccup is not an answer: never cache it as "no keys".
    return { available: false, keyCount: 0 };
  }

  if (!keys.length) {
    const value = { available: false, keyCount: 0 };
    if (cache.size >= 500) cache.clear();
    cache.set(id, { at: Date.now(), value });
    return value;
  }

  const results = await Promise.allSettled(
    keys.map(async (key) => {
      const response = await fetchWithTimeout(
        `${UPSTREAM}/api/cli/free-tier`,
        { headers: { authorization: `Bearer ${key}` } },
        8000,
      );
      if (!response.ok) throw new Error(`allowance_http_${response.status}`);
      return response.json();
    }),
  );

  const answers = results.filter((r) => r.status === "fulfilled" && r.value).map((r) => r.value);
  if (!answers.length && cached?.value?.available) {
    // Upstream hiccup: keep showing the last known figures instead of an empty counter.
    return cached.value;
  }
  const value = answers.length
    ? summarise(answers, keys.length)
    : { available: false, keyCount: keys.length };
  if (cache.size >= 500) cache.clear();
  cache.set(id, { at: Date.now(), value });
  return value;
}
