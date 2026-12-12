// nexxo-fp: f4cebe50
// GET /api/v1/ledger/check (public): the ledger reconciliation invariants.
// Always 200: the `ok` field says whether every check passed.
import { handle, json } from "@/server/http/respond";
import { db } from "@/server/db/client";
import { runLedgerCheck } from "@/server/ledger/check";

export const GET = handle(async () => {
  return json(await runLedgerCheck(db()), { headers: { "cache-control": "no-store" } });
});
