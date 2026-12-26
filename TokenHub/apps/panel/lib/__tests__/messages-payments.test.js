import { describe, expect, it, vi } from "vitest";
import { esc, money } from "../messages.js";
import { pendingMigrations } from "../migrate.js";

vi.mock("../db.js", () => ({
  query: vi.fn(),
  transaction: vi.fn(),
  hashAccessKey: (key) => key,
  newAccessKey: () => "thub_test",
}));
vi.mock("../secrets.js", () => ({ encryptSecret: (value) => value }));
vi.mock("../notify.js", () => ({
  notify: vi.fn(),
  sendTelegram: vi.fn(),
  editTelegramMessage: vi.fn(),
}));

const { MAX_PAYMENT_RUB, orderTotalText, paymentTotal } = await import("../payments.js");

describe("message helpers", () => {
  it("escapes HTML for Telegram", () => {
    expect(esc("<b>a & b</b>")).toBe("&lt;b&gt;a &amp; b&lt;/b&gt;");
    expect(esc(null)).toBe("");
  });

  it("formats rubles with kopecks", () => {
    expect(money({ amount: 500 })).toBe("500 ₽");
    expect(money({ amount: 500, kopecks: 50 })).toBe("500,50 ₽");
    expect(money(null)).toBe("0 ₽");
  });
});

describe("payment totals", () => {
  it("keeps the single payment limit at 10 000 ₽", () => {
    expect(MAX_PAYMENT_RUB).toBe(10000);
  });

  it("computes totals from rubles and kopecks", () => {
    expect(paymentTotal({ amount: 500, kopecks: 0 })).toBe(500);
    expect(paymentTotal({ amount: 500, kopecks: 50 })).toBe(500.5);
    expect(paymentTotal({ amount: 1000, kopecks: 1 })).toBe(1000.01);
  });

  it("formats the order total for receipts", () => {
    expect(orderTotalText({ amount: 500 })).toBe("500 ₽");
    expect(orderTotalText({ amount: 500, kopecks: 5 })).toBe("500,05 ₽");
  });
});

describe("pendingMigrations", () => {
  it("returns unapplied SQL files sorted by name", () => {
    const files = ["2026-12-b.sql", "2026-12-a.sql", "notes.txt", "2026-12-c.sql"];
    expect(pendingMigrations(files, ["2026-12-b.sql"])).toEqual([
      "2026-12-a.sql",
      "2026-12-c.sql",
    ]);
    expect(pendingMigrations(files, files)).toEqual([]);
  });
});
