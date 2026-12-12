// nexxo-fp: 1b66f00a
// Seeds demo data. Idempotent: running it again changes nothing.
// demo-alice and demo-bob can receive money but cannot sign in (no passkeys).
// Their wallets are opened and funded through the ledger like any other user's.
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool } from "../src/server/db/client";
import { accounts, users } from "../src/server/db/schema";
import { openWallet } from "../src/server/wallet/wallet";

const DEMO_USERS = [
  { username: "demo-alice", displayName: "Alice (demo)" },
  { username: "demo-bob", displayName: "Bob (demo)" },
];

async function seedDemoUser(demo: { username: string; displayName: string }): Promise<string> {
  return db().transaction(async (tx) => {
    await tx
      .insert(users)
      .values({
        username: demo.username,
        displayName: demo.displayName,
        webauthnUserId: randomBytes(16).toString("base64url"),
        isDemo: true,
      })
      .onConflictDoNothing({ target: users.username });
    // Lock the user row, so two seeds running at once cannot both open the wallet.
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.username, demo.username)).for("update");
    const [wallet] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.userId, user.id));
    if (wallet) return "exists";
    await openWallet(tx, user.id);
    return "created";
  });
}

async function main(): Promise<void> {
  for (const demo of DEMO_USERS) {
    console.log(`✓ seed: ${demo.username} ${await seedDemoUser(demo)}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
