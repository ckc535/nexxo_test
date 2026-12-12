// nexxo-fp: 0a8d5789
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { requireSession } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { auditEvents, recoveryCodes } from "@/server/db/schema";
import { HttpError } from "@/server/http/respond";
import type { AddPasskeyResponse, ApiError, MeResponse, RecoverResponse } from "@/shared/api";
import { uniqueUsername } from "../helpers/factories";
import { SoftwareAuthenticator } from "../helpers/webauthn-authenticator";
import { awaitFreshWindow, randomIp, routes, signUp, TEST_ORIGIN, TestBrowser } from "../helpers/webauthn-browser";

describe("recover", () => {
  it("correct code, then burned code, then wrong codes until 429", async () => {
    const { user, recoveryCode } = await signUp(uniqueUsername());
    await awaitFreshWindow(15 * 60);
    const browser = new TestBrowser();
    const attempt = (code: string) =>
      browser.post<RecoverResponse | ApiError>(routes.recover, { username: user.username, recovery_code: code });

    const ok = await attempt(recoveryCode);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ user, session_kind: "recovery" });
    expect(browser.cookies.has("session")).toBe(true);
    const [row] = await db().select().from(recoveryCodes).where(eq(recoveryCodes.userId, user.id));
    expect(row.usedAt).not.toBeNull();

    const burned = await attempt(recoveryCode);
    expect(burned.status).toBe(401);
    expect((burned.body as ApiError).error.code).toBe("recovery_failed");

    for (let i = 0; i < 3; i++) {
      const wrong = await attempt("AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GG");
      expect(wrong.status).toBe(401);
    }
    const limited = await attempt("AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GG");
    expect(limited.status).toBe(429);
    expect((limited.body as ApiError).error.code).toBe("rate_limited");
    expect(Number(limited.res.headers.get("retry-after"))).toBeGreaterThan(0);

    const audits = await db()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.subject, `username:${user.username}`));
    expect(audits.map((a) => a.action)).toEqual(Array(4).fill("auth.recover_failed"));
  });

  it("limits attempts per username across IPs", async () => {
    const { user } = await signUp(uniqueUsername());
    await awaitFreshWindow(15 * 60);
    for (let i = 0; i < 5; i++) {
      const res = await new TestBrowser(randomIp()).post(routes.recover, {
        username: user.username,
        recovery_code: "wrong",
      });
      expect(res.status).toBe(401);
    }
    const res = await new TestBrowser(randomIp()).post(routes.recover, {
      username: user.username,
      recovery_code: "wrong",
    });
    expect(res.status).toBe(429);
  });

  it("gives the same answer for an unknown username and a wrong code", async () => {
    const { user } = await signUp(uniqueUsername());
    const unknown = await new TestBrowser().post(routes.recover, {
      username: uniqueUsername(),
      recovery_code: "AAAA-BBBB",
    });
    const wrong = await new TestBrowser().post(routes.recover, { username: user.username, recovery_code: "AAAA-BBBB" });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(unknown.res.headers.getSetCookie()).toEqual([]);
  });

  it("accepts the code in lower case with spaces instead of dashes", async () => {
    const { user, recoveryCode } = await signUp(uniqueUsername());
    const res = await new TestBrowser().post(routes.recover, {
      username: user.username,
      recovery_code: recoveryCode.toLowerCase().replaceAll("-", " "),
    });
    expect(res.status).toBe(200);
  });

  it("signs out every other session of the user (the lost device stays out)", async () => {
    const { user, recoveryCode, browser: oldDevice } = await signUp(uniqueUsername());
    expect((await oldDevice.get<MeResponse>(routes.me)).status).toBe(200);

    const res = await new TestBrowser().post(routes.recover, { username: user.username, recovery_code: recoveryCode });
    expect(res.status).toBe(200);

    expect((await oldDevice.get(routes.me)).status).toBe(401);
    const [audit] = await db()
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.subject, `user:${user.id}`), eq(auditEvents.action, "auth.recover")));
    expect(audit.metadata).toEqual({ revoked_sessions: 1 });
  });

  it("lets only one of two concurrent uses of a code succeed", async () => {
    const { user, recoveryCode } = await signUp(uniqueUsername());
    const body = { username: user.username, recovery_code: recoveryCode };
    const results = await Promise.all([
      new TestBrowser().post(routes.recover, body),
      new TestBrowser().post(routes.recover, body),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });
});

describe("recovery session", () => {
  it("is limited until a passkey is added, which upgrades it and issues a new code", async () => {
    const { user, recoveryCode } = await signUp(uniqueUsername());
    const browser = new TestBrowser();
    expect((await browser.post(routes.recover, { username: user.username, recovery_code: recoveryCode })).status).toBe(
      200,
    );

    // /me works and says "recovery".
    const me = await browser.get<MeResponse>(routes.me);
    expect(me.body.session_kind).toBe("recovery");
    expect(me.body.passkey_count).toBe(1);

    // Wallet endpoints use requireSession() without allowRecovery: 403.
    const err = await requireSession(browser.request("GET")).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).code).toBe("forbidden");
    expect((await requireSession(browser.request("GET"), { allowRecovery: true })).kind).toBe("recovery");
    // Neither can it mint a new recovery code directly.
    expect((await browser.post(routes.recoveryCode)).status).toBe(403);

    // Add a passkey with a new authenticator (the old device is lost).
    const newDevice = new SoftwareAuthenticator(TEST_ORIGIN);
    const options = await browser.post(routes.passkeysOptions);
    expect(options.status).toBe(200);
    const added = await browser.post<AddPasskeyResponse>(routes.passkeysVerify, {
      response: newDevice.createCredential(options.body as never),
    });
    expect(added.status).toBe(200);
    const newCode = added.body.recovery_code!;
    expect(newCode).toMatch(/^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
    expect(added.res.headers.getSetCookie()[0]).toMatch(/^session=.+; Max-Age=60\d{4}$/);

    // The same session is now full.
    expect((await requireSession(browser.request("GET"))).kind).toBe("full");
    const after = await browser.get<MeResponse>(routes.me);
    expect(after.body).toMatchObject({ session_kind: "full", passkey_count: 2 });

    // The new device can sign in, and the new code works (the old one does not).
    const login = new TestBrowser();
    const loginOptions = await login.post(routes.loginOptions);
    expect(
      (await login.post(routes.loginVerify, { response: newDevice.getAssertion(loginOptions.body as never) })).status,
    ).toBe(200);
    expect(
      (await new TestBrowser().post(routes.recover, { username: user.username, recovery_code: newCode })).status,
    ).toBe(200);
  });

  it("adding a passkey in a full session returns no recovery code", async () => {
    const { browser } = await signUp(uniqueUsername());
    const options = await browser.post(routes.passkeysOptions);
    const added = await browser.post<AddPasskeyResponse>(routes.passkeysVerify, {
      response: new SoftwareAuthenticator(TEST_ORIGIN).createCredential(options.body as never),
    });
    expect(added.status).toBe(200);
    expect(added.body).toEqual({ recovery_code: null });
    expect((await browser.get<MeResponse>(routes.me)).body.passkey_count).toBe(2);
  });

  it("adding a passkey requires a session", async () => {
    expect((await new TestBrowser().post(routes.passkeysOptions)).status).toBe(401);
  });
});
