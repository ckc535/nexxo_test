// nexxo-fp: d8d95c37
// The one way money moves: a balanced, double-entry ledger transaction.
//
// postTransaction validates the entries in application code (fail fast, clear
// errors) and inserts the transaction and its entries. It never touches
// accounts.balance: the ledger_entries insert trigger does that, and the
// database rejects anything unbalanced, zero or overdrawn at commit
// (migration 0001_ledger_guards).
import type { Tx } from "@/server/db/client";
import { ledgerEntries, ledgerTransactions } from "@/server/db/schema";

export type LedgerKind = "signup_grant" | "transfer";

/** A signed amount in cents: positive credits the account, negative debits it. */
export type PostingEntry = { accountId: string; amount: bigint };

export type PostTransactionInput = {
  kind: LedgerKind;
  memo: string | null;
  initiatedBy: string | null;
  entries: PostingEntry[];
};

export type PostedTransaction = { id: string; kind: LedgerKind; memo: string | null; createdAt: Date };

/** A programming error: the caller asked for a posting that can never be valid. */
export class LedgerError extends Error {
  override name = "LedgerError";
}

/**
 * Checks the double-entry rules: at least 2 entries, no zero amount, no account
 * twice, and a sum of exactly 0. Throws LedgerError otherwise.
 */
export function validateEntries(entries: readonly PostingEntry[]): void {
  if (entries.length < 2) throw new LedgerError(`a ledger transaction needs at least 2 entries, got ${entries.length}`);
  const seen = new Set<string>();
  let sum = 0n;
  for (const entry of entries) {
    if (typeof entry.amount !== "bigint") throw new LedgerError("entry amounts must be bigint cents");
    if (entry.amount === 0n) throw new LedgerError("entry amounts must not be 0");
    if (seen.has(entry.accountId)) throw new LedgerError(`account ${entry.accountId} appears twice`);
    seen.add(entry.accountId);
    sum += entry.amount;
  }
  if (sum !== 0n) throw new LedgerError(`entries must sum to 0, got ${sum}`);
}

/**
 * Inserts a balanced ledger transaction inside the caller's DB transaction.
 * Entries are inserted in account id order, so the balance trigger always locks
 * accounts in the same order and concurrent postings cannot deadlock on them.
 */
export async function postTransaction(tx: Tx, input: PostTransactionInput): Promise<PostedTransaction> {
  validateEntries(input.entries);
  const [row] = await tx
    .insert(ledgerTransactions)
    .values({ kind: input.kind, memo: input.memo, initiatedBy: input.initiatedBy })
    .returning({ id: ledgerTransactions.id, createdAt: ledgerTransactions.createdAt });
  const ordered = [...input.entries].sort((a, b) => (a.accountId < b.accountId ? -1 : 1));
  await tx
    .insert(ledgerEntries)
    .values(ordered.map((e) => ({ transactionId: row.id, accountId: e.accountId, amount: e.amount })));
  return { id: row.id, kind: input.kind, memo: input.memo, createdAt: row.createdAt };
}
