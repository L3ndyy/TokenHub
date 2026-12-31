import { query } from "./db";

/**
 * Fixed-window rate limit on Postgres. A single upsert both opens/resets the window and
 * increments the counter atomically, so concurrent requests see a consistent count.
 * Returns { limited, count, retryAfter }.
 */
export async function hitRateLimit(key, limit, windowSeconds) {
  const bucket = String(key ?? "").slice(0, 200);
  const rows = await query(
    `insert into rate_limits (key, window_start, count)
     values ($1, now(), 1)
     on conflict (key) do update set
       window_start = case
         when rate_limits.window_start <= now() - make_interval(secs => $2) then now()
         else rate_limits.window_start
       end,
       count = case
         when rate_limits.window_start <= now() - make_interval(secs => $2) then 1
         else least(rate_limits.count + 1, 1000000000)
       end
     returning count, window_start`,
    [bucket, windowSeconds],
  );
  const row = rows[0];
  if (!row) {
    return { limited: false, count: 1, retryAfter: windowSeconds };
  }
  const resetAt = new Date(row.window_start).getTime() + windowSeconds * 1000;
  const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
  return {
    limited: Number(row.count) > limit,
    count: Number(row.count),
    retryAfter,
  };
}

export function rateLimitResponse(message = "Слишком много запросов. Попробуйте позже.", retryAfter = 60) {
  return Response.json(
    { ok: false, error: "rate_limited", message },
    {
      status: 429,
      headers: { "retry-after": String(Math.max(1, Math.ceil(retryAfter))) },
    },
  );
}
