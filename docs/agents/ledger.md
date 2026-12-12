<!-- nexxo-fp: b2db3b58 -->

# Brief: ledger agent (`feat/ledger`)

You own the money. Read `AGENTS.md`, `docs/agents/conventions.md` and `docs/plan.md` (sections 4 and 6) first. Setup: port 3101, databases `wallet_ledger` and `wallet_ledger_test`.

## You own (write only these)

- `src/server/ledger/**`
- `src/server/wallet/**`: new files only. The signatures in `wallet.ts` are fixed. You may re-implement `openWallet` on top of your posting primitive.
- `src/app/api/v1/transfers/**`, `src/app/api/v1/transactions/**`, `src/app/api/v1/ledger/**`
- `scripts/seed.ts`
- `tests/unit/ledger-*.test.ts`, `tests/integration/{ledger,transfer,history}-*.test.ts`

## Build

1. **`postTransaction(tx, { kind, memo, initiatedBy, entries })`** in `src/server/ledger/`. This is the one way money moves.
   - Validates that the entries sum to 0, that there are at least 2 entries, and that no amount is 0.
   - Inserts the transaction and its entries.
   - Leaves balance maintenance to the DB triggers.
2. **Transfer service.** `transfer({ fromUserId, toUsername, amountMinor, memo, idempotencyKey, requestHash }, ctx)`. Follow plan section 4 exactly, in one DB transaction:
   1. Insert into `idempotency_keys` with `ON CONFLICT DO NOTHING`.
   2. If the key already exists, replay the stored status and body. If its `request_hash` differs, return `idempotency_key_reused`.
   3. `SELECT ... FOR UPDATE` both wallets, ordered by account id.
   4. Reject a self transfer (`self_transfer`), an unknown recipient (`recipient_not_found`) and missing funds (`insufficient_funds`).
   5. Call `postTransaction`, then `recordAudit("wallet.transfer")`.
   6. Store the response on the idempotency row.

   Business errors (422) are stored and replayed too. Validation errors (400) are not stored.

3. **`POST /api/v1/transfers`.**
   - `requireSession` (full sessions only), `assertSameOrigin`.
   - `Idempotency-Key` header is required, 1 to 255 visible ASCII characters (`idempotency_key_required` otherwise).
   - Parse the body with `transferRequest`, then `parseAmount`. Report a bad amount as `validation_failed` with `fields.amount`.
   - Request hash = SHA-256 of canonical JSON `{to, amount_minor, memo}`.
   - Responds `201 TransferResponse`. A replay returns the stored status and body plus the header `Idempotent-Replayed: true`.
4. **`GET /api/v1/transactions?cursor&limit`.**
   - Only the caller's wallet. Newest first.
   - The opaque cursor is the last entry id, base64url encoded. `limit` is 1 to 50, default 20.
   - `direction` comes from the sign of the entry. `counterparty` comes from the other entry of the transaction, and is null for `signup_grant`.
5. **`GET /api/v1/ledger/check`** (public). Runs these invariants as `LedgerCheckResponse`:
   - `ledger.sum_zero`
   - `ledger.transactions_balanced`
   - `accounts.balances_match_entries`
   - `wallets.non_negative`

   Each check has a short detail, for example counts.

6. **Seed.** Create `demo-alice` and `demo-bob` (`is_demo = true`, display names "Alice (demo)" and "Bob (demo)") with wallets via `openWallet`. Make it idempotent.

## Tests you must write (integration tests call route handlers directly via `tests/helpers/factories.ts`)

- **Transfer:**
  - Happy path, including both balances.
  - Insufficient funds, self transfer, unknown recipient.
  - Bad amounts: `"0"`, `"-1"`, `"1.234"`, `"1e3"`, `"abc"`.
  - Missing idempotency key, wrong Origin, no session.
- **Idempotency:**
  - Sequential replay returns an identical body and the header.
  - Same key with a different body returns 422.
  - **10 parallel requests with one key create exactly 1 transaction.**
- **Concurrency:** **50 parallel $5 transfers from a $100 wallet: exactly 20 succeed, 30 return `insufficient_funds`.** Balances end at $0 and +$100, and the ledger check passes.
- **Property test (fast-check):** random transfers among 5 users. Afterwards the ledger check passes, total money is conserved, and every balance is at least 0.
- **History:** pagination, newest first, and you **cannot see another user's entries**.

## Done when

- `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test` pass.
- `node scripts/fp.mjs check` passes.
- Commits are on `feat/ledger`.
- Your log in `agent-log/` lists any contract problems you hit.
