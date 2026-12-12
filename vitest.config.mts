// nexxo-fp: 400bdf5b
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Per-worktree settings (TEST_DATABASE_URL) live in .env.local; the shell env wins.
try {
  process.loadEnvFile(".env.local");
} catch {
  // no .env.local: use defaults
}

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

// Integration tests run against a real Postgres database (wallet_test) that the
// global setup drops, recreates and migrates once per run.
const testEnv = {
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://wallet:wallet@localhost:5432/wallet_test",
  APP_ORIGIN: "http://localhost:3000",
  WEBAUTHN_RP_ID: "localhost",
  WEBAUTHN_RP_NAME: "Ledgerly Wallet",
};

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      { resolve: { alias }, test: { name: "unit", include: ["tests/unit/**/*.test.ts"], environment: "node" } },
      {
        resolve: { alias },
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          environment: "node",
          env: testEnv,
          globalSetup: ["tests/helpers/global-setup.ts"],
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
