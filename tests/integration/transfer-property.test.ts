// nexxo-fp: 07ef13f6
// Property test: any mix of parallel transfers among 5 users keeps the books right.
import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { accounts, users } from "@/server/db/schema";
import { runLedgerCheck } from "@/server/ledger/check";
import { transferRequestHash } from "@/server/ledger/idempotency";
import { transfer } from "@/server/ledger/transfer";
import { openWallet, SIGNUP_GRANT_MINOR } from "@/server/wallet/wallet";
import type { ApiError } from "@/shared/api";
import { uniqueUsername } from "../helpers/factories";

const USERS = 5;
const ctx = { requestId: "property-test", ip: "127.0.0.1", userAgent: null };

async function fundedUser() {
  return db().transaction(async (tx) => {
    const username = uniqueUsername("p");
    const [user] = await tx
      .insert(users)
      .values({ username, displayName: username, webauthnUserId: randomBytes(16).toString("base64url") })
      .returning();
    await openWallet(tx, user.id);
    return user;
  });
}

const transferArb = fc.record({
  from: fc.integer({ min: 0, max: USERS - 1 }),
  to: fc.integer({ min: 0, max: USERS - 1 }),
  // Up to $60.00, so some transfers overdraw a $100.00 wallet.
  amount: fc.bigInt({ min: 1n, max: 6_000n }),
});

describe("transfers (property)", () => {
  it("conserve money, never overdraw and keep the ledger balanced", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(transferArb, { minLength: 1, maxLength: 25 }), async (ops) => {
        const people = await Promise.all(Array.from({ length: USERS }, fundedUser));
        const outcomes = await Promise.all(
          ops.map((op) =>
            transfer(
              {
                fromUserId: people[op.from].id,
                toUsername: people[op.to].username,
                amountMinor: op.amount,
                memo: null,
                idempotencyKey: randomUUID(),
                requestHash: transferRequestHash({ to: people[op.to].username, amountMinor: op.amount, memo: null }),
              },
              ctx,
            ),
          ),
        );

        // Successful transfers commute, so the final balances follow from which ones succeeded.
        const expected = people.map(() => SIGNUP_GRANT_MINOR);
        ops.forEach((op, i) => {
          const outcome = outcomes[i];
          if (op.from === op.to) {
            expect(outcome.status).toBe(422);
            expect((outcome.body as ApiError).error.code).toBe("self_transfer");
          } else if (outcome.status === 201) {
            expected[op.from] -= op.amount;
            expected[op.to] += op.amount;
          } else {
            expect(outcome.status).toBe(422);
            expect((outcome.body as ApiError).error.code).toBe("insufficient_funds");
          }
        });

        const rows = await db()
          .select({ userId: accounts.userId, balance: accounts.balance })
          .from(accounts)
          .where(
            inArray(
              accounts.userId,
              people.map((p) => p.id),
            ),
          );
        const actual = people.map((p) => rows.find((r) => r.userId === p.id)!.balance);
        expect(actual).toEqual(expected);
        expect(actual.every((b) => b >= 0n)).toBe(true);
        expect(actual.reduce((a, b) => a + b, 0n)).toBe(SIGNUP_GRANT_MINOR * BigInt(USERS));

        const report = await runLedgerCheck(db());
        expect(report.checks.filter((c) => !c.ok)).toEqual([]);
      }),
      { numRuns: 25 },
    );
  });

  it("a rejected overdraft leaves the sender's balance untouched", async () => {
    const [a, b] = await Promise.all([fundedUser(), fundedUser()]);
    const outcome = await transfer(
      {
        fromUserId: a.id,
        toUsername: b.username,
        amountMinor: SIGNUP_GRANT_MINOR + 1n,
        memo: null,
        idempotencyKey: randomUUID(),
        requestHash: "x",
      },
      ctx,
    );
    expect(outcome.status).toBe(422);
    const [row] = await db().select({ balance: accounts.balance }).from(accounts).where(eq(accounts.userId, a.id));
    expect(row.balance).toBe(SIGNUP_GRANT_MINOR);
  });
});
