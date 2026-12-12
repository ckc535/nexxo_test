// nexxo-fp: fc62ae30
import { describe, expect, it } from "vitest";
import { checkOriginSettings } from "@/server/deploy/origin-check";

const ok = { appOrigin: "https://wallet-beta.vercel.app", rpId: "wallet-beta.vercel.app" };

describe("checkOriginSettings", () => {
  it("accepts matching settings, locally and on the production deployment", () => {
    expect(checkOriginSettings({ appOrigin: "http://localhost:3000", rpId: "localhost" })).toEqual([]);
    expect(
      checkOriginSettings({ ...ok, vercelEnv: "production", vercelProductionHost: "wallet-beta.vercel.app" }),
    ).toEqual([]);
  });

  it("accepts a parent domain as RP ID", () => {
    expect(checkOriginSettings({ appOrigin: "https://app.example.com", rpId: "example.com" })).toEqual([]);
  });

  it("rejects a trailing slash or a path", () => {
    expect(checkOriginSettings({ ...ok, appOrigin: "https://wallet-beta.vercel.app/" })[0]).toMatch(/bare origin/);
  });

  it("rejects an RP ID that is not the origin's host", () => {
    expect(checkOriginSettings({ ...ok, rpId: "wallet.vercel.app" })[0]).toMatch(/does not match/);
    expect(checkOriginSettings({ ...ok, rpId: "vercel.app.evil" })[0]).toMatch(/does not match/);
  });

  it("rejects a production build whose APP_ORIGIN is another domain (the real deploy mistake)", () => {
    const problems = checkOriginSettings({
      appOrigin: "https://wallet.vercel.app",
      rpId: "wallet.vercel.app",
      vercelEnv: "production",
      vercelProductionHost: "wallet-beta.vercel.app",
    });
    expect(problems).toEqual([expect.stringMatching(/served at https:\/\/wallet-beta\.vercel\.app/)]);
  });

  it("does not compare against the production domain on preview builds", () => {
    expect(checkOriginSettings({ ...ok, vercelEnv: "preview", vercelProductionHost: "other.vercel.app" })).toEqual([]);
  });

  it("reports missing or malformed values", () => {
    expect(checkOriginSettings({ appOrigin: undefined, rpId: "x" })).toEqual(["APP_ORIGIN is not set."]);
    expect(checkOriginSettings({ appOrigin: "wallet-beta.vercel.app", rpId: "x" })[0]).toMatch(/not a URL/);
  });
});
