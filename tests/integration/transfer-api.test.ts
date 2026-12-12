// nexxo-fp: a69aa71f
// POST /api/v1/transfers: happy path, business rejections, validation, auth.
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/v1/transfers/route";
import { db } from "@/server/db/client";
import { accounts, auditEvents, users } from "@/server/db/schema";
import { createSession } from "@/server/auth/session";
import { openWallet } from "@/server/wallet/wallet";
import type { ApiError, TransferResponse } from "@/shared/api";
import { authedRequest, createUserWithWallet, uniqueUsername } from "../helpers/factories";
import { awaitFreshWindow } from "../helpers/webauthn-browser";

/** A user whose wallet holds the $100.00 signup grant. */
async function fundedUser() {
  return db().transaction(async (tx) => {
    const username = uniqueUsername();
    const [user] = await tx
      .insert(users)
      .values({ username, displayName: `Name ${username}`, webauthnUserId: randomBytes(16).toString("base64url") })
      .returning();
    await openWallet(tx, user.id);
    return user;
  });
}

async function balance(userId: string): Promise<bigint> {
  const [row] = await db().select({ balance: accounts.balance }).from(accounts).where(eq(accounts.userId, userId));
  return row.balance;
}

async function send(userId: string, body: unknown, key: string | null = randomUUID()) {
  const headers: Record<string, string> = key === null ? {} : { "idempotency-key": key };
  const req = await authedRequest(userId, "/api/v1/transfers", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return POST(req, undefined);
}

describe("POST /api/v1/transfers", () => {
  it("moves money and returns the transaction and the new balance", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const res = await send(alice.id, { to: bob.username.toUpperCase(), amount: "12.34", memo: "  lunch  " });
    expect(res.status).toBe(201);
    expect(res.headers.get("idempotent-replayed")).toBeNull();
    const body = (await res.json()) as TransferResponse;
    expect(body.transaction).toMatchObject({
      kind: "transfer",
      direction: "out",
      amount_minor: "1234",
      currency: "USD",
      counterparty: { username: bob.username, display_name: bob.displayName },
      memo: "lunch",
    });
    expect(new Date(body.transaction.created_at).toISOString()).toBe(body.transaction.created_at);
    expect(body.wallet).toEqual({ balance_minor: "8766", currency: "USD" });
    expect(await balance(alice.id)).toBe(8_766n);
    expect(await balance(bob.id)).toBe(11_234n);

    const [audit] = await db().select().from(auditEvents).where(eq(auditEvents.subject, body.transaction.id));
    expect(audit).toMatchObject({ action: "wallet.transfer", actorUserId: alice.id });
    expect(audit.metadata).toMatchObject({ to_user_id: bob.id, amount_minor: "1234" });
  });

  it("can spend the whole balance, to a user who has no money yet", async () => {
    const alice = await fundedUser();
    const { user: empty } = await createUserWithWallet();
    const res = await send(alice.id, { to: empty.username, amount: "100" });
    expect(res.status).toBe(201);
    expect(await balance(alice.id)).toBe(0n);
    expect(await balance(empty.id)).toBe(10_000n);
  });

  it.each([
    ["insufficient_funds", (bob: string) => ({ to: bob, amount: "100.01" })],
    ["recipient_not_found", () => ({ to: uniqueUsername("nobody"), amount: "1" })],
  ])("rejects %s with 422 and moves nothing", async (code, makeBody) => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const res = await send(alice.id, makeBody(bob.username));
    expect(res.status).toBe(422);
    expect(((await res.json()) as ApiError).error.code).toBe(code);
    expect(await balance(alice.id)).toBe(10_000n);
    expect(await balance(bob.id)).toBe(10_000n);
  });

  it("rejects a transfer to yourself", async () => {
    const alice = await fundedUser();
    const res = await send(alice.id, { to: alice.username, amount: "1" });
    expect(res.status).toBe(422);
    expect(((await res.json()) as ApiError).error.code).toBe("self_transfer");
    expect(await balance(alice.id)).toBe(10_000n);
    const rejected = await db().select().from(auditEvents).where(eq(auditEvents.actorUserId, alice.id));
    expect(rejected.map((e) => e.action)).toEqual(["wallet.transfer_rejected"]);
  });

  it.each(["0", "-1", "1.234", "1e3", "abc", "0.00", "1,000", " ", "1000000.01", "0x10"])(
    "rejects amount %j as validation_failed",
    async (amount) => {
      const alice = await fundedUser();
      const bob = await fundedUser();
      const res = await send(alice.id, { to: bob.username, amount });
      expect(res.status).toBe(400);
      const body = (await res.json()) as ApiError;
      expect(body.error.code).toBe("validation_failed");
      expect(body.error.fields?.amount).toBeTruthy();
      expect(await balance(alice.id)).toBe(10_000n);
    },
  );

  it.each([
    ["a number amount", (bob: string) => ({ to: bob, amount: 5 })],
    ["a bad username", () => ({ to: "x", amount: "5" })],
    ["a long memo", (bob: string) => ({ to: bob, amount: "5", memo: "m".repeat(141) })],
  ])("rejects %s as validation_failed", async (_name, makeBody) => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const res = await send(alice.id, makeBody(bob.username));
    expect(res.status).toBe(400);
    expect(((await res.json()) as ApiError).error.code).toBe("validation_failed");
  });

  it.each([null, "", "has space", "x".repeat(256)])("requires a valid Idempotency-Key (%j)", async (key) => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const res = await send(alice.id, { to: bob.username, amount: "1" }, key);
    expect(res.status).toBe(400);
    expect(((await res.json()) as ApiError).error.code).toBe("idempotency_key_required");
    expect(await balance(alice.id)).toBe(10_000n);
  });

  it("rejects a cross-origin request with 403", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const signedIn = await authedRequest(alice.id, "/api/v1/transfers", {
      method: "POST",
      headers: { "idempotency-key": randomUUID() },
      body: JSON.stringify({ to: bob.username, amount: "1" }),
    });
    for (const origin of ["https://evil.example", null]) {
      const headers = new Headers(signedIn.headers);
      if (origin) headers.set("origin", origin);
      else headers.delete("origin");
      const req = new Request(signedIn.url, {
        method: "POST",
        headers,
        body: JSON.stringify({ to: bob.username, amount: "1" }),
      });
      const res = await POST(req, undefined);
      expect(res.status).toBe(403);
      expect(((await res.json()) as ApiError).error.code).toBe("forbidden");
    }
    expect(await balance(alice.id)).toBe(10_000n);
  });

  it("requires a full session", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const init = {
      method: "POST",
      headers: { origin: "http://localhost:3000", "idempotency-key": randomUUID(), "content-type": "application/json" },
      body: JSON.stringify({ to: bob.username, amount: "1" }),
    };
    const anonymous = await POST(new Request("http://localhost:3000/api/v1/transfers", init), undefined);
    expect(anonymous.status).toBe(401);
    expect(((await anonymous.json()) as ApiError).error.code).toBe("unauthenticated");

    const { token } = await createSession(db(), alice.id, "recovery");
    const recovery = await POST(
      new Request("http://localhost:3000/api/v1/transfers", {
        ...init,
        headers: { ...init.headers, cookie: `session=${token}` },
      }),
      undefined,
    );
    expect(recovery.status).toBe(403);
    expect(await balance(alice.id)).toBe(10_000n);
  });

  it("allows 60 transfer requests per user per minute, then answers 429 with Retry-After", async () => {
    // 61 requests must land in one fixed window: start with at least 15 s left in it.
    await awaitFreshWindow(60, 15);
    const alice = await fundedUser();
    const bob = await fundedUser();
    const statuses: number[] = [];
    for (let i = 0; i < 60; i++) statuses.push((await send(alice.id, { to: bob.username, amount: "0.01" })).status);
    expect(statuses).toEqual(Array(60).fill(201));

    const limited = await send(alice.id, { to: bob.username, amount: "0.01" });
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as ApiError).error.code).toBe("rate_limited");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await balance(alice.id)).toBe(10_000n - 60n);

    // Another user has their own budget.
    expect((await send(bob.id, { to: alice.username, amount: "0.01" })).status).toBe(201);
  }, 30_000);
});
