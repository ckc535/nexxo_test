// nexxo-fp: db951978
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Ledgerly Wallet", template: "%s · Ledgerly Wallet" },
  description: "A small wallet backed by a double entry ledger, with passkey sign in.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <a
          href="#main"
          className="sr-only rounded-lg bg-emerald-700 px-4 py-2 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
        >
          Skip to content
        </a>
        <div className="flex flex-1 flex-col">{children}</div>
        <footer className="border-t border-neutral-200 px-4 py-6 text-center text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
          Ledgerly Wallet is a demo: balances are play money in USD.{" "}
          <Link
            href="/status"
            className="font-medium text-emerald-800 underline underline-offset-2 hover:no-underline dark:text-emerald-400"
          >
            Ledger status
          </Link>
        </footer>
      </body>
    </html>
  );
}
