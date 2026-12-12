// nexxo-fp: 837c1f9d
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { consume, RateLimitedError } from "@/server/ratelimit/ratelimit";
import type { ApiError } from "@/shared/api";
import { awaitFreshWindow, routes, TestBrowser } from "../helpers/webauthn-browser";

describe("consume", () => {
  it("allows `limit` hits per window, then throws rate_limited with a retry hint", async () => {
    const bucket = `test:${randomUUID()}`;
    await awaitFreshWindow(60);
    for (let i = 0; i < 3; i++) await consume(bucket, 3, 60);
    const err = await consume(bucket, 3, 60).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitedError);
    expect((err as RateLimitedError).code).toBe("rate_limited");
    expect((err as RateLimitedError).retryAfterSeconds).toBeGreaterThan(0);
    expect((err as RateLimitedError).retryAfterSeconds).toBeLessThanOrEqual(60);
    // Other buckets are independent.
    await expect(consume(`test:${randomUUID()}`, 3, 60)).resolves.toBeUndefined();
  });

  it("counts concurrent hits exactly", async () => {
    const bucket = `test:${randomUUID()}`;
    await awaitFreshWindow(60);
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => consume(bucket, 4, 60)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(4);
  });
});

describe("auth endpoints", () => {
  it("allow 30 POSTs per minute per IP, then answer 429 with Retry-After", async () => {
    await awaitFreshWindow(60);
    const browser = new TestBrowser();
    for (let i = 0; i < 30; i++) expect((await browser.post(routes.loginOptions)).status).toBe(200);
    const res = await browser.post<ApiError>(routes.loginOptions);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("rate_limited");
    expect(Number(res.res.headers.get("retry-after"))).toBeGreaterThan(0);
    // A different client is unaffected.
    expect((await new TestBrowser().post(routes.loginOptions)).status).toBe(200);
  });
});
