// nexxo-fp: b9197789
// Single-use WebAuthn challenges. The row id lives in an HttpOnly cookie, which
// binds the ceremony to the browser that started it. Consuming is one atomic
// UPDATE ... WHERE used_at IS NULL, so two concurrent verifies cannot both win.
import { randomBytes, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { authChallenges } from "@/server/db/schema";
import { HttpError, readCookie } from "@/server/http/respond";
import { CHALLENGE_TTL_SECONDS } from "./config";
import { challengeCookieName } from "./cookies";

export type ChallengePurpose = "register" | "login" | "add_passkey";

export type ConsumedChallenge = {
  id: string;
  challenge: string;
  purpose: ChallengePurpose;
  userId: string | null;
  context: Record<string, string> | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 32 random bytes, base64url: the value the authenticator signs. */
export function newChallengeBytes(): Uint8Array<ArrayBuffer> {
  return new Uint8Array(randomBytes(32));
}

/** Stores a challenge (as returned in the options JSON) and returns its row id for the cookie. */
export async function storeChallenge(
  challenge: string,
  purpose: ChallengePurpose,
  opts: { userId?: string; context?: Record<string, string> } = {},
): Promise<string> {
  const [row] = await db()
    .insert(authChallenges)
    .values({
      challenge,
      purpose,
      userId: opts.userId ?? null,
      context: opts.context ?? null,
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_SECONDS * 1000),
    })
    .returning({ id: authChallenges.id });
  // About 1 call in 100 also deletes challenges that expired over a day ago.
  if (randomInt(100) === 0) {
    await db().execute(sql`delete from auth_challenges where expires_at < now() - interval '1 day'`);
  }
  return row.id;
}

/**
 * Marks the request's challenge used and returns it. Missing, malformed,
 * expired, already used or wrong-purpose challenges all raise challenge_invalid.
 * A wrong-purpose challenge is still burned.
 */
export async function consumeChallenge(req: Request, purpose: ChallengePurpose): Promise<ConsumedChallenge> {
  const id = readCookie(req, challengeCookieName());
  if (!id || !UUID_RE.test(id)) throw invalid();
  const result = await db().execute<{
    id: string;
    challenge: string;
    purpose: ChallengePurpose;
    user_id: string | null;
    context: Record<string, string> | null;
  }>(sql`
    update auth_challenges set used_at = now()
    where id = ${id} and used_at is null and expires_at > now()
    returning id, challenge, purpose, user_id, context
  `);
  const row = result.rows[0];
  if (!row || row.purpose !== purpose) throw invalid();
  return { id: row.id, challenge: row.challenge, purpose: row.purpose, userId: row.user_id, context: row.context };
}

function invalid(): HttpError {
  return new HttpError("challenge_invalid", "This sign-in attempt expired. Please try again.");
}
