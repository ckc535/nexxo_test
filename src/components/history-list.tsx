// nexxo-fp: c9570843
"use client";
// Transaction history rows (newest first) with a "Load more" button driven by the API cursor.
import type { TransactionView } from "@/shared/api";
import { formatMinor, parseMinor } from "@/shared/money";
import { Button, LiveMessage } from "./ui";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormat.format(date);
}

export function HistoryItem({ tx }: { tx: TransactionView }) {
  const incoming = tx.direction === "in";
  const minor = parseMinor(tx.amount_minor);
  const label =
    tx.kind === "signup_grant"
      ? "Welcome grant"
      : tx.counterparty
        ? `${incoming ? "From" : "To"} ${tx.counterparty.display_name}`
        : incoming
          ? "Received"
          : "Sent";

  return (
    <li
      data-testid="history-item"
      data-direction={tx.direction}
      className="flex items-start justify-between gap-3 py-3"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden="true"
          className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
            incoming
              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
              : "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
          }`}
        >
          {incoming ? "↓" : "↑"}
        </span>
        <div className="min-w-0">
          <p className="truncate font-medium">
            <span className="sr-only">{incoming ? "Received. " : "Sent. "}</span>
            {label}
          </p>
          {tx.counterparty && (
            <p className="truncate font-mono text-xs text-neutral-600 dark:text-neutral-400">
              @{tx.counterparty.username}
            </p>
          )}
          {tx.memo && <p className="text-sm break-words text-neutral-700 dark:text-neutral-300">{tx.memo}</p>}
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            <time dateTime={tx.created_at}>{formatTime(tx.created_at)}</time>
          </p>
        </div>
      </div>
      <p
        className={`shrink-0 font-semibold tabular-nums ${
          incoming ? "text-emerald-700 dark:text-emerald-400" : "text-neutral-900 dark:text-neutral-100"
        }`}
      >
        {incoming ? "+" : "-"}
        {formatMinor(minor)}
      </p>
    </li>
  );
}

export function HistoryList({
  items,
  hasMore,
  loadingMore,
  error,
  onLoadMore,
}: {
  items: TransactionView[];
  hasMore: boolean;
  loadingMore: boolean;
  error: string | null;
  onLoadMore: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {items.length === 0 ? (
        <p className="py-4 text-sm text-neutral-600 dark:text-neutral-400">No transactions yet.</p>
      ) : (
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {items.map((tx) => (
            <HistoryItem key={tx.id} tx={tx} />
          ))}
        </ul>
      )}
      <LiveMessage message={error} />
      {hasMore ? (
        <Button variant="secondary" data-testid="history-load-more" busy={loadingMore} onClick={onLoadMore}>
          Load more
        </Button>
      ) : (
        items.length > 0 && (
          <p className="text-center text-xs text-neutral-500 dark:text-neutral-400">That is everything.</p>
        )
      )}
    </div>
  );
}
