// nexxo-fp: 851a8f6d
// Recovery codes: 128 random bits, shown once as dash-grouped base32
// (RFC 4648 alphabet, no padding). Only SHA-256(normalized code) is stored. A
// fast hash is enough because the code has 128 bits of entropy.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/server/db/client";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32 without padding. */
export function base32Encode(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/** A fresh code, e.g. "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ" (26 base32 chars = 128 bits). */
export function generateRecoveryCode(): string {
  const raw = base32Encode(randomBytes(16));
  return raw.match(/.{1,4}/g)!.join("-");
}

/** Uppercase, and drop dashes and whitespace, so "abcd efgh-..." matches. */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[-\s]/g, "");
}

export function hashRecoveryCode(code: string): Buffer {
  return createHash("sha256").update(normalizeRecoveryCode(code)).digest();
}

/** Constant-time equality for two digests. Different lengths are simply unequal. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Creates or replaces the user's recovery code. Returns the raw code: show it once, never store it. */
export async function issueRecoveryCode(q: Db | Tx, userId: string): Promise<string> {
  const code = generateRecoveryCode();
  const codeHash = hashRecoveryCode(code);
  await q.execute(sql`
    insert into recovery_codes (user_id, code_hash) values (${userId}, ${codeHash})
    on conflict (user_id) do update set code_hash = excluded.code_hash, created_at = now(), used_at = null
  `);
  return code;
}
