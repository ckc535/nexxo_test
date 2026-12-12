<!-- nexxo-fp: b0a5b0a1 -->

# Brief: auth agent (`feat/auth`)

You own sign in. Read `AGENTS.md`, `docs/agents/conventions.md` and `docs/plan.md` (sections 5 and 6) first. Setup: port 3102, databases `wallet_auth` and `wallet_auth_test`.

## You own (write only these)

- `src/server/auth/**`: new files. `session.ts` keeps its exported signatures.
- `src/server/ratelimit/**`
- `src/app/api/v1/auth/**`, `src/app/api/v1/me/**`
- `tests/unit/auth-*.test.ts`, `tests/integration/auth-*.test.ts`, `tests/helpers/webauthn-*.ts`

## Build

Use `@simplewebauthn/server` with these settings:

- `rpID = WEBAUTHN_RP_ID`, `expectedOrigin = APP_ORIGIN`, `rpName = WEBAUTHN_RP_NAME`.
- `residentKey: "required"`, `userVerification: "required"`, `requireUserVerification: true`.
- `attestationType: "none"`, `supportedAlgorithmIDs: [-8, -7, -257]`.

1. **Challenges.**
   - Store each challenge in `auth_challenges` with its purpose and a 5 minute expiry.
   - Put its id in an HttpOnly cookie: `challenge`, or `__Host-challenge` on https. Use `SameSite=Strict`, path `/`, max-age 300.
   - Consume it atomically and only once: `UPDATE ... SET used_at = now() WHERE id = $1 AND used_at IS NULL AND expires_at > now() RETURNING *`.
   - If the challenge is missing, expired or already used, return `challenge_invalid`.
2. **Register.**
   - `register/options`: validate `registerOptionsRequest`. If the username is taken, return 409 `username_taken`. Create a random 16 byte `webauthnUserId`. Put the username, display name and user id in the challenge `context`.
   - `register/verify`: verify the response, then in **one transaction** insert the user and the passkey, call `openWallet(tx, userId)`, create the recovery code and the session, and `recordAudit("auth.register")`.
   - If a unique violation on the username happens during this race, return `username_taken`.
   - Respond `RegisterVerifyResponse` with `Set-Cookie` for the session.
3. **Login.**
   - `login/options`: empty `allowCredentials`, for discoverable passkeys.
   - `login/verify`: find the passkey by credential id. Verify it. Update `counter` and `last_used_at`. Create a full session and audit the login.
   - Unknown credentials and failed verifications return `webauthn_verification_failed` and are audited as `auth.login_failed`.
   - Demo users have no passkeys, so they can never sign in.
4. **Recovery code.**
   - 128 random bits, encoded as RFC 4648 base32 without padding, shown in dash-separated groups of 4.
   - Normalize input before hashing: uppercase, and drop dashes and spaces.
   - Store SHA-256 only. Compare in constant time with `timingSafeEqual`.
   - `POST /auth/recovery-code` needs a full session. It replaces the code.
5. **Recover.**
   - `POST /auth/recover` takes the username and the code.
   - Rate limit it per IP and per username, 5 attempts per 15 minutes.
   - On success: burn the code (`used_at`), create a **recovery** session, and audit it.
   - On failure, return `recovery_failed`, the same response whether or not the username exists, and audit it.
6. **Add a passkey.**
   - `passkeys/options` and `passkeys/verify` accept full or recovery sessions (`requireSession(req, { allowRecovery: true })`). Exclude the user's existing credentials.
   - In a recovery session, a successful verify calls `upgradeRecoverySession` and issues a new recovery code (`AddPasskeyResponse.recovery_code`). Otherwise `recovery_code` is null.
7. **Logout.** `revokeSession`, clear the cookie, audit, and respond 204.
8. **`GET /api/v1/me`.** Accepts recovery sessions. Returns `MeResponse`, using `getWalletView` for the wallet.
9. **Rate limiter.** `consume(bucket, limit, windowSeconds)` in `src/server/ratelimit/`.
   - A Postgres upsert on `rate_limits`. Throw `HttpError("rate_limited")` with a `Retry-After` hint when over the limit.
   - Apply it to every auth POST, per IP, 30 per minute.

Every POST calls `assertSameOrigin`. Every handler is wrapped in `handle()`.

## Tests you must write

- Unit tests:
  - Recovery code generation, normalization and hashing.
  - Constant-time compare.
  - Cookie attributes: HttpOnly, SameSite, Secure and `__Host-` on https.
- **Software authenticator** helper (`tests/helpers/webauthn-authenticator.ts`). It produces real ES256 `none` attestations and assertions with `node:crypto` and a minimal CBOR encoder, so the integration tests drive the real handlers.
- Integration tests:
  - Register, then `/me` shows $100.00.
  - Login.
  - A replayed challenge is rejected.
  - Wrong origin in `clientDataJSON` is rejected.
  - A wrong RP ID is rejected.
  - A taken username is rejected.
  - Recover with a correct code, then with a burned code, then a wrong code until 429.
  - A recovery session gets 403 on wallet endpoints (no need to call them: test `requireSession` directly). It can add a passkey, which upgrades it.
  - Logout revokes the session.
  - The DB never contains the raw session token or the raw recovery code.

## Done when

- `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test` pass.
- `node scripts/fp.mjs check` passes.
- Commits are on `feat/auth`.
- Your log in `agent-log/` lists any contract problems you hit.
