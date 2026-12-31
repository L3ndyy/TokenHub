import { query } from "./db";
import { EXTRA_KEY_DAYS, EXTRA_KEY_FIRST_RUB, EXTRA_KEY_RENEW_RUB } from "./payments";

/**
 * Extra key attached to an account: 200 ₽ for the first 30 days, 100 ₽/month after.
 * The first purchase needs a free pool key; renewals just extend the existing assignment.
 */
export async function extraKeyState(accountId) {
  const existing =
    (
      await query(
        `select id, expires_at from key_assignments
          where access_key_id = $1 and expires_at is not null
          order by expires_at desc limit 1`,
        [accountId],
      )
    )[0] ?? null;

  if (existing) {
    return {
      available: true,
      renewal: true,
      price: EXTRA_KEY_RENEW_RUB,
      days: EXTRA_KEY_DAYS,
      expiresAt: existing.expires_at,
    };
  }

  const rows = await query(
    `select exists(
       select 1 from private.key_pool p
        where p.enabled
          and (p.expires_at is null or p.expires_at > now())
          and not exists (select 1 from key_assignments a where a.pool_key_id = p.id)
     ) as ok`,
  );
  return {
    available: Boolean(rows[0]?.ok),
    renewal: false,
    price: EXTRA_KEY_FIRST_RUB,
    days: EXTRA_KEY_DAYS,
    expiresAt: null,
  };
}

export function extraKeyOrder(payment, accountId, price, days) {
  return {
    label: `Доп. ключ · ${payment.label || "аккаунт"}`.slice(0, 120),
    amount: price,
    kopecks: 0,
    days,
    renew_access_key_id: accountId,
    extra_key: true,
  };
}
