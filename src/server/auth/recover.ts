// nexxo-fp: a14d41c6
// Account recovery: username + recovery code -> a short "recovery" session that
// can only add a passkey. The code is burned on use, and every other session of
// the user is revoked (a lost or stolen device stays signed out). Unknown
// usernames and wrong codes produce the same response, and both are rate limited.
import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { recordAudit } from "@/server/audit/audit";
import { db } from "@/server/db/client";
import { recoveryCodes, sessions, users } from "@/server/db/schema";
import { assertSameOrigin, HttpError, parseJson, requestContext } from "@/server/http/respond";
import { recoverRequest, type RecoverResponse } from "@/shared/api";
import { limitAuthRequest, limitRecoveryAttempt, userView } from "./common";
import { jsonWithCookies } from "./cookies";
import { constantTimeEqual, hashRecoveryCode } from "./recovery-code";
import { createSession, sessionCookie } from "./session";

/** Compared against when there is no usable code, so every path does the same work. */
const DUMMY_HASH = createHash("sha256").update("no recovery code").digest();

/** POST /api/v1/auth/recover */
export async function recover(req: Request): Promise<Response> {
  assertSameOrigin(req);
  const ctx = requestContext(req);
  await limitAuthRequest(ctx);
  const { username, recovery_code } = await parseJson(req, recoverRequest);
  await limitRecoveryAttempt(ctx, username);

  const candidate = hashRecoveryCode(recovery_code);
  const [row] = await db()
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      isDemo: users.isDemo,
      codeHash: recoveryCodes.codeHash,
    })
    .from(users)
    .leftJoin(recoveryCodes, and(eq(recoveryCodes.userId, users.id), isNull(recoveryCodes.usedAt)))
    .where(eq(users.username, username))
    .limit(1);

  const stored = row?.codeHash ?? DUMMY_HASH;
  const matches = constantTimeEqual(candidate, stored) && !!row?.codeHash && !row.isDemo;

  const session = matches
    ? await db().transaction(async (tx) => {
        // Burn the code atomically: of two concurrent uses, only one gets a row back.
        const burned = await tx
          .update(recoveryCodes)
          .set({ usedAt: sql`now()` })
          .where(
            and(eq(recoveryCodes.userId, row!.id), isNull(recoveryCodes.usedAt), eq(recoveryCodes.codeHash, candidate)),
          )
          .returning({ userId: recoveryCodes.userId });
        if (burned.length === 0) return null;
        // Whoever holds an old session (maybe the lost device) is signed out now.
        const revoked = await tx
          .update(sessions)
          .set({ revokedAt: sql`now()` })
          .where(and(eq(sessions.userId, row!.id), isNull(sessions.revokedAt)))
          .returning({ userId: sessions.userId });
        const s = await createSession(tx, row!.id, "recovery", ctx);
        await recordAudit(tx, {
          action: "auth.recover",
          actorUserId: row!.id,
          subject: `user:${row!.id}`,
          ctx,
          metadata: { revoked_sessions: revoked.length },
        });
        return s;
      })
    : null;

  if (!session) {
    await recordAudit(db(), {
      action: "auth.recover_failed",
      actorUserId: null,
      subject: `username:${username}`,
      ctx,
    });
    throw new HttpError("recovery_failed", "That username and recovery code do not match.");
  }

  const body: RecoverResponse = { user: userView(row!), session_kind: "recovery" };
  return jsonWithCookies(body, [sessionCookie(session.token, session.expiresAt)]);
}
