// nexxo-fp: ca310212
"use client";
// Send money: fill in -> review -> Confirm. Idempotency rules (see send-flow.ts):
// the Idempotency-Key is created when the user presses Confirm, the same key and
// body are reused when a failed request is retried, and a new key is made only
// for a new transfer.
import { useReducer, useRef, useState, type FormEvent } from "react";
import { api, isApiClientError } from "@/lib/client/api";
import { describeError } from "@/lib/client/passkey";
import { initialSendState, keyForSend, sendReducer, type SendDraft } from "@/lib/client/send-flow";
import { useSessionRedirect } from "@/lib/client/session-redirect";
import type { TransferResponse } from "@/shared/api";
import { usernameSchema } from "@/shared/api";
import { formatMinor, parseAmount, parseMinor } from "@/shared/money";
import { Button, Card, LiveMessage, TextField } from "./ui";

type FieldErrors = { to?: string; amount?: string; memo?: string };

const MEMO_MAX = 140;

export function SendForm({
  ownUsername,
  onSent,
  onOutcomeUnknown,
}: {
  ownUsername: string;
  onSent: (res: TransferResponse) => void;
  /** A transfer was abandoned after a failure whose outcome is unknown: reload balance and history. */
  onOutcomeUnknown: () => void;
}) {
  const [state, dispatch] = useReducer(sendReducer, initialSendState);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const inFlight = useRef(false);
  const redirectOnAuthError = useSessionRedirect();

  function review(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const errors: FieldErrors = {};
    const recipient = usernameSchema.safeParse(to);
    if (!recipient.success) errors.to = recipient.error.issues[0]?.message ?? "Enter a valid username.";
    else if (recipient.data === ownUsername) errors.to = "You cannot send money to yourself.";
    const parsed = parseAmount(amount);
    if (!parsed.ok) errors.amount = parsed.reason;
    const memoText = memo.trim();
    if (memoText.length > MEMO_MAX) errors.memo = `Keep the memo under ${MEMO_MAX} characters.`;
    setFieldErrors(errors);
    if (!recipient.success || !parsed.ok || errors.to || errors.memo) return;

    const draft: SendDraft = {
      body: { to: recipient.data, amount: amount.trim(), ...(memoText ? { memo: memoText } : {}) },
      minor: parsed.minor,
    };
    dispatch({ type: "review", draft });
  }

  async function confirm() {
    if (state.phase !== "confirm" || inFlight.current) return;
    const key = keyForSend(state, () => crypto.randomUUID());
    if (!key) return;
    const { draft } = state;
    inFlight.current = true;
    dispatch({ type: "send", newKey: key });
    try {
      const res = await api.transfer(draft.body, key);
      const sent = formatMinor(parseMinor(res.transaction.amount_minor));
      const who = res.transaction.counterparty;
      const recipient = who ? `${who.display_name} (@${who.username})` : `@${draft.body.to}`;
      dispatch({ type: "succeeded", message: `Sent ${sent} to ${recipient}.` });
      setTo("");
      setAmount("");
      setMemo("");
      setFieldErrors({});
      onSent(res);
    } catch (err) {
      if (redirectOnAuthError(err)) return;
      if (isApiClientError(err) && err.retryable) {
        dispatch({
          type: "failedRetryable",
          message: `We could not confirm the transfer. ${err.message} Press Retry: it is safe, the money will not be sent twice.`,
        });
      } else {
        dispatch({ type: "failedFinal", message: describeError(err) });
        setFieldErrors(fieldErrorsFor(err));
      }
    } finally {
      inFlight.current = false;
    }
  }

  function back() {
    if (state.phase !== "confirm") return;
    const outcomeUnknown = state.attempt !== null;
    dispatch({ type: "back" });
    if (outcomeUnknown) onOutcomeUnknown();
  }

  const result = state.result;

  return (
    <Card>
      <h2 className="text-lg font-semibold">Send money</h2>
      <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
        Want to try it? <span className="font-mono">demo-alice</span> and <span className="font-mono">demo-bob</span>{" "}
        can receive money.
      </p>

      {state.phase === "edit" ? (
        <form noValidate onSubmit={review} className="mt-4 flex flex-col gap-4">
          <TextField
            id="send-to"
            data-testid="send-to"
            label="To (username)"
            placeholder="demo-alice"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            maxLength={32}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            error={fieldErrors.to}
          />
          <TextField
            id="send-amount"
            data-testid="send-amount"
            label="Amount (USD)"
            placeholder="12.50"
            inputMode="decimal"
            autoComplete="off"
            required
            maxLength={20}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={fieldErrors.amount}
            hint="Up to 2 decimals, for example 12.50."
          />
          <TextField
            id="send-memo"
            data-testid="send-memo"
            label="Memo (optional)"
            placeholder="Lunch"
            autoComplete="off"
            maxLength={MEMO_MAX}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            error={fieldErrors.memo}
          />
          <Button type="submit" data-testid="send-submit">
            Review
          </Button>
        </form>
      ) : (
        <div className="mt-4 flex flex-col gap-4" aria-labelledby="send-confirm-title" role="group">
          <h3 id="send-confirm-title" className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
            Check the details
          </h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-neutral-50 p-4 text-sm dark:bg-neutral-950">
            <dt className="text-neutral-600 dark:text-neutral-400">Amount</dt>
            <dd data-testid="send-confirm-amount" className="text-right text-2xl font-semibold tabular-nums">
              {formatMinor(state.draft.minor)}
            </dd>
            <dt className="text-neutral-600 dark:text-neutral-400">To</dt>
            <dd className="text-right font-mono">@{state.draft.body.to}</dd>
            {state.draft.body.memo && (
              <>
                <dt className="text-neutral-600 dark:text-neutral-400">Memo</dt>
                <dd className="text-right break-words">{state.draft.body.memo}</dd>
              </>
            )}
          </dl>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={back} disabled={state.phase === "sending"}>
              Back
            </Button>
            <Button data-testid="send-confirm" busy={state.phase === "sending"} onClick={confirm}>
              {state.phase === "sending"
                ? "Sending…"
                : state.attempt
                  ? "Retry"
                  : `Confirm and send ${formatMinor(state.draft.minor)}`}
            </Button>
          </div>
        </div>
      )}

      <LiveMessage
        message={result?.message ?? null}
        tone={result?.status === "success" ? "success" : "error"}
        testId="send-result"
        className="mt-4"
      />
    </Card>
  );
}

function fieldErrorsFor(err: unknown): FieldErrors {
  if (!isApiClientError(err)) return {};
  const errors: FieldErrors = { to: err.fields?.to, amount: err.fields?.amount, memo: err.fields?.memo };
  if (err.code === "recipient_not_found" || err.code === "self_transfer") errors.to = err.message;
  if (err.code === "insufficient_funds") errors.amount = err.message;
  return errors;
}
