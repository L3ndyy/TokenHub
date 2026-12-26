import { afterEach, describe, expect, it, vi } from "vitest";

let cookieValue = "";
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (cookieValue ? { value: cookieValue } : undefined) }),
}));

const { cookieName, createSession, isAdmin, passwordMatches, sessionCookie } = await import(
  "../auth.js"
);

afterEach(() => {
  vi.unstubAllEnvs();
  cookieValue = "";
});

describe("admin auth", () => {
  it("checks the password in constant time without a secret", () => {
    vi.stubEnv("ADMIN_PASSWORD", "");
    expect(passwordMatches("anything")).toBe(false);

    vi.stubEnv("ADMIN_PASSWORD", "s3cret");
    expect(passwordMatches("s3cret")).toBe(true);
    expect(passwordMatches("wrong")).toBe(false);
    expect(passwordMatches("s3cre")).toBe(false);
  });

  it("signs and verifies a session cookie", async () => {
    vi.stubEnv("SESSION_SECRET", "test-session-secret");
    const value = createSession();
    expect(value.split(".")).toHaveLength(3);
    expect(value.startsWith("admin.")).toBe(true);

    cookieValue = value;
    await expect(isAdmin()).resolves.toBe(true);

    const cookie = sessionCookie();
    expect(cookie.name).toBe(cookieName);
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.secure).toBe(true);
    expect(cookie.sameSite).toBe("lax");
    expect(cookie.value.startsWith("admin.")).toBe(true);
  });

  it("rejects missing, expired, tampered and misconfigured sessions", async () => {
    vi.stubEnv("SESSION_SECRET", "test-session-secret");
    cookieValue = "";
    await expect(isAdmin()).resolves.toBe(false);

    cookieValue = "admin.1.signature";
    await expect(isAdmin()).resolves.toBe(false);

    const expired = createSession();
    const [, , signature] = expired.split(".");
    cookieValue = `admin.1.${signature}`;
    await expect(isAdmin()).resolves.toBe(false);

    cookieValue = createSession();
    cookieValue = `${cookieValue.slice(0, -1)}x`;
    await expect(isAdmin()).resolves.toBe(false);

    cookieValue = createSession();
    vi.stubEnv("SESSION_SECRET", "");
    await expect(isAdmin()).resolves.toBe(false);
    expect(() => createSession()).toThrow("SESSION_SECRET is required");
  });
});
