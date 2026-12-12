<!-- nexxo-fp: a0c86117 -->

# Build plan: Wallet (Nexxo technical test)

Status: **approved by the candidate** (auth approach A: passkeys + recovery code).

## 1. Scope

A wallet. Users hold a USD balance, send money to each other, and see their history. A double entry ledger records every movement.

**In scope**

- Sign up and sign in with a **passkey** (WebAuthn). On sign up the user also gets a **one time recovery code**.
- Each new user gets a wallet and a **$100.00 demo grant**. The grant is a normal ledger transaction from a `system:funding` account.
- Send money to another user by username, with an optional memo. Two or three seeded demo users (`demo-alice`, `demo-bob`) can receive money, so a reviewer can try it with one account.
- Transaction history, newest first, with cursor pagination.
- A **ledger check** page (`/status`) and endpoint that run the reconciliation invariants live.
- Settings: add another passkey, make a new recovery code, sign out.

**Out of scope** (listed in the README under "with more time")

- Multiple currencies and FX.
- Real top up or withdrawal through a bank or card rail.
- Reversals and refunds.
- Limits, KYC and AML.
- Email OTP and magic links (these need a verified sending domain).
- Real-time updates and notifications.
- Admin tools.

## 2. Stack

| Layer           | Choice                                                 | Why                                                                                                                     |
| --------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Language        | TypeScript (strict), everywhere                        | One language for frontend, backend, tests and evals. Agents make fewer mistakes across one language.                    |
| App             | Next.js (App Router) on Node 24                        | Frontend and API in one deployable. Deploys free on Vercel. Backend logic lives in `src/server/`, separate from the UI. |
| DB              | PostgreSQL 17 (Docker locally, Neon in production)     | Real transactions, row locks, CHECK constraints and triggers. Money correctness relies on these.                        |
| DB access       | Drizzle ORM + `pg`                                     | Typed schema and SQL migrations, with plain SQL where it matters (locks).                                               |
| Passkeys        | `@simplewebauthn/server` and `@simplewebauthn/browser` | A well maintained WebAuthn library. We do not hand roll the CBOR and COSE parsing.                                      |
| Validation      | zod                                                    | One schema for both request parsing and the API contract.                                                               |
| UI              | Tailwind CSS                                           | Fast and plain.                                                                                                         |
| Tests           | Vitest, fast-check, Playwright                         | Unit, property, integration (real Postgres) and E2E. Playwright has a virtual WebAuthn authenticator.                   |
| Package manager | pnpm                                                   | Already installed. Supported on Vercel.                                                                                 |

One command: `docker compose up` starts Postgres, runs the migrations and the seed, and starts the app at http://localhost:3000.

## 3. Architecture

This is a modular monolith. Each module owns its tables and exposes plain functions. Route handlers stay thin.

```
src/
  app/                      UI pages and /api/v1/* route handlers (thin)
  server/
    db/                     Drizzle schema, client, migrations, seed
    ledger/                 post a balanced transaction, balances, invariants  <- core primitive
    wallet/                 transfer and history, built on ledger
    auth/                   webauthn, sessions, recovery codes, rate limits
    audit/                  append-only audit events
    http/                   auth guard, origin check, idempotency, error mapping
  shared/api.ts             request and response types: the contract between UI and API
  shared/money.ts           parse and format amounts: bigint cents, no floats (server and browser)
evals/                      agent-output evals: `pnpm eval` prints a scorecard
tests/                      unit, integration, e2e
scripts/                    fingerprint check and fix, new agent log
.githooks/                  pre-commit (fingerprints), commit-msg (Agent: trailer)
```

## 4. Money handling

- **Amounts.** Every amount is an integer number of **cents**:
  - `bigint` in Postgres.
  - `bigint` in TypeScript.
  - A **string** in JSON, either `"12.34"` as input or `"1234"` as `amount_minor` in output.

  JS numbers and floats never touch an amount. A strict regex parser accepts at most 2 decimals and rejects zero, negatives, exponents and anything over the maximum.

- **Ledger.**
  - `ledger_transactions` holds one row per business event.
  - `ledger_entries` holds signed amounts. The amounts in each transaction sum to 0, and a deferred constraint trigger enforces this at commit.
  - Entries are append-only: triggers reject UPDATE and DELETE.
