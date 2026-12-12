// nexxo-fp: 25313532
// Idempotency and concurrency of POST /api/v1/transfers against real Postgres.
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/v1/transfers/route";
import { GET as ledgerCheck } from "@/app/api/v1/ledger/check/route";
import { db } from "@/server/db/client";
import { accounts, ledgerTransactions, users } from "@/server/db/schema";
import { postTransaction } from "@/server/ledger/post";
import { openWallet } from "@/server/wallet/wallet";
import type { ApiError, LedgerCheckResponse } from "@/shared/api";
import { authedRequest, createUserWithWallet, systemFundingAccountId, uniqueUsername } from "../helpers/factories";

/** A user whose wallet holds the $100.00 signup grant. */
async function fundedUser() {
  return db().transaction(async (tx) => {
    const username = uniqueUsername();
    const [user] = await tx
      .insert(users)
      .values({ username, displayName: username, webauthnUserId: randomBytes(16).toString("base64url") })
      .returning();
    await openWallet(tx, user.id);
    return user;
  });
}

async function balance(userId: string): Promise<bigint> {
  const [row] = await db().select({ balance: accounts.balance }).from(accounts).where(eq(accounts.userId, userId));
  return row.balance;
}

async function transfersBy(userId: string): Promise<number> {
  const rows = await db()
    .select({ id: ledgerTransactions.id })
    .from(ledgerTransactions)
    .where(and(eq(ledgerTransactions.initiatedBy, userId), eq(ledgerTransactions.kind, "transfer")));
  return rows.length;
}

function buildRequest(userId: string, body: unknown, key: string) {
  return authedRequest(userId, "/api/v1/transfers", {
    method: "POST",
    headers: { "idempotency-key": key },
    body: JSON.stringify(body),
  });
}

async function send(userId: string, body: unknown, key: string) {
  return POST(await buildRequest(userId, body, key), undefined);
}

async function expectLedgerOk() {
  const res = await ledgerCheck(new Request("http://localhost:3000/api/v1/ledger/check"), undefined);
  const report = (await res.json()) as LedgerCheckResponse;
  expect(report.checks.filter((c) => !c.ok)).toEqual([]);
  expect(report.ok).toBe(true);
}

