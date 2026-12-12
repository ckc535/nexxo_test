// nexxo-fp: 2e914c33
// POST /api/v1/transfers: send money to another user. Requires a full session,
// a same-origin request and an Idempotency-Key header. Rate limited per user.
import { assertSameOrigin, handle, HttpError, json, parseJson, requestContext } from "@/server/http/respond";
import { requireSession } from "@/server/auth/session";
import { readIdempotencyKey, transferRequestHash } from "@/server/ledger/idempotency";
import { transfer } from "@/server/ledger/transfer";
import { parseAmount } from "@/shared/money";
import { transferRequest } from "@/shared/api";
import { consume, withRetryAfter } from "@/server/ratelimit/ratelimit";

/** Per-user cap on transfer requests (replays included). Generous for people, a brake on scripts. */
const TRANSFER_LIMIT_PER_MINUTE = 60;

export const POST = handle(
  withRetryAfter(async (req) => {
    const session = await requireSession(req);
    assertSameOrigin(req);
    await consume(`transfer:user:${session.user.id}`, TRANSFER_LIMIT_PER_MINUTE, 60);
    const idempotencyKey = readIdempotencyKey(req);
    const body = await parseJson(req, transferRequest);
    const amount = parseAmount(body.amount);
    if (!amount.ok) throw new HttpError("validation_failed", amount.reason, { amount: amount.reason });
    const memo = body.memo ? body.memo : null;

    const outcome = await transfer(
      {
        fromUserId: session.user.id,
        toUsername: body.to,
        amountMinor: amount.minor,
        memo,
        idempotencyKey,
        requestHash: transferRequestHash({ to: body.to, amountMinor: amount.minor, memo }),
      },
      requestContext(req),
    );
    const headers = new Headers({ "cache-control": "no-store" });
    if (outcome.replayed) headers.set("idempotent-replayed", "true");
    return json(outcome.body, { status: outcome.status, headers });
  }),
);
