// nexxo-fp: 175613f2
// GET /api/v1/transactions?cursor=<opaque>&limit=<1..50>: the caller's history, newest first.
import { handle, json } from "@/server/http/respond";
import { requireSession } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { decodeCursor, listTransactions, parseLimit } from "@/server/ledger/history";

export const GET = handle(async (req) => {
  const session = await requireSession(req);
  const params = new URL(req.url).searchParams;
  const page = await listTransactions(db(), session.user.id, {
    cursor: decodeCursor(params.get("cursor")),
    limit: parseLimit(params.get("limit")),
  });
  return json(page, { headers: { "cache-control": "no-store" } });
});
