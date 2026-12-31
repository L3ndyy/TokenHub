import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../db.js", () => ({ query: mocks.query }));

const { hitRateLimit, rateLimitResponse } = await import("../rate-limit.js");

beforeEach(() => {
  mocks.query.mockReset();
});

describe("hitRateLimit", () => {
  it("uses one atomic upsert and allows up to the limit", async () => {
    mocks.query.mockResolvedValue([{ count: 5, window_start: new Date() }]);
    const result = await hitRateLimit("bucket", 5, 60);
    expect(result.limited).toBe(false);
    expect(result.retryAfter).toBeGreaterThan(0);
    const [sql, params] = mocks.query.mock.calls[0];
    expect(sql).toContain("on conflict (key)");
    expect(sql).toContain("least(rate_limits.count + 1");
    expect(params).toEqual(["bucket", 60]);
  });

  it("flags the request after the limit", async () => {
    mocks.query.mockResolvedValue([{ count: 6, window_start: new Date() }]);
    const result = await hitRateLimit("bucket", 5, 60);
    expect(result.limited).toBe(true);
    expect(result.count).toBe(6);
  });

  it("returns a 429 JSON response with retry-after", async () => {
    const response = rateLimitResponse("wait", 42);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    await expect(response.json()).resolves.toEqual({
      ok: false,
      error: "rate_limited",
      message: "wait",
    });
  });
});
