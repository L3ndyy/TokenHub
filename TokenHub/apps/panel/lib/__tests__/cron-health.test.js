import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  notifyOnce: vi.fn(),
}));

vi.mock("../db.js", () => ({ query: mocks.query }));
vi.mock("../notify.js", () => ({ notifyOnce: mocks.notifyOnce }));
vi.mock("../cron.js", () => ({ cronRoute: (_name, handler) => handler }));
vi.mock("../messages.js", () => ({ esc: (value) => String(value) }));

const { GET } = await import("../../app/api/cron/health/route.js");

beforeEach(() => {
  mocks.notifyOnce.mockReset().mockResolvedValue(true);
  mocks.query.mockReset().mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes("as total")) return [{ total: 0, n: 0 }];
    if (text.includes("count(*)::int as n")) return [{ n: 0 }];
    return [];
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("cron health digest", () => {
  it("does not send the digest on a non-Monday", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-02T07:00:00.000Z")); // Saturday
    const response = await GET(new Request("https://panel.local/api/cron/health"));
    const body = await response.json();
    expect(body).toEqual({ ok: true, sent: false, reason: "not_digest_day" });
    expect(mocks.notifyOnce).not.toHaveBeenCalled();
  });

  it("sends the digest once on Monday via notifyOnce", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-04T07:00:00.000Z")); // Monday
    const response = await GET(new Request("https://panel.local/api/cron/health"));
    const body = await response.json();
    expect(body).toEqual({ ok: true, sent: true });
    expect(mocks.notifyOnce).toHaveBeenCalledTimes(1);
    const [key, text, query] = mocks.notifyOnce.mock.calls[0];
    expect(key).toBe("weekly-digest");
    expect(text).toContain("Token Hub — сводка");
    expect(query).toBe(mocks.query);
  });
});
