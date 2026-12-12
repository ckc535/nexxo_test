<!-- nexxo-fp: 1e6788ff -->

# Ledgerly Wallet

A small wallet (topic **01**) for the Nexxo technical test. Users hold a USD balance, send money to each other, and see their history. A double-entry ledger in Postgres records every movement. Sign-in uses passkeys.

- **Live app:** https://ledgerly-wallet-beta.vercel.app. Sign up with a passkey, and you start with $100.00. Send money to `demo-alice` or `demo-bob`.
- **Ledger check:** https://ledgerly-wallet-beta.vercel.app/status runs the reconciliation invariants live.
- **License:** MIT.

## Run it

You need Docker. One command starts Postgres, runs the migrations and the seed, and serves the app at http://localhost:3000:

```sh
docker compose up
```

Open `http://localhost:3000`, not `127.0.0.1`. Passkeys are bound to the hostname.

For development (Node 24, pnpm 10):

```sh
cp .env.example .env.local
docker compose up -d db
pnpm install && pnpm db:migrate && pnpm db:seed
pnpm dev
```

| Command                        | What it runs                                                                                   |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| `pnpm test`                    | 183 unit, property and integration tests against a real Postgres (a separate `_test` database) |
| `pnpm test:e2e`                | Playwright against a running app, with a virtual WebAuthn authenticator                        |
| `pnpm eval`                    | The 10 evals and a scorecard. Live evals need the app running, and write `evals/report.md`     |
| `pnpm typecheck` / `pnpm lint` | Strict TypeScript, ESLint                                                                      |

CI (`.github/workflows/ci.yml`) runs all of this on every push. That covers fingerprints, commit trailers, format, lint, typecheck, migrations, tests and build. A second job builds the app, starts it, and runs the E2E test and every eval.

## Scope

**In scope**

- Passkey sign-up and sign-in. You get a one-time recovery code at sign-up.
- A $100.00 grant at sign-up. It is a normal ledger transaction from a `system_funding` account, not a balance set out of thin air.
- Send money to a username, with an optional memo, using safe retries.
- History, newest first, with cursor pagination.
- `/status`, which shows live ledger invariants.
- Settings: add a passkey, make a new recovery code, sign out.
- Account recovery: username plus recovery code. You then must register a new passkey.

**Out of scope**, on purpose, to keep the work to about 3–4 hours:

- Multiple currencies.
- Real top-up or withdrawal rails.
- Refunds and reversals.
- KYC/AML and limits.
- Email.
- Notifications.
- Admin tools.

## Architecture

The app is a modular monolith in Next.js 16 (App Router), with TypeScript strict throughout, PostgreSQL 17 and Drizzle. The route handlers are thin. The business logic is plain functions in `src/server/<module>`, so tests call it directly.

```
src/app/              pages + /api/v1/** route handlers
src/server/ledger/    postTransaction (the only way money moves), transfer, idempotency, history, check
src/server/auth/      WebAuthn, sessions, recovery codes
src/server/ratelimit/ Postgres-backed fixed-window limits
src/server/db/        schema, migrations (0001_ledger_guards.sql holds the database-level money rules)
src/shared/           money.ts (parse/format, bigint cents) and api.ts (the API contract, zod)
evals/                agent-output evals and scorecard
tests/                unit, integration, e2e; tests/helpers has a software passkey authenticator
docs/plan.md          the approved plan; docs/agents/ has the briefs each agent worked from
agent-log/            one file per agent task (AGENTS.md rule 2)
```

## Money handling

Every amount is an **integer number of cents**:

- `bigint` in TypeScript;
- `BIGINT` in Postgres;
- a string in JSON (`"12.34"` in, `"1234"` as `amount_minor` out).

`parseAmount` is one strict regex. It accepts at most 2 decimals and rejects zero, negatives, exponents and anything over $1,000,000. No `number`, `parseFloat`, `toFixed` or `Math` touches an amount, and an eval scans the code for exactly that.

**Double-entry ledger.**

- A transfer is one `ledger_transactions` row with two `ledger_entries` (−amount and +amount).
- Postgres itself enforces the rules. `0001_ledger_guards.sql` holds them:
  - Entries, transactions and audit events are **append-only**. Triggers reject UPDATE, DELETE and TRUNCATE.
  - Each transaction must **sum to zero with at least two entries**. A deferred constraint trigger checks this at commit.
  - `accounts.balance` changes **only** through the trigger that applies a new entry. A direct UPDATE is rejected.
  - `CHECK (balance >= 0)` for wallets, so an overdraft is impossible even if application code is wrong.

**Transfer.** All steps run in one database transaction:

1. Claim the `Idempotency-Key` row. On a conflict, a duplicate request waits for the first one.
2. Lock both wallets with `SELECT … FOR UPDATE` in account-id order, so opposite transfers cannot deadlock.
3. Check the funds under the lock.
4. Post the entries.
5. Write an audit event.
6. Store the response.

**Safe retries.** This follows the Stripe model:

