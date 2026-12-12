<!-- nexxo-fp: f2d524da -->

# Brief: evals agent (`feat/evals`)

You build the checks that decide whether the other agents' code can be trusted. Read `AGENTS.md`, `docs/agents/conventions.md` and `docs/plan.md` (section 7) first. Also read the test ids in `docs/agents/ui.md`. Setup: port 3104, databases `wallet_evals` and `wallet_evals_test`.

The API and UI are being built in parallel. Write the live evals and the E2E test against the contract (`src/shared/api.ts`, `docs/plan.md` section 6, the UI test ids). They will go green after the merge. The repo evals must pass on your branch now.

## You own (write only these)

- `evals/**`, `tests/e2e/**`, `playwright.config.ts`
- `.github/workflows/**`
- `scripts/check-agent-logs.mjs`
- Your agent log. Add `"eval"` and `"eval:repo"` scripts to `package.json`, and nothing else in that file.

## Build

`pnpm eval` (`tsx evals/run.ts`) runs every eval and prints a scorecard like this:

```
✓ agents.fingerprints     87/87 files
✗ ledger.concurrency      23 of 50 succeeded, expected 20
```

It also writes `evals/report.md` and exits 1 if any eval fails. `pnpm eval:repo` runs only the repo evals. Each eval is a small module: `{ name, kind: "repo" | "live", run(): Promise<{ ok: boolean; detail: string }> }`.

**Repo evals.** These check the agents' output statically.

- `agents.fingerprints`: reuse the logic of `scripts/fp.mjs` (run it, or import it).
- `agents.log_format`:
  - Every file in `agent-log/` matches `^\d{8}-\d{6}-[a-z0-9-]+\.md$`.
  - Its timestamp is a valid UTC time.
  - It contains the tool and model, the task, the files changed, and how the work was checked.

  Implement this in `scripts/check-agent-logs.mjs` and call it from the eval.

- `agents.commit_trailer`: every commit message ends with `Agent: <tool> / <model>` (`scripts/check-commits.mjs`).
- `money.no_float`: no `parseFloat`, `toFixed`, `Number(` or `Math.` applied to amount or balance values in `src/`, and no `real`, `double precision`, `float` or `numeric` money columns in the migrations. Keep false positives low and list every hit.
- `repo.secrets`: no private keys, tokens or connection strings with real passwords in tracked files, and no tracked `.env` files. Ignore the local defaults `wallet:wallet@localhost`.

**Live evals.** These run against `EVAL_BASE_URL` (default `http://localhost:3000`) and use `DATABASE_URL` for setup only.

- Create users with funded wallets through `openWallet`, and sessions through `createSession`, reusing `tests/helpers/factories.ts`.
- Send the cookie `session=<token>` (or `__Host-session` on https) and `Origin: <EVAL_BASE_URL>`.

The live evals:

- `ledger.invariants`: `GET /api/v1/ledger/check` is all ok.
- `ledger.concurrency`: 50 parallel $5 transfers from a $100 wallet, so exactly 20 return 201 and 30 return `insufficient_funds`. Balances are right, and the invariants still hold.
- `idempotency.replay`: 10 parallel identical requests with one key create 1 transaction, and all 10 responses have the same body.
- `auth.attacks`:
  - With no session, `/me` and `/transfers` return 401.
  - A wrong `Origin` gets 403.
  - User A's history never contains user B's entries (IDOR).
  - `login/verify` without a challenge cookie returns `challenge_invalid`.
  - 6 wrong recovery attempts end with a 429.
- `auth.secrets_at_rest`: after you create a session, the raw token appears nowhere in `sessions`, and `token_hash` is 32 bytes.

**E2E** (`tests/e2e/wallet.spec.ts`, `pnpm test:e2e`).

- Use Playwright Chromium with a CDP virtual authenticator: `WebAuthn.enable`, then `WebAuthn.addVirtualAuthenticator` with `ctap2`, `internal`, resident key, user verification on.
- Flow:
  1. Sign up and save the recovery code. The balance is $100.00.
  2. Send $12.34 to `demo-alice`. The history shows it.
  3. Sign out, then sign in. The balance is $87.66.
- `playwright.config.ts` uses `E2E_BASE_URL`, default `http://localhost:3000`.

**CI.** Extend `.github/workflows/ci.yml`:

- Run `pnpm eval:repo` in the existing job.
- Add a job that builds, starts the app with Postgres, seeds it, then runs `pnpm eval` and `pnpm test:e2e`.

## Done when

- `pnpm eval:repo` passes on your branch.
- `pnpm typecheck && pnpm lint && pnpm format:check` pass.
- `node scripts/fp.mjs check` passes.
- Commits are on `feat/evals`.
- Your log in `agent-log/` explains how to run the live evals after the merge.
