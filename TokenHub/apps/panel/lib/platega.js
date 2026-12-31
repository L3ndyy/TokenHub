import { fetchWithTimeout } from "./http";

// Platega API client. Server-only: X-Secret must never reach the browser.
// Docs: https://docs.platega.io/ (base https://api.payplatform.cc).
const API = (process.env.PLATEGA_API_URL || "https://api.payplatform.cc").replace(/\/+$/, "");

export const PLATEGA_MAX_RUB = 10000;

// Platega paymentMethod ids: 2 = СБП, 13 = криптовалюта.
export const PAYMENT_METHODS = { sbp: 2, crypto: 13 };
export const METHOD_LABELS = { sbp: "СБП", crypto: "Криптовалюта" };

export function plategaConfigured() {
  return Boolean(process.env.PLATEGA_MERCHANT_ID && process.env.PLATEGA_SECRET);
}

function authHeaders(extra = {}) {
  return {
    "X-MerchantId": process.env.PLATEGA_MERCHANT_ID ?? "",
    "X-Secret": process.env.PLATEGA_SECRET ?? "",
    ...extra,
  };
}

/** Order total in rubles: integer рублей + копейки. */
export function rubTotal(amount, kopecks = 0) {
  return Math.round(Number(amount) * 100 + Number(kopecks || 0)) / 100;
}

export async function createPlategaPayment({ payment, method }) {
  if (!plategaConfigured()) {
    throw new Error("platega_not_configured");
  }

  const paymentMethod = PAYMENT_METHODS[method];
  if (!paymentMethod) {
    throw new Error("unknown_payment_method");
  }

  const total = rubTotal(payment.amount, payment.kopecks);
  if (!(total > 0) || total > PLATEGA_MAX_RUB) {
    throw new Error("amount_limit");
  }

  const panelUrl = (process.env.PANEL_PUBLIC_URL || "https://panel.postroenie.online").replace(/\/+$/, "");
  const body = {
    paymentDetails: { amount: total, currency: "RUB" },
    description: `Доступ к Token Hub на ${payment.days} дн.`,
    paymentMethod,
    return: `${panelUrl}/pay/success?order=${payment.id}`,
    failedUrl: `${panelUrl}/pay/fail?order=${payment.id}`,
    payload: `th:${payment.id}`,
  };

  const response = await fetchWithTimeout(`${API}/transaction/process`, {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  const redirect = String(json.redirect ?? json.url ?? "").trim();
  const id = String(
    json.transactionId ?? json.id ?? json.paymentId ?? json.transaction_id ?? "",
  ).trim();

  if (!response.ok || !redirect || !id) {
    const error = new Error(String(json.message ?? json.code ?? `platega_http_${response.status}`));
    error.traceId = json.traceId ?? "";
    error.details = json.data ?? null;
    throw error;
  }

  return { id, redirect };
}

export async function getPlategaTransaction(id) {
  if (!plategaConfigured()) {
    throw new Error("platega_not_configured");
  }
  if (!id) {
    throw new Error("missing_transaction_id");
  }

  const response = await fetchWithTimeout(`${API}/transaction/${encodeURIComponent(id)}`, {
    headers: authHeaders(),
    cache: "no-store",
  });
  const json = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(String(json.message ?? json.code ?? `platega_http_${response.status}`));
    error.traceId = json.traceId ?? "";
    throw error;
  }

  return json;
}
