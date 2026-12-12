// nexxo-fp: 01fdecdc
// Idempotency-Key header and request fingerprint for POST /api/v1/transfers.
import { createHash } from "node:crypto";
import { HttpError } from "@/server/http/respond";

/** 1 to 255 visible ASCII characters (0x21 to 0x7E): a UUID fits, whitespace does not. */
const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;

export function isValidIdempotencyKey(value: string | null): value is string {
  return value !== null && KEY_PATTERN.test(value);
}

/** Reads the Idempotency-Key header, or throws HttpError("idempotency_key_required"). */
export function readIdempotencyKey(req: Request): string {
  const value = req.headers.get("idempotency-key");
  if (!isValidIdempotencyKey(value)) {
    throw new HttpError(
      "idempotency_key_required",
      "Send an Idempotency-Key header of 1 to 255 visible ASCII characters (for example a UUID).",
    );
  }
  return value;
}

type Json = string | null | { [key: string]: Json };

/** JSON with object keys sorted, so equal requests always serialize to the same text. */
export function canonicalJson(value: Json): string {
  if (value === null || typeof value === "string") return JSON.stringify(value);
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

/**
 * SHA-256 (hex) of the canonical transfer request. Uses the parsed values
 * (normalized username, amount in cents, trimmed memo), so "5" and "5.00" are
 * the same request.
 */
export function transferRequestHash(req: { to: string; amountMinor: bigint; memo: string | null }): string {
  const canonical = canonicalJson({ to: req.to, amount_minor: req.amountMinor.toString(), memo: req.memo });
  return createHash("sha256").update(canonical).digest("hex");
}
