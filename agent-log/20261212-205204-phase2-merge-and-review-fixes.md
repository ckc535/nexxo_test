<!-- nexxo-fp: d9a510be -->

# Phase 2: merge the four agent branches, fix two review findings

- **Tool / model:** Claude Code / claude-opus-5-5 (orchestrator session)
- **Task:** The user approved merging `feat/ledger`, `feat/auth`, `feat/ui` and `feat/evals` into `main`, and fixing two findings from the orchestrator's review of phase 1:
  1. `POST /api/v1/transfers` had no rate limit.
  2. Recovering an account left the user's other sessions alive, so a lost or stolen device stayed signed in.

## What I did

- Merged the branches with `--no-ff` in the order ledger → auth → ui → evals. There were no conflicts. Each merge commit ends with the `Agent:` trailer.
- **Transfer rate limit.** `src/app/api/v1/transfers/route.ts` now calls `consume("transfer:user:<id>", 60, 60)` after the session check. The route is wrapped in `withRetryAfter`, so a 429 carries `Retry-After`.
  - The cap is 60 requests per user per minute, idempotent replays included. That is the floor the evals agent asked for, because `ledger.concurrency` sends 50 in parallel from one user.
  - The cap is per user, not per IP, because a transfer always has a session.
- **Recovery revokes other sessions.** `src/server/auth/recover.ts` revokes every unrevoked session of the user inside the same transaction that burns the code and creates the recovery session. The `auth.recover` audit event records `revoked_sessions`.

## Files changed

- `src/app/api/v1/transfers/route.ts`
- `src/server/auth/recover.ts`
- `tests/integration/transfer-api.test.ts`: 60 × 201, then 429 with `Retry-After`; the balance moved exactly 60 cents; another user still gets 201.
- `tests/integration/auth-recovery.test.ts`: the old device's session gets 401 after recovery; the audit records 1 revoked session.

## How I checked

- `node scripts/fp.mjs check`: 133/133 files. Typecheck, lint and `format:check` all pass.
- `pnpm test`: 176/176 pass, on the merged tree.
- **Mutation check:** with each fix disabled (the revoke `where` set to `false`, the `consume` call removed), exactly the two new tests fail. Both fixes were then restored.
- `pnpm build` passes.
- `pnpm start` on :3000, then:
  - `pnpm test:e2e`: 1/1 pass.
  - `pnpm eval`: 10 passed, 0 failed.

## Notes for later

- Not changed, documented as trade-offs:
  - Recovery lockout by a known username (5 attempts per 15 min per username).
  - `requestContext` trusts the first `X-Forwarded-For` entry. That is correct behind Vercel's proxy, but not behind an arbitrary proxy.
  - Idempotency keys never expire. This goes under "with more time".
- `evals/report.md` is generated output. It is left uncommitted until the final run against production.
