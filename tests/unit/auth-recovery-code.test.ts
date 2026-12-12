// nexxo-fp: ad3da7bb
import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  base32Encode,
  constantTimeEqual,
  generateRecoveryCode,
  hashRecoveryCode,
  normalizeRecoveryCode,
} from "@/server/auth/recovery-code";

describe("base32Encode", () => {
  it("matches the RFC 4648 test vectors (without padding)", () => {
    const vectors: [string, string][] = [
      ["", ""],
      ["f", "MY"],
      ["fo", "MZXQ"],
      ["foo", "MZXW6"],
      ["foob", "MZXW6YQ"],
      ["fooba", "MZXW6YTB"],
      ["foobar", "MZXW6YTBOI"],
    ];
    for (const [input, expected] of vectors) expect(base32Encode(Buffer.from(input))).toBe(expected);
  });

  it("encodes n bytes into ceil(8n/5) alphabet characters", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
        const out = base32Encode(bytes);
        expect(out).toHaveLength(Math.ceil((bytes.length * 8) / 5));
        expect(out).toMatch(/^[A-Z2-7]*$/);
      }),
    );
  });
});

describe("generateRecoveryCode", () => {
  it("is 128 bits as 26 base32 characters in dash-separated groups of 4", () => {
    const code = generateRecoveryCode();
    expect(code).toMatch(/^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
    expect(normalizeRecoveryCode(code)).toHaveLength(26);
  });

  it("does not repeat", () => {
    const codes = new Set(Array.from({ length: 1000 }, generateRecoveryCode));
    expect(codes.size).toBe(1000);
  });
});

describe("normalizeRecoveryCode", () => {
  it("uppercases and drops dashes and whitespace", () => {
    expect(normalizeRecoveryCode("abcd-efgh ijkl\tmnop\n")).toBe("ABCDEFGHIJKLMNOP");
  });
});

describe("hashRecoveryCode", () => {
  it("is SHA-256 of the normalized code", () => {
    const code = generateRecoveryCode();
    const expected = createHash("sha256").update(code.replaceAll("-", "")).digest();
    expect(hashRecoveryCode(code).equals(expected)).toBe(true);
    expect(hashRecoveryCode(code.toLowerCase().replaceAll("-", " ")).equals(expected)).toBe(true);
  });

  it("differs for different codes", () => {
    expect(hashRecoveryCode(generateRecoveryCode()).equals(hashRecoveryCode(generateRecoveryCode()))).toBe(false);
  });
});

describe("constantTimeEqual", () => {
  it("compares bytes", () => {
    const a = hashRecoveryCode("AAAA");
    expect(constantTimeEqual(a, Buffer.from(a))).toBe(true);
    const b = Buffer.from(a);
    b[31] ^= 1;
    expect(constantTimeEqual(a, b)).toBe(false);
  });

  it("treats different lengths as unequal instead of throwing", () => {
    expect(constantTimeEqual(Buffer.alloc(32), Buffer.alloc(31))).toBe(false);
    expect(constantTimeEqual(Buffer.alloc(0), Buffer.alloc(0))).toBe(true);
  });

  it("agrees with plain equality", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 8 }), fc.uint8Array({ maxLength: 8 }), (a, b) => {
        expect(constantTimeEqual(a, b)).toBe(Buffer.from(a).equals(Buffer.from(b)));
      }),
    );
  });
});
