// nexxo-fp: 27f1d95d
// Forged and replayed WebAuthn ceremonies, produced with the software
// authenticator and sent through the real route handlers.
import { randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { auditEvents, authChallenges, passkeys, users } from "@/server/db/schema";
import type { ApiError, PublicKeyCredentialRequestOptionsJSON } from "@/shared/api";
import { uniqueUsername } from "../helpers/factories";
import { SoftwareAuthenticator, type CeremonyOverrides } from "../helpers/webauthn-authenticator";
import { routes, signUp, TEST_ORIGIN, TestBrowser } from "../helpers/webauthn-browser";

const auth = () => new SoftwareAuthenticator(TEST_ORIGIN);

/** Runs register/options then register/verify with a forged credential. */
async function registerWith(overrides: CeremonyOverrides, authenticator = auth()) {
  const browser = new TestBrowser();
  const options = await browser.post(routes.registerOptions, { username: uniqueUsername(), display_name: "X" });
  const response = authenticator.createCredential(options.body as never, overrides);
  return browser.post<ApiError>(routes.registerVerify, { response });
}

/** Signs up, then runs login/options and login/verify with a forged assertion. */
async function loginWith(overrides: CeremonyOverrides) {
  const { authenticator, user } = await signUp(uniqueUsername());
  const browser = new TestBrowser();
  const options = await browser.post<PublicKeyCredentialRequestOptionsJSON>(routes.loginOptions);
  const response = authenticator.getAssertion(options.body, overrides);
  return { res: await browser.post<ApiError>(routes.loginVerify, { response }), user, browser };
}

async function lastLoginFailure(userId: string | null, credentialId?: string) {
  const where = userId
    ? and(eq(auditEvents.action, "auth.login_failed"), eq(auditEvents.actorUserId, userId))
    : and(eq(auditEvents.action, "auth.login_failed"), eq(auditEvents.subject, `credential:${credentialId}`));
  const [row] = await db().select().from(auditEvents).where(where).orderBy(desc(auditEvents.id)).limit(1);
  return row;
}

function expectError(res: { status: number; body: ApiError }, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.body.error.code).toBe(code);
}

