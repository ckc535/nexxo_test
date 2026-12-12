// nexxo-fp: ead86a85
// HTTP client and test data setup for the live evals.
//
// The evals talk to the running app at EVAL_BASE_URL like any browser would, with
// a session cookie and an Origin header. DATABASE_URL (the same database the app
// uses) is only used to create funded users and their sessions, and to read the
// ledger back to cross-check what the API says.
import { randomBytes } from "node:crypto";

export function baseUrl(): string {
  return (process.env.EVAL_BASE_URL ?? process.env.APP_ORIGIN ?? "http://localhost:3000").replace(/\/+$/, "");
}

/** Matches sessionCookieName() in src/server/auth/session.ts: "__Host-session" on https. */
export function sessionCookieName(): string {
  return baseUrl().startsWith("https://") ? "__Host-session" : "session";
}

export type ApiResponse = {
  status: number;
  /** Parsed JSON, or the raw text when the body is not JSON. */
  body: unknown;
  text: string;
  headers: Headers;
};

export type RequestOptions = {
  method?: string;
  /** Raw session token; sent as the session cookie. */
  token?: string;
  /** Extra cookies, e.g. a WebAuthn challenge cookie. */
  cookies?: string[];
  json?: unknown;
  headers?: Record<string, string>;
  /** Origin header. Defaults to EVAL_BASE_URL on non-GET requests; null sends none. */
  origin?: string | null;
  timeoutMs?: number;
  /** Client IP to claim in X-Forwarded-For. Defaults to one random address per eval run. */
  ip?: string;
};

/** A random address in 198.18.0.0/15 (reserved for benchmarking). */
export function randomIp(): string {
  const b = randomBytes(2);
  return `198.${18 + (b[0] & 1)}.${b[1]}.${1 + (randomBytes(1)[0] % 254)}`;
}

// Locally (no proxy) the app keys per-IP rate limits on X-Forwarded-For. One address per
// run keeps back-to-back runs from spending each other's auth budget (30 per minute).
// Behind a proxy that overwrites the header (Vercel) this has no effect.
const RUN_IP = randomIp();

export async function api(path: string, opts: RequestOptions = {}): Promise<ApiResponse> {
  const method = opts.method ?? (opts.json === undefined ? "GET" : "POST");
  const headers = new Headers(opts.headers);
  const cookies = [...(opts.cookies ?? [])];
  if (opts.token) cookies.push(`${sessionCookieName()}=${opts.token}`);
  if (cookies.length) headers.set("cookie", cookies.join("; "));
  const origin = opts.origin === undefined ? (method === "GET" ? null : baseUrl()) : opts.origin;
  if (origin) headers.set("origin", origin);
  headers.set("x-forwarded-for", opts.ip ?? RUN_IP);
  if (opts.json !== undefined) headers.set("content-type", "application/json");
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers,
    body: opts.json === undefined ? undefined : JSON.stringify(opts.json),
    redirect: "manual",
    signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // not JSON: keep the text
  }
  return { status: res.status, body, text, headers: res.headers };
}

/** The `error.code` of an API error body, or null. */
export function errorCode(res: ApiResponse): string | null {
  const err = (res.body as { error?: { code?: unknown } } | null)?.error;
  return typeof err?.code === "string" ? err.code : null;
}

/** "201", "422 insufficient_funds", "500 internal". */
export function describe(res: ApiResponse): string {
  const code = errorCode(res);
  if (code) return `${res.status} ${code}`;
  // A non-JSON 404 is the framework page: the route does not exist (yet).
  return res.status === 404 && typeof res.body !== "object" ? "404 (no such route)" : `${res.status}`;
}

/** Counts responses by describe(): { "201": 20, "422 insufficient_funds": 30 }. */
export function tally(responses: ApiResponse[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of responses) counts[describe(r)] = (counts[describe(r)] ?? 0) + 1;
  return counts;
}

