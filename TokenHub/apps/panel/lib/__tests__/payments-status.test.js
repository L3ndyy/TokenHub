import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  transaction: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("../db.js", () => ({
  query: mocks.query,
  transaction: mocks.transaction,
  hashAccessKey: (key) => key,
  newAccessKey: () => "thub_test",
}));
vi.mock("../secrets.js", () => ({
  encryptSecret: (value) => value,
  decryptSecret: (value) => value,
}));
vi.mock("../notify.js", () => ({
  notify: mocks.notify,
  notifyOnce: vi.fn(),
  sendTelegram: vi.fn(),
  editTelegramMessage: vi.fn(),
}));

const { processPlategaStatus } = await import("../payments.js");

const pending = {
  id: "p1",
  label: "Order",
  amount: 500,
  kopecks: 0,
  days: 30,
  status: "pending",
};

beforeEach(() => {
  mocks.query.mockReset();
  mocks.transaction.mockReset();
  mocks.notify.mockReset();
});

describe("processPlategaStatus CONFIRMED fail-closed", () => {
  const badPayloads = [
    { status: "CONFIRMED", amount: 500 },
    { status: "CONFIRMED", currency: "USD", amount: 500 },
    { status: "CONFIRMED", currency: "RUB" },
    { status: "CONFIRMED", currency: "RUB", amount: "abc" },
    { status: "CONFIRMED", currency: "RUB", amount: 500.01 },
    { status: "CONFIRMED", currency: "RUB", amount: 499.99 },
  ];

  for (const payload of badPayloads) {
    it(`rejects ${JSON.stringify(payload)}`, async () => {
      mocks.query.mockResolvedValue([]);
      const result = await processPlategaStatus(pending, payload);
      expect(result.outcome).toBe("amount_mismatch");
      expect(mocks.transaction).not.toHaveBeenCalled();
    });
  }

  it("accepts RUB within half a kopeck and credits once", async () => {
    mocks.query.mockResolvedValue([]);
    const renewal = { ...pending, renew_access_key_id: "a1" };
    const q = vi
      .fn()
      .mockResolvedValueOnce([renewal])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { label: "Order", valid_until: new Date("2027-01-30T00:00:00Z"), telegram_id: 123 },
      ]);
    mocks.transaction.mockImplementation(async (fn) => fn(q));

    const result = await processPlategaStatus(renewal, {
      status: "CONFIRMED",
      currency: "rub",
      amount: 500.004,
    });
    expect(result.outcome).toBe("paid");
    expect(result.key).toBeNull();
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });
});

describe("processPlategaStatus chargebacks", () => {
  it("revokes the linked account once and notifies the admin", async () => {
    mocks.query.mockImplementation(async (sql) => {
      if (sql.includes("update payments set status = $2")) {
        return [{ id: "p1" }];
      }
      if (sql.includes("update access_keys")) {
        return [{ id: "a1", label: "Client", telegram_id: 123 }];
      }
      return [];
    });

    const paid = { ...pending, status: "paid", renew_access_key_id: "a1" };
    const result = await processPlategaStatus(paid, { status: "CHARGEBACKED" });

    expect(result.outcome).toBe("chargeback");
    expect(result.revoked.id).toBe("a1");
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify.mock.calls[0][0]).toContain("Доступ отозван");
    expect(
      mocks.query.mock.calls.some(
        ([sql, params]) =>
          sql.includes("update access_keys") &&
          sql.includes("enabled = false") &&
          params[0] === "a1",
      ),
    ).toBe(true);
  });

  it("is idempotent on repeated callbacks", async () => {
    mocks.query.mockImplementation(async (sql) => {
      if (sql.includes("update payments set status = $2")) {
        return [];
      }
      return [];
    });

    const paid = { ...pending, status: "paid", renew_access_key_id: "a1" };
    const result = await processPlategaStatus(paid, { status: "CHARGEBACKED" });

    expect(result.outcome).toBe("already_handled");
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("update access_keys"))).toBe(false);
  });

  it("still notifies the admin when no account is linked", async () => {
    mocks.query.mockImplementation(async (sql) => {
      if (sql.includes("update payments set status = $2")) {
        return [{ id: "p1" }];
      }
      return [];
    });

    const result = await processPlategaStatus(
      { ...pending, status: "paid" },
      { status: "CHARGEBACKED" },
    );

    expect(result.outcome).toBe("chargeback");
    expect(result.revoked).toBeNull();
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify.mock.calls[0][0]).toContain("Связанный аккаунт не найден");
  });

  it("handles partial refunds as a refund with revocation", async () => {
    mocks.query.mockImplementation(async (sql) => {
      if (sql.includes("update payments set status = $2")) {
        return [{ id: "p1" }];
      }
      if (sql.includes("update access_keys")) {
        return [{ id: "a2", label: "Client", telegram_id: 123 }];
      }
      return [];
    });

    const paid = { ...pending, status: "paid", access_key_id: "a2" };
    const result = await processPlategaStatus(paid, { status: "PARTIALLY_REFUNDED" });

    expect(result.outcome).toBe("refund");
    expect(result.revoked.id).toBe("a2");
    expect(mocks.notify.mock.calls[0][0]).toContain("частичный возврат");
  });
});
