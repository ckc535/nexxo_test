// nexxo-fp: 259d28ac
// Transaction history for one wallet, newest first, with keyset pagination on
// ledger_entries.id (index ledger_entries_account_id_idx covers account_id, id).
import { and, desc, eq, inArray, lt, ne } from "drizzle-orm";
import type { Db, Tx } from "@/server/db/client";
import { accounts, ledgerEntries, ledgerTransactions, users } from "@/server/db/schema";
import { HttpError } from "@/server/http/respond";
import { CURRENCY, toMinorString } from "@/shared/money";
import type { TransactionView, TransactionsResponse } from "@/shared/api";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

/** The opaque cursor is the last entry id of the previous page, base64url encoded. */
export function encodeCursor(entryId: bigint): string {
  return Buffer.from(entryId.toString(), "utf8").toString("base64url");
}

/** Decodes a cursor, or throws HttpError("validation_failed"). null or "" means the first page. */
export function decodeCursor(value: string | null): bigint | null {
  if (value === null || value === "") return null;
  const text = /^[A-Za-z0-9_-]{1,32}$/.test(value) ? Buffer.from(value, "base64url").toString("utf8") : "";
  if (!/^[1-9]\d{0,18}$/.test(text)) {
    throw new HttpError("validation_failed", "Invalid cursor.", { cursor: "Invalid cursor." });
  }
  return BigInt(text);
}

/** Parses the limit query parameter: 1 to 50, default 20. */
export function parseLimit(value: string | null): number {
  if (value === null || value === "") return DEFAULT_PAGE_SIZE;
  if (!/^\d{1,2}$/.test(value) || Number(value) < 1 || Number(value) > MAX_PAGE_SIZE) {
    throw new HttpError("validation_failed", `limit must be 1 to ${MAX_PAGE_SIZE}.`, {
      limit: `Use a number from 1 to ${MAX_PAGE_SIZE}.`,
    });
  }
  return Number(value);
}

/** One page of the user's history. Only entries on the user's own wallet are ever read. */
export async function listTransactions(
  q: Db | Tx,
  userId: string,
  opts: { cursor: bigint | null; limit: number },
): Promise<TransactionsResponse> {
  const [wallet] = await q
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.kind, "user_wallet")));
  if (!wallet) return { items: [], next_cursor: null };

  const rows = await q
    .select({
      entryId: ledgerEntries.id,
      amount: ledgerEntries.amount,
      transactionId: ledgerTransactions.id,
      kind: ledgerTransactions.kind,
      memo: ledgerTransactions.memo,
      createdAt: ledgerTransactions.createdAt,
    })
    .from(ledgerEntries)
    .innerJoin(ledgerTransactions, eq(ledgerTransactions.id, ledgerEntries.transactionId))
    .where(
      and(eq(ledgerEntries.accountId, wallet.id), opts.cursor === null ? undefined : lt(ledgerEntries.id, opts.cursor)),
    )
    .orderBy(desc(ledgerEntries.id))
    .limit(opts.limit + 1);
  const page = rows.slice(0, opts.limit);

  // The other side of each transaction. The system funding account has no user,
  // so the inner join leaves signup grants without a counterparty.
  const others = page.length
    ? await q
        .select({
          transactionId: ledgerEntries.transactionId,
          username: users.username,
          displayName: users.displayName,
        })
        .from(ledgerEntries)
        .innerJoin(accounts, eq(accounts.id, ledgerEntries.accountId))
        .innerJoin(users, eq(users.id, accounts.userId))
        .where(
          and(
            inArray(
              ledgerEntries.transactionId,
              page.map((r) => r.transactionId),
            ),
            ne(ledgerEntries.accountId, wallet.id),
          ),
        )
    : [];
  const counterparties = new Map(others.map((o) => [o.transactionId, o]));

  const items: TransactionView[] = page.map((r) => {
    const other = r.kind === "signup_grant" ? undefined : counterparties.get(r.transactionId);
    return {
      id: r.transactionId,
      kind: r.kind as TransactionView["kind"],
      direction: r.amount < 0n ? "out" : "in",
      amount_minor: toMinorString(r.amount < 0n ? -r.amount : r.amount),
      currency: CURRENCY,
      counterparty: other ? { username: other.username, display_name: other.displayName } : null,
      memo: r.memo,
      created_at: r.createdAt.toISOString(),
    };
  });
  const last = page.at(-1);
  return { items, next_cursor: rows.length > opts.limit && last ? encodeCursor(last.entryId) : null };
}
