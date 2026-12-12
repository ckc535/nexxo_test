// nexxo-fp: b9566d0a
// env() is parsed once per module instance, so each test stubs the environment
// and imports fresh modules.
import { afterEach, describe, expect, it, vi } from "vitest";

async function load(origin: string) {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgres://wallet:wallet@localhost:5432/unused");
  vi.stubEnv("APP_ORIGIN", origin);
  vi.stubEnv("WEBAUTHN_RP_ID", new URL(origin).hostname);
  return {
    cookies: await import("@/server/auth/cookies"),
    session: await import("@/server/auth/session"),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

const ID = "0b7c2f7e-8f4e-4d0b-9a59-1b2c3d4e5f60";

describe("cookies over http (local dev)", () => {
  it("challenge cookie: HttpOnly, SameSite=Strict, Path=/, 5 minutes, not Secure", async () => {
    const { cookies } = await load("http://localhost:3000");
    expect(cookies.challengeCookieName()).toBe("challenge");
    expect(cookies.challengeCookie(ID)).toBe(`challenge=${ID}; Path=/; HttpOnly; SameSite=Strict; Max-Age=300`);
    expect(cookies.clearChallengeCookie()).toBe("challenge=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
  });

  it("session cookie: HttpOnly, SameSite=Lax, not Secure", async () => {
    const { session } = await load("http://localhost:3000");
    const cookie = session.sessionCookie("tok", new Date(Date.now() + 60_000));
    expect(cookie).toMatch(/^session=tok; Path=\/; HttpOnly; SameSite=Lax; Max-Age=(59|60)$/);
  });
});

describe("cookies over https (production)", () => {
  it("challenge cookie uses the __Host- prefix and Secure", async () => {
    const { cookies } = await load("https://wallet.example.com");
    expect(cookies.challengeCookieName()).toBe("__Host-challenge");
    const set = cookies.challengeCookie(ID);
    expect(set).toBe(`__Host-challenge=${ID}; Path=/; HttpOnly; SameSite=Strict; Max-Age=300; Secure`);
    // __Host- requires Secure, Path=/ and no Domain attribute.
    expect(set).not.toMatch(/Domain=/i);
    expect(cookies.clearChallengeCookie()).toBe(
      "__Host-challenge=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure",
    );
  });

  it("session cookie uses the __Host- prefix, Secure, HttpOnly and SameSite=Lax", async () => {
    const { session } = await load("https://wallet.example.com");
    expect(session.sessionCookieName()).toBe("__Host-session");
    const set = session.sessionCookie("tok", new Date(Date.now() + 60_000));
    expect(set).toMatch(/^__Host-session=tok; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
    expect(set).not.toMatch(/Domain=/i);
    expect(session.clearSessionCookie()).toBe("__Host-session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
  });
});

describe("jsonWithCookies", () => {
  it("sends every cookie as its own Set-Cookie header and disables caching", async () => {
    const { cookies } = await load("http://localhost:3000");
    const res = cookies.jsonWithCookies({ ok: true }, ["a=1", "b=2"]);
    expect(res.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true });
  });
});
