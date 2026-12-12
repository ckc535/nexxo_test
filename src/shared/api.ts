// nexxo-fp: 7a517599
// The API contract between the UI and the server (/api/v1). Request bodies are zod
// schemas, so the server validates exactly what the UI sends. Amounts travel as
// strings: decimal input ("12.34") in requests, integer minor units ("1234") in responses.
import { z } from "zod";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

export type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
};

// ---------------------------------------------------------------------------
// Errors: every non-2xx response has this body.
// ---------------------------------------------------------------------------

export const ERROR_CODES = {
  unauthenticated: 401,
  forbidden: 403, // e.g. recovery session calling a money endpoint, or bad Origin
  not_found: 404,
  validation_failed: 400,
  idempotency_key_required: 400,
  idempotency_key_reused: 422, // same key, different body
  idempotency_in_progress: 409,
  insufficient_funds: 422,
  recipient_not_found: 422,
  self_transfer: 422,
  username_taken: 409,
  challenge_invalid: 400, // missing, expired or already used
  webauthn_verification_failed: 400,
  recovery_failed: 401,
  rate_limited: 429,
  internal: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export type ApiError = {
  error: { code: ErrorCode; message: string; fields?: Record<string, string> };
};

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_-]{2,31}$/, "3 to 32 characters: a-z, 0-9, _ or -, starting with a letter or digit");

export const displayNameSchema = z.string().trim().min(1).max(64);

export type UserView = { id: string; username: string; display_name: string };

export type WalletView = {
  balance_minor: string; // e.g. "10000" = $100.00
  currency: "USD";
};

export type TransactionView = {
  id: string;
  kind: "signup_grant" | "transfer";
  direction: "in" | "out";
  amount_minor: string; // always positive; direction says which way
  currency: "USD";
  /** The other party. null for the signup grant. */
  counterparty: { username: string; display_name: string } | null;
  memo: string | null;
  created_at: string; // ISO 8601
};

// ---------------------------------------------------------------------------
// Auth: /api/v1/auth/*
// ---------------------------------------------------------------------------

/** POST /api/v1/auth/register/options -> PublicKeyCredentialCreationOptionsJSON (sets challenge cookie) */
export const registerOptionsRequest = z.object({
  username: usernameSchema,
  display_name: displayNameSchema,
});
export type RegisterOptionsRequest = z.infer<typeof registerOptionsRequest>;

/** POST /api/v1/auth/register/verify -> RegisterVerifyResponse (sets session cookie) */
export const registerVerifyRequest = z.object({
  response: z.custom<RegistrationResponseJSON>((v) => typeof v === "object" && v !== null),
});
export type RegisterVerifyResponse = { user: UserView; recovery_code: string };

/** POST /api/v1/auth/login/options -> PublicKeyCredentialRequestOptionsJSON (empty body; discoverable credentials) */
/** POST /api/v1/auth/login/verify -> { user } (sets session cookie) */
export const loginVerifyRequest = z.object({
  response: z.custom<AuthenticationResponseJSON>((v) => typeof v === "object" && v !== null),
});
export type LoginVerifyResponse = { user: UserView };

/** POST /api/v1/auth/recover -> { user, session_kind: "recovery" }. The UI must then add a passkey. */
export const recoverRequest = z.object({
  username: usernameSchema,
  recovery_code: z.string().trim().min(1).max(64),
});
export type RecoverResponse = { user: UserView; session_kind: "recovery" };

/** POST /api/v1/auth/passkeys/options -> PublicKeyCredentialCreationOptionsJSON (signed in, full or recovery session) */
/** POST /api/v1/auth/passkeys/verify -> AddPasskeyResponse. In a recovery session this upgrades it to full and issues a new code. */
export const addPasskeyVerifyRequest = registerVerifyRequest;
export type AddPasskeyResponse = { recovery_code: string | null };

/** POST /api/v1/auth/recovery-code -> { recovery_code } (full session; replaces the old code) */
export type RecoveryCodeResponse = { recovery_code: string };

/** POST /api/v1/auth/logout -> 204 */

// ---------------------------------------------------------------------------
// Wallet
// ---------------------------------------------------------------------------

/** GET /api/v1/me -> MeResponse */
export type MeResponse = {
  user: UserView;
  session_kind: "full" | "recovery";
  wallet: WalletView;
  passkey_count: number;
};

/** GET /api/v1/transactions?cursor=<opaque>&limit=<1..50, default 20> -> TransactionsResponse (newest first) */
export type TransactionsResponse = { items: TransactionView[]; next_cursor: string | null };

/** POST /api/v1/transfers  (header Idempotency-Key: <uuid>, required) -> 201 TransferResponse */
export const transferRequest = z.object({
  to: usernameSchema,
  amount: z.string().trim().min(1).max(20), // decimal string, parsed with parseAmount() from shared/money
  memo: z.string().trim().max(140).optional(),
});
export type TransferRequest = z.infer<typeof transferRequest>;
export type TransferResponse = { transaction: TransactionView; wallet: WalletView };

// ---------------------------------------------------------------------------
// Ledger check: GET /api/v1/ledger/check (public, no auth)
// ---------------------------------------------------------------------------

export type LedgerCheck = { name: string; ok: boolean; detail: string };
export type LedgerCheckResponse = { ok: boolean; checked_at: string; checks: LedgerCheck[] };
