// nexxo-fp: 856a1223
"use client";
// /wallet: balance, send form and history. Data comes from /api/v1 (me, transactions).
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { describeError } from "@/lib/client/passkey";
import { useSessionRedirect } from "@/lib/client/session-redirect";
import type { MeResponse, TransactionView, TransferResponse, WalletView as Wallet } from "@/shared/api";
import { formatMinor, parseMinor } from "@/shared/money";
import { HistoryList } from "./history-list";
import { SendForm } from "./send-form";
import { Button, Card, LiveMessage } from "./ui";

type History = { items: TransactionView[]; nextCursor: string | null };

const PAGE_SIZE = 20;

/** Appends a page, skipping ids already shown (a transfer made here is prepended locally). */
function mergeItems(current: TransactionView[], next: TransactionView[]): TransactionView[] {
  const seen = new Set(current.map((tx) => tx.id));
  return [...current, ...next.filter((tx) => !seen.has(tx.id))];
}

export function WalletView() {
  const router = useRouter();
  const redirectOnAuthError = useSessionRedirect();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.me(), api.transactions({ limit: PAGE_SIZE })]).then(
      ([meRes, txRes]) => {
        if (cancelled) return;
        if (meRes.session_kind === "recovery") {
          router.replace("/recover");
          return;
        }
        setMe(meRes);
        setWallet(meRes.wallet);
        setHistory({ items: txRes.items, nextCursor: txRes.next_cursor });
        setLoadError(null);
      },
      (err: unknown) => {
        if (cancelled || redirectOnAuthError(err, { recoveryOn403: true })) return;
        setLoadError(describeError(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [reloadCount, redirectOnAuthError, router]);

  const reload = useCallback(() => setReloadCount((n) => n + 1), []);

  async function loadMore() {
    if (!history?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.transactions({ cursor: history.nextCursor, limit: PAGE_SIZE });
      setHistory((h) => (h ? { items: mergeItems(h.items, page.items), nextCursor: page.next_cursor } : h));
    } catch (err) {
      if (!redirectOnAuthError(err, { recoveryOn403: true })) setMoreError(describeError(err));
    } finally {
      setLoadingMore(false);
    }
  }

  function onSent(res: TransferResponse) {
    setWallet(res.wallet);
    setHistory((h) =>
      h ? { ...h, items: [res.transaction, ...h.items.filter((tx) => tx.id !== res.transaction.id)] } : h,
    );
  }

  if (!me || !wallet || !history) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="sr-only">Wallet</h1>
        {loadError ? (
          <Card>
            <h2 className="font-semibold">We could not load your wallet</h2>
            <LiveMessage message={loadError} className="mt-3" />
            <Button className="mt-4" variant="secondary" onClick={reload}>
              Try again
            </Button>
          </Card>
        ) : (
          <div role="status" aria-live="polite" className="flex flex-col gap-4">
            <span className="sr-only">Loading your wallet…</span>
            <div className="h-32 animate-pulse rounded-2xl bg-neutral-200 motion-reduce:animate-none dark:bg-neutral-800" />
            <div className="h-64 animate-pulse rounded-2xl bg-neutral-200 motion-reduce:animate-none dark:bg-neutral-800" />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Wallet</h1>
      <section
        aria-labelledby="balance-title"
        className="rounded-2xl bg-emerald-800 p-6 text-white shadow-sm dark:bg-emerald-900"
      >
        <h2 id="balance-title" className="text-sm font-medium text-emerald-100">
          Available balance
        </h2>
        <p className="mt-1 text-4xl font-bold tracking-tight tabular-nums" aria-live="polite">
          <span data-testid="wallet-balance">{formatMinor(parseMinor(wallet.balance_minor))}</span>
        </p>
        <p className="mt-1 text-xs text-emerald-100">{wallet.currency}</p>
      </section>

      <SendForm ownUsername={me.user.username} onSent={onSent} onOutcomeUnknown={reload} />

      <Card>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">History</h2>
          <Button variant="ghost" onClick={reload}>
            Refresh
          </Button>
        </div>
        <HistoryList
          items={history.items}
          hasMore={history.nextCursor !== null}
          loadingMore={loadingMore}
          error={moreError}
          onLoadMore={loadMore}
        />
      </Card>
    </div>
  );
}
