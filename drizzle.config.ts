// nexxo-fp: c3014e9e
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/server/db/schema.ts",
  out: "./src/server/db/migrations",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://wallet:wallet@localhost:5432/wallet" },
  strict: true,
});