describe("challenge handling", () => {
  it("rejects a replayed registration (same challenge cookie and response)", async () => {
    const browser = new TestBrowser();
    const username = uniqueUsername();
    const options = await browser.post(routes.registerOptions, { username, display_name: "X" });
    const replay = browser.clone();
    const response = auth().createCredential(options.body as never);

    expect((await browser.post(routes.registerVerify, { response })).status).toBe(200);
    expectError(await replay.post<ApiError>(routes.registerVerify, { response }), 400, "challenge_invalid");
  });

  it("rejects a replayed login assertion", async () => {
    const { authenticator } = await signUp(uniqueUsername());
    const browser = new TestBrowser();
    const options = await browser.post<PublicKeyCredentialRequestOptionsJSON>(routes.loginOptions);
    const replay = browser.clone();
    const response = authenticator.getAssertion(options.body);

    expect((await browser.post(routes.loginVerify, { response })).status).toBe(200);
    // Same cookie: the challenge is spent.
    expectError(await replay.post<ApiError>(routes.loginVerify, { response }), 400, "challenge_invalid");
    // Fresh challenge, old assertion: it signed the old challenge.
    const fresh = new TestBrowser();
    await fresh.post(routes.loginOptions);
    expectError(await fresh.post<ApiError>(routes.loginVerify, { response }), 400, "webauthn_verification_failed");
  });

  it("lets only one of two concurrent verifies consume a challenge", async () => {
    const { authenticator } = await signUp(uniqueUsername());
    const browser = new TestBrowser();
    const options = await browser.post<PublicKeyCredentialRequestOptionsJSON>(routes.loginOptions);
    const other = browser.clone();
    const response = authenticator.getAssertion(options.body);
    const results = await Promise.all([
      browser.post(routes.loginVerify, { response }),
      other.post(routes.loginVerify, { response }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it("rejects a missing challenge cookie", async () => {
    const { authenticator } = await signUp(uniqueUsername());
    const browser = new TestBrowser();
    const options = await browser.post<PublicKeyCredentialRequestOptionsJSON>(routes.loginOptions);
    browser.cookies.delete("challenge");
    const res = await browser.post<ApiError>(routes.loginVerify, {
      response: authenticator.getAssertion(options.body),
    });
    expectError(res, 400, "challenge_invalid");
  });

  it("rejects a malformed challenge cookie", async () => {
    const browser = new TestBrowser();
    browser.cookies.set("challenge", "' or 1=1 --");
    const res = await browser.post<ApiError>(routes.loginVerify, { response: { id: "x" } });
    expectError(res, 400, "challenge_invalid");
  });

  it("rejects an expired challenge", async () => {
    const { authenticator } = await signUp(uniqueUsername());
    const browser = new TestBrowser();
    const options = await browser.post<PublicKeyCredentialRequestOptionsJSON>(routes.loginOptions);
    await db()
      .update(authChallenges)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(authChallenges.id, browser.cookies.get("challenge")!));
    const res = await browser.post<ApiError>(routes.loginVerify, {
      response: authenticator.getAssertion(options.body),
    });
    expectError(res, 400, "challenge_invalid");
  });

  it("rejects a challenge issued for another purpose, and burns it", async () => {
    const browser = new TestBrowser();
    const options = await browser.post(routes.registerOptions, { username: uniqueUsername(), display_name: "X" });
    const challengeId = browser.cookies.get("challenge")!;
    const keep = browser.clone();
    // A registration challenge presented to login/verify.
    expectError(await browser.post<ApiError>(routes.loginVerify, { response: { id: "x" } }), 400, "challenge_invalid");
    const [row] = await db().select().from(authChallenges).where(eq(authChallenges.id, challengeId));
    expect(row.usedAt).not.toBeNull();
    const response = auth().createCredential(options.body as never);
    expectError(await keep.post<ApiError>(routes.registerVerify, { response }), 400, "challenge_invalid");
  });

  it("rejects a response that signed a different challenge", async () => {
    const res = await registerWith({ challenge: randomBytes(32).toString("base64url") });
    expectError(res, 400, "webauthn_verification_failed");
  });
});

describe("origin and RP ID binding (phishing resistance)", () => {
  it("rejects a registration whose clientDataJSON origin is not the app", async () => {
    expectError(await registerWith({ origin: "https://evil.example" }), 400, "webauthn_verification_failed");
  });

  it("rejects a login whose clientDataJSON origin is not the app, and audits it", async () => {
    const { res, user } = await loginWith({ origin: "http://localhost:3001" });
    expectError(res, 400, "webauthn_verification_failed");
    const audit = await lastLoginFailure(user.id);
    expect(audit.metadata.reason).toMatch(/origin/i);
  });

  it("rejects a registration scoped to another RP ID", async () => {
    expectError(await registerWith({ rpId: "evil.example" }), 400, "webauthn_verification_failed");
  });

  it("rejects a login assertion scoped to another RP ID", async () => {
    const { res, user } = await loginWith({ rpId: "evil.example" });
    expectError(res, 400, "webauthn_verification_failed");
    expect((await lastLoginFailure(user.id)).metadata.reason).toMatch(/RP ID/i);
  });

  it("rejects the wrong ceremony type in clientDataJSON", async () => {
    expectError(await registerWith({ type: "webauthn.get" }), 400, "webauthn_verification_failed");
    expectError((await loginWith({ type: "webauthn.create" })).res, 400, "webauthn_verification_failed");
  });
});

describe("authenticator flags and signatures", () => {
  it("requires user verification on registration and login", async () => {
    expectError(await registerWith({ userVerified: false }), 400, "webauthn_verification_failed");
    expectError((await loginWith({ userVerified: false })).res, 400, "webauthn_verification_failed");
  });

  it("requires user presence on registration and login", async () => {
    expectError(await registerWith({ userPresent: false }), 400, "webauthn_verification_failed");
    expectError((await loginWith({ userPresent: false })).res, 400, "webauthn_verification_failed");
  });

  it("rejects a tampered signature", async () => {
    const { res, user, browser } = await loginWith({ tamperSignature: true });
    expectError(res, 400, "webauthn_verification_failed");
    expect(browser.cookies.has("session")).toBe(false);
    expect((await lastLoginFailure(user.id)).metadata.reason).toBe("bad signature");
  });

  it("rejects a counter that went backwards (cloned authenticator)", async () => {
    const { authenticator } = await signUp(uniqueUsername());
    const first = new TestBrowser();
    const o1 = await first.post<PublicKeyCredentialRequestOptionsJSON>(routes.loginOptions);
    expect(
      (await first.post(routes.loginVerify, { response: authenticator.getAssertion(o1.body, { signCount: 5 }) }))
        .status,
    ).toBe(200);

    const clone = new TestBrowser();
    const o2 = await clone.post<PublicKeyCredentialRequestOptionsJSON>(routes.loginOptions);
    const res = await clone.post<ApiError>(routes.loginVerify, {
      response: authenticator.getAssertion(o2.body, { signCount: 3 }),
    });
    expectError(res, 400, "webauthn_verification_failed");
  });

  it("rejects a user handle that does not belong to the credential's user", async () => {
    const { res } = await loginWith({ userHandle: randomBytes(16).toString("base64url") });
    expectError(res, 400, "webauthn_verification_failed");
  });
});

describe("credentials", () => {
  it("rejects an unknown credential and audits the failure without an actor", async () => {
    const stranger = auth();
    // A credential this server never registered.
    stranger.createCredential({
      rp: { id: "localhost", name: "x" },
      user: { id: "AAAA", name: "x", displayName: "x" },
      challenge: "AAAA",
      pubKeyCredParams: [{ alg: -7, type: "public-key" }],
    });
    const browser = new TestBrowser();
    const options = await browser.post<PublicKeyCredentialRequestOptionsJSON>(routes.loginOptions);
    const response = stranger.getAssertion(options.body);
    expectError(await browser.post<ApiError>(routes.loginVerify, { response }), 400, "webauthn_verification_failed");
    const audit = await lastLoginFailure(null, response.id);
    expect(audit).toMatchObject({ actorUserId: null, metadata: { reason: "unknown credential" } });
  });

  it("refuses to register a credential id that already belongs to someone", async () => {
    const victim = await signUp(uniqueUsername());
    const credentialId = victim.authenticator.credentials[0].id;
    const res = await registerWith({ credentialId });
    expectError(res, 400, "webauthn_verification_failed");
    const owners = await db()
      .select()
      .from(passkeys)
      .where(eq(passkeys.id, credentialId.toString("base64url")));
    expect(owners.map((p) => p.userId)).toEqual([victim.user.id]);
  });

  it("never signs in a demo user, even one holding a passkey", async () => {
    // Build a valid credential, then attach it to a demo user directly in the DB.
    const authenticator = auth();
    const username = uniqueUsername("demo");
    const webauthnUserId = randomBytes(16).toString("base64url");
    const [demo] = await db()
      .insert(users)
      .values({ username, displayName: username, webauthnUserId, isDemo: true })
      .returning();
    const registration = authenticator.createCredential({
      rp: { id: "localhost", name: "x" },
      user: { id: webauthnUserId, name: username, displayName: username },
      challenge: "AAAA",
      pubKeyCredParams: [{ alg: -7, type: "public-key" }],
    });
    await db().insert(passkeys).values({
      id: registration.id,
      userId: demo.id,
      publicKey: authenticator.credentials[0].cosePublicKey,
      deviceType: "singleDevice",
      backedUp: false,
    });

    const browser = new TestBrowser();
    const options = await browser.post<PublicKeyCredentialRequestOptionsJSON>(routes.loginOptions);
    const res = await browser.post<ApiError>(routes.loginVerify, {
      response: authenticator.getAssertion(options.body),
    });
    expectError(res, 400, "webauthn_verification_failed");
    expect((await lastLoginFailure(demo.id)).metadata.reason).toBe("demo user");
  });

  it("does not accept another user's add-passkey challenge", async () => {
    const alice = await signUp(uniqueUsername());
    const mallory = await signUp(uniqueUsername());
    const options = await alice.browser.post(routes.passkeysOptions);
    // Mallory replays Alice's challenge cookie with her own session.
    mallory.browser.cookies.set("challenge", alice.browser.cookies.get("challenge")!);
    const response = auth().createCredential(options.body as never);
    expectError(await mallory.browser.post<ApiError>(routes.passkeysVerify, { response }), 400, "challenge_invalid");
  });

  it("excludes the user's existing credentials when adding a passkey", async () => {
    const { browser, authenticator } = await signUp(uniqueUsername());
    const options = await browser.post<{ excludeCredentials: { id: string }[]; user: { id: string } }>(
      routes.passkeysOptions,
    );
    expect(options.body.excludeCredentials.map((c) => c.id)).toEqual([
      authenticator.credentials[0].id.toString("base64url"),
    ]);
    // Same WebAuthn user handle as the first passkey.
    expect(options.body.user.id).toBe(authenticator.credentials[0].userHandle);
  });
});
