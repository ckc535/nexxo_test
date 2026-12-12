// nexxo-fp: 6db27b5c
// Sign up: username + new passkey. The user, passkey, wallet (with signup
// grant), recovery code, session and audit event are written in one transaction.
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { recordAudit } from "@/server/audit/audit";
import { db } from "@/server/db/client";
import { passkeys, users } from "@/server/db/schema";
import { assertSameOrigin, HttpError, parseJson, requestContext } from "@/server/http/respond";
import { openWallet } from "@/server/wallet/wallet";
import { registerOptionsRequest, registerVerifyRequest, type RegisterVerifyResponse } from "@/shared/api";
import { consumeChallenge, storeChallenge } from "./challenges";
import { limitAuthRequest, uniqueViolation, userView } from "./common";
import { challengeCookie, clearChallengeCookie, jsonWithCookies } from "./cookies";
import { issueRecoveryCode } from "./recovery-code";
import { createSession, sessionCookie } from "./session";
import { registrationOptions, verifyRegistration, WebAuthnFailure, webauthnUserIdBytes } from "./webauthn";

function usernameTaken(): HttpError {
  return new HttpError("username_taken", "That username is taken.", { username: "That username is taken." });
}

/** POST /api/v1/auth/register/options */
export async function startRegistration(req: Request): Promise<Response> {
  assertSameOrigin(req);
  await limitAuthRequest(requestContext(req));
  const { username, display_name } = await parseJson(req, registerOptionsRequest);

  const [existing] = await db().select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
  if (existing) throw usernameTaken();

  const webauthnUserId = randomBytes(16).toString("base64url");
  const options = await registrationOptions({
    userName: username,
    userDisplayName: display_name,
    userID: webauthnUserIdBytes(webauthnUserId),
  });
  const challengeId = await storeChallenge(options.challenge, "register", {
    context: { username, display_name, webauthn_user_id: webauthnUserId },
  });
  return jsonWithCookies(options, [challengeCookie(challengeId)]);
}

/** POST /api/v1/auth/register/verify */
export async function finishRegistration(req: Request): Promise<Response> {
  assertSameOrigin(req);
  const ctx = requestContext(req);
  await limitAuthRequest(ctx);
  const { response } = await parseJson(req, registerVerifyRequest);

  const challenge = await consumeChallenge(req, "register");
  const context = challenge.context;
  if (!context?.username || !context.display_name || !context.webauthn_user_id) {
    throw new HttpError("challenge_invalid", "This sign-up attempt expired. Please try again.");
  }
  const passkey = await verifyRegistration(response, challenge.challenge);

  try {
    const result = await db().transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          username: context.username,
          displayName: context.display_name,
          webauthnUserId: context.webauthn_user_id,
        })
        .returning();
      await tx.insert(passkeys).values({
        id: passkey.id,
        userId: user.id,
        publicKey: passkey.publicKey,
        counter: passkey.counter,
        transports: passkey.transports,
        deviceType: passkey.deviceType,
        backedUp: passkey.backedUp,
      });
      await openWallet(tx, user.id);
      const recoveryCode = await issueRecoveryCode(tx, user.id);
      const session = await createSession(tx, user.id, "full", ctx);
      await recordAudit(tx, {
        action: "auth.register",
        actorUserId: user.id,
        subject: `user:${user.id}`,
        metadata: { credential_id: passkey.id, device_type: passkey.deviceType, backed_up: passkey.backedUp },
        ctx,
      });
      return { user, recoveryCode, session };
    });
    const body: RegisterVerifyResponse = { user: userView(result.user), recovery_code: result.recoveryCode };
    return jsonWithCookies(body, [
      sessionCookie(result.session.token, result.session.expiresAt),
      clearChallengeCookie(),
    ]);
  } catch (err) {
    const constraint = uniqueViolation(err);
    if (constraint === "users_username_key") throw usernameTaken();
    if (constraint === "passkeys_pkey") throw new WebAuthnFailure("credential already registered");
    throw err;
  }
}
