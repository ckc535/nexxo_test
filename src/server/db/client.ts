// nexxo-fp: 68df2368
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/server/env";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
/** A Drizzle handle inside `db.transaction(async (tx) => ...)`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// One pool per process. Cached on globalThis so dev hot reloads do not leak pools.
const globalForDb = globalThis as unknown as { walletPool?: Pool; walletDb?: Db };

export function pool(): Pool {
  globalForDb.walletPool ??= new Pool({
    connectionString: env().DATABASE_URL,
    max: env().DB_POOL_MAX,
  });
  return globalForDb.walletPool;
}

export function db(): Db {
  globalForDb.walletDb ??= drizzle(pool(), { schema });
  return globalForDb.walletDb;
}
