// nexxo-fp: e78c86ab
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { getWalletView, openWallet, SIGNUP_GRANT_MINOR } from "@/server/wallet/wallet";
import { uniqueUsername } from "../helpers/factories";

describe("openWallet", () => {
  it("opens a wallet funded with the signup grant through the ledger", async () => {
    const userId = await db().transaction(async (tx) => {
      const username = uniqueUsername();
      const [user] = await tx
        .insert(users)
        .values({ username, displayName: username, webauthnUserId: randomBytes(16).toString("base64url") })
        .returning();
      await openWallet(tx, user.id);
      return user.id;
    });
    expect(await getWalletView(db(), userId)).toEqual({
      balance_minor: SIGNUP_GRANT_MINOR.toString(),
      currency: "USD",
    });
  });
});
