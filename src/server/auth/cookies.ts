// nexxo-fp: b89daadc
// Cookie helpers for the auth flows. The session cookie itself is built by session.ts.
import { isSecureOrigin } from "@/server/env";
import { CHALLENGE_TTL_SECONDS } from "./config";

/** "__Host-" pins the cookie to this exact host over https; plain name on http://localhost. */
export function challengeCookieName(): string {
  return isSecureOrigin() ? "__Host-challenge" : "challenge";
}

/**
 * Holds only the challenge row id, never the challenge itself. SameSite=Strict:
 * the ceremony always runs as same-origin fetches.
 */
export function challengeCookie(challengeId: string): string {
  const secure = isSecureOrigin() ? "; Secure" : "";
  return `${challengeCookieName()}=${challengeId}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${CHALLENGE_TTL_SECONDS}${secure}`;
}

export function clearChallengeCookie(): string {
  const secure = isSecureOrigin() ? "; Secure" : "";
  return `${challengeCookieName()}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

/**
 * JSON response with any number of Set-Cookie headers. Auth responses carry
 * secrets (recovery codes) or per-user data, so they are never cached.
 */
export function jsonWithCookies(data: unknown, cookies: string[], status = 200): Response {
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return Response.json(data, { status, headers });
}

export function emptyWithCookies(cookies: string[], status = 204): Response {
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status, headers });
}
