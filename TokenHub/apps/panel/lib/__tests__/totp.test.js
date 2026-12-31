import { afterEach, describe, expect, it, vi } from "vitest";
import { totpCode, verifyTotp, verifyTotpStep } from "../totp.js";

// RFC 6238 test secret: ASCII "12345678901234567890" in base32.
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

afterEach(() => {
  vi.useRealTimers();
});

describe("TOTP", () => {
  it("matches the RFC 6238 SHA-1 vector at T=59s", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(59_000));
    expect(totpCode(SECRET)).toBe("287082");
    expect(verifyTotp(SECRET, "287082")).toBe(true);
  });

  it("accepts one step of clock drift and spaces in the code", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(59_000));
    expect(verifyTotp(SECRET, totpCode(SECRET, -1))).toBe(true);
    expect(verifyTotp(SECRET, totpCode(SECRET, 1))).toBe(true);
    expect(verifyTotp(SECRET, "287 082")).toBe(true);
    expect(verifyTotp(SECRET, totpCode(SECRET, 2))).toBe(false);
  });

  it("rejects malformed codes and wrong secrets", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(59_000));
    expect(verifyTotp(SECRET, "12345")).toBe(false);
    expect(verifyTotp(SECRET, "abcdef")).toBe(false);
    expect(verifyTotp(SECRET, null)).toBe(false);
    expect(verifyTotp("JBSWY3DPEHPK3PXP", "287082")).toBe(false);
  });

  it("returns the matched time step for replay protection", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(59_000));
    const step = Math.floor(59 / 30);
    expect(verifyTotpStep(SECRET, "287082")).toBe(step);
    expect(verifyTotpStep(SECRET, totpCode(SECRET, 1))).toBe(step + 1);
    expect(verifyTotpStep(SECRET, "000000")).toBeNull();
  });
});
