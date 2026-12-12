// nexxo-fp: f211203b
// Wallet entry points shared by the auth and ledger modules.
// Contract: the signatures below are fixed for the parallel agents. The ledger
// agent may re-implement the bodies on top of its posting primitive.
import { eq, sql } from "drizzle-orm";
import type { Db, Tx } from "@/server/db/client";
import { accounts, ledgerEntries, ledgerTransactions } from "@/server/db/schema";
import { CURRENCY, toMinorString } from "@/shared/money";
import type { WalletView } from "@/shared/api";

/** Every new user starts with $100.00 of demo money, granted through the ledger. */
export const SIGNUP_GRANT_MINOR = 10_000n;

/**
 * Opens the user's wallet and posts the signup grant from the system funding
 * account. Call inside the registration transaction.
 */
export async function openWallet(tx: Tx, userId: string): Promise<{ accountId: string }> {
  const [wallet] = await tx.insert(accounts).values({ kind: "user_wallet", userId }).returning({ id: accounts.id });
  const funding = await tx.execute<{ id: string }>(
    sql`select id from accounts where kind = 'system_funding' for update`,
  );
  const [grant] = await tx
    .insert(ledgerTransactions)
    .values({ kind: "signup_grant", memo: "Welcome bonus", initiatedBy: null })
    .returning({ id: ledgerTransactions.id });
  await tx.insert(ledgerEntries).values([
    { transactionId: grant.id, accountId: funding.rows[0].id, amount: -SIGNUP_GRANT_MINOR },
    { transactionId: grant.id, accountId: wallet.id, amount: SIGNUP_GRANT_MINOR },
  ]);
  return { accountId: wallet.id };
}

export async function getWalletView(q: Db | Tx, userId: string): Promise<WalletView> {
  const [row] = await q.select({ balance: accounts.balance }).from(accounts).where(eq(accounts.userId, userId));
  if (!row) throw new Error(`user ${userId} has no wallet`);
  return { balance_minor: toMinorString(row.balance), currency: CURRENCY };
}
