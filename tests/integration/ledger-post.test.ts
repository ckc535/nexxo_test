// nexxo-fp: 8f81732b
// postTransaction and the public ledger check.
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/v1/ledger/check/route";
import { db } from "@/server/db/client";
import { accounts, ledgerEntries, ledgerTransactions } from "@/server/db/schema";
import { LedgerError, postTransaction } from "@/server/ledger/post";
import type { LedgerCheckResponse } from "@/shared/api";
import { createUserWithWallet, systemFundingAccountId } from "../helpers/factories";

async function balanceOf(accountId: string) {
  const [row] = await db().select({ balance: accounts.balance }).from(accounts).where(eq(accounts.id, accountId));
  return row.balance;
}

describe("postTransaction", () => {
  it("inserts the transaction and its entries; the triggers update balances", async () => {
    const funding = await systemFundingAccountId();
    const a = await createUserWithWallet();
    const b = await createUserWithWallet();
    const fundingBefore = await balanceOf(funding);
    const grant = await db().transaction((tx) =>
      postTransaction(tx, {
        kind: "signup_grant",
        memo: "grant",
        initiatedBy: null,
        entries: [
          { accountId: funding, amount: -300n },
          { accountId: a.wallet.id, amount: 200n },
          { accountId: b.wallet.id, amount: 100n },
        ],
      }),
    );
    expect(grant).toMatchObject({ kind: "signup_grant", memo: "grant" });
    expect(grant.createdAt).toBeInstanceOf(Date);
    const entries = await db().select().from(ledgerEntries).where(eq(ledgerEntries.transactionId, grant.id));
    expect(entries.map((e) => e.amount).sort()).toEqual([-300n, 100n, 200n].sort());
    expect(await balanceOf(a.wallet.id)).toBe(200n);
    expect(await balanceOf(b.wallet.id)).toBe(100n);
    // Other tests post grants in parallel, so only check our own effect is included.
    expect(await balanceOf(funding)).toBeLessThanOrEqual(fundingBefore - 300n);

    const moved = await db().transaction((tx) =>
      postTransaction(tx, {
        kind: "transfer",
        memo: null,
        initiatedBy: a.user.id,
        entries: [
          { accountId: a.wallet.id, amount: -150n },
          { accountId: b.wallet.id, amount: 150n },
        ],
      }),
    );
    const [row] = await db().select().from(ledgerTransactions).where(eq(ledgerTransactions.id, moved.id));
    expect(row).toMatchObject({ kind: "transfer", initiatedBy: a.user.id, memo: null });
    expect(await balanceOf(a.wallet.id)).toBe(50n);
    expect(await balanceOf(b.wallet.id)).toBe(250n);
  });

  it("refuses invalid postings before writing anything", async () => {
    const a = await createUserWithWallet();
    const b = await createUserWithWallet();
    const attempt = (entries: { accountId: string; amount: bigint }[]) =>
      db().transaction((tx) => postTransaction(tx, { kind: "transfer", memo: null, initiatedBy: null, entries }));
    await expect(attempt([{ accountId: a.wallet.id, amount: 1n }])).rejects.toThrow(LedgerError);
    await expect(
      attempt([
        { accountId: a.wallet.id, amount: -1n },
        { accountId: b.wallet.id, amount: 2n },
      ]),
    ).rejects.toThrow(LedgerError);
    const rows = await db().select().from(ledgerEntries).where(eq(ledgerEntries.accountId, b.wallet.id));
    expect(rows).toEqual([]);
  });

  it("leaves overdrafts to the database, which rolls the whole transaction back", async () => {
    const a = await createUserWithWallet();
    const b = await createUserWithWallet();
    await expect(
      db().transaction((tx) =>
        postTransaction(tx, {
          kind: "transfer",
          memo: null,
          initiatedBy: a.user.id,
          entries: [
            { accountId: a.wallet.id, amount: -1n },
            { accountId: b.wallet.id, amount: 1n },
          ],
        }),
      ),
    ).rejects.toThrow();
    const txs = await db().select().from(ledgerTransactions).where(eq(ledgerTransactions.initiatedBy, a.user.id));
    expect(txs).toEqual([]);
    expect(await balanceOf(b.wallet.id)).toBe(0n);
  });
});

describe("GET /api/v1/ledger/check", () => {
  it("is public and reports all four invariants as ok", async () => {
    const res = await GET(new Request("http://localhost:3000/api/v1/ledger/check"), undefined);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as LedgerCheckResponse;
    expect(body.ok).toBe(true);
    expect(new Date(body.checked_at).toISOString()).toBe(body.checked_at);
    expect(body.checks.map((c) => c.name)).toEqual([
      "ledger.sum_zero",
      "ledger.transactions_balanced",
      "accounts.balances_match_entries",
      "wallets.non_negative",
    ]);
    for (const check of body.checks) {
      expect(check.ok).toBe(true);
      expect(check.detail).toMatch(/\d/);
    }
  });
});
