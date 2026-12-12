// nexxo-fp: 0fa4300b
import { describe, expect, it } from "vitest";
import { LedgerError, validateEntries } from "@/server/ledger/post";
import { canonicalJson, isValidIdempotencyKey, transferRequestHash } from "@/server/ledger/idempotency";
import { decodeCursor, encodeCursor, parseLimit } from "@/server/ledger/history";
import { HttpError } from "@/server/http/respond";

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C = "00000000-0000-0000-0000-00000000000c";

describe("validateEntries", () => {
  it("accepts balanced entries", () => {
    expect(() =>
      validateEntries([
        { accountId: A, amount: -500n },
        { accountId: B, amount: 500n },
      ]),
    ).not.toThrow();
    expect(() =>
      validateEntries([
        { accountId: A, amount: -500n },
        { accountId: B, amount: 200n },
        { accountId: C, amount: 300n },
      ]),
    ).not.toThrow();
  });

  it.each([
    ["no entries", []],
    ["one entry", [{ accountId: A, amount: 0n }]],
    [
      "a zero amount",
      [
        { accountId: A, amount: 0n },
        { accountId: B, amount: 0n },
      ],
    ],
    [
      "an unbalanced sum",
      [
        { accountId: A, amount: -500n },
        { accountId: B, amount: 499n },
      ],
    ],
    [
      "the same account twice",
      [
        { accountId: A, amount: -500n },
        { accountId: A, amount: 500n },
      ],
    ],
  ])("rejects %s", (_name, entries) => {
    expect(() => validateEntries(entries)).toThrow(LedgerError);
  });

  it("rejects number amounts that slipped past the types", () => {
    const entries = [
      { accountId: A, amount: -5 as unknown as bigint },
      { accountId: B, amount: 5 as unknown as bigint },
    ];
    expect(() => validateEntries(entries)).toThrow(/bigint/);
  });
});

describe("idempotency keys", () => {
  it.each(["a", "550e8400-e29b-41d4-a716-446655440000", "~!x".repeat(85)])("accepts %s", (key) => {
    expect(isValidIdempotencyKey(key)).toBe(true);
  });

  it.each([null, "", " ", "has space", "tab\t", "é", "x".repeat(256)])("rejects %j", (key) => {
    expect(isValidIdempotencyKey(key)).toBe(false);
  });
});

describe("request hash", () => {
  it("sorts keys in canonical JSON", () => {
    expect(canonicalJson({ to: "bob", amount_minor: "5", memo: null })).toBe(
      '{"amount_minor":"5","memo":null,"to":"bob"}',
    );
  });

  it("is equal for equal requests and differs otherwise", () => {
    const base = { to: "bob", amountMinor: 500n, memo: null };
    expect(transferRequestHash(base)).toBe(transferRequestHash({ ...base }));
    expect(transferRequestHash(base)).toMatch(/^[0-9a-f]{64}$/);
    expect(transferRequestHash(base)).not.toBe(transferRequestHash({ ...base, amountMinor: 501n }));
    expect(transferRequestHash(base)).not.toBe(transferRequestHash({ ...base, to: "alice" }));
    expect(transferRequestHash(base)).not.toBe(transferRequestHash({ ...base, memo: "" }));
  });
});

describe("history cursor and limit", () => {
  it("round trips entry ids, including the largest bigint id", () => {
    for (const id of [1n, 42n, 9_223_372_036_854_775_807n]) expect(decodeCursor(encodeCursor(id))).toBe(id);
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor("")).toBeNull();
  });

  it.each([
    "!!",
    "abc",
    Buffer.from("0").toString("base64url"),
    Buffer.from("-1").toString("base64url"),
    "x".repeat(40),
  ])("rejects cursor %j", (cursor) => {
    expect(() => decodeCursor(cursor)).toThrow(HttpError);
  });

  it("parses limit 1 to 50 with default 20", () => {
    expect(parseLimit(null)).toBe(20);
    expect(parseLimit("1")).toBe(1);
    expect(parseLimit("50")).toBe(50);
    for (const bad of ["0", "51", "-1", "1.5", "abc", "1e1", "100"]) expect(() => parseLimit(bad)).toThrow(HttpError);
  });
});
