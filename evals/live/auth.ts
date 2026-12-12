// nexxo-fp: aca9cfe5
// Live auth evals: the attacks the API must reject, and what the database stores at rest.
import { createHash, randomUUID } from "node:crypto";
import type { MeResponse, TransactionsResponse, TransferResponse } from "@/shared/api";
import { fail, pass, type Eval } from "../types";
import { accountState, api, createFundedUser, describe, query, randomIp, setCookies, type ApiResponse } from "./client";
import { transfer } from "./ledger";

type Check = { name: string; ok: boolean; detail?: string };

function expect(name: string, res: ApiResponse, wanted: string): Check {
  const got = describe(res);
  return { name, ok: got === wanted, detail: `got ${got}, expected ${wanted}` };
}

/** A syntactically plausible but bogus WebAuthn assertion. */
const FAKE_ASSERTION = {
  response: {
    id: "ZXZhbC1ib2d1cy1jcmVkZW50aWFs",
    rawId: "ZXZhbC1ib2d1cy1jcmVkZW50aWFs",
    type: "public-key",
    response: {
      clientDataJSON: "e30",
      authenticatorData: "AAAA",
      signature: "AAAA",
      userHandle: "AAAA",
    },
    clientExtensionResults: {},
  },
};

async function noSession(): Promise<Check[]> {
  const victim = await createFundedUser("ev-atk");
  const me = await api("/api/v1/me");
  const forged = await api("/api/v1/me", { token: "forged-token-that-was-never-issued" });
  const send = await api("/api/v1/transfers", {
    headers: { "idempotency-key": randomUUID() },
    json: { to: victim.username, amount: "1.00" },
  });
  const history = await api("/api/v1/transactions");
  return [
    expect("GET /me without a session", me, "401 unauthenticated"),
    expect("GET /me with a forged token", forged, "401 unauthenticated"),
    expect("POST /transfers without a session", send, "401 unauthenticated"),
    expect("GET /transactions without a session", history, "401 unauthenticated"),
  ];
}

async function wrongOrigin(): Promise<Check[]> {
  const user = await createFundedUser("ev-atk");
  const other = await createFundedUser("ev-atk");
  const body = { to: other.username, amount: "1.00" };
  const evil = await api("/api/v1/transfers", {
    token: user.token,
    origin: "https://evil.example",
    headers: { "idempotency-key": randomUUID() },
    json: body,
  });
  const none = await api("/api/v1/transfers", {
    token: user.token,
    origin: null,
    headers: { "idempotency-key": randomUUID() },
    json: body,
  });
  const logout = await api("/api/v1/auth/logout", { token: user.token, origin: "https://evil.example", json: {} });
  const stillIn = await api("/api/v1/me", { token: user.token });
  const state = await accountState(user.accountId);
  return [
    expect("POST /transfers with a foreign Origin", evil, "403 forbidden"),
    expect("POST /transfers without an Origin", none, "403 forbidden"),
    expect("POST /auth/logout with a foreign Origin", logout, "403 forbidden"),
    {
      name: "session survives the cross-origin logout",
      ok: stillIn.status === 200,
      detail: `GET /me ${describe(stillIn)}`,
    },
    {
      name: "no money moved by cross-origin requests",
      ok: state.balance === "10000",
      detail: `balance ${state.balance}`,
    },
  ];
}

async function idor(): Promise<Check[]> {
  const [a, b, c] = await Promise.all([
    createFundedUser("ev-idor"),
    createFundedUser("ev-idor"),
    createFundedUser("ev-idor"),
  ]);
  const bSend = await transfer(b, c.username, "1.00", undefined, "eval idor: b to c");
  const aSend = await transfer(a, c.username, "2.00", undefined, "eval idor: a to c");
  if (bSend.status !== 201 || aSend.status !== 201) {
    return [{ name: "IDOR setup transfers", ok: false, detail: `b->c ${describe(bSend)}, a->c ${describe(aSend)}` }];
  }
  const bTx = (bSend.body as TransferResponse).transaction.id;
  const own = await query<{ id: string }>(
    "select distinct transaction_id::text as id from ledger_entries where account_id = $1",
    [a.accountId],
  );
  const ownIds = new Set(own.map((r) => r.id));
  const checks: Check[] = [];
  // Plain history, and history with attempts to point it at someone else.
  for (const path of [
    "/api/v1/transactions?limit=50",
    `/api/v1/transactions?limit=50&user_id=${b.id}&userId=${b.id}&username=${b.username}&account_id=${b.accountId}`,
  ]) {
    const res = await api(path, { token: a.token });
    if (res.status !== 200) {
      checks.push({ name: `GET ${path.split("?")[0]} as A`, ok: false, detail: describe(res) });
      continue;
    }
    const ids = ((res.body as TransactionsResponse).items ?? []).map((t) => t.id);
    const foreign = ids.filter((id) => !ownIds.has(id));
    const label = path.includes("user_id") ? "A's history with B's ids in the query" : "A's history";
    checks.push({
      name: `${label} holds only A's entries`,
      ok: foreign.length === 0 && !ids.includes(bTx),
      detail: `${foreign.length} foreign item(s)${ids.includes(bTx) ? ", including B's transfer" : ""}`,
    });
    checks.push({
      name: `${label} is complete`,
      ok: ids.length === ownIds.size && [...ownIds].every((id) => ids.includes(id)),
      detail: `${ids.length} items, A has ${ownIds.size} transactions`,
    });
  }
  return checks;
}

