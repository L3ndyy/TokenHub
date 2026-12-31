import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.CRON_SECRET = "test-secret";
process.env.TELEGRAM_BOT_TOKEN = "test-token";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("../db.js", () => ({ query: mocks.query }));
vi.mock("../plans.js", () => ({
  parsePlans: () => [{ days: 30, price: 500 }],
}));
vi.mock("../messages.js", () => ({ esc: (value) => String(value) }));
vi.mock("../cron.js", () => ({
  cronRoute: (_name, handler) => handler,
}));
vi.mock("../http.js", () => ({ fetchWithTimeout: vi.fn() }));

const { GET } = await import("../../app/api/cron/reminders/route.js");

beforeEach(() => {
  mocks.query.mockReset().mockResolvedValue([]);
});

describe("cron reminders", () => {
  it("aggregates usage per access key before upserting usage_daily", async () => {
    const response = await GET(new Request("https://panel.local/api/cron/reminders"));
    expect(response.status).toBe(200);
    const sql = String(mocks.query.mock.calls[0][0]);
    expect(sql).toContain("sum(requests_total)");
    expect(sql).toContain("sum(failures_total)");
    expect(sql).toContain("group by access_key_id");
  });
});
