// nexxo-fp: 8f374234
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RecoverView } from "@/components/recover-view";
import { Logo, focusRing } from "@/components/ui";
import { pageSession } from "../_lib/session";

export const metadata: Metadata = { title: "Recover your account" };

export default async function RecoverPage() {
  const session = await pageSession();
  if (session.status === "full") redirect("/wallet");

  return (
    <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-10 sm:py-16">
      <Link href="/" className={`self-start rounded-md ${focusRing}`} aria-label="Ledgerly Wallet home">
        <Logo className="text-xl" />
      </Link>
      <RecoverView initialStep={session.status === "recovery" ? "passkey" : "code"} />
    </main>
  );
}