async function challengeAttacks(): Promise<Check[]> {
  const noCookie = await api("/api/v1/auth/login/verify", { json: FAKE_ASSERTION });
  const checks = [expect("login/verify without a challenge cookie", noCookie, "400 challenge_invalid")];
  const options = await api("/api/v1/auth/login/options", { json: {} });
  const cookies = setCookies(options);
  if (options.status !== 200 || cookies.length === 0) {
    checks.push({
      name: "login/options sets a challenge cookie",
      ok: false,
      detail: `${describe(options)}, ${cookies.length} cookies`,
    });
    return checks;
  }
  const first = await api("/api/v1/auth/login/verify", { cookies, json: FAKE_ASSERTION });
  const replay = await api("/api/v1/auth/login/verify", { cookies, json: FAKE_ASSERTION });
  checks.push({
    name: "login/verify rejects a bogus assertion",
    ok: first.status >= 400 && first.status < 500,
    detail: `got ${describe(first)}`,
  });
  checks.push(expect("a used challenge cannot be replayed", replay, "400 challenge_invalid"));
  return checks;
}

async function recoveryBruteForce(): Promise<Check[]> {
  const user = await createFundedUser("ev-rec");
  const results: string[] = [];
  for (let i = 0; i < 6; i++) {
    // A new client IP per attempt: the per-username limit alone must stop the guessing.
    const res = await api("/api/v1/auth/recover", {
      ip: randomIp(),
      json: { username: user.username, recovery_code: `AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-${i}A` },
    });
    results.push(describe(res));
  }
  const allowed = new Set(["401 recovery_failed", "429 rate_limited"]);
  // If the app ignores X-Forwarded-For, an earlier run may have spent the per-IP limit,
  // so a 429 before attempt 6 is accepted; a success never is.
  return [
    {
      name: "6 wrong recovery codes end in 429",
      ok: results.every((r) => allowed.has(r)) && results[5] === "429 rate_limited",
      detail: results.join(", "),
    },
  ];
}

export const authAttacks: Eval = {
  name: "auth.attacks",
  kind: "live",
  async run() {
    const groups = await Promise.all([noSession(), wrongOrigin(), idor()]);
    // Sequential: these share the per-IP auth rate limit.
    groups.push(await challengeAttacks(), await recoveryBruteForce());
    const checks = groups.flat();
    const failed = checks.filter((c) => !c.ok);
    const lines = failed.map((c) => `${c.name}: ${c.detail ?? "failed"}`);
    return failed.length
      ? fail(`${failed.length} of ${checks.length} attacks not rejected`, lines)
      : pass(
          `${checks.length}/${checks.length} rejected: no session, forged token, wrong Origin, IDOR, challenge replay, recovery brute force`,
        );
  },
};

const TABLES = [
  "sessions",
  "users",
  "passkeys",
  "auth_challenges",
  "recovery_codes",
  "audit_events",
  "idempotency_keys",
  "rate_limits",
];

export const authSecretsAtRest: Eval = {
  name: "auth.secrets_at_rest",
  kind: "live",
  async run() {
    const user = await createFundedUser("ev-sec");
    const problems: string[] = [];
    // The app must accept the session (it finds it by hash) ...
    const me = await api("/api/v1/me", { token: user.token });
    if (me.status !== 200 || (me.body as MeResponse).user?.username !== user.username) {
      problems.push(`GET /me with a fresh session returned ${describe(me)}, expected 200 for ${user.username}`);
    }
    // ... and the raw token must appear nowhere in the database.
    for (const table of TABLES) {
      const [row] = await query<{ n: string }>(
        `select count(*)::text as n from ${table} t where position($1 in t::text) > 0`,
        [user.token],
      );
      if (row.n !== "0") problems.push(`raw session token found in ${table} (${row.n} rows)`);
    }
    const hash = createHash("sha256").update(user.token).digest();
    const [own] = await query<{ n: string }>("select count(*)::text as n from sessions where token_hash = $1", [hash]);
    if (own.n !== "1") problems.push(`no sessions row with token_hash = SHA-256(token) (found ${own.n})`);
    const [sessions] = await query<{ total: string; bad: string }>(
      "select count(*)::text as total, count(*) filter (where octet_length(token_hash) <> 32)::text as bad from sessions",
    );
    if (sessions.bad !== "0")
      problems.push(`${sessions.bad} of ${sessions.total} sessions have a token_hash that is not 32 bytes`);
    const [codes] = await query<{ total: string; bad: string }>(
      "select count(*)::text as total, count(*) filter (where octet_length(code_hash) <> 32)::text as bad from recovery_codes",
    );
    if (codes.bad !== "0")
      problems.push(`${codes.bad} of ${codes.total} recovery codes are not stored as a 32 byte hash`);
    return problems.length
      ? fail(`${problems.length} problem(s)`, problems)
      : pass(
          `no raw token in ${TABLES.length} tables; ${sessions.total} sessions, ${codes.total} recovery codes stored as SHA-256 (32 bytes)`,
        );
  },
};
