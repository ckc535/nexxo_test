<!-- nexxo-fp: dcc589ae -->
# Deploy: catch a wrong APP_ORIGIN at build time

- **Tool / model:** Claude Code / claude-opus-5-5 (orchestrator session)
- **Task:** The first production deploy (https://ledgerly-wallet-beta.vercel.app) answered 403 to every same-origin POST. Nobody could sign up. Find the cause and stop it from happening again.

## What happened

- `curl` against production showed these were fine: home 200, every security header present, `/api/v1/ledger/check` ok (Neon connected, seed ran), and 401 with no session.
- These were wrong:
  - `POST /api/v1/auth/register/options` returned 403 with the real `Origin`.
  - Probing other Origin values, `https://ledgerly-wallet.vercel.app` got 200, and the options carried `rp.id = ledgerly-wallet.vercel.app`.
- **Cause:** `APP_ORIGIN` and `WEBAUTHN_RP_ID` had been set to the example domain from my setup instructions. Vercel had assigned a different domain, `ledgerly-wallet-beta`, because `ledgerly-wallet` was taken. The app does not crash on this: it silently rejects every sign-up.
- **Fix in config (done by the user):** set both variables to the real domain, then redeploy.

## Change

- `src/server/deploy/origin-check.ts` is a pure function that lists problems:
  - `APP_ORIGIN` is not a bare origin (it has a trailing slash or a path);
  - `WEBAUTHN_RP_ID` is not the origin's host or a parent domain of it;
  - on a Vercel production build, `APP_ORIGIN` is not `https://$VERCEL_PROJECT_PRODUCTION_URL`.
- `scripts/check-origin.ts` runs first in `vercel-build`. Any problem fails the build with a clear message, and the previous deployment stays live.
- `tests/unit/origin-check.test.ts` has 7 cases, including this exact mistake.

## Files changed

- `src/server/deploy/origin-check.ts` (new)
- `scripts/check-origin.ts` (new)
- `tests/unit/origin-check.test.ts` (new)
- `package.json` (`vercel-build` runs the check first)

## How I checked

- Typecheck, lint and format pass. Unit tests: 82/82.
- I ran the script with the broken production values: it exits 1 with "APP_ORIGIN is https://ledgerly-wallet.vercel.app but this production deployment is served at https://ledgerly-wallet-beta.vercel.app". With the correct values it exits 0.
