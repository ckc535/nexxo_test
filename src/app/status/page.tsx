// nexxo-fp: fda9e59f
import type { Metadata } from "next";
import Link from "next/link";
import { StatusView } from "@/components/status-view";
import { Logo, focusRing } from "@/components/ui";

export const metadata: Metadata = { title: "Ledger status" };

export default function StatusPage() {
  return (
    <main id="main" className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/" className={`self-start rounded-md ${focusRing}`} aria-label="Ledgerly Wallet home">
        <Logo />
      </Link>
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold tracking-tight">Ledger status</h1>
        <p className="text-sm text-neutral-700 dark:text-neutral-300">
          Every movement of money is a double entry ledger transaction. These checks run live against the database and
          prove the books balance.
        </p>
      </header>
      <StatusView />
    </main>
  );
}
