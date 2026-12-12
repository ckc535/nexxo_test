// nexxo-fp: 89b7def5
// Test data builders. Every test makes its own users, so test files can run in
// parallel against one database without cleanup (the ledger tables are append-only).
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { accounts, users } from "@/server/db/schema";
import { createSession } from "@/server/auth/session";

export function uniqueUsername(prefix = "u"): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

/** A user with an empty wallet (no ledger entries yet). */
export async function createUserWithWallet(username = uniqueUsername()) {
  const [user] = await db()
    .insert(users)
    .values({ username, displayName: username, webauthnUserId: randomBytes(16).toString("base64url") })
    .returning();
  const [wallet] = await db().insert(accounts).values({ kind: "user_wallet", userId: user.id }).returning();
  return { user, wallet };
}

export async function systemFundingAccountId(): Promise<string> {
  const rows = await db().execute<{ id: string }>(sql`select id from accounts where kind = 'system_funding'`);
  return rows.rows[0].id;
}

/** A signed-in request for route handler tests. */
export async function authedRequest(userId: string, url: string, init: RequestInit = {}) {
  const { token } = await createSession(db(), userId, "full");
  const headers = new Headers(init.headers);
  headers.set("cookie", `session=${token}`);
  headers.set("origin", "http://localhost:3000");
  if (init.body) headers.set("content-type", "application/json");
  return new Request(new URL(url, "http://localhost:3000"), { ...init, headers });
}
