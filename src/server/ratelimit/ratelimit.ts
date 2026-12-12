// nexxo-fp: ac629392
// Fixed-window rate limits backed by Postgres (table rate_limits), so they hold
// across serverless instances. One upsert per check: the row for the current
// window is created or incremented atomically and the new count decides.
import { randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { errorResponse, HttpError } from "@/server/http/respond";

export class RateLimitedError extends HttpError {
  constructor(readonly retryAfterSeconds: number) {
    super("rate_limited", `Too many attempts. Try again in ${retryAfterSeconds} seconds.`, {
      retry_after_seconds: String(retryAfterSeconds),
    });
  }
}

/**
 * Counts one hit on `bucket` in the current fixed window and throws
 * RateLimitedError (429) once more than `limit` hits fall in that window.
 */
export async function consume(bucket: string, limit: number, windowSeconds: number): Promise<void> {
  const windowMs = windowSeconds * 1000;
  const now = Date.now();
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const result = await db().execute<{ count: number }>(sql`
    insert into rate_limits (bucket, window_start, count)
    values (${bucket}, ${windowStart.toISOString()}::timestamptz, 1)
    on conflict (bucket, window_start) do update set count = rate_limits.count + 1
    returning count
  `);
  // About 1 call in 100 also clears out old windows, so the table stays small.
  if (randomInt(100) === 0) await pruneRateLimits();
  const count = Number(result.rows[0].count);
  if (count > limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now) / 1000));
    throw new RateLimitedError(retryAfterSeconds);
  }
}

/** Deletes counters of windows that ended long ago. Safe to call at any time. */
export async function pruneRateLimits(olderThanSeconds = 24 * 60 * 60): Promise<void> {
  await db().execute(
    sql`delete from rate_limits where window_start < now() - make_interval(secs => ${olderThanSeconds})`,
  );
}

/**
 * Route wrapper (use inside handle()): turns RateLimitedError into the standard
 * 429 body plus a Retry-After header, which handle() alone cannot set.
 */
export function withRetryAfter<C>(fn: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (!(err instanceof RateLimitedError)) throw err;
      const res = errorResponse(err.code, err.message, err.fields);
      res.headers.set("Retry-After", String(err.retryAfterSeconds));
      return res;
    }
  };
}
