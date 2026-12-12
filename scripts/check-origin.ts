// nexxo-fp: 48887491
// Build step (pnpm vercel-build): stop the deploy if the origin settings are wrong.
import { checkOriginSettings } from "../src/server/deploy/origin-check";

const problems = checkOriginSettings({
  appOrigin: process.env.APP_ORIGIN,
  rpId: process.env.WEBAUTHN_RP_ID,
  vercelEnv: process.env.VERCEL_ENV,
  vercelProductionHost: process.env.VERCEL_PROJECT_PRODUCTION_URL,
});
if (problems.length > 0) {
  for (const p of problems) console.error(`✗ ${p}`);
  process.exit(1);
}
console.log(`✓ origin settings: ${process.env.APP_ORIGIN} (RP ID ${process.env.WEBAUTHN_RP_ID})`);
