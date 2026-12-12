<!-- nexxo-fp: ccd0974d -->

# Brief: UI agent (`feat/ui`)

You own what users see. Read `AGENTS.md`, `docs/agents/conventions.md`, `docs/plan.md` (sections 1, 5 and 6) and `src/shared/api.ts` first. Setup: port 3103, databases `wallet_ui` and `wallet_ui_test`.

The API is being built in parallel. Build strictly against the contract in `src/shared/api.ts`. Do not mock the API in app code. When a call fails, show the error state.

## You own (write only these)

- `src/app/**`, **except** `src/app/api/**`
- `src/components/**`, `src/lib/client/**`, `public/**`

## Build

- **API client** (`src/lib/client/api.ts`). Typed `fetch` wrappers for every endpoint in the contract.
  - Send JSON with `credentials: "same-origin"`.
  - Throw a typed `ApiClientError` carrying the `ApiError` code, message and fields.
- **Pages.** Mobile first, plain Tailwind, accessible: labels, focus states, `aria-live` errors, keyboard friendly. The brand is "Ledgerly Wallet". Do not use the Nexxo name or logo.
  - `/`: the landing page.
    - **Sign up:** username and display name, then a passkey created with `startRegistration`.
    - **Sign in:** one button, `startAuthentication`.
    - A link to `/recover`.
    - Explain in one line what a passkey is.
  - **Recovery code dialog**, shown once after sign up, after a recovery, and after resetting the code. It shows the code in large monospace with a copy button. An "I have saved it" checkbox gates Continue.
  - `/wallet`:
    - The balance.
    - A send form: to, amount, memo. A **confirm step** shows the amount with `formatMinor`.
    - A result message.
    - History with "load more" (cursor). Each row shows direction, counterparty, memo, amount and time.
    - A hint that `demo-alice` and `demo-bob` can receive money.
  - `/settings`: passkey count, "Add a passkey", "Reset recovery code", "Sign out".
  - `/recover`: username and recovery code. Then a forced "Add a new passkey" step, which upgrades the session. Then the new recovery code dialog.
  - `/status`: public ledger check page, rendering `LedgerCheckResponse` as ✓ / ✗ rows.
  - Routing:
    - A signed-out visit to `/wallet` or `/settings` redirects to `/`.
    - A recovery session is sent to the add-passkey step.
- **Money.**
  - Validate input on the client with `parseAmount`.
  - Display with `formatMinor(parseMinor(x))`.
  - Never use JS numbers or floats for amounts.
- **Safe retries.**
  - Generate `crypto.randomUUID()` as the `Idempotency-Key` when the user presses **Confirm**.
  - Reuse the same key if the request fails on the network and the user retries.
  - Make a new key only for a new transfer.
  - Disable the button while a request is in flight.

## Test ids (the E2E agent depends on these; use exactly these names)

`signup-username`, `signup-display-name`, `signup-submit`, `signin-button`, `recovery-code`, `recovery-code-saved`, `recovery-code-continue`, `wallet-balance`, `send-to`, `send-amount`, `send-memo`, `send-submit`, `send-confirm`, `send-result`, `history-item`, `history-load-more`, `nav-settings`, `signout-button`, `add-passkey-button`, `reset-recovery-code-button`, `recover-username`, `recover-code`, `recover-submit`, `status-check`.

## Done when

- `pnpm typecheck && pnpm lint && pnpm format:check && pnpm build` pass.
- `node scripts/fp.mjs check` passes.
- Commits are on `feat/ui`.
- Your log in `agent-log/` lists any contract gaps you found.
