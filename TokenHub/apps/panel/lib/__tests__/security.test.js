import { describe, expect, it } from "vitest";
import { csvCell } from "../csv.js";
import { sameSecret } from "../secrets.js";

describe("csvCell", () => {
  it("neutralises spreadsheet formulas", () => {
    expect(csvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("\tvalue")).toBe("'\tvalue");
    expect(csvCell("\rvalue")).toBe("'\\rvalue");
  });

  it("escapes quotes, separators and newlines", () => {
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell("a\rb")).toBe("a\\rb");
  });
});

describe("sameSecret", () => {
  it("matches only equal non-empty secrets", () => {
    expect(sameSecret("s3cret", "s3cret")).toBe(true);
    expect(sameSecret("s3cret", "s3cre")).toBe(false);
    expect(sameSecret("s3cret", "other")).toBe(false);
    expect(sameSecret("", "")).toBe(false);
    expect(sameSecret(null, undefined)).toBe(false);
  });
});
