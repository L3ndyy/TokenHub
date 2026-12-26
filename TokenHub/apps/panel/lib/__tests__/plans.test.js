import { describe, expect, it } from "vitest";
import { parsePlans, planDiscount, planForDays, planPerMonth } from "../plans.js";

describe("parsePlans", () => {
  it("parses valid pairs and drops broken ones", () => {
    expect(parsePlans("30:500, 60:950,120:1800,abc,0:10,30:0,-5:100")).toEqual([
      { days: 30, price: 500 },
      { days: 60, price: 950 },
      { days: 120, price: 1800 },
    ]);
  });

  it("falls back to the base tariff when nothing is valid", () => {
    expect(parsePlans("", 700, 45)).toEqual([{ days: 45, price: 700 }]);
    expect(parsePlans("bad", -1, 0)).toEqual([{ days: 30, price: 500 }]);
  });
});

describe("plan helpers", () => {
  const plans = parsePlans("30:500,90:1200");

  it("finds a plan by days", () => {
    expect(planForDays(plans, 90)).toEqual({ days: 90, price: 1200 });
    expect(planForDays(plans, 15)).toBeNull();
  });

  it("computes monthly price", () => {
    expect(planPerMonth({ days: 30, price: 500 })).toBe(500);
    expect(planPerMonth({ days: 90, price: 1200 })).toBe(400);
  });

  it("computes discount compared with the base tariff", () => {
    const base = { days: 30, price: 500 };
    expect(planDiscount(base, base)).toBe(0);
    expect(planDiscount({ days: 90, price: 1200 }, base)).toBe(20);
    expect(planDiscount({ days: 30, price: 600 }, base)).toBe(0);
    expect(planDiscount({ days: 30, price: 500 }, null)).toBe(0);
  });
});
