// nexxo-fp: a9f7e472
// Reconciliation: re-checks the ledger invariants from the raw rows. The database
// already enforces them on every write; this proves they still hold.
// All four checks read one snapshot (REPEATABLE READ, read only), so a transfer
// committing in the middle cannot produce a false alarm.
import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import type { LedgerCheck, LedgerCheckResponse } from "@/shared/api";

type Counts = { total: string; bad: string };

export async function runLedgerCheck(q: Db): Promise<LedgerCheckResponse> {
  const checks = await q.transaction(
    async (tx) => {
      const one = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
        (await tx.execute<T>(query)).rows[0];

      // Amounts and counts come back as text: no amount ever passes through a JS number.
      const sum = await one<{ entries: string; total: string }>(
        sql`select count(*)::text as entries, coalesce(sum(amount), 0)::text as total from ledger_entries`,
      );
      const transactions = await one<Counts>(sql`
        select count(*)::text as total,
               count(*) filter (where n < 2 or s <> 0)::text as bad
        from (
          select t.id, count(e.id) as n, coalesce(sum(e.amount), 0) as s
          from ledger_transactions t
          left join ledger_entries e on e.transaction_id = t.id
          group by t.id
        ) per_transaction`);
      const balances = await one<Counts>(sql`
        select count(*)::text as total,
               count(*) filter (where a.balance <> coalesce(e.s, 0))::text as bad
        from accounts a
        left join (select account_id, sum(amount) as s from ledger_entries group by account_id) e
          on e.account_id = a.id`);
      const wallets = await one<Counts>(sql`
        select count(*)::text as total,
               count(*) filter (where balance < 0)::text as bad
        from accounts where kind = 'user_wallet'`);

      const result: LedgerCheck[] = [
        {
          name: "ledger.sum_zero",
          ok: sum.total === "0",
          detail: `${sum.entries} entries sum to ${sum.total}`,
        },
        {
          name: "ledger.transactions_balanced",
          ok: transactions.bad === "0",
          detail: `${transactions.bad} of ${transactions.total} transactions unbalanced or with fewer than 2 entries`,
        },
        {
          name: "accounts.balances_match_entries",
          ok: balances.bad === "0",
          detail: `${balances.bad} of ${balances.total} account balances differ from their entries`,
        },
        {
          name: "wallets.non_negative",
          ok: wallets.bad === "0",
          detail: `${wallets.bad} of ${wallets.total} wallets below 0`,
        },
      ];
      return result;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  return { ok: checks.every((c) => c.ok), checked_at: new Date().toISOString(), checks };
}
