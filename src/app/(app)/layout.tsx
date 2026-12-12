// nexxo-fp: 0bd5f220
// Signed-in area (/wallet, /settings). Signed-out visitors go to "/", and a
// recovery session must first add a passkey on /recover.
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppNav } from "@/components/app-nav";
import { Logo, focusRing } from "@/components/ui";
import { pageSession } from "../_lib/session";

export default async function SignedInLayout({ children }: { children: ReactNode }) {
  const session = await pageSession();
  if (session.status === "none") redirect("/");
  if (session.status === "recovery") redirect("/recover");

  return (
    <>
      <header className="border-b border-neutral-200 bg-white/90 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/90">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/wallet" className={`rounded-md ${focusRing}`} aria-label="Ledgerly Wallet, go to your wallet">
            <Logo />
          </Link>
          <AppNav />
        </div>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
        {session.status === "full" && (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Signed in as{" "}
            <span className="font-medium text-neutral-900 dark:text-neutral-100">{session.displayName}</span>{" "}
            <span className="font-mono">@{session.username}</span>
          </p>
        )}
        {children}
      </main>
    </>
  );
}
