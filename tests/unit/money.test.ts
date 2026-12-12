// nexxo-fp: b99e0fa0
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatMinor, MAX_AMOUNT_MINOR, parseAmount, parseMinor, toMinorString } from "@/shared/money";

describe("parseAmount", () => {
  it.each([
    ["1", 100n],
    ["0.01", 1n],
    ["12.3", 1230n],
    ["12.34", 1234n],
    [" 7.50 ", 750n],
    ["1000000", 100_000_000n],
    ["0.1", 10n], // the classic float trap: 0.1 is exact here
  ])("parses %j to %s cents", (input, minor) => {
    expect(parseAmount(input)).toEqual({ ok: true, minor });
  });

  it.each([
    "",
    "0",
    "0.00",
    "-1",
    "+1",
    "1.234",
    "1e3",
    "1,000",
    ".5",
    "01",
    "abc",
    "NaN",
    "Infinity",
    "1000000.01",
    "9999999999",
  ])("rejects %j", (input) => {
    expect(parseAmount(input).ok).toBe(false);
  });

  it("round-trips every valid cent amount through formatting", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: MAX_AMOUNT_MINOR }), (minor) => {
        const text = `${minor / 100n}.${(minor % 100n).toString().padStart(2, "0")}`;
        expect(parseAmount(text)).toEqual({ ok: true, minor });
      }),
    );
  });
});

describe("formatMinor", () => {
  it.each([
    [0n, "$0.00"],
    [5n, "$0.05"],
    [123456n, "$1,234.56"],
    [-5n, "-$0.05"],
    [100_000_000n, "$1,000,000.00"],
  ])("formats %s as %s", (minor, text) => {
    expect(formatMinor(minor)).toBe(text);
  });
});

describe("minor string wire format", () => {
  it("round-trips bigint amounts beyond Number.MAX_SAFE_INTEGER", () => {
    const big = 9_007_199_254_740_993n;
    expect(parseMinor(toMinorString(big))).toBe(big);
  });

  it.each(["1.5", "1e3", "", " 1", "0x10"])("rejects %j", (value) => {
    expect(() => parseMinor(value)).toThrow();
  });
});
