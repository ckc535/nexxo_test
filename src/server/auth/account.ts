// nexxo-fp: 52c71f95
// Signed-in account endpoints: logout, new recovery code, and /me.
import { count, eq } from "drizzle-orm";
import { recordAudit } from "@/server/audit/audit";
import { db } from "@/server/db/client";
import { passkeys } from "@/server/db/schema";
import { assertSameOrigin, requestContext } from "@/server/http/respond";
import { getWalletView } from "@/server/wallet/wallet";
import type { MeResponse, RecoveryCodeResponse } from "@/shared/api";
import { limitAuthRequest, userView } from "./common";
import { emptyWithCookies, jsonWithCookies } from "./cookies";
import { issueRecoveryCode } from "./recovery-code";
import { clearSessionCookie, getSession, requireSession, revokeSession } from "./session";

/** POST /api/v1/auth/logout -> 204. Idempotent: without a session it only clears the cookie. */
export async function logout(req: Request): Promise<Response> {
  assertSameOrigin(req);
  const ctx = requestContext(req);
  await limitAuthRequest(ctx);
  const session = await getSession(req);
  if (session) {
    await db().transaction(async (tx) => {
      await revokeSession(tx, session.tokenHash);
      await recordAudit(tx, { action: "auth.logout", actorUserId: session.user.id, ctx });
    });
  }
  return emptyWithCookies([clearSessionCookie()]);
}

/** POST /api/v1/auth/recovery-code (full session only): replaces the code, shows the new one once. */
export async function resetRecoveryCode(req: Request): Promise<Response> {
  assertSameOrigin(req);
  const ctx = requestContext(req);
  await limitAuthRequest(ctx);
  const session = await requireSession(req);
  const code = await db().transaction(async (tx) => {
    const c = await issueRecoveryCode(tx, session.user.id);
    await recordAudit(tx, {
      action: "auth.recovery_code_reset",
      actorUserId: session.user.id,
      subject: `user:${session.user.id}`,
      ctx,
    });
    return c;
  });
  const body: RecoveryCodeResponse = { recovery_code: code };
  return jsonWithCookies(body, []);
}

/** GET /api/v1/me (full or recovery session) */
export async function me(req: Request): Promise<Response> {
  const session = await requireSession(req, { allowRecovery: true });
  const [wallet, [{ n }]] = await Promise.all([
    getWalletView(db(), session.user.id),
    db().select({ n: count() }).from(passkeys).where(eq(passkeys.userId, session.user.id)),
  ]);
  const body: MeResponse = {
    user: userView(session.user),
    session_kind: session.kind,
    wallet,
    passkey_count: Number(n),
  };
  return jsonWithCookies(body, []);
}