export function formatTally(counts: Record<string, number>): string {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${n}x ${k}`)
    .join(", ");
}

/** The cookies a response sets, as "name=value" pairs to send back. */
export function setCookies(res: ApiResponse): string[] {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0].trim())
    .filter((c) => c.includes("=") && !c.endsWith("="));
}

/** JSON with object keys sorted, so bodies replayed from jsonb compare equal to the original. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

/** Is the app answering at all? Returns an error message, or null when it is up. */
export async function reachability(): Promise<string | null> {
  try {
    await fetch(`${baseUrl()}/`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
    return null;
  } catch (err) {
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    return `server unreachable at ${baseUrl()} (${cause?.code ?? cause?.message ?? (err as Error).message})`;
  }
}

// ---------------------------------------------------------------------------
// Test data, through the database (DATABASE_URL)
// ---------------------------------------------------------------------------

export type EvalUser = { id: string; username: string; accountId: string; token: string };

/** Fills in the env that src/server/env.ts requires, so the db client can load. */
function ensureServerEnv(): void {
  process.env.APP_ORIGIN ??= baseUrl();
  process.env.WEBAUTHN_RP_ID ??= new URL(baseUrl()).hostname;
}

export async function database() {
  ensureServerEnv();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set (the app's database, used for setup)");
  const [{ db, pool }, schema, { openWallet }, { createSession }, { uniqueUsername }] = await Promise.all([
    import("@/server/db/client"),
    import("@/server/db/schema"),
    import("@/server/wallet/wallet"),
    import("@/server/auth/session"),
    import("../../tests/helpers/factories"),
  ]);
  return { db, pool, schema, openWallet, createSession, uniqueUsername };
}

/**
 * A new user with a wallet funded by the $100.00 signup grant (through openWallet,
 * exactly like registration) and a full session.
 */
export async function createFundedUser(prefix = "ev"): Promise<EvalUser> {
  const { db, schema, openWallet, createSession, uniqueUsername } = await database();
  const username = uniqueUsername(prefix);
  const { userId, accountId } = await db().transaction(async (tx) => {
    const [user] = await tx
      .insert(schema.users)
      .values({ username, displayName: `Eval ${username}`, webauthnUserId: randomBytes(16).toString("base64url") })
      .returning({ id: schema.users.id });
    const { accountId } = await openWallet(tx, user.id);
    return { userId: user.id, accountId };
  });
  const { token } = await createSession(db(), userId, "full");
  return { id: userId, username, accountId, token };
}

/** Runs a read-only SQL query against DATABASE_URL. */
export async function query<T extends Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const { pool } = await database();
  const res = await pool().query<T>(text, params);
  return res.rows;
}

export async function closeDatabase(): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  const { pool } = await database();
  await pool().end();
}

/** Balance (cents, as a string) and entry count of an account, read from the database. */
export async function accountState(accountId: string): Promise<{ balance: string; entries: number }> {
  const [row] = await query<{ balance: string; entries: string }>(
    `select a.balance::text as balance, (select count(*) from ledger_entries e where e.account_id = a.id)::text as entries
       from accounts a where a.id = $1`,
    [accountId],
  );
  return { balance: row.balance, entries: Number.parseInt(row.entries, 10) };
}

/** Independent SQL version of the ledger invariants (does not trust /ledger/check). */
export async function ledgerInvariantsFromDb(): Promise<{ ok: boolean; detail: string; problems: string[] }> {
  const [totals] = await query<{ total: string; entries: string; transactions: string }>(
    `select coalesce(sum(amount), 0)::text as total, count(*)::text as entries,
            (select count(*) from ledger_transactions)::text as transactions
       from ledger_entries`,
  );
  const unbalanced = await query<{ id: string }>(
    `select t.id from ledger_transactions t left join ledger_entries e on e.transaction_id = t.id
      group by t.id having count(e.id) < 2 or coalesce(sum(e.amount), 0) <> 0 limit 5`,
  );
  const mismatched = await query<{ id: string }>(
    `select a.id from accounts a left join ledger_entries e on e.account_id = a.id
      group by a.id, a.balance having a.balance <> coalesce(sum(e.amount), 0) limit 5`,
  );
  const negative = await query<{ id: string }>(
    `select id from accounts where kind = 'user_wallet' and balance < 0 limit 5`,
  );
  const problems: string[] = [];
  if (totals.total !== "0") problems.push(`sum of all entries is ${totals.total}, expected 0`);
  if (unbalanced.length) problems.push(`unbalanced transactions: ${unbalanced.map((r) => r.id).join(", ")}`);
  if (mismatched.length)
    problems.push(`balance <> sum(entries) for accounts: ${mismatched.map((r) => r.id).join(", ")}`);
  if (negative.length) problems.push(`negative wallets: ${negative.map((r) => r.id).join(", ")}`);
  return {
    ok: problems.length === 0,
    detail: `${totals.transactions} transactions, ${totals.entries} entries`,
    problems,
  };
}
