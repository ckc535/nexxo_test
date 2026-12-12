// nexxo-fp: a85d8633
// The database must refuse to corrupt the ledger even if application code is wrong.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { accounts, ledgerEntries, ledgerTransactions } from "@/server/db/schema";
import { dbErrorMessage } from "../helpers/db-error";
import { createUserWithWallet, systemFundingAccountId } from "../helpers/factories";

async function post(entries: { accountId: string; amount: bigint }[]) {
  return db().transaction(async (tx) => {
    const [t] = await tx.insert(ledgerTransactions).values({ kind: "transfer" }).returning();
    if (entries.length) await tx.insert(ledgerEntries).values(entries.map((e) => ({ ...e, transactionId: t.id })));
    return t.id;
  });
}

async function balanceOf(accountId: string) {
  const [row] = await db().select({ balance: accounts.balance }).from(accounts).where(eq(accounts.id, accountId));
  return row.balance;
}

describe("ledger guards (database level)", () => {
  it("applies balanced entries to balances", async () => {
    const funding = await systemFundingAccountId();
    const { wallet } = await createUserWithWallet();
    await post([
      { accountId: funding, amount: -10_000n },
      { accountId: wallet.id, amount: 10_000n },
    ]);
    expect(await balanceOf(wallet.id)).toBe(10_000n);
  });

  it("rejects an unbalanced transaction at commit", async () => {
    const funding = await systemFundingAccountId();
    const { wallet } = await createUserWithWallet();
    expect(
      await dbErrorMessage(
        post([
          { accountId: funding, amount: -100n },
          { accountId: wallet.id, amount: 99n },
        ]),
      ),
    ).toMatch(/unbalanced/);
    expect(await balanceOf(wallet.id)).toBe(0n);
  });

  it("rejects a transaction with a single entry or no entries", async () => {
    const { wallet } = await createUserWithWallet();
    expect(await dbErrorMessage(post([{ accountId: wallet.id, amount: 100n }]))).toMatch(/unbalanced/);
    expect(await dbErrorMessage(post([]))).toMatch(/unbalanced: 0 entries/);
  });

  it("rejects an overdraft of a user wallet", async () => {
    const a = await createUserWithWallet();
    const b = await createUserWithWallet();
    expect(
      await dbErrorMessage(
        post([
          { accountId: a.wallet.id, amount: -1n },
          { accountId: b.wallet.id, amount: 1n },
        ]),
      ),
    ).toMatch(/accounts_wallet_not_negative/);
  });

  it("rejects zero amount entries", async () => {
    const a = await createUserWithWallet();
    const b = await createUserWithWallet();
    expect(
      await dbErrorMessage(
        post([
          { accountId: a.wallet.id, amount: 0n },
          { accountId: b.wallet.id, amount: 0n },
        ]),
      ),
    ).toMatch(/ledger_entries_amount_not_zero/);
  });

  it("makes ledger rows append-only", async () => {
    const funding = await systemFundingAccountId();
    const { wallet } = await createUserWithWallet();
    const txId = await post([
      { accountId: funding, amount: -5n },
      { accountId: wallet.id, amount: 5n },
    ]);
    expect(
      await dbErrorMessage(
        db().update(ledgerEntries).set({ amount: 500n }).where(eq(ledgerEntries.transactionId, txId)),
      ),
    ).toMatch(/append-only/);
    expect(await dbErrorMessage(db().delete(ledgerEntries).where(eq(ledgerEntries.transactionId, txId)))).toMatch(
      /append-only/,
    );
    expect(await dbErrorMessage(db().delete(ledgerTransactions).where(eq(ledgerTransactions.id, txId)))).toMatch(
      /append-only/,
    );
    expect(await dbErrorMessage(db().execute(sql`truncate ledger_entries cascade`))).toMatch(/append-only/);
  });

  it("rejects direct balance edits and non-zero opening balances", async () => {
    const { user, wallet } = await createUserWithWallet();
    expect(
      await dbErrorMessage(db().update(accounts).set({ balance: 1_000_000n }).where(eq(accounts.id, wallet.id))),
    ).toMatch(/only change by inserting ledger entries/);
    expect(
      await dbErrorMessage(
        db().insert(accounts).values({ kind: "user_wallet", userId: user.id, balance: 50n, id: randomUUID() }),
      ),
    ).toMatch(/./);
  });

  it("keeps every balance equal to the sum of its entries and the ledger summing to zero", async () => {
    const mismatched = await db().execute(sql`
      select a.id from accounts a
      left join ledger_entries e on e.account_id = a.id
      group by a.id, a.balance
      having a.balance <> coalesce(sum(e.amount), 0)`);
    expect(mismatched.rows).toEqual([]);
    const total = await db().execute<{ total: string }>(
      sql`select coalesce(sum(amount), 0)::text as total from ledger_entries`,
    );
    expect(total.rows[0].total).toBe("0");
  });
});
