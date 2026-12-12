// nexxo-fp: 883699f0
// Sign in with a discoverable passkey. No username is typed: the credential id
// in the assertion identifies the passkey, and through it the user.
import { eq, sql } from "drizzle-orm";
import { recordAudit } from "@/server/audit/audit";
import { db } from "@/server/db/client";
import { passkeys, users } from "@/server/db/schema";
import { assertSameOrigin, parseJson, requestContext, type RequestContext } from "@/server/http/respond";
import { loginVerifyRequest, type LoginVerifyResponse } from "@/shared/api";
import { consumeChallenge, storeChallenge } from "./challenges";
import { limitAuthRequest, userView } from "./common";
import { challengeCookie, clearChallengeCookie, jsonWithCookies } from "./cookies";
import { createSession, sessionCookie } from "./session";
import { authenticationOptions, verifyAuthentication, WebAuthnFailure } from "./webauthn";

/** POST /api/v1/auth/login/options */
export async function startLogin(req: Request): Promise<Response> {
  assertSameOrigin(req);
  await limitAuthRequest(requestContext(req));
  const options = await authenticationOptions();
  const challengeId = await storeChallenge(options.challenge, "login");
  return jsonWithCookies(options, [challengeCookie(challengeId)]);
}

/** POST /api/v1/auth/login/verify */
export async function finishLogin(req: Request): Promise<Response> {
  assertSameOrigin(req);
  const ctx = requestContext(req);
  await limitAuthRequest(ctx);
  const { response } = await parseJson(req, loginVerifyRequest);
  const challenge = await consumeChallenge(req, "login");

  const credentialId = typeof response.id === "string" && response.id.length <= 1024 ? response.id : null;
  const [row] = credentialId
    ? await db()
        .select({
          passkeyId: passkeys.id,
          publicKey: passkeys.publicKey,
          counter: passkeys.counter,
          transports: passkeys.transports,
          userId: users.id,
          username: users.username,
          displayName: users.displayName,
          webauthnUserId: users.webauthnUserId,
          isDemo: users.isDemo,
        })
        .from(passkeys)
        .innerJoin(users, eq(users.id, passkeys.userId))
        .where(eq(passkeys.id, credentialId))
        .limit(1)
    : [];
  if (!row) return fail(ctx, null, "unknown credential", credentialId);
  if (row.isDemo) return fail(ctx, row.userId, "demo user", credentialId);
  // For discoverable credentials the user handle must be the one we assigned to this user.
  const userHandle = response.response?.userHandle;
  if (userHandle != null && userHandle !== row.webauthnUserId) {
    return fail(ctx, row.userId, "user handle mismatch", credentialId);
  }

  let verified;
  try {
    verified = await verifyAuthentication(response, challenge.challenge, {
      id: row.passkeyId,
      publicKey: row.publicKey,
      counter: row.counter,
      transports: row.transports,
    });
  } catch (err) {
    if (err instanceof WebAuthnFailure) return fail(ctx, row.userId, err.reason, credentialId);
    throw err;
  }

  const session = await db().transaction(async (tx) => {
    // Clone detection: the stored counter only moves forward. Authenticators that
    // do not count (synced passkeys) always report 0, which is allowed.
    const updated = await tx
      .update(passkeys)
      .set({
        counter: verified.newCounter,
        backedUp: verified.backedUp,
        deviceType: verified.deviceType,
        lastUsedAt: new Date(),
      })
      .where(
        sql`${passkeys.id} = ${row.passkeyId} and (${passkeys.counter} < ${verified.newCounter} or (${passkeys.counter} = 0 and ${verified.newCounter} = 0))`,
      )
      .returning({ id: passkeys.id });
    if (updated.length === 0) return null;
    const s = await createSession(tx, row.userId, "full", ctx);
    await recordAudit(tx, {
      action: "auth.login",
      actorUserId: row.userId,
      subject: `credential:${row.passkeyId}`,
      ctx,
    });
    return s;
  });
  if (!session) return fail(ctx, row.userId, "counter did not increase", credentialId);

  const body: LoginVerifyResponse = {
    user: userView({ id: row.userId, username: row.username, displayName: row.displayName }),
  };
  return jsonWithCookies(body, [sessionCookie(session.token, session.expiresAt), clearChallengeCookie()]);
}

async function fail(
  ctx: RequestContext,
  userId: string | null,
  reason: string,
  credentialId: string | null,
): Promise<never> {
  await recordAudit(db(), {
    action: "auth.login_failed",
    actorUserId: userId,
    subject: credentialId ? `credential:${credentialId.slice(0, 200)}` : undefined,
    metadata: { reason },
    ctx,
  });
  throw new WebAuthnFailure(reason);
}