- **Balances.**
  - `accounts.balance` is a cached column. It is updated in the same database transaction as the entries.
  - `CHECK (kind <> 'user_wallet' OR balance >= 0)`: a wallet cannot go negative.
  - The invariant `balance = SUM(entries)` is checked by `/status`, by the tests and by the evals.
- **Transfer.** All steps run in one transaction, at READ COMMITTED:
  1. Insert the `Idempotency-Key` row. A duplicate key waits for the first request, then replays its stored response. The same key with a different body returns 422.
  2. `SELECT ... FOR UPDATE` on both wallets, **in id order**, so concurrent transfers cannot deadlock.
  3. Check the funds. Reject a transfer to yourself or to an unknown user.
  4. Insert the transaction and its 2 entries, update both balances, write an audit event, and store the response.
  5. Commit.
- **Safe retries.**
  - The client creates one idempotency key per confirmed send.
  - It reuses that key on retries and on a double click.
  - A failed attempt returns a stored, deterministic result.
- **Record of every change.**
  - The append-only ledger.
  - An append-only `audit_events` table. It records sign up, sign in, recovery, passkey added, transfer and sign out, with the actor, IP and request id.

## 5. Authentication (approach A: passkeys + recovery code)

| Topic         | Design                                                                                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign up       | Choose a username, create a passkey, see the recovery code once. Then you are signed in.                                                                        |
| Sign in       | One tap. Uses discoverable credentials, so no username needs typing, with browser autofill where supported.                                                     |
| Recovery      | Username + recovery code. This gives a restricted session that must register a new passkey, and a new code is issued. The old code is burned.                   |
| Challenges    | 32 random bytes. Single use, expire after 5 minutes, bound to the browser by an HttpOnly cookie.                                                                |
| Verification  | Check origin and RP ID, the challenge, user verification (UV required), the signature against the stored COSE public key, and the counter.                      |
| Sessions      | A 256 bit random token in a `__Host-session` cookie (HttpOnly, Secure, SameSite=Lax). The DB stores only **SHA-256(token)**. 7 day expiry. Revoked on sign out. |
| Recovery code | 128 bit random, shown as grouped base32. Stored as SHA-256 and compared in constant time.                                                                       |
| CSRF          | SameSite=Lax plus an `Origin` check on every non GET request.                                                                                                   |
| Abuse         | Postgres backed rate limits on auth and transfer endpoints, per IP and per username.                                                                            |
| Headers       | CSP, `frame-ancestors 'none'`, HSTS, `nosniff`, Referrer-Policy.                                                                                                |

Cryptography the README will explain:

- **WebAuthn public keys.** Mostly ES256 (ECDSA P-256), also EdDSA and RS256. The private key never leaves the authenticator.
- **Challenge-response.** It prevents replay.
- **Origin and RP ID hash binding.** This makes passkeys phishing resistant.
- **The counter.** Clone detection. Many synced passkeys report 0.
- **Why SHA-256, not Argon2, for stored tokens and codes.** These are high entropy random values, so a fast hash is enough. A slow hash is only needed for low entropy passwords, and there are no passwords.
- **TLS in transit.** Provided by Vercel.

Trade offs (README): there is no email, so a user who loses both every passkey and the recovery code cannot recover the account. With more time:

- Email OTP on a verified domain.
- Step-up re-authentication for large transfers.
- A session list and device management.

## 6. API (v1)

| Method | Path                                                 | Notes                                 |
| ------ | ---------------------------------------------------- | ------------------------------------- |
| POST   | `/api/v1/auth/register/options` · `/register/verify` | Sign up with a passkey                |
| POST   | `/api/v1/auth/login/options` · `/login/verify`       | Sign in                               |
| POST   | `/api/v1/auth/recover`                               | Username + recovery code              |
| POST   | `/api/v1/auth/passkeys/options` · `/passkeys/verify` | Add a passkey                         |
| POST   | `/api/v1/auth/recovery-code`                         | Make a new recovery code (shown once) |
| POST   | `/api/v1/auth/logout`                                |                                       |
| GET    | `/api/v1/me`                                         | User and wallet balance               |
| GET    | `/api/v1/transactions?cursor=`                       | History, scoped to the caller         |
| POST   | `/api/v1/transfers`                                  | Requires the `Idempotency-Key` header |
| GET    | `/api/v1/ledger/check`                               | Reconciliation invariants             |

