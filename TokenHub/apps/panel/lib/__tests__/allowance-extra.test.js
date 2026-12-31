import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  decryptSecret: vi.fn((value) => `key:${value}`),
  fetchWithTimeout: vi.fn(),
}));

vi.mock("../db.js", () => ({ query: mocks.query }));
vi.mock("../secrets.js", () => ({ decryptSecret: mocks.decryptSecret }));
vi.mock("../http.js", () => ({ fetchWithTimeout: mocks.fetchWithTimeout }));
vi.mock("../payments.js", () => ({
  EXTRA_KEY_DAYS: 30,
  EXTRA_KEY_FIRST_RUB: 200,
  EXTRA_KEY_RENEW_RUB: 100,
}));

const { getWeeklyAllowance, WEEKLY_LIMIT_PER_KEY } = await import("../allowance.js");
const { extraKeyState, extraKeyOrder } = await import("../extra-key.js");

beforeEach(() => {
  mocks.query.mockReset();
  mocks.decryptSecret.mockClear();
  mocks.fetchWithTimeout.mockReset();
});

describe("getWeeklyAllowance", () => {
  it("returns unavailable when the account has no active upstream key", async () => {
    mocks.query.mockResolvedValue([]);
    const value = await getWeeklyAllowance("no-keys");
    expect(value).toEqual({ available: false, keyCount: 0 });
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("estimates the remainder of one 75M key from used_pct", async () => {
    mocks.query.mockResolvedValue([{ provider: "tokenharbor", key_cipher: "c1" }]);
    mocks.fetchWithTimeout.mockResolvedValue({
      ok: true,
      json: async () => ({
        used_pct: 25,
        exhausted: false,
        reset_at: "2027-01-05T10:00:00.000Z",
      }),
    });

    const value = await getWeeklyAllowance("one-key");

    expect(value).toEqual({
      available: true,
      keyCount: 1,
      limitTokens: 75_000_000,
      remainingTokens: 56_250_000,
      usedPct: 25,
      resetAt: "2027-01-05T10:00:00.000Z",
      exhausted: false,
    });
    expect(WEEKLY_LIMIT_PER_KEY).toBe(75_000_000);
  });

  it("sums extra keys and marks the pool exhausted", async () => {
    mocks.query.mockResolvedValue([
      { provider: "tokenharbor", key_cipher: "c1" },
      { provider: "tokenharbor", key_cipher: "c2" },
    ]);
    mocks.fetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          used_pct: 100,
          exhausted: true,
          reset_at: "2027-01-08T10:00:00.000Z",
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          used_pct: 50,
          exhausted: false,
          reset_at: "2027-01-05T10:00:00.000Z",
        }),
      });

    const value = await getWeeklyAllowance("two-keys");

    expect(value.keyCount).toBe(2);
    expect(value.limitTokens).toBe(150_000_000);
    expect(value.remainingTokens).toBe(37_500_000);
    expect(value.usedPct).toBe(75);
    expect(value.exhausted).toBe(true);
    expect(value.resetAt).toBe("2027-01-05T10:00:00.000Z");
  });

  it("keeps the last known value when upstream fails after the cache expires", async () => {
    vi.useFakeTimers();
    try {
      mocks.query.mockResolvedValue([{ provider: "tokenharbor", key_cipher: "c3" }]);
      mocks.fetchWithTimeout
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ used_pct: 10, exhausted: false, reset_at: null }),
        })
        .mockRejectedValueOnce(new Error("timeout"));

      const first = await getWeeklyAllowance("flaky-key");
      expect(first.available).toBe(true);

      vi.advanceTimersByTime(61_000);
      const second = await getWeeklyAllowance("flaky-key");
      expect(second).toEqual(first);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("extraKeyState", () => {
  it("offers renewal at 100 ₽ when an extra key already exists", async () => {
    mocks.query.mockResolvedValueOnce([{ id: "a1", expires_at: "2027-02-01T00:00:00.000Z" }]);
    const state = await extraKeyState("acc-1");
    expect(state).toEqual({
      available: true,
      renewal: true,
      price: 100,
      days: 30,
      expiresAt: "2027-02-01T00:00:00.000Z",
    });
  });

  it("offers the first extra key at 200 ₽ when a free pool key exists", async () => {
    mocks.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ok: true }]);
    const state = await extraKeyState("acc-2");
    expect(state).toEqual({
      available: true,
      renewal: false,
      price: 200,
      days: 30,
      expiresAt: null,
    });
  });

  it("blocks the first purchase when no free pool key is left", async () => {
    mocks.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ok: false }]);
    const state = await extraKeyState("acc-3");
    expect(state.available).toBe(false);
    expect(state.price).toBe(200);
  });

  it("builds an extra-key order bound to the account", () => {
    const order = extraKeyOrder({ label: "Order" }, "acc-9", 200, 30);
    expect(order).toEqual({
      label: "Доп. ключ · Order",
      amount: 200,
      kopecks: 0,
      days: 30,
      renew_access_key_id: "acc-9",
      extra_key: true,
    });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
