// nexxo-fp: 7bd02954
// Checks that the WebAuthn origin settings fit together and match the deployment.
// A wrong APP_ORIGIN does not crash anything: it silently blocks every sign-up
// (Origin check 403, passkeys bound to the wrong RP ID). So the build fails instead.

export type OriginSettings = {
  appOrigin: string | undefined;
  rpId: string | undefined;
  /** Vercel system env: "production", "preview" or "development". */
  vercelEnv?: string;
  /** Vercel system env: the project's production domain, without https://. */
  vercelProductionHost?: string;
};

/** Returns a list of problems; empty means the settings are usable. */
export function checkOriginSettings(s: OriginSettings): string[] {
  if (!s.appOrigin) return ["APP_ORIGIN is not set."];
  if (!s.rpId) return ["WEBAUTHN_RP_ID is not set."];
  let url: URL;
  try {
    url = new URL(s.appOrigin);
  } catch {
    return [`APP_ORIGIN "${s.appOrigin}" is not a URL. Use e.g. https://your-app.vercel.app`];
  }
  const problems: string[] = [];
  if (url.origin !== s.appOrigin) {
    problems.push(
      `APP_ORIGIN must be a bare origin: "${url.origin}", not "${s.appOrigin}" (no path, no trailing slash).`,
    );
  }
  if (s.rpId !== url.hostname && !url.hostname.endsWith(`.${s.rpId}`)) {
    problems.push(`WEBAUTHN_RP_ID "${s.rpId}" does not match APP_ORIGIN's host "${url.hostname}".`);
  }
  if (s.vercelEnv === "production" && s.vercelProductionHost && url.host !== s.vercelProductionHost) {
    problems.push(
      `APP_ORIGIN is "${s.appOrigin}" but this production deployment is served at https://${s.vercelProductionHost}.`,
    );
  }
  return problems;
}
