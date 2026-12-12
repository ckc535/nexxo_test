// nexxo-fp: 8ac493d8
// Money helpers shared by server and browser. Amounts are integer minor units
// (cents) held in `bigint`. JS numbers and floats never carry an amount.

export const CURRENCY = "USD";
/** Largest single transfer: $1,000,000.00. */
export const MAX_AMOUNT_MINOR = 100_000_000n;

const AMOUNT_PATTERN = /^(0|[1-9]\d{0,8})(?:\.(\d{1,2}))?$/;

export type ParseResult = { ok: true; minor: bigint } | { ok: false; reason: string };

/**
 * Parses a user-typed decimal string such as "12", "12.3" or "12.34" into cents.
 * Rejects zero, negatives, signs, exponents, separators, more than 2 decimals and
 * anything above MAX_AMOUNT_MINOR. Never goes through a JS number.
 */
export function parseAmount(input: string): ParseResult {
  const text = input.trim();
  const match = AMOUNT_PATTERN.exec(text);
  if (!match) return { ok: false, reason: "Enter an amount like 12.50 (up to 2 decimals)." };
  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? "").padEnd(2, "0"));
  const minor = whole * 100n + fraction;
  if (minor <= 0n) return { ok: false, reason: "The amount must be more than 0." };
  if (minor > MAX_AMOUNT_MINOR) return { ok: false, reason: "The amount is above the $1,000,000.00 limit." };
  return { ok: true, minor };
}

/** Parses the API's `amount_minor` string ("1234", "-50") back into a bigint. */
export function parseMinor(value: string): bigint {
  if (!/^-?\d{1,19}$/.test(value)) throw new Error(`invalid minor amount: ${value}`);
  return BigInt(value);
}

/** Wire format for amounts: a base-10 integer string of minor units. */
export function toMinorString(minor: bigint): string {
  return minor.toString();
}

/** Formats cents for display: 123456n -> "$1,234.56", -5n -> "-$0.05". */
export function formatMinor(minor: bigint): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}$${whole}.${cents}`;
}
