// nexxo-fp: 2356fe68
// Wallet to wallet transfers (docs/plan.md section 4). Everything happens in one
// READ COMMITTED transaction:
//   1. claim the Idempotency-Key row (a concurrent duplicate waits on it, then replays);
//   2. lock both wallets with SELECT ... FOR UPDATE in account id order (no deadlocks);
//   3. reject a self transfer, an unknown recipient or missing funds;
//   4. post the balanced ledger transaction and an audit event;
//   5. store the response on the idempotency row, so retries get the same answer.
// Business rejections (422) are stored and replayed too. Validation errors (400)
// happen before this function and are never stored.
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, type Tx } from "@/server/db/client";
import { accounts, idempotencyKeys, users } from "@/server/db/schema";
import { recordAudit } from "@/server/audit/audit";
import { HttpError, type RequestContext } from "@/server/http/respond";
import { getWalletView } from "@/server/wallet/wallet";
import { postTransaction } from "@/server/ledger/post";
import { CURRENCY, toMinorString } from "@/shared/money";
import type { ApiError, ErrorCode, TransferResponse } from "@/shared/api";

export type TransferInput = {
  fromUserId: string;
  /** Already normalized by usernameSchema (trimmed, lowercase). */
  toUsername: string;
  amountMinor: bigint;
  memo: string | null;
  idempotencyKey: string;
  /** transferRequestHash() of the request: the same key with another body is refused. */
  requestHash: string;
};

export type TransferOutcome = {
  status: number;
  body: TransferResponse | ApiError;
  /** True when the response was replayed from an earlier request with the same key. */
  replayed: boolean;
};

type BusinessError = Extract<ErrorCode, "insufficient_funds" | "recipient_not_found" | "self_transfer">;

const MESSAGES: Record<BusinessError, string> = {
  insufficient_funds: "Your balance is too low for this transfer.",
  recipient_not_found: "No user has that username.",
  self_transfer: "You cannot send money to yourself.",
};

export async function transfer(input: TransferInput, ctx: RequestContext): Promise<TransferOutcome> {
  if (input.amountMinor <= 0n) throw new HttpError("validation_failed", "The amount must be more than 0.");

  return db().transaction(async (tx) => {
    // 1. Claim the key. If another request holds it, this waits for that request
    // to commit or roll back (unique index), then does nothing.
    const claimed = await tx
      .insert(idempotencyKeys)
      .values({ userId: input.fromUserId, key: input.idempotencyKey, requestHash: input.requestHash })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });

    if (claimed.length === 0) return replay(tx, input);

    const outcome = await execute(tx, input, ctx);

    // 6. Store the response. The body is returned as read back from jsonb, so the
    // first response and every replay are byte for byte identical.
    const [stored] = await tx
      .update(idempotencyKeys)
      .set({ responseStatus: outcome.status, responseBody: outcome.body })
      .where(and(eq(idempotencyKeys.userId, input.fromUserId), eq(idempotencyKeys.key, input.idempotencyKey)))
      .returning({ body: idempotencyKeys.responseBody });
    return { status: outcome.status, body: stored.body as TransferResponse | ApiError, replayed: false };
  });
}

async function replay(tx: Tx, input: TransferInput): Promise<TransferOutcome> {
  const [row] = await tx
    .select({
      requestHash: idempotencyKeys.requestHash,
      status: idempotencyKeys.responseStatus,
      body: idempotencyKeys.responseBody,
    })
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.userId, input.fromUserId), eq(idempotencyKeys.key, input.idempotencyKey)));
  if (row && row.requestHash !== input.requestHash) {
    throw new HttpError("idempotency_key_reused", "This Idempotency-Key was already used for a different transfer.");
  }
  // The row is written and completed in one transaction, so a visible row always
  // has a response. This guards against a future change breaking that.
  if (!row || row.status === null) {
    throw new HttpError("idempotency_in_progress", "A request with this Idempotency-Key is still in progress.");
  }
  return { status: row.status, body: row.body as TransferResponse | ApiError, replayed: true };
}

async function execute(
  tx: Tx,
  input: TransferInput,
  ctx: RequestContext,
): Promise<{ status: number; body: TransferResponse | ApiError }> {
  const reject = async (code: BusinessError) => {
    await recordAudit(tx, {
      action: "wallet.transfer_rejected",
      actorUserId: input.fromUserId,
      subject: input.toUsername,
      metadata: { code, to: input.toUsername, amount_minor: toMinorString(input.amountMinor) },
      ctx,
    });
    const body: ApiError = { error: { code, message: MESSAGES[code] } };
    return { status: 422, body };
  };

  const [recipient] = await tx
    .select({ id: users.id, username: users.username, displayName: users.displayName })
    .from(users)
    .where(eq(users.username, input.toUsername));
  if (!recipient) return reject("recipient_not_found");
  if (recipient.id === input.fromUserId) return reject("self_transfer");

  // 2. Lock both wallets in account id order, so two opposite transfers between the
  // same users always lock in the same order and cannot deadlock.
  const wallets = await tx
    .select({ id: accounts.id, userId: accounts.userId, balance: accounts.balance })
    .from(accounts)
    .where(and(eq(accounts.kind, "user_wallet"), inArray(accounts.userId, [input.fromUserId, recipient.id])))
    .orderBy(asc(accounts.id))
    .for("update");
  const from = wallets.find((w) => w.userId === input.fromUserId);
  const to = wallets.find((w) => w.userId === recipient.id);
  if (!from) throw new Error(`user ${input.fromUserId} has no wallet`);
  if (!to) return reject("recipient_not_found");

  // 3. The balance is read under the row lock, so no concurrent transfer can spend it too.
  if (from.balance < input.amountMinor) return reject("insufficient_funds");

  // 4. Post. The DB triggers update both balances and re-check every invariant.
  const posted = await postTransaction(tx, {
    kind: "transfer",
    memo: input.memo,
    initiatedBy: input.fromUserId,
    entries: [
      { accountId: from.id, amount: -input.amountMinor },
      { accountId: to.id, amount: input.amountMinor },
    ],
  });
  await recordAudit(tx, {
    action: "wallet.transfer",
    actorUserId: input.fromUserId,
    subject: posted.id,
    metadata: { to_user_id: recipient.id, amount_minor: toMinorString(input.amountMinor) },
    ctx,
  });

  const body: TransferResponse = {
    transaction: {
      id: posted.id,
      kind: "transfer",
      direction: "out",
      amount_minor: toMinorString(input.amountMinor),
      currency: CURRENCY,
      counterparty: { username: recipient.username, display_name: recipient.displayName },
      memo: posted.memo,
      created_at: posted.createdAt.toISOString(),
    },
    wallet: await getWalletView(tx, input.fromUserId),
  };
  return { status: 201, body };
}
