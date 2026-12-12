// nexxo-fp: 5170fbf5
// Applies pending migrations. Idempotent: safe on every deploy and container start.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

export async function runMigrations(url: string): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder: "src/server/db/migrations" });
  } finally {
    await client.end();
  }
}
