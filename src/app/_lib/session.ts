// nexxo-fp: d47fcf0b
// Server-side session lookup for page routing (redirects before any HTML is sent).
// Uses the shared getSession() from the auth contract, fed with the request's
// Cookie header. The API stays the source of truth: client views still handle
// 401 and 403 from /api/v1 (for example a session that expires while open).
import { headers } from "next/headers";
import { getSession } from "@/server/auth/session";

export type PageSession =
  | { status: "none" }
  | { status: "full" | "recovery"; username: string; displayName: string }
  /** The lookup failed (e.g. the database is down). Do not redirect; let the page show its error state. */
  | { status: "unknown" };

export async function pageSession(): Promise<PageSession> {
  const cookie = (await headers()).get("cookie");
  if (!cookie) return { status: "none" };
  try {
    const session = await getSession(new Request("http://localhost/", { headers: { cookie } }));
    if (!session) return { status: "none" };
    return { status: session.kind, username: session.user.username, displayName: session.user.displayName };
  } catch (err) {
    console.error(JSON.stringify({ level: "error", where: "pageSession", error: String(err) }));
    return { status: "unknown" };
  }
}
