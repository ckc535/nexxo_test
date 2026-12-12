// nexxo-fp: e355f4d7
// Typed fetch wrappers for every /api/v1 endpoint in src/shared/api.ts.
// Every call sends JSON with same-origin credentials. Any failure, including a
// network failure or a non-JSON error page, is thrown as an ApiClientError.
import type {
  AddPasskeyResponse,
  ApiError,
  AuthenticationResponseJSON,
  ErrorCode,
  LedgerCheckResponse,
  LoginVerifyResponse,
  MeResponse,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RecoverResponse,
  RecoveryCodeResponse,
  RegisterOptionsRequest,
  RegisterVerifyResponse,
  RegistrationResponseJSON,
  TransactionsResponse,
  TransferRequest,
  TransferResponse,
} from "@/shared/api";

/**
 * Codes the client can see: every server ErrorCode, plus
 * - "network_error": the request never got a response (offline, DNS, reset),
 * - "unexpected_response": a response that is not the contract's JSON shape.
 */
export type ClientErrorCode = ErrorCode | "network_error" | "unexpected_response";

export class ApiClientError extends Error {
  constructor(
    readonly code: ClientErrorCode,
    message: string,
    /** HTTP status, or 0 when there was no response. */
    readonly status: number,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiClientError";
  }

  /**
   * True when the outcome is unknown or temporary, so the same request (with the
   * same idempotency key) may be sent again.
   */
  get retryable(): boolean {
    return (
      this.code === "network_error" ||
      this.code === "internal" ||
      this.code === "idempotency_in_progress" ||
      this.code === "rate_limited" ||
      (this.code === "unexpected_response" && this.status >= 500)
    );
  }
}

export function isApiClientError(err: unknown): err is ApiClientError {
  return err instanceof ApiClientError;
}

const BASE = "/api/v1";

// Status codes we can name even when the body is not our JSON error shape
// (e.g. a framework 404 page, or a proxy's 502).
function codeForStatus(status: number): ClientErrorCode {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "internal";
  return "unexpected_response";
}

function isApiErrorBody(body: unknown): body is ApiError {
  if (typeof body !== "object" || body === null || !("error" in body)) return false;
  const error = (body as { error: unknown }).error;
  return (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { code?: unknown }).code === "string" &&
    typeof (error as { message?: unknown }).message === "string"
  );
}

type RequestOptions = { body?: unknown; headers?: Record<string, string> };

async function request<T>(method: "GET" | "POST", path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json", ...opts.headers };
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers, body, credentials: "same-origin", cache: "no-store" });
  } catch {
    throw new ApiClientError("network_error", "We could not reach the server. Check your connection and try again.", 0);
  }

  if (res.status === 204) return undefined as T;

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    data = undefined;
  }

  if (!res.ok) {
    if (isApiErrorBody(data)) {
      const { code, message, fields } = data.error;
      throw new ApiClientError(code, message, res.status, fields);
    }
    throw new ApiClientError(
      codeForStatus(res.status),
      `The server returned an unexpected response (HTTP ${res.status}).`,
      res.status,
    );
  }
  if (data === undefined) {
    throw new ApiClientError("unexpected_response", "The server returned an unreadable response.", res.status);
  }
  return data as T;
}

// The POST endpoints without a documented body get "{}" so a JSON parser on the
// server never sees an empty body.
const EMPTY = {};

export const api = {
  // Auth
  registerOptions: (body: RegisterOptionsRequest) =>
    request<PublicKeyCredentialCreationOptionsJSON>("POST", "/auth/register/options", { body }),
  registerVerify: (response: RegistrationResponseJSON) =>
    request<RegisterVerifyResponse>("POST", "/auth/register/verify", { body: { response } }),
  loginOptions: () => request<PublicKeyCredentialRequestOptionsJSON>("POST", "/auth/login/options", { body: EMPTY }),
  loginVerify: (response: AuthenticationResponseJSON) =>
    request<LoginVerifyResponse>("POST", "/auth/login/verify", { body: { response } }),
  recover: (body: { username: string; recovery_code: string }) =>
    request<RecoverResponse>("POST", "/auth/recover", { body }),
  passkeyOptions: () =>
    request<PublicKeyCredentialCreationOptionsJSON>("POST", "/auth/passkeys/options", { body: EMPTY }),
  passkeyVerify: (response: RegistrationResponseJSON) =>
    request<AddPasskeyResponse>("POST", "/auth/passkeys/verify", { body: { response } }),
  resetRecoveryCode: () => request<RecoveryCodeResponse>("POST", "/auth/recovery-code", { body: EMPTY }),
  logout: () => request<void>("POST", "/auth/logout", { body: EMPTY }),

  // Wallet
  me: () => request<MeResponse>("GET", "/me"),
  transactions: (params: { cursor?: string | null; limit?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.cursor) query.set("cursor", params.cursor);
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    const qs = query.toString();
    return request<TransactionsResponse>("GET", `/transactions${qs ? `?${qs}` : ""}`);
  },
  /** The caller owns the key: one per confirmed transfer, reused on every retry of it. */
  transfer: (body: TransferRequest, idempotencyKey: string) =>
    request<TransferResponse>("POST", "/transfers", { body, headers: { "Idempotency-Key": idempotencyKey } }),

  // Public
  ledgerCheck: () => request<LedgerCheckResponse>("GET", "/ledger/check"),
};