describe("idempotency", () => {
  it("replays a repeated request with an identical body and the replay header", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const key = randomUUID();
    const first = await send(alice.id, { to: bob.username, amount: "5", memo: "rent" }, key);
    const firstText = await first.text();
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotent-replayed")).toBeNull();

    // "5.00" is the same amount: the request hash is over parsed values.
    for (const amount of ["5", "5.00"]) {
      const again = await send(alice.id, { to: bob.username, amount, memo: "rent" }, key);
      expect(again.status).toBe(201);
      expect(again.headers.get("idempotent-replayed")).toBe("true");
      expect(await again.text()).toBe(firstText);
    }
    expect(await balance(alice.id)).toBe(9_500n);
    expect(await balance(bob.id)).toBe(10_500n);
    expect(await transfersBy(alice.id)).toBe(1);
  });

  it("refuses the same key with a different body (422) and moves nothing", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const carol = await fundedUser();
    const key = randomUUID();
    expect((await send(alice.id, { to: bob.username, amount: "5" }, key)).status).toBe(201);
    for (const body of [
      { to: bob.username, amount: "6" },
      { to: carol.username, amount: "5" },
      { to: bob.username, amount: "5", memo: "different" },
    ]) {
      const res = await send(alice.id, body, key);
      expect(res.status).toBe(422);
      expect(((await res.json()) as ApiError).error.code).toBe("idempotency_key_reused");
    }
    expect(await balance(alice.id)).toBe(9_500n);
    expect(await transfersBy(alice.id)).toBe(1);
  });

  it("scopes keys per user", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const key = randomUUID();
    expect((await send(alice.id, { to: bob.username, amount: "1" }, key)).status).toBe(201);
    const res = await send(bob.id, { to: alice.username, amount: "2" }, key);
    expect(res.status).toBe(201);
    expect(res.headers.get("idempotent-replayed")).toBeNull();
  });

  it("stores and replays a business rejection, even after the cause is gone", async () => {
    const { user: poor } = await createUserWithWallet();
    const bob = await fundedUser();
    const key = randomUUID();
    const first = await send(poor.id, { to: bob.username, amount: "5" }, key);
    expect(first.status).toBe(422);
    const firstText = await first.text();
    expect(JSON.parse(firstText).error.code).toBe("insufficient_funds");

    // Fund the wallet: a retry with the same key still gets the stored answer.
    const funding = await systemFundingAccountId();
    const [wallet] = await db().select().from(accounts).where(eq(accounts.userId, poor.id));
    await db().transaction((tx) =>
      postTransaction(tx, {
        kind: "signup_grant",
        memo: null,
        initiatedBy: null,
        entries: [
          { accountId: funding, amount: -1_000n },
          { accountId: wallet.id, amount: 1_000n },
        ],
      }),
    );
    const retry = await send(poor.id, { to: bob.username, amount: "5" }, key);
    expect(retry.status).toBe(422);
    expect(retry.headers.get("idempotent-replayed")).toBe("true");
    expect(await retry.text()).toBe(firstText);
    expect(await balance(poor.id)).toBe(1_000n);

    // A new key is a new attempt.
    expect((await send(poor.id, { to: bob.username, amount: "5" }, randomUUID())).status).toBe(201);
  });

  it("does not store validation errors", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const key = randomUUID();
    expect((await send(alice.id, { to: bob.username, amount: "1.234" }, key)).status).toBe(400);
    const res = await send(alice.id, { to: bob.username, amount: "1.23" }, key);
    expect(res.status).toBe(201);
    expect(res.headers.get("idempotent-replayed")).toBeNull();
  });

  it("10 parallel requests with one key create exactly 1 transaction", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const key = randomUUID();
    const requests = await Promise.all(
      Array.from({ length: 10 }, () => buildRequest(alice.id, { to: bob.username, amount: "7.50" }, key)),
    );
    const responses = await Promise.all(requests.map((req) => POST(req, undefined)));
    const texts = await Promise.all(responses.map((r) => r.text()));

    expect(responses.map((r) => r.status)).toEqual(Array(10).fill(201));
    expect(new Set(texts).size).toBe(1);
    expect(responses.filter((r) => r.headers.get("idempotent-replayed") === "true")).toHaveLength(9);
    expect(await transfersBy(alice.id)).toBe(1);
    expect(await balance(alice.id)).toBe(9_250n);
    expect(await balance(bob.id)).toBe(10_750n);
    await expectLedgerOk();
  });
});

describe("concurrency", () => {
  it("50 parallel $5 transfers from a $100 wallet: exactly 20 succeed, 30 are insufficient_funds", async () => {
    const alice = await fundedUser();
    const { user: bob } = await createUserWithWallet();
    const requests = await Promise.all(
      Array.from({ length: 50 }, () => buildRequest(alice.id, { to: bob.username, amount: "5" }, randomUUID())),
    );
    const responses = await Promise.all(requests.map((req) => POST(req, undefined)));
    const bodies = await Promise.all(responses.map((r) => r.json()));

    const ok = responses.filter((r) => r.status === 201);
    const rejected = bodies.filter((b) => (b as ApiError).error?.code === "insufficient_funds");
    expect(ok).toHaveLength(20);
    expect(rejected).toHaveLength(30);
    expect(responses.filter((r) => r.status === 422)).toHaveLength(30);

    expect(await balance(alice.id)).toBe(0n);
    expect(await balance(bob.id)).toBe(10_000n);
    expect(await transfersBy(alice.id)).toBe(20);
    await expectLedgerOk();
  });

  it("opposite transfers between the same two users never deadlock", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const requests = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        i % 2 === 0
          ? buildRequest(alice.id, { to: bob.username, amount: "1" }, randomUUID())
          : buildRequest(bob.id, { to: alice.username, amount: "2" }, randomUUID()),
      ),
    );
    const responses = await Promise.all(requests.map((req) => POST(req, undefined)));
    expect(responses.map((r) => r.status)).toEqual(Array(30).fill(201));
    // 15 x -$1 + 15 x +$2 for alice, the reverse for bob.
    expect(await balance(alice.id)).toBe(11_500n);
    expect(await balance(bob.id)).toBe(8_500n);
    const total = await db().execute<{ total: string }>(
      sql`select coalesce(sum(amount), 0)::text as total from ledger_entries`,
    );
    expect(total.rows[0].total).toBe("0");
  });
});
