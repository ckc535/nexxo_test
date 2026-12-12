<!-- nexxo-fp: 47ce0ff8 -->

# Project conventions (every agent reads this after AGENTS.md)

AGENTS.md rules come first. These conventions add the project specifics.

## Commands

| Command                                        | What it does                                                                                                     |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                     | Dev server. Reads `.env.local`, copied from `.env.example`.                                                      |
| `pnpm typecheck` / `pnpm lint` / `pnpm format` | Must pass before every commit.                                                                                   |
| `pnpm test`                                    | Unit tests plus integration tests on real Postgres. The setup drops, recreates and migrates `TEST_DATABASE_URL`. |
| `pnpm db:migrate` / `pnpm db:seed`             | Idempotent.                                                                                                      |
| `node scripts/fp.mjs fix <files>`              | Adds or corrects AGENTS.md fingerprints. `check` verifies them. The pre-commit hook runs `check --staged`.       |
| `node scripts/check-commits.mjs`               | Checks every commit message for the `Agent:` line. The commit-msg hook enforces it too.                          |
| `docker compose up -d db`                      | Local Postgres 17 (user, password and db are all `wallet`).                                                      |

## Stack notes

- **Next.js 16.5.** APIs differ from older versions. Before writing Next.js code, read the guide in `node_modules/next/dist/docs/`, for example `app/getting-started/route-handlers.md`. Cache Components is **off**: route handlers are dynamic.
- **Route handlers** live in `src/app/api/v1/**/route.ts`. Wrap each one in `handle()` from `src/server/http/respond.ts`. Call `assertSameOrigin(req)` on every non-GET. Parse bodies with `parseJson(req, schema)` and schemas from `src/shared/api.ts`. Throw `HttpError(code, message)`.
- **Business logic** lives in `src/server/<module>/`. Route handlers stay thin. Pass a plain `Request`, so tests can call handlers directly. Do not use `next/headers` in server modules.
- **Database.** `db()` and `Tx` come from `src/server/db/client.ts`. For one atomic unit of work, use `db().transaction(async (tx) => ...)`.
- **Tests.** Unit tests go in `tests/unit/`. Integration tests go in `tests/integration/`, using the helpers in `tests/helpers/`. Each test creates its own users with `uniqueUsername()`. There is no cleanup: the ledger is append-only.

## Money rules (non-negotiable)

- Amounts are `bigint` cents in TypeScript, `BIGINT` in SQL, and strings in JSON. **Never** use `number`, `parseFloat`, `toFixed` or `Math.*` on an amount.
- Parse user input only with `parseAmount()` from `src/shared/money.ts`. Format only with `formatMinor()`.
- The database already enforces these rules (migration `0001_ledger_guards.sql`):
  - Entries are append-only.
  - The entries of each transaction must sum to 0, checked at commit.
  - A balance changes only by inserting entries.
  - A wallet balance is never negative.

  Do not work around these rules. Rely on them.

## Contract files (read-only for parallel agents)

You must not change these files:

- `src/server/db/schema.ts` and `src/server/db/migrations/**`
- `src/shared/api.ts` and `src/shared/money.ts`
- `src/server/http/respond.ts`, `src/server/auth/session.ts`, `src/server/audit/audit.ts`, `src/server/wallet/wallet.ts` (function signatures)

If one of them blocks you, **stop and report** what you need and why. Do not edit it.

## Working in parallel

- Each agent works in its own git worktree, on branch `feat/<agent>`. Write only the files your brief says you own.
- Each agent uses its **own databases and port**, so parallel test runs do not clash. Set them in the worktree's `.env.local`, which is gitignored:

  | Agent  | Port | DATABASE_URL db | TEST_DATABASE_URL db |
  | ------ | ---- | --------------- | -------------------- |
  | ledger | 3101 | `wallet_ledger` | `wallet_ledger_test` |
  | auth   | 3102 | `wallet_auth`   | `wallet_auth_test`   |
  | ui     | 3103 | `wallet_ui`     | `wallet_ui_test`     |
  | evals  | 3104 | `wallet_evals`  | `wallet_evals_test`  |

  Create a database with `docker compose exec -T db createdb -U wallet <name>`. Then run `pnpm install`, then `pnpm db:migrate`.

- Make small commits. Each commit message ends with `Agent: Claude Code / claude-opus-5-5`, and **no other trailer comes after it** (no `Co-Authored-By`).
- When you finish, write your log in `agent-log/` as AGENTS.md describes. Include anything the orchestrator must know before merging.