- The same key and the same body replay the stored response, with `Idempotent-Replayed: true`.
- The same key with a different body returns 422.
- The send form makes one key per confirmed send and reuses it on retry or double click.
- Tests check these cases:
  - 50 parallel $5 sends from $100: exactly 20 succeed, there is no overdraft, and the invariants hold.
  - 10 parallel retries with one key: exactly 1 transaction.
  - 30 opposite transfers at once: no deadlock.
  - A fast-check property test: random transfer sequences conserve money.

**Record of every change.**

- The append-only ledger.
- An append-only `audit_events` table. It records sign-up, sign-in and failed sign-in, recovery and failed recovery (a successful recovery also records how many sessions were revoked), passkey added, recovery code reset, transfer and rejected transfer, and sign-out, with the actor, IP and request id.

## Authentication

**Approach: passkeys (WebAuthn) plus a one-time recovery code. There are no passwords and no email.**

Why this approach:

- **Strongest available option.** Passkeys are the strongest sign-in a small app can offer. They are phishing-resistant, and there is no shared secret on the server to steal.
- **Simplest to use.** Sign-in is one tap with Face ID, Touch ID or a security key, and no username to type (discoverable credentials).
- **Email ruled out.** Magic links and OTP would need a verified sending domain, and this deploys on a free `vercel.app` domain.
- **Recovery code as the fallback.** It covers the honest problem with passkeys: losing the device.

**Cryptography we rely on**

- **WebAuthn signatures.**
  - At sign-up the authenticator creates a key pair, usually ES256 (ECDSA P-256), with EdDSA and RS256 also accepted. The server stores only the public key.
  - At sign-in the authenticator signs the server's challenge together with the RP ID hash and the client data, which includes the origin.
  - We verify the signature, the challenge, the origin (`APP_ORIGIN`), the RP ID hash and the user-verification flag. We require UV, which is biometric or PIN.
  - We track the signature counter. Synced passkeys often report 0.
  - Verification uses `@simplewebauthn/server`. We do not hand-roll CBOR or COSE parsing.
- **Challenges.**
  - 32 random bytes, valid for 5 minutes, used once.
  - Consumed atomically, so a replayed or swapped challenge fails.
  - Bound to the browser by an HttpOnly, SameSite=Strict cookie.
- **Sessions.**
  - A 256-bit random token in an `__Host-session` cookie (HttpOnly, Secure, SameSite=Lax, 7 days). It is revoked on sign-out.
  - The database stores only **SHA-256(token)**, so a leaked sessions table cannot be replayed.
  - A fast hash is right here because the token has 256 bits of entropy. Slow hashes such as Argon2 exist for low-entropy passwords, and there are none.
- **Recovery code.**
  - 128 random bits, shown once as grouped base32.
  - Stored as SHA-256 and compared in constant time.
  - Burned on use, inside the same transaction that creates the recovery session.
- **Transport.** HSTS, and TLS from Vercel.

**Other defences**

- CSRF: SameSite cookies plus an exact `Origin` check on every non-GET request.
- Rate limits, stored in Postgres so they hold across serverless instances:
  - auth endpoints: 30 per minute per IP;
  - recovery: 5 per 15 minutes per IP and per username;
  - transfers: 60 per minute per user.
  - Over the limit the API answers 429 with `Retry-After`.
- An unknown username and a wrong recovery code get the same response.
- Recovery gives a **restricted 15-minute session**. It can only add a passkey, and it **signs out every other session**, so a lost device stays out. Adding the passkey issues a new recovery code.
- Security headers: CSP, `frame-ancestors 'none'`, HSTS, nosniff, Referrer-Policy and Permissions-Policy.
- Every wallet query is scoped to the session's user. The attack eval tries IDOR.

**Trade-offs**

- If you lose every passkey **and** the recovery code, the account is gone. There is no email or support channel to fall back on. That is the price of no email and no passwords. For a demo wallet it is acceptable; for a real one it is not (see below).
- The per-username recovery limit means someone who knows your username can block your recovery for 15 minutes. I accepted that over allowing brute force. The code has 128 bits, so it is really defence in depth.
- Rate limits key on the first `X-Forwarded-For` address. That is correct behind Vercel, which sets the header, but not behind an arbitrary proxy.
- Passkeys are bound to the production domain, so Vercel preview URLs cannot sign in.
- There is no re-authentication before a transfer. Any valid session can send.

## How the agents worked

I used Claude Code (Opus 5.5) throughout. I directed one orchestrating session. It wrote the plan and the contracts, launched the parallel agents, and reviewed their output. I made the decisions at each checkpoint.

1. **Plan (human checkpoint).**
   - The orchestrator drafted `docs/plan.md`.
   - I chose the topic, the stack, passkeys + recovery code (no custom domain, so no email) and Vercel + Neon, then approved it.
2. **Phase 0: contracts first.** One agent built everything the parallel agents would share, so four agents could work without touching the same files:
   - the full schema and the ledger guard triggers;
   - `money.ts` and `api.ts`;
   - session, audit and HTTP helpers;
   - fingerprint tooling and git hooks (pre-commit checks fingerprints, commit-msg checks the `Agent:` trailer);
   - CI;
   - one brief per agent (`docs/agents/*.md`), listing the files it owns, the contract files it must not edit, and the tests it must write.
