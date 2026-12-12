// nexxo-fp: 0dda43e0
// Small helpers shared by the auth flows.
import type { RequestContext } from "@/server/http/respond";
import { consume } from "@/server/ratelimit/ratelimit";
import type { UserView } from "@/shared/api";

/** Every auth POST: 30 requests per minute per client IP. */
export async function limitAuthRequest(ctx: RequestContext): Promise<void> {
  await consume(`auth:ip:${ctx.ip}`, 30, 60);
}

/** Recovery attempts: 5 per 15 minutes, per IP and per username. */
export async function limitRecoveryAttempt(ctx: RequestContext, username: string): Promise<void> {
  await consume(`recover:ip:${ctx.ip}`, 5, 15 * 60);
  await consume(`recover:user:${username}`, 5, 15 * 60);
}

export function userView(u: { id: string; username: string; displayName: string }): UserView {
  return { id: u.id, username: u.username, display_name: u.displayName };
}

/** The constraint name when `err` (or a cause) is a Postgres unique violation (23505), else null. */
export function uniqueViolation(err: unknown): string | null {
  for (let e = err as { code?: string; constraint?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === "23505") return e.constraint ?? "";
  }
  return null;
}
