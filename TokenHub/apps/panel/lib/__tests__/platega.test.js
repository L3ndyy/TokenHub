import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PAYMENT_METHODS,
  PLATEGA_MAX_RUB,
  createPlategaPayment,
  getPlategaTransaction,
  plategaConfigured,
  rubTotal,
} from "../platega.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("rubTotal", () => {
  it("adds kopecks and rounds to kopecks", () => {
    expect(rubTotal(500)).toBe(500);
    expect(rubTotal(500, 50)).toBe(500.5);
    expect(rubTotal(1, 1)).toBe(1.01);
    expect(rubTotal(0, 0)).toBe(0);
  });
});

describe("platega configuration and limits", () => {
  it("detects missing credentials", () => {
    vi.stubEnv("PLATEGA_MERCHANT_ID", "");
    vi.stubEnv("PLATEGA_SECRET", "");
    expect(plategaConfigured()).toBe(false);
  });

  it("rejects unknown method and totals above the limit", async () => {
    vi.stubEnv("PLATEGA_MERCHANT_ID", "merchant");
    vi.stubEnv("PLATEGA_SECRET", "secret");
    expect(plategaConfigured()).toBe(true);

    await expect(
      createPlategaPayment({ payment: { id: "p1", amount: 500, days: 30 }, method: "card" }),
    ).rejects.toThrow("unknown_payment_method");

    await expect(
      createPlategaPayment({
        payment: { id: "p1", amount: PLATEGA_MAX_RUB + 1, days: 30 },
        method: "sbp",
      }),
    ).rejects.toThrow("amount_limit");

    await expect(
      createPlategaPayment({ payment: { id: "p1", amount: 0, days: 30 }, method: "sbp" }),
    ).rejects.toThrow("amount_limit");
  });

  it("creates a payment and returns id + redirect", async () => {
    vi.stubEnv("PLATEGA_MERCHANT_ID", "merchant");
    vi.stubEnv("PLATEGA_SECRET", "secret");
    vi.stubEnv("PANEL_PUBLIC_URL", "https://panel.example/");

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ transactionId: "trx_1", redirect: "https://pay.example/trx_1" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await createPlategaPayment({
      payment: { id: "pay_1", amount: 500, kopecks: 50, days: 30 },
      method: "sbp",
    });
    expect(result).toEqual({ id: "trx_1", redirect: "https://pay.example/trx_1" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.payplatform.cc/transaction/process");
    expect(init.method).toBe("POST");
    expect(init.headers["X-Secret"]).toBe("secret");
    const body = JSON.parse(init.body);
    expect(body.paymentDetails).toEqual({ amount: 500.5, currency: "RUB" });
    expect(body.paymentMethod).toBe(PAYMENT_METHODS.sbp);
    expect(body.return).toBe("https://panel.example/pay/success?order=pay_1");
    expect(body.failedUrl).toBe("https://panel.example/pay/fail?order=pay_1");
    expect(body.payload).toBe("th:pay_1");
  });

  it("throws a descriptive error when Platega rejects the payment", async () => {
    vi.stubEnv("PLATEGA_MERCHANT_ID", "merchant");
    vi.stubEnv("PLATEGA_SECRET", "secret");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 400,
        json: async () => ({ message: "bad request", traceId: "t-1", data: { field: "amount" } }),
      })),
    );

    await expect(
      createPlategaPayment({ payment: { id: "p1", amount: 100, days: 30 }, method: "crypto" }),
    ).rejects.toMatchObject({ message: "bad request", traceId: "t-1", details: { field: "amount" } });
  });

  it("fetches an existing transaction and validates the id", async () => {
    vi.stubEnv("PLATEGA_MERCHANT_ID", "merchant");
    vi.stubEnv("PLATEGA_SECRET", "secret");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ status: "CONFIRMED" }) })),
    );

    await expect(getPlategaTransaction("")).rejects.toThrow("missing_transaction_id");
    await expect(getPlategaTransaction("trx_1")).resolves.toEqual({ status: "CONFIRMED" });
  });
});
