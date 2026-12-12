// nexxo-fp: 3aabdab4
import { defineConfig, devices } from "@playwright/test";

// The E2E tests drive an app that is already running (pnpm build && pnpm start, or
// pnpm dev). E2E_BASE_URL must be the app's APP_ORIGIN: passkeys are bound to it.
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // The virtual WebAuthn authenticator is a Chrome DevTools Protocol feature: Chromium only.
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
