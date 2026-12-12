// nexxo-fp: 81f5037f
// Live money evals: the ledger check endpoint, 50 racing transfers and 10 racing
// retries with one idempotency key. Every result is cross-checked in the database.
import { randomUUID } from "node:crypto";
import type { LedgerCheckResponse, MeResponse, TransferResponse } from "@/shared/api";
import { fail, pass, type Eval } from "../types";
import {
  accountState,
  api,
  canonicalJson,
  createFundedUser,
  describe,
  formatTally,
  ledgerInvariantsFromDb,
  tally,
  type ApiResponse,
  type EvalUser,
} from "./client";

/** The invariant names the ledger brief asks /ledger/check to report. */
const EXPECTED_CHECKS = [
  "ledger.sum_zero",
  "ledger.transactions_balanced",
  "accounts.balances_match_entries",
  "wallets.non_negative",
];

export function transfer(from: EvalUser, to: string, amount: string, key = randomUUID(), memo?: string) {
  return api("/api/v1/transfers", {
    token: from.token,
    headers: { "idempotency-key": key },
    json: memo === undefined ? { to, amount } : { to, amount, memo },
  });
}

async function balanceFromApi(user: EvalUser): Promise<string> {
  const res = await api("/api/v1/me", { token: user.token });
  if (res.status !== 200) return `(GET /me ${describe(res)})`;
  return (res.body as MeResponse).wallet?.balance_minor ?? "(no wallet in /me)";
}

/** Problems with GET /api/v1/ledger/check, plus a summary line. */
async function ledgerCheck(): Promise<{ summary: string; problems: string[] }> {
  const res = await api("/api/v1/ledger/check");
  if (res.status !== 200) {
    return {
      summary: `GET /api/v1/ledger/check ${describe(res)}`,
      problems: [`GET /api/v1/ledger/check returned ${describe(res)}`],
    };
  }
  const body = res.body as Partial<LedgerCheckResponse>;
  if (typeof body?.ok !== "boolean" || !Array.isArray(body.checks)) {
    return {
      summary: "bad response shape",
      problems: [`/ledger/check is not a LedgerCheckResponse: ${res.text.slice(0, 200)}`],
    };
  }
  const problems: string[] = [];
  const failing = body.checks.filter((c) => !c.ok);
  for (const c of failing) problems.push(`${c.name}: ${c.detail}`);
  if (body.checks.length === 0) problems.push("/ledger/check returned no checks");
  if (body.ok !== (failing.length === 0)) problems.push(`top-level ok=${body.ok} disagrees with the checks`);
  const names = new Set(body.checks.map((c) => c.name));
  const missing = EXPECTED_CHECKS.filter((n) => !names.has(n));
  if (missing.length) problems.push(`missing checks: ${missing.join(", ")}`);
  return { summary: `${body.checks.length - failing.length}/${body.checks.length} checks ok`, problems };
}

export const ledgerInvariants: Eval = {
  name: "ledger.invariants",
  kind: "live",
  async run() {
    const api = await ledgerCheck();
    const dbCheck = await ledgerInvariantsFromDb();
    const problems = [...api.problems, ...dbCheck.problems.map((p) => `DB: ${p}`)];
    const detail = `${api.summary}; DB cross-check: ${dbCheck.detail}, sum=0, balances match entries`;
    return problems.length ? fail(`${api.summary}; ${problems.length} problem(s)`, problems) : pass(detail);
  },
};

