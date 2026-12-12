// nexxo-fp: e3ac738a
// A fake browser for auth integration tests: it keeps a cookie jar, sends the
// Origin header and a per-browser client IP (so parallel tests do not share rate
// limit buckets), and calls the real route handlers directly.
import { randomInt } from "node:crypto";
import type { RegisterVerifyResponse } from "@/shared/api";
import { POST as loginOptions } from "@/app/api/v1/auth/login/options/route";
import { POST as loginVerify } from "@/app/api/v1/auth/login/verify/route";
import { POST as logout } from "@/app/api/v1/auth/logout/route";
import { POST as passkeysOptions } from "@/app/api/v1/auth/passkeys/options/route";
import { POST as passkeysVerify } from "@/app/api/v1/auth/passkeys/verify/route";
import { POST as recover } from "@/app/api/v1/auth/recover/route";
import { POST as recoveryCode } from "@/app/api/v1/auth/recovery-code/route";
import { POST as registerOptions } from "@/app/api/v1/auth/register/options/route";
import { POST as registerVerify } from "@/app/api/v1/auth/register/verify/route";
import { GET as me } from "@/app/api/v1/me/route";
import { SoftwareAuthenticator } from "./webauthn-authenticator";

export const TEST_ORIGIN = "http://localhost:3000";

type Handler = (req: Request, ctx: unknown) => Promise<Response>;

export const routes = {
  registerOptions,
  registerVerify,
  loginOptions,
  loginVerify,
  recover,
  passkeysOptions,
  passkeysVerify,
  recoveryCode,
  logout,
  me,
} satisfies Record<string, Handler>;

export type Result<T = unknown> = { status: number; body: T; res: Response };

export function randomIp(): string {
  return `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
}

export class TestBrowser {
  readonly cookies = new Map<string, string>();

  constructor(
    readonly ip = randomIp(),
    readonly origin: string | null = TEST_ORIGIN,
  ) {}

  /** Builds the request this browser would send (cookies, Origin, client IP). */
  request(method: string, body?: unknown, extraHeaders: Record<string, string> = {}): Request {
    const headers = new Headers({ "x-forwarded-for": this.ip, ...extraHeaders });
    if (this.origin && !("origin" in extraHeaders)) headers.set("origin", this.origin);
    if (this.cookies.size) {
      headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; "));
    }
    if (body !== undefined) headers.set("content-type", "application/json");
    return new Request(new URL("/api/v1/test", TEST_ORIGIN), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async call<T = unknown>(
    handler: Handler,
    body?: unknown,
    opts: { method?: string; headers?: Record<string, string> } = {},
  ): Promise<Result<T>> {
    const res = await handler(this.request(opts.method ?? "POST", body, opts.headers), undefined);
    this.absorbCookies(res);
    const text = await res.clone().text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T, res };
  }

  post<T = unknown>(handler: Handler, body?: unknown, headers?: Record<string, string>): Promise<Result<T>> {
    return this.call<T>(handler, body, { headers });
  }

  get<T = unknown>(handler: Handler): Promise<Result<T>> {
    return this.call<T>(handler, undefined, { method: "GET" });
  }

  absorbCookies(res: Response): void {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";").map((s) => s.trim());
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (attrs.some((a) => a.toLowerCase() === "max-age=0") || value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  /** A second browser with the same cookies (e.g. a stolen cookie jar or a second tab). */
  clone(): TestBrowser {
    const b = new TestBrowser(this.ip, this.origin);
    for (const [k, v] of this.cookies) b.cookies.set(k, v);
    return b;
  }
}

/** Full sign-up through the real handlers. Throws if any step fails. */
export async function signUp(
  username: string,
  browser = new TestBrowser(),
  authenticator = new SoftwareAuthenticator(TEST_ORIGIN),
) {
  const options = await browser.post(routes.registerOptions, { username, display_name: `Name ${username}` });
  if (options.status !== 200) throw new Error(`register/options ${options.status}: ${JSON.stringify(options.body)}`);
  const response = authenticator.createCredential(options.body as never);
  const verify = await browser.post<RegisterVerifyResponse>(routes.registerVerify, { response });
  if (verify.status !== 200) throw new Error(`register/verify ${verify.status}: ${JSON.stringify(verify.body)}`);
  return { browser, authenticator, user: verify.body.user, recoveryCode: verify.body.recovery_code };
}

/**
 * Rate limits use fixed windows. A test that counts hits waits out the last
 * `marginSeconds` of the current window, so its hits all land in one window.
 */
export async function awaitFreshWindow(windowSeconds: number, marginSeconds = 5): Promise<void> {
  const windowMs = windowSeconds * 1000;
  const left = windowMs - (Date.now() % windowMs);
  if (left < marginSeconds * 1000) await new Promise((r) => setTimeout(r, left + 50));
}
