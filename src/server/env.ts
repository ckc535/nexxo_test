// nexxo-fp: 6a04abc6
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url(),
  APP_ORIGIN: z.string().url(),
  WEBAUTHN_RP_ID: z.string().min(1),
  WEBAUTHN_RP_NAME: z.string().min(1).default("Ledgerly Wallet"),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

// Parsed lazily so `next build` does not need runtime secrets.
export function env(): Env {
  cached ??= schema.parse(process.env);
  return cached;
}

/** True when the app is served over https (production). Controls Secure / __Host- cookies. */
export function isSecureOrigin(): boolean {
  return env().APP_ORIGIN.startsWith("https://");
}
