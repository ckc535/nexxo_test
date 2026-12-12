// nexxo-fp: 7f8ed752
// Drops, recreates and migrates the integration test database once per run.
import { Client } from "pg";
import { runMigrations } from "../../src/server/db/migrate";

export default async function setup(): Promise<void> {
  const url = new URL(process.env.TEST_DATABASE_URL ?? "postgres://wallet:wallet@localhost:5432/wallet_test");
  const name = url.pathname.slice(1);
  if (!/^[a-z0-9_]+_test$/.test(name)) throw new Error(`refusing to reset non-test database "${name}"`);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${name}`);
  } finally {
    await client.end();
  }
  await runMigrations(url.toString());
}
