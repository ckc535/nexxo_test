// nexxo-fp: 84a42f21
// Server-side sessions.
//
// The browser holds a 256-bit random token in an HttpOnly cookie. The database
// stores only SHA-256(token): a leaked sessions table cannot be replayed. A fast
// hash is enough because the token has 256 bits of entropy (slow hashes are for
// low-entropy secrets such as passwords).
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, type Db, type Tx } from "@/server/db/client";
import { sessions, users } from "@/server/db/schema";
import { isSecureOrigin } from "@/server/env";
import { HttpError, readCookie, type RequestContext } from "@/server/http/respond";

export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
/** Recovery sessions only allow registering a new passkey, so they are short. */
export const RECOVERY_SESSION_TTL_SECONDS = 15 * 60;

export type SessionKind = "full" | "recovery";

export type CurrentSession = {
  tokenHash: Buffer;
  kind: SessionKind;
  user: { id: string; username: string; displayName: string };
};

/** "__Host-" pins the cookie to this exact host over https; plain name on http://localhost. */
export function sessionCookieName(): string {
  return isSecureOrigin() ? "__Host-session" : "session";
}

export function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

/** Creates a session and returns the raw token (only ever sent to the browser). */
export async function createSession(
  q: Db | Tx,
  userId: string,
  kind: SessionKind,
  ctx?: RequestContext,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const ttl = kind === "full" ? SESSION_TTL_SECONDS : RECOVERY_SESSION_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttl * 1000);
  await q.insert(sessions).values({
    tokenHash: hashToken(token),
    userId,
    kind,
    expiresAt,
    ip: ctx?.ip ?? null,
    userAgent: ctx?.userAgent ?? null,
  });
  return { token, expiresAt };
}

/** Set-Cookie value for a new session. */
export function sessionCookie(token: string, expiresAt: Date): string {
  const secure = isSecureOrigin() ? "; Secure" : "";
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  return `${sessionCookieName()}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearSessionCookie(): string {
  const secure = isSecureOrigin() ? "; Secure" : "";
  return `${sessionCookieName()}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/** Looks up the caller's session: valid, unrevoked and unexpired, or null. */
export async function getSession(req: Request): Promise<CurrentSession | null> {
  const token = readCookie(req, sessionCookieName());
  if (!token || token.length > 128) return null;
  const tokenHash = hashToken(token);
  const [row] = await db()
    .select({
      kind: sessions.kind,
      userId: users.id,
      username: users.username,
      displayName: users.displayName,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;
  return {
    tokenHash,
    kind: row.kind as SessionKind,
    user: { id: row.userId, username: row.username, displayName: row.displayName },
  };
}

/**
 * The caller's session, or HttpError 401. Recovery sessions are rejected with 403
 * unless `allowRecovery` is set (only the add-passkey and /me endpoints set it).
 */
export async function requireSession(req: Request, opts: { allowRecovery?: boolean } = {}): Promise<CurrentSession> {
  const session = await getSession(req);
  if (!session) throw new HttpError("unauthenticated", "Sign in to continue.");
  if (session.kind === "recovery" && !opts.allowRecovery) {
    throw new HttpError("forbidden", "Add a new passkey to finish recovering your account.");
  }
  return session;
}

export async function revokeSession(q: Db | Tx, tokenHash: Buffer): Promise<void> {
  await q.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, tokenHash));
}

/** Turns a recovery session into a full one (after the user registered a new passkey). */
export async function upgradeRecoverySession(q: Db | Tx, tokenHash: Buffer): Promise<Date> {
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await q.update(sessions).set({ kind: "full", expiresAt }).where(eq(sessions.tokenHash, tokenHash));
  return expiresAt;
}
