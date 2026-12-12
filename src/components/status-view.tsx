// nexxo-fp: 0a25cf6c
"use client";
// /status: renders GET /api/v1/ledger/check (public) as pass / fail rows.
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { describeError } from "@/lib/client/passkey";
import type { LedgerCheckResponse } from "@/shared/api";
import { Button, Card, LiveMessage } from "./ui";

export function StatusView() {
  const [result, setResult] = useState<LedgerCheckResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [runCount, setRunCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.ledgerCheck().then(
      (res) => {
        if (cancelled) return;
        setResult(res);
        setError(null);
        setLoading(false);
      },
      (err: unknown) => {
        if (cancelled) return;
        setError(describeError(err));
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [runCount]);

  function rerun() {
    setLoading(true);
    setRunCount((n) => n + 1);
  }

  return (
    <div className="flex flex-col gap-4">
      {result && (
        <div
          data-testid="status-overall"
          data-ok={result.ok}
          className={`rounded-2xl p-5 ${
            result.ok
              ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100"
              : "bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100"
          }`}
        >
          <p className="text-lg font-semibold">
            <span aria-hidden="true">{result.ok ? "✓ " : "✗ "}</span>
            {result.ok ? "All checks pass. The ledger balances." : "Some checks failed."}
          </p>
          <p className="mt-1 text-xs opacity-80">
            Checked at <time dateTime={result.checked_at}>{new Date(result.checked_at).toLocaleString()}</time>
          </p>
        </div>
      )}

      <Card>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Checks</h2>
          <Button variant="secondary" busy={loading} onClick={rerun}>
            Run again
          </Button>
        </div>
        <div role="status" aria-live="polite" className="sr-only">
          {loading ? "Running the ledger checks…" : result ? `${result.checks.length} checks finished.` : ""}
        </div>
        {result && (
          <ul className="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
            {result.checks.map((check) => (
              <li
                key={check.name}
                data-testid="status-check"
                data-ok={check.ok}
                className="flex items-start gap-3 py-3"
              >
                <span
                  aria-hidden="true"
                  className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                    check.ok
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200"
                      : "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200"
                  }`}
                >
                  {check.ok ? "✓" : "✗"}
                </span>
                <div className="min-w-0">
                  <p className="font-medium">
                    <span className="sr-only">{check.ok ? "Pass: " : "Fail: "}</span>
                    <span className="font-mono text-sm">{check.name}</span>
                  </p>
                  <p className="text-sm break-words text-neutral-700 dark:text-neutral-300">{check.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        <LiveMessage message={error ? `We could not run the ledger checks. ${error}` : null} className="mt-3" />
      </Card>
    </div>
  );
}
