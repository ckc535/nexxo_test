// nexxo-fp: 348ba675
// End to end: sign up with a passkey, send money, sign out, sign in again.
// The passkey lives in a Chrome DevTools Protocol virtual authenticator (CTAP2,
// internal/platform, resident keys, user verification), so no human is needed.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

async function addVirtualAuthenticator(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable", { enableUI: false });
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

test("sign up, send $12.34 to demo-alice, sign out and sign in again", async ({ page }, testInfo) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(err.message));
  await addVirtualAuthenticator(page);

  const username = `e2e-${randomUUID().slice(0, 8)}`;
  const memo = `e2e ${username}`;

  try {
    // 1. Sign up. The recovery code is shown once, and Continue waits for "I have saved it".
    await page.goto("/");
    await page.getByTestId("signup-username").fill(username);
    await page.getByTestId("signup-display-name").fill("E2E Tester");
    await page.getByTestId("signup-submit").click();

    const code = page.getByTestId("recovery-code");
    await expect(code).toBeVisible();
    const recoveryCode = (await code.innerText()).trim();
    expect(recoveryCode.replace(/[^A-Z2-7]/gi, "").length, `recovery code "${recoveryCode}"`).toBeGreaterThanOrEqual(
      26,
    );
    await testInfo.attach("recovery-code", { body: recoveryCode, contentType: "text/plain" });
    await expect(page.getByTestId("recovery-code-continue")).toBeDisabled();
    await page.getByTestId("recovery-code-saved").check();
    await page.getByTestId("recovery-code-continue").click();

    await expect(page).toHaveURL(/\/wallet/);
    await expect(page.getByTestId("wallet-balance")).toContainText("$100.00");

    // 2. Send $12.34 to demo-alice through the confirm step.
    await page.getByTestId("send-to").fill("demo-alice");
    await page.getByTestId("send-amount").fill("12.34");
    await page.getByTestId("send-memo").fill(memo);
    await page.getByTestId("send-submit").click();
    const confirm = page.getByTestId("send-confirm");
    await expect(confirm).toBeVisible();
    await expect(page.getByText("$12.34").first()).toBeVisible();
    await confirm.click();

    await expect(page.getByTestId("send-result")).toBeVisible();
    await expect(page.getByTestId("wallet-balance")).toContainText("$87.66");
    const sent = page.getByTestId("history-item").filter({ hasText: memo });
    await expect(sent).toHaveCount(1);
    await expect(sent).toContainText("$12.34");
    await expect(sent).toContainText(/alice/i);

    // 3. Sign out: the wallet is no longer reachable.
    await page.getByTestId("nav-settings").click();
    await expect(page).toHaveURL(/\/settings/);
    await page.getByTestId("signout-button").click();
    await expect(page.getByTestId("signin-button")).toBeVisible();
    await page.goto("/wallet");
    await expect(page).not.toHaveURL(/\/wallet/);
    await expect(page.getByTestId("signin-button")).toBeVisible();

    // 4. Sign in with the same passkey (discoverable credential, no username typed).
    await page.getByTestId("signin-button").click();
    await expect(page).toHaveURL(/\/wallet/);
    await expect(page.getByTestId("wallet-balance")).toContainText("$87.66");
    await expect(page.getByTestId("history-item").filter({ hasText: memo })).toHaveCount(1);
  } finally {
    if (consoleErrors.length) {
      await testInfo.attach("browser-console-errors", { body: consoleErrors.join("\n"), contentType: "text/plain" });
    }
  }
});
