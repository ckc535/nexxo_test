// nexxo-fp: 4763ae1e
// Self-test for the static detectors: each must catch known bad samples and stay
// quiet on known good ones (false positives make people ignore an eval).
//   pnpm exec tsx evals/selftest.ts
// Secret-looking samples are built by concatenation so this file never matches itself.
import { logProblems } from "../scripts/check-agent-logs.mjs";
import { scanMigration, scanSource } from "./repo/money-no-float";
import { isEnvFile, scanSecrets } from "./repo/secrets";

let cases = 0;
const failures: string[] = [];

function check(label: string, actual: number, expected: number) {
  cases++;
  if (actual !== expected) failures.push(`${label}: got ${actual}, expected ${expected}`);
}

// --- money.no_float: TypeScript --------------------------------------------
const floatHits: [string, string][] = [
  ["parseFloat on amount", "const x = parseFloat(amount);"],
  ["parseFloat on form field", 'const x = parseFloat(form.get("amount"));'],
  ["Number on balance", "const b = Number(row.balance_minor);"],
  ["Number on SQL sum", 'if (Number(rows[0]["sum"]) !== 0) fail();'],
  ["toFixed on balance", "const s = (balance / 100).toFixed(2);"],
  ["toFixed on call result", "const s = toDollars(amountMinor).toFixed(2);"],
  ["Math on amount", "const c = Math.round(amountMinor * 1.5);"],
  ["amount typed as number", "type T = { amount_minor: number };"],
  ["float cast in SQL", "await q.execute(sql`select sum(amount)::float8 from ledger_entries`);"],
  ["Number inside template expression", "const t = `${Number(balance)} USD`;"],
];
for (const [label, code] of floatHits) check(`money hit: ${label}`, scanSource("src/x.ts", code).length, 1);
check(
  "money hit: bigint amount in number mode (schema)",
  scanSource("src/server/db/schema.ts", 'amount: bigint("amount", { mode: "number" }),').length,
  1,
);
check("money hit: real() column (schema)", scanSource("src/server/db/schema.ts", 'fee: real("fee"),').length, 1);

const floatClean: [string, string][] = [
  ["time maths", "const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));"],
  ["limit param", 'const limit = Number(url.searchParams.get("limit") ?? 20);'],
  ["parseInt on limit", "const n = parseInt(limit, 10);"],
  ["comment", "// never parseFloat(amount) here"],
  ["block comment", "/* (balance / 100).toFixed(2) is wrong */ const a = 1;"],
  ["string", 'throw new Error("do not Math.round(amount)");'],
  ["consume is not sum", "const left = Math.max(0, consumed - limit);"],
  ["count typed as number", "type Me = { passkey_count: number };"],
  ["bigint maths", "const minor = whole * 100n + fraction;"],
  ["BigInt of amount", "const m = BigInt(match[1]);"],
];
for (const [label, code] of floatClean) check(`money clean: ${label}`, scanSource("src/x.ts", code).length, 0);
check(
  "money clean: counter in number mode (schema)",
  scanSource("src/server/db/schema.ts", 'counter: bigint("counter", { mode: "number" }).notNull(),').length,
  0,
);

// --- money.no_float: SQL migrations ------------------------------------------
check(
  "migration hits: double precision and real columns",
  scanMigration("m.sql", 'CREATE TABLE "t" (\n\t"amount" double precision NOT NULL,\n\t"rate" real,\n\t"id" uuid\n);')
    .length,
  2,
);
check(
  "migration hit: numeric money column added later",
  scanMigration("m.sql", 'ALTER TABLE "accounts" ADD COLUMN "fee_amount" numeric(12, 2);').length,
  1,
);
check(
  "migration hit: column type changed to float",
  scanMigration("m.sql", 'ALTER TABLE "accounts" ALTER COLUMN "balance" SET DATA TYPE double precision;').length,
  1,
);
check(
  "migration clean: numeric variable in a function body",
  scanMigration(
    "m.sql",
    "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$\nDECLARE\n  entry_sum numeric;\nBEGIN\nEND;\n$$;",
  ).length,
  0,
);
check(
  "migration clean: bigint money, numeric non-money",
  scanMigration(
    "m.sql",
    'CREATE TABLE "t" (\n\t"balance" bigint DEFAULT 0 NOT NULL,\n\t"ratio" numeric,\n\tCONSTRAINT "c" CHECK ("balance" >= 0)\n);',
  ).length,
  0,
);

// --- repo.secrets ------------------------------------------------------------
const secretHits: [string, string][] = [
  ["private key", "-----BEGIN " + "RSA PRIVATE KEY-----"],
  ["AWS key", "aws_key = AKIA" + "QWERTYUIOPASDFGH"],
  ["GitHub token", "token: ghp" + "_" + "a1B2".repeat(9)],
  ["production database URL", "DATABASE_URL=postgres://neondb_owner:" + "npg_s3cr3tP4ss@ep-x.neon.tech/neondb"],
  ["wallet password on a remote host", "postgres://wallet:" + "wallet@db.example.com/wallet"],
  ["Anthropic key", "sk-ant-" + "api03-" + "x".repeat(40)],
];
for (const [label, text] of secretHits) check(`secret hit: ${label}`, scanSecrets("f", text).length, 1);
const secretClean: [string, string][] = [
  ["local default", "DATABASE_URL=postgres://wallet:wallet@localhost:5432/wallet"],
  ["compose default", "DATABASE_URL: postgres://wallet:wallet@db:5432/wallet"],
  ["interpolated password", "postgres://app:${DB_PASSWORD}@db.example.com/app"],
  ["candidate code", "Candidate code: 1251935769115479"],
  ["lockfile integrity", "integrity: sha512-" + "Zm9v".repeat(20) + "=="],
  ["regex source", "/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/"],
];
for (const [label, text] of secretClean) check(`secret clean: ${label}`, scanSecrets("f", text).length, 0);
check("env file: .env.local", Number(isEnvFile(".env.local")), 1);
check("env file: nested .env", Number(isEnvFile("apps/web/.env")), 1);
check("env file: .env.example is allowed", Number(isEnvFile(".env.example")), 0);

// --- agents.log_format ---------------------------------------------------------
const goodLog =
  "<!-- nexxo-fp: 00000000 -->\n# X\n\n- **Tool / model:** Claude Code / claude-opus-5-5\n- **Task:** do it\n\n## Files changed\n- a\n\n## How I checked\n- ran tests\n";
const now = Date.UTC(2026, 11, 13);
check("log ok", logProblems("20261212-141035-evals-agent.md", goodLog, now).length, 0);
check("log bad name: uppercase", logProblems("20261212-141035-Evals.md", goodLog, now).length, 1);
check("log bad name: short stamp", logProblems("2026121-141035-x.md", goodLog, now).length, 1);
check("log bad time: month 13", logProblems("20261312-141035-x.md", goodLog, now).length, 1);
check("log bad time: 25 o'clock", logProblems("20261212-251035-x.md", goodLog, now).length, 1);
check("log bad time: future", logProblems("20271212-141035-x.md", goodLog, now).length, 1);
check("log missing fields", logProblems("20261212-141035-x.md", "# Notes\n\nDid some work.\n", now).length, 1);

if (failures.length) {
  console.error(`✗ evals selftest: ${failures.length} of ${cases} cases failed\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`✓ evals selftest: ${cases}/${cases} cases`);
