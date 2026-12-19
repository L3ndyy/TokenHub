// Тарифы: "30:690,90:1800,365:5990" — дни:цена. Первый тариф считается базовым.
export function parsePlans(raw, fallbackPrice = 690, fallbackDays = 30) {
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
  const price = Number.isFinite(fallbackPrice) && fallbackPrice > 0 ? fallbackPrice : 690;
  return [{ days, price }];
}

export const planForDays = (plans, days) => plans.find((p) => p.days === days) ?? null;
