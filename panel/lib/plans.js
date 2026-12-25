// Тарифы: "30:500,60:950,120:1800,240:3400" — дни:цена. Первый тариф считается базовым.
export function parsePlans(raw, fallbackPrice = 500, fallbackDays = 30) {
  const plans = String(raw ?? "")
    .trim()
    .split(",")
    .map((pair) => {
      const [days, price] = pair.split(":").map((n) => Number.parseInt(n, 10));
      return { days, price };
    })
    .filter((p) => Number.isInteger(p.days) && p.days > 0 && Number.isInteger(p.price) && p.price > 0)
    .map((p) => ({ days: Math.max(1, p.days), price: Math.max(1, p.price) }));

  if (plans.length) {
    return plans;
  }

  const days = Number.isFinite(fallbackDays) && fallbackDays > 0 ? fallbackDays : 30;
  const price = Number.isFinite(fallbackPrice) && fallbackPrice > 0 ? fallbackPrice : 500;
  return [{ days, price }];
}

export const planForDays = (plans, days) => plans.find((p) => p.days === days) ?? null;

/** Price per 30 days, rounded to a ruble. */
export const planPerMonth = (plan) =>
  Math.round((Number(plan.price) * 30) / Math.max(1, Number(plan.days)));

/** Discount in percent compared with paying the base tariff for the same days. */
export function planDiscount(plan, base) {
  if (!base || !base.days || !base.price) return 0;
  const full = (Number(base.price) * Number(plan.days)) / Number(base.days);
  if (!(full > 0) || plan.price >= full) return 0;
  return Math.round((1 - Number(plan.price) / full) * 100);
}