3. **Phase 1: four agents in parallel.** Each had its own git worktree, branch, database and port:
   - **ledger:** transfers, idempotency, history, `/ledger/check`.
   - **auth:** WebAuthn, sessions, recovery, rate limits.
   - **ui:** all pages, against the API contract only.
   - **evals:** the eval suite, E2E, CI.

   They finished in 11–17 minutes of wall-clock time. The evals agent trial-merged all four branches: there were no conflicts, and every eval passed.

4. **Phase 2: review, merge, deploy.** Every branch was re-checked rather than trusted:
   - rerun its tests;
   - verify fingerprints and trailers;
   - `git diff` for edits to contract files;
   - read the transfer and challenge code;
   - grep the UI for floats.

   Then a `--no-ff` merge in order. Then the fixes below, the deploy, and E2E against production.

Every file carries the AGENTS.md fingerprint. Every commit ends with `Agent: Claude Code / claude-opus-5-5`, and every task has a log in `agent-log/`. Hooks, CI and the evals all check this.

## Where I had to step in

- **Two gaps that review caught and no agent saw.** Each agent only saw its own slice.
  - `POST /transfers` had no rate limit. The auth agent limited only auth routes.
  - Recovery left old sessions alive, so a stolen phone would stay signed in.

  Both were fixed with tests. I confirmed that each test fails when its fix is removed.

- **A silent production failure.**
  - What happened: the first deploy rejected every sign-up with 403, and nothing crashed. `APP_ORIGIN` named a `vercel.app` domain that was taken, and Vercel had assigned `-beta`. Probing with `curl` and different `Origin` headers found it.
  - Fixes: correct the env var, and add `scripts/check-origin.ts` to the build. Now that mistake fails the build instead of shipping.
- **A database trigger bug.** In phase 0 one plpgsql function read `NEW.transaction_id` on a table that has no such column. The tests caught it. A test that claimed to exercise the "unbalanced transaction" trigger did not really do so, and was rewritten.
- **Agents fighting the AGENTS.md rules.**
  - Next.js 16.5's dev server appends its own block to `AGENTS.md`. I turned that off in `next.config.ts`.
  - A repo-wide Prettier run rewrote `AGENTS.md` and other agents' logs, which rule 2 forbids. I reverted it, and both are now in `.prettierignore`.
  - An untouched copy of the brief's `AGENTS.md` (still `NX-0000`) sat in a parent folder and was being loaded as instructions. I renamed it.
- **Contract decisions.**
  - Agents were told to stop and report rather than edit shared contract files. None needed to.
  - Their reported notes decided the transfer rate-limit floor: 60/min, above the 50-way concurrency eval.

## Tests and evals

**Tests** (183, run with `pnpm test`):

- money parsing;
- ledger posting rules;
- transfer API cases;
- concurrency and idempotency races;
- a property test;
- history scoping and pagination;
- WebAuthn flows with a **software authenticator** that really signs ES256;
- more than 15 auth attacks (replayed or cross-purpose challenges, wrong origin or RP ID, UV off, forged sessions, recovery brute force);
- rate limits;
- the origin build check.

One Playwright E2E runs in CI and has also been run against the deployed app: sign up, send $12.34, sign out, sign in again.

**Evals** (`pnpm eval`) check whether the agents' output is trustworthy, not just whether functions work. Five read the repo, and five attack the running app:

```
✓ agents.fingerprints     every file carries the AGENTS.md fingerprint
✓ agents.log_format       every agent-log has tool/model, task, files changed, how checked
✓ agents.commit_trailer   every commit ends with "Agent: <tool> / <model>"
✓ money.no_float          0 float uses in money paths (source + migrations)
✓ repo.secrets            no secrets or .env files committed
✓ ledger.invariants       sum = 0, transactions balanced, balances = entries, no wallet < 0
✓ ledger.concurrency      50 parallel $5 sends from $100: 20 succeed, 30 insufficient_funds, 0 overdrafts
✓ idempotency.replay      10 parallel retries -> 1 transaction, identical bodies
✓ auth.attacks            17/17 rejected: no session, forged token, wrong Origin, IDOR, challenge replay, brute force
✓ auth.secrets_at_rest    no raw session token or recovery code in any table
```

The evals are themselves checked. `evals/selftest.ts` feeds the static detectors known-bad and known-good samples, so they neither miss problems nor raise false alarms. A mutation run that turned the Origin check into a no-op was caught by `auth.attacks`.

## With more time

- **Recovery that does not depend on one code.** Email OTP on a verified domain, or several recovery codes, plus a session and device list where you can revoke passkeys.
- **Step-up re-authentication** (a fresh passkey assertion) for large transfers or new recipients.
- **Expiry for idempotency keys** (for example 24 h, plus a cleanup job) and for audit retention.
- **Ledger features:** reversals and refunds as compensating transactions, multiple currencies with one ledger per currency, and daily limits.
- **Operations:** scheduled reconciliation that alerts instead of a page, structured logs and tracing, and `pg_stat_statements`.
- **Load test** the transfer path. Row locks serialise sends from one wallet, which is correct, but the throughput is worth measuring.