Errors use one shape: `{ error: { code, message } }`.

## 7. Tests and evals

**Tests** (`pnpm test`, `pnpm test:e2e`)

- Unit tests: money parsing and formatting, ledger posting rules.
- Integration tests on real Postgres: transfer, insufficient funds, self transfer, unknown user, idempotent replay, history scoping.
- Property tests (fast-check): random sequences of transfers leave the ledger balanced, no wallet negative, and total money conserved.
- Concurrency tests:
  - 50 parallel transfers from one wallet never overdraw it.
  - 10 parallel requests with one idempotency key create exactly one transaction.
- E2E (Playwright, virtual authenticator): sign up, then send to `demo-alice`, then see history, then sign out and sign in again.

**Evals** (`pnpm eval`). These check the agents' output and print a scorecard like this:

```
✓ agents.fingerprints     87/87 files
✓ agents.log_format       12 logs, all fields present
✓ agents.commit_trailer   31/31 commits
✓ money.no_float          0 float uses in money paths
✓ ledger.invariants       sum=0, balances match entries
✓ ledger.concurrency      50 parallel sends, 0 overdrafts
✓ idempotency.replay      10 retries -> 1 transaction
✓ auth.attacks            replayed challenge, wrong origin, IDOR, code brute force: all rejected
✓ auth.secrets_at_rest    no plaintext session tokens or codes in DB
✓ repo.secrets            no secrets committed
```

CI (GitHub Actions) runs lint, typecheck, tests and evals on every push.

## 8. How the work is split across agents

**Phase 0: bootstrap**, one agent, about 30 minutes. This phase sets the contract so the parallel agents do not collide. The agent briefs are in `docs/agents/`:

- Next.js starter, tooling, docker compose.
- The **full DB schema and migrations**.
- The `money` module.
- `shared/api.ts` types.
- Fingerprint script and git hooks.
- CI skeleton.

**Phase 1: 4 agents in parallel**, each in its own git worktree and branch, about 90 minutes.

| Agent  | Branch        | Task                                                                                                         |
| ------ | ------------- | ------------------------------------------------------------------------------------------------------------ |
| ledger | `feat/ledger` | Ledger posting, transfer service, idempotency, history, `/ledger/check`, integration and property tests      |
| auth   | `feat/auth`   | WebAuthn sign up and sign in, sessions, recovery, rate limits, origin check, auth tests                      |
| ui     | `feat/ui`     | All pages against `shared/api.ts`, idempotency key handling in the send form, accessible and mobile friendly |
| evals  | `feat/evals`  | `evals/` scorecard, concurrency tests, Playwright E2E with a virtual authenticator, CI workflow              |

**Phase 2: integrate**, about 45 minutes. Merge each branch with `--no-ff` after review, then:

- Fix the integration issues.
- Run the evals.
- Deploy to Vercel and Neon.
- Run the E2E tests against production.

**Phase 3: write-up**, about 30 minutes:

- README: scope, one command, decisions, auth and its trade offs, agents.
- ADRs.
- "Where I stepped in".
- Final eval scorecard.

**Human checkpoints.** The candidate does these and records them honestly in the README:

- Approve this plan and the schema.
- Review the transfer locking and the idempotency code.
- Review the auth crypto and the session code.
- Review each merge.
- Test the deployed app by hand.

## 9. Deployment

- **Hosting.** Vercel (Hobby), with the project imported from the GitHub repo.
- **Database.** Neon Postgres, added through the Vercel Marketplace. It provides `DATABASE_URL`.
- **Migrations.** Run in the Vercel build step.
- **Environment.**
  - `APP_ORIGIN` and `WEBAUTHN_RP_ID` set to the production `*.vercel.app` domain. Passkeys are bound to this domain, so preview URLs are not used for sign in.
  - `WEBAUTHN_RP_NAME`.
