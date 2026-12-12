// nexxo-fp: 2f6b3d83
// GET /api/v1/transactions: newest first, paginated, and only the caller's own entries.
import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/v1/transactions/route";
import { POST } from "@/app/api/v1/transfers/route";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { encodeCursor } from "@/server/ledger/history";
import { openWallet } from "@/server/wallet/wallet";
import type { ApiError, TransactionView, TransactionsResponse, TransferResponse } from "@/shared/api";
import { authedRequest, uniqueUsername } from "../helpers/factories";

async function fundedUser() {
  return db().transaction(async (tx) => {
    const username = uniqueUsername("h");
    const [user] = await tx
      .insert(users)
      .values({ username, displayName: `Display ${username}`, webauthnUserId: randomBytes(16).toString("base64url") })
      .returning();
    await openWallet(tx, user.id);
    return user;
  });
}

async function send(fromId: string, to: string, amount: string, memo?: string): Promise<TransferResponse> {
  const req = await authedRequest(fromId, "/api/v1/transfers", {
    method: "POST",
    headers: { "idempotency-key": randomUUID() },
    body: JSON.stringify({ to, amount, memo }),
  });
  const res = await POST(req, undefined);
  expect(res.status).toBe(201);
  return (await res.json()) as TransferResponse;
}

async function history(userId: string, query = "") {
  const res = await GET(await authedRequest(userId, `/api/v1/transactions${query}`), undefined);
  return { status: res.status, body: (await res.json()) as TransactionsResponse & ApiError };
}

async function allPages(userId: string, limit: number) {
  const pages: TransactionView[][] = [];
  let cursor: string | null = null;
  do {
    const query: string = `?limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`;
    const { status, body } = await history(userId, query);
    expect(status).toBe(200);
    pages.push(body.items);
    cursor = body.next_cursor;
  } while (cursor);
  return pages;
}

describe("GET /api/v1/transactions", () => {
  it("lists the caller's transactions newest first, with direction and counterparty", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const out = await send(alice.id, bob.username, "12.34", "lunch");
    await send(bob.id, alice.username, "0.66");

    const { status, body } = await history(alice.id);
    expect(status).toBe(200);
    expect(body.next_cursor).toBeNull();
    expect(body.items).toHaveLength(3);
    const [received, sent, grant] = body.items;
    expect(received).toMatchObject({
      kind: "transfer",
      direction: "in",
      amount_minor: "66",
      counterparty: { username: bob.username, display_name: bob.displayName },
      memo: null,
    });
    expect(sent).toEqual(out.transaction);
    expect(grant).toMatchObject({
      kind: "signup_grant",
      direction: "in",
      amount_minor: "10000",
      currency: "USD",
      counterparty: null,
      memo: "Welcome bonus",
    });
  });

  it("paginates with an opaque cursor and never repeats or skips an item", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    for (let i = 1; i <= 6; i++) await send(alice.id, bob.username, `${i}`);

    const pages = await allPages(alice.id, 3);
    expect(pages.map((p) => p.length)).toEqual([3, 3, 1]);
    const items = pages.flat();
    expect(items.map((t) => t.amount_minor)).toEqual(["600", "500", "400", "300", "200", "100", "10000"]);
    expect(new Set(items.map((t) => t.id)).size).toBe(7);

    const one = await history(alice.id, "?limit=1");
    expect(one.body.items).toHaveLength(1);
    expect(one.body.next_cursor).toMatch(/^[A-Za-z0-9_-]+$/);

    // Default page size is 20.
    for (let i = 0; i < 20; i++) await send(alice.id, bob.username, "0.01");
    const first = await history(alice.id);
    expect(first.body.items).toHaveLength(20);
    expect(first.body.next_cursor).not.toBeNull();
  });

  it("never shows another user's entries", async () => {
    const alice = await fundedUser();
    const bob = await fundedUser();
    const carol = await fundedUser();
    const dave = await fundedUser();
    await send(alice.id, bob.username, "1");
    const hidden = await send(carol.id, dave.username, "2");
    await send(dave.id, carol.username, "3");

    const items = (await allPages(alice.id, 50)).flat();
    expect(items).toHaveLength(2);
    expect(items.map((t) => t.id)).not.toContain(hidden.transaction.id);
    for (const t of items) expect([null, bob.username]).toContain(t.counterparty?.username ?? null);

    // A cursor is only a position: it cannot select another wallet's entries.
    const huge = await history(alice.id, `?cursor=${encodeCursor(9_000_000_000_000_000_000n)}`);
    expect(huge.body.items.map((t) => t.id).sort()).toEqual(items.map((t) => t.id).sort());

    // Bob sees the same transfer from his side.
    const bobItems = (await history(bob.id)).body.items;
    expect(bobItems[0]).toMatchObject({ direction: "in", counterparty: { username: alice.username } });
  });

  it("rejects bad query parameters and anonymous callers", async () => {
    const alice = await fundedUser();
    for (const query of ["?limit=0", "?limit=51", "?limit=abc", "?cursor=!!", "?cursor=abc"]) {
      const { status, body } = await history(alice.id, query);
      expect(status).toBe(400);
      expect(body.error.code).toBe("validation_failed");
    }
    const anonymous = await GET(new Request("http://localhost:3000/api/v1/transactions"), undefined);
    expect(anonymous.status).toBe(401);
  });
});
