// nexxo-fp: adb7f54e
// WebAuthn relying party settings, read from the environment.
import { env } from "@/server/env";

/** COSE algorithm ids we accept: EdDSA (-8), ES256 (-7), RS256 (-257). */
export const SUPPORTED_ALGORITHM_IDS = [-8, -7, -257];

/** Challenges (and the browser prompt) expire after 5 minutes. */
export const CHALLENGE_TTL_SECONDS = 5 * 60;

export function rpConfig() {
  const e = env();
  return { rpID: e.WEBAUTHN_RP_ID, rpName: e.WEBAUTHN_RP_NAME, origin: e.APP_ORIGIN };
}