export const ledgerConcurrency: Eval = {
  name: "ledger.concurrency",
  kind: "live",
  async run() {
    const sender = await createFundedUser("ev-conc");
    const receiver = await createFundedUser("ev-conc");
    const responses = await Promise.all(Array.from({ length: 50 }, () => transfer(sender, receiver.username, "5.00")));
    const counts = tally(responses);
    const ok = responses.filter((r) => r.status === 201);
    const insufficient = responses.filter((r) => r.status === 422 && describe(r) === "422 insufficient_funds");
    const problems: string[] = [];
    if (ok.length !== 20) problems.push(`${ok.length} of 50 succeeded, expected 20`);
    if (insufficient.length !== 30)
      problems.push(`${insufficient.length} returned 422 insufficient_funds, expected 30`);
    const other = responses.length - ok.length - insufficient.length;
    if (other) problems.push(`${other} unexpected responses: ${formatTally(counts)}`);

    // Each success must report a distinct balance after it: 9500, 9000, ..., 0.
    // Amounts stay strings/bigints here too: sort numeric strings by length, then text.
    const after = ok
      .map((r) => String((r.body as TransferResponse).wallet?.balance_minor))
      .sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
    const expectedAfter = Array.from({ length: ok.length }, (_, i) => String(10_000n - 500n * BigInt(ok.length - i)));
    if (ok.length === 20 && after.join() !== expectedAfter.join()) {
      problems.push(`201 responses report balances [${after.join(", ")}], expected one each of 0..9500 step 500`);
    }
    const badAmounts = ok.filter((r) => (r.body as TransferResponse).transaction?.amount_minor !== "500");
    if (badAmounts.length) problems.push(`${badAmounts.length} 201 bodies do not have transaction.amount_minor "500"`);

    const [s, r] = await Promise.all([accountState(sender.accountId), accountState(receiver.accountId)]);
    if (s.balance !== "0") problems.push(`sender balance in DB is ${s.balance}, expected 0`);
    if (r.balance !== "20000") problems.push(`receiver balance in DB is ${r.balance}, expected 20000`);
    if (s.entries !== 21) problems.push(`sender has ${s.entries} ledger entries, expected 21 (grant + 20 sends)`);
    const [sApi, rApi] = await Promise.all([balanceFromApi(sender), balanceFromApi(receiver)]);
    if (sApi !== "0" || rApi !== "20000")
      problems.push(`GET /me balances: sender ${sApi}, receiver ${rApi}, expected 0 and 20000`);

    const check = await ledgerCheck();
    const dbCheck = await ledgerInvariantsFromDb();
    problems.push(...check.problems.map((p) => `after: ${p}`), ...dbCheck.problems.map((p) => `after, DB: ${p}`));

    const summary = `${ok.length} of 50 succeeded, ${insufficient.length} insufficient_funds`;
    return problems.length
      ? fail(`${summary}, expected 20 and 30`, problems)
      : pass(`50 parallel $5 sends from $100: ${summary}, 0 overdrafts, invariants hold`);
  },
};

export const idempotencyReplay: Eval = {
  name: "idempotency.replay",
  kind: "live",
  async run() {
    const sender = await createFundedUser("ev-idem");
    const receiver = await createFundedUser("ev-idem");
    const key = randomUUID();
    const send = (amount = "1.00") => transfer(sender, receiver.username, amount, key, "eval idempotency");
    const responses: ApiResponse[] = await Promise.all(Array.from({ length: 10 }, () => send()));
    const problems: string[] = [];
    const counts = tally(responses);
    if (responses.some((r) => r.status !== 201)) problems.push(`statuses: ${formatTally(counts)}, expected 10x 201`);
    const bodies = new Set(responses.map((r) => canonicalJson(r.body)));
    if (bodies.size !== 1) problems.push(`${bodies.size} different response bodies, expected 1`);
    const replayed = responses.filter((r) => r.headers.get("idempotent-replayed") === "true").length;

    const [s, r] = await Promise.all([accountState(sender.accountId), accountState(receiver.accountId)]);
    const transfers = s.entries - 1; // minus the signup grant
    if (transfers !== 1) problems.push(`${transfers} transfers posted for one idempotency key, expected 1`);
    if (s.balance !== "9900" || r.balance !== "10100") {
      problems.push(`balances in DB: sender ${s.balance}, receiver ${r.balance}, expected 9900 and 10100`);
    }

    // Sequential replay returns the same body; same key with a different body is refused.
    const again = await send();
    if (again.status !== 201 || canonicalJson(again.body) !== canonicalJson(responses[0].body)) {
      problems.push(`sequential replay returned ${describe(again)} with a different body`);
    }
    const reused = await send("2.00");
    if (describe(reused) !== "422 idempotency_key_reused") {
      problems.push(`same key with a different body returned ${describe(reused)}, expected 422 idempotency_key_reused`);
    }
    const final = await accountState(sender.accountId);
    if (final.entries !== 2)
      problems.push(`after the replays the sender has ${final.entries - 1} transfers, expected 1`);

    return problems.length
      ? fail(`${transfers} transaction(s) from 10 retries; ${problems.length} problem(s)`, problems)
      : pass(`10 parallel retries -> 1 transaction, identical bodies (${replayed} marked Idempotent-Replayed)`);
  },
};
