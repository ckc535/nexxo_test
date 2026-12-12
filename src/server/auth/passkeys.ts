// nexxo-fp: 9fbda84c
// Add a passkey to the signed-in account. This is also the second half of
// recovery: in a recovery session, a new passkey upgrades the session to full
// and issues a fresh recovery code (the old one was burned by /recover).
import { eq } from "drizzle-orm";
import { recordAudit } from "@/server/audit/audit";
import { db } from "@/server/db/client";
import { passkeys, users } from "@/server/db/schema";
import { assertSameOrigin, HttpError, parseJson, readCookie, requestContext } from "@/server/http/respond";
import { addPasskeyVerifyRequest, type AddPasskeyResponse } from "@/shared/api";
import { consumeChallenge, storeChallenge } from "./challenges";
import { limitAuthRequest, uniqueViolation } from "./common";
import { challengeCookie, clearChallengeCookie, jsonWithCookies } from "./cookies";
import { issueRecoveryCode } from "./recovery-code";
import { requireSession, sessionCookie, sessionCookieName, upgradeRecoverySession } from "./session";
import { registrationOptions, verifyRegistration, WebAuthnFailure, webauthnUserIdBytes } from "./webauthn";

/** POST /api/v1/auth/passkeys/options (full or recovery session) */
export async function startAddPasskey(req: Request): Promise<Response> {
  assertSameOrigin(req);
  await limitAuthRequest(requestContext(req));
  const session = await requireSession(req, { allowRecovery: true });

  const [user] = await db()
    .select({ webauthnUserId: users.webauthnUserId })
    .from(users)
    .where(eq(users.id, session.user.id));
  const existing = await db()
    .select({ id: passkeys.id, transports: passkeys.transports })
    .from(passkeys)
    .where(eq(passkeys.userId, session.user.id));

  const options = await registrationOptions({
    userName: session.user.username,
    userDisplayName: session.user.displayName,
    // Same user handle as the first passkey, so authenticators see one account.
    userID: webauthnUserIdBytes(user.webauthnUserId),
    excludeCredentialIds: existing,
  });
  const challengeId = await storeChallenge(options.challenge, "add_passkey", { userId: session.user.id });
  return jsonWithCookies(options, [challengeCookie(challengeId)]);
}

/** POST /api/v1/auth/passkeys/verify (full or recovery session) */
export async function finishAddPasskey(req: Request): Promise<Response> {
  assertSameOrigin(req);
  const ctx = requestContext(req);
  await limitAuthRequest(ctx);
  const session = await requireSession(req, { allowRecovery: true });
  const { response } = await parseJson(req, addPasskeyVerifyRequest);

  const challenge = await consumeChallenge(req, "add_passkey");
  if (challenge.userId !== session.user.id) {
    throw new HttpError("challenge_invalid", "This passkey request expired. Please try again.");
  }
  const passkey = await verifyRegistration(response, challenge.challenge);
  const viaRecovery = session.kind === "recovery";

  let result: { recoveryCode: string | null; expiresAt: Date | null };
  try {
    result = await db().transaction(async (tx) => {
      await tx.insert(passkeys).values({
        id: passkey.id,
        userId: session.user.id,
        publicKey: passkey.publicKey,
        counter: passkey.counter,
        transports: passkey.transports,
        deviceType: passkey.deviceType,
        backedUp: passkey.backedUp,
      });
      await recordAudit(tx, {
        action: "auth.passkey_added",
        actorUserId: session.user.id,
        subject: `credential:${passkey.id}`,
        metadata: { via_recovery: viaRecovery, device_type: passkey.deviceType, backed_up: passkey.backedUp },
        ctx,
      });
      if (!viaRecovery) return { recoveryCode: null, expiresAt: null };
      const expiresAt = await upgradeRecoverySession(tx, session.tokenHash);
      const recoveryCode = await issueRecoveryCode(tx, session.user.id);
      await recordAudit(tx, {
        action: "auth.recovery_code_reset",
        actorUserId: session.user.id,
        subject: `user:${session.user.id}`,
        metadata: { reason: "recovery_completed" },
        ctx,
      });
      return { recoveryCode, expiresAt };
    });
  } catch (err) {
    if (uniqueViolation(err) === "passkeys_pkey") throw new WebAuthnFailure("credential already registered");
    throw err;
  }

  const cookies = [clearChallengeCookie()];
  const token = readCookie(req, sessionCookieName());
  // The upgraded session lives longer: refresh the cookie's Max-Age to match.
  if (result.expiresAt && token) cookies.unshift(sessionCookie(token, result.expiresAt));
  const body: AddPasskeyResponse = { recovery_code: result.recoveryCode };
  return jsonWithCookies(body, cookies);
}
