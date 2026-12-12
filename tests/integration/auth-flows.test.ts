// nexxo-fp: a094a571
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { hashToken } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { auditEvents, passkeys, recoveryCodes, sessions } from "@/server/db/schema";
import type { ApiError, LoginVerifyResponse, MeResponse, RecoveryCodeResponse } from "@/shared/api";
import { uniqueUsername } from "../helpers/factories";
import { SoftwareAuthenticator } from "../helpers/webauthn-authenticator";
import { routes, signUp, TEST_ORIGIN, TestBrowser } from "../helpers/webauthn-browser";

async function auditActions(userId: string): Promise<string[]> {
  const rows = await db()
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(eq(auditEvents.actorUserId, userId))
    .orderBy(auditEvents.id);
  return rows.map((r) => r.action);
}

describe("register", () => {
  it("creates the account, signs in, and /me shows $100.00", async () => {
    const username = uniqueUsername();
    const { browser, user, recoveryCode } = await signUp(username);

    expect(user.username).toBe(username);
    expect(recoveryCode).toMatch(/^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
    expect(browser.cookies.has("session")).toBe(true);
    expect(browser.cookies.has("challenge")).toBe(false);

    const me = await browser.get<MeResponse>(routes.me);
    expect(me.status).toBe(200);
    expect(me.body).toEqual({
      user: { id: user.id, username, display_name: `Name ${username}` },
      session_kind: "full",
      wallet: { balance_minor: "10000", currency: "USD" },
      passkey_count: 1,
    });
    expect(me.res.headers.get("cache-control")).toBe("no-store");
    expect(await auditActions(user.id)).toEqual(["auth.register"]);
  });

  it("sets the session cookie HttpOnly and SameSite=Lax, and the challenge cookie SameSite=Strict", async () => {
    const browser = new TestBrowser();
    const options = await browser.post(routes.registerOptions, { username: uniqueUsername(), display_name: "A" });
    const challengeCookie = options.res.headers.getSetCookie()[0];
    expect(challengeCookie).toMatch(/^challenge=[0-9a-f-]{36}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=300$/);

    const response = new SoftwareAuthenticator(TEST_ORIGIN).createCredential(options.body as never);
    const verify = await browser.post(routes.registerVerify, { response });
    const [session, cleared] = verify.res.headers.getSetCookie();
    expect(session).toMatch(/^session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
    expect(cleared).toBe("challenge=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
  });

  it("asks for a resident key, user verification and ES256/EdDSA/RS256 with no attestation", async () => {
    const browser = new TestBrowser();
    const username = uniqueUsername();
    const { body } = await browser.post<Record<string, unknown>>(routes.registerOptions, {
      username,
      display_name: "Alice",
    });
    expect(body).toMatchObject({
      rp: { id: "localhost", name: "Ledgerly Wallet" },
      user: { name: username, displayName: "Alice" },
      attestation: "none",
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
      pubKeyCredParams: [
        { alg: -8, type: "public-key" },
        { alg: -7, type: "public-key" },
        { alg: -257, type: "public-key" },
      ],
      excludeCredentials: [],
    });
    expect(Buffer.from(body.challenge as string, "base64url")).toHaveLength(32);
    expect(Buffer.from((body.user as { id: string }).id, "base64url")).toHaveLength(16);
  });

  it("rejects a taken username at options time", async () => {
    const { user } = await signUp(uniqueUsername());
    const res = await new TestBrowser().post<ApiError>(routes.registerOptions, {
      username: user.username.toUpperCase(),
      display_name: "Copycat",
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("username_taken");
  });

  it("rejects the loser of a race for the same username with username_taken", async () => {
    const username = uniqueUsername();
    const a = new TestBrowser();
    const b = new TestBrowser();
    const optsA = await a.post(routes.registerOptions, { username, display_name: "A" });
    const optsB = await b.post(routes.registerOptions, { username, display_name: "B" });
    expect([optsA.status, optsB.status]).toEqual([200, 200]);

    const [resA, resB] = await Promise.all([
      a.post(routes.registerVerify, {
        response: new SoftwareAuthenticator(TEST_ORIGIN).createCredential(optsA.body as never),
      }),
      b.post(routes.registerVerify, {
        response: new SoftwareAuthenticator(TEST_ORIGIN).createCredential(optsB.body as never),
      }),
    ]);
    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = (resA.status === 409 ? resA : resB).body as ApiError;
    expect(loser.error.code).toBe("username_taken");
  });

  it("validates the request body", async () => {
    const res = await new TestBrowser().post<ApiError>(routes.registerOptions, { username: "!", display_name: "" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("validation_failed");
  });
});

describe("login", () => {
  it("signs in with a discoverable passkey and bumps the counter", async () => {
    const { authenticator, user } = await signUp(uniqueUsername());
    const browser = new TestBrowser();

    const options = await browser.post<Record<string, unknown>>(routes.loginOptions);
    expect(options.status).toBe(200);
    expect(options.body).toMatchObject({ rpId: "localhost", allowCredentials: [], userVerification: "required" });

    const response = authenticator.getAssertion(options.body as never);
    const verify = await browser.post<LoginVerifyResponse>(routes.loginVerify, { response });
    expect(verify.status).toBe(200);
    expect(verify.body.user).toEqual(user);
    expect((await browser.get<MeResponse>(routes.me)).body.session_kind).toBe("full");

    const [pk] = await db().select().from(passkeys).where(eq(passkeys.userId, user.id));
    expect(pk.counter).toBe(1);
    expect(pk.lastUsedAt).not.toBeNull();
    expect(await auditActions(user.id)).toEqual(["auth.register", "auth.login"]);
  });

  it("accepts authenticators that always report a zero counter (synced passkeys)", async () => {
    const authenticator = new SoftwareAuthenticator(TEST_ORIGIN, false);
    await signUp(uniqueUsername(), new TestBrowser(), authenticator);
    for (let i = 0; i < 2; i++) {
      const browser = new TestBrowser();
      const options = await browser.post(routes.loginOptions);
      const verify = await browser.post(routes.loginVerify, {
        response: authenticator.getAssertion(options.body as never),
      });
      expect(verify.status).toBe(200);
    }
  });
});

describe("logout", () => {
  it("revokes the session and clears the cookie", async () => {
    const { browser, user } = await signUp(uniqueUsername());
    const stolen = browser.clone();
    const token = browser.cookies.get("session")!;

    const res = await browser.post(routes.logout);
    expect(res.status).toBe(204);
    expect(res.res.headers.getSetCookie()).toEqual(["session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"]);
    expect(browser.cookies.has("session")).toBe(false);

    // The old token no longer works, even if someone kept a copy.
    const me = await stolen.get<ApiError>(routes.me);
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe("unauthenticated");

    const [row] = await db()
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, hashToken(token)));
    expect(row.revokedAt).not.toBeNull();
    expect(await auditActions(user.id)).toEqual(["auth.register", "auth.logout"]);
  });

  it("returns 204 without a session", async () => {
    expect((await new TestBrowser().post(routes.logout)).status).toBe(204);
  });
});

describe("recovery code reset", () => {
  it("replaces the code for a full session", async () => {
    const { browser, user, recoveryCode } = await signUp(uniqueUsername());
    const res = await browser.post<RecoveryCodeResponse>(routes.recoveryCode);
    expect(res.status).toBe(200);
    expect(res.body.recovery_code).not.toBe(recoveryCode);

    const old = await new TestBrowser().post(routes.recover, {
      username: user.username,
      recovery_code: recoveryCode,
    });
    expect(old.status).toBe(401);
    const fresh = await new TestBrowser().post(routes.recover, {
      username: user.username,
      recovery_code: res.body.recovery_code,
    });
    expect(fresh.status).toBe(200);
  });

  it("requires a session", async () => {
    expect((await new TestBrowser().post(routes.recoveryCode)).status).toBe(401);
  });
});

describe("secrets at rest", () => {
  it("never stores the raw session token or recovery code", async () => {
    const { browser, user, recoveryCode } = await signUp(uniqueUsername());
    const token = browser.cookies.get("session")!;
    const normalized = recoveryCode.replaceAll("-", "");

    // Stored as SHA-256 only.
    const [session] = await db().select().from(sessions).where(eq(sessions.userId, user.id));
    expect(session.tokenHash.equals(hashToken(token))).toBe(true);
    const [code] = await db().select().from(recoveryCodes).where(eq(recoveryCodes.userId, user.id));
    expect(code.codeHash).toHaveLength(32);

    // No table holds the raw values, in any column, as text or bytes.
    const tables = await db().execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
    );
    expect(tables.rows.length).toBeGreaterThan(5);
    for (const { table_name } of tables.rows) {
      for (const secret of [token, recoveryCode, normalized]) {
        const hex = Buffer.from(secret).toString("hex");
        const hits = await db().execute<{ n: number }>(sql`
          select count(*)::int as n from ${sql.identifier(table_name)} t
          where position(${secret} in t::text) > 0 or position(${hex} in t::text) > 0
        `);
        expect(hits.rows[0].n, `${table_name} contains a raw secret`).toBe(0);
      }
    }
  });
});

describe("CSRF", () => {
  it("rejects auth POSTs without the app Origin", async () => {
    const evil = new TestBrowser(undefined, "https://evil.example");
    const res = await evil.post<ApiError>(routes.registerOptions, { username: uniqueUsername(), display_name: "x" });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("forbidden");
    expect((await new TestBrowser(undefined, null).post(routes.loginOptions)).status).toBe(403);
  });
});
