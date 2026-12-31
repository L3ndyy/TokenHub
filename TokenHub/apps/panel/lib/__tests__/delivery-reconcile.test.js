import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  transaction: vi.fn(),
  notify: vi.fn(),
  notifyOnce: vi.fn(),
  sendTelegram: vi.fn(),
  editTelegramMessage: vi.fn(),
  plategaConfigured: vi.fn(),
  getPlategaTransaction: vi.fn(),
}));

vi.mock("../db.js", () => ({
  query: mocks.query,
  transaction: mocks.transaction,
  hashAccessKey: (key) => key,
  newAccessKey: () => "thub_test",
}));
vi.mock("../secrets.js", () => ({
  encryptSecret: (value) => value,
  decryptSecret: (value) => `dec:${value}`,
}));
vi.mock("../notify.js", () => ({
  notify: mocks.notify,
  notifyOnce: mocks.notifyOnce,
  sendTelegram: mocks.sendTelegram,
  editTelegramMessage: mocks.editTelegramMessage,
}));
vi.mock("../platega.js", () => ({
  plategaConfigured: mocks.plategaConfigured,
  getPlategaTransaction: mocks.getPlategaTransaction,
}));

const { retryUndeliveredPayments, reconcilePendingPlatega } = await import("../payments.js");

beforeEach(() => {
  mocks.query.mockReset();
  mocks.transaction.mockReset();
  mocks.notify.mockReset().mockResolvedValue(true);
  mocks.notifyOnce.mockReset().mockResolvedValue(true);
  mocks.sendTelegram.mockReset().mockResolvedValue(true);
  mocks.editTelegramMessage.mockReset().mockResolvedValue(false);
  mocks.plategaConfigured.mockReset().mockReturnValue(true);
  mocks.getPlategaTransaction.mockReset();
});

describe("retryUndeliveredPayments", () => {
  it("resends the key and marks the payment delivered", async () => {
    const payment = {
      id: "p1",
      label: "Order",
      amount: 500,
      kopecks: 0,
      days: 30,
      telegram_id: 42,
      status: "paid",
      access_key_id: "a1",
      delivered_at: null,
      delivery_attempts: 1,
    };
    mocks.query
      .mockResolvedValueOnce([payment])
      .mockResolvedValueOnce([
        { id: "a1", label: "Order", telegram_id: 42, key_cipher: "thub_secret", valid_until: null },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await retryUndeliveredPayments();

    expect(result).toEqual({ checked: 1, delivered: 1, failed: 0, stuck: 0 });
    expect(mocks.sendTelegram).toHaveBeenCalledWith(
      42,
      expect.stringContaining("thub_secret"),
      expect.any(Array),
    );
    const update = mocks.query.mock.calls.find(([sql]) => String(sql).includes("delivered_at = now()"));
    expect(update?.[1]).toEqual(["p1"]);
    expect(mocks.notifyOnce).not.toHaveBeenCalled();
  });

  it("alerts the admin once an order has failed three attempts", async () => {
    const payment = {
      id: "p2",
      label: "Order",
      amount: 500,
      kopecks: 0,
      days: 30,
      telegram_id: 42,
      status: "paid",
      access_key_id: "missing",
      delivered_at: null,
      delivery_attempts: 2,
    };
    mocks.query
      .mockResolvedValueOnce([payment])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: "p2", label: "Order", amount: 500, kopecks: 0, delivery_attempts: 3 },
      ]);

    const result = await retryUndeliveredPayments();

    expect(result.delivered).toBe(0);
    expect(result.stuck).toBe(1);
    expect(mocks.notifyOnce).toHaveBeenCalledWith(
      "undelivered:p2",
      expect.stringContaining("Заказ #p2"),
      mocks.query,
    );
  });
});

describe("reconcilePendingPlatega", () => {
  it("does nothing when Platega is not configured", async () => {
    mocks.plategaConfigured.mockReturnValue(false);
    const result = await reconcilePendingPlatega();
    expect(result).toEqual({ configured: false, checked: 0, paid: 0, failed: 0 });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("reports an amount mismatch instead of crediting the order", async () => {
    const payment = {
      id: "p3",
      label: "Order",
      amount: 500,
      kopecks: 0,
      days: 30,
      status: "pending",
      platega_id: "tx1",
    };
    mocks.query
      .mockResolvedValueOnce([payment])
      .mockResolvedValueOnce([]);
    mocks.getPlategaTransaction.mockResolvedValue({
      status: "CONFIRMED",
      currency: "RUB",
      amount: 100,
    });

    const result = await reconcilePendingPlatega();

    expect(mocks.getPlategaTransaction).toHaveBeenCalledWith("tx1");
    expect(result).toEqual({ configured: true, checked: 1, paid: 0, failed: 0 });
    expect(mocks.notifyOnce).toHaveBeenCalledWith(
      "reconcile-mismatch:p3",
      expect.stringContaining("сумма не совпадает"),
      mocks.query,
    );
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("counts a failed status lookup without throwing", async () => {
    mocks.query.mockResolvedValueOnce([{ id: "p4", label: "Order", platega_id: "tx2" }]);
    mocks.getPlategaTransaction.mockRejectedValue(new Error("timeout"));

    const result = await reconcilePendingPlatega();

    expect(result).toEqual({ configured: true, checked: 0, paid: 0, failed: 1 });
  });
});
