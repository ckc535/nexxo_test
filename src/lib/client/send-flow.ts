// nexxo-fp: a711e682
// State machine for the send form, kept pure so the idempotency rules are easy to read:
//
//   edit --review--> confirm --send(key)--> sending --succeeded--> edit (new transfer)
//                       ^                      |
//                       +---failedRetryable----+   same draft, SAME key (safe retry)
//   sending --failedFinal--> edit                  key dropped: the next confirm is a new transfer
//   confirm --back--> edit                         key dropped
//
// The idempotency key is created by the caller when the user presses Confirm and
// there is no attempt yet. While an attempt exists the draft cannot change, so a
// retry always sends the identical body with the identical key.
import type { TransferRequest } from "@/shared/api";

export type SendDraft = { body: TransferRequest; minor: bigint };
export type SendAttempt = { key: string };
export type SendResult = { status: "success" | "error"; message: string };

export type SendState =
  | { phase: "edit"; result: SendResult | null }
  | { phase: "confirm"; draft: SendDraft; attempt: SendAttempt | null; result: SendResult | null }
  | { phase: "sending"; draft: SendDraft; attempt: SendAttempt; result: null };

export type SendAction =
  | { type: "review"; draft: SendDraft }
  | { type: "back" }
  | { type: "send"; newKey: string }
  | { type: "succeeded"; message: string }
  | { type: "failedRetryable"; message: string }
  | { type: "failedFinal"; message: string };

export const initialSendState: SendState = { phase: "edit", result: null };

export function sendReducer(state: SendState, action: SendAction): SendState {
  switch (action.type) {
    case "review":
      if (state.phase !== "edit") return state;
      return { phase: "confirm", draft: action.draft, attempt: null, result: null };
    case "back":
      if (state.phase !== "confirm") return state;
      return { phase: "edit", result: null };
    case "send":
      if (state.phase !== "confirm") return state; // already in flight: ignore double clicks
      return { phase: "sending", draft: state.draft, attempt: state.attempt ?? { key: action.newKey }, result: null };
    case "succeeded":
      if (state.phase !== "sending") return state;
      return { phase: "edit", result: { status: "success", message: action.message } };
    case "failedRetryable":
      if (state.phase !== "sending") return state;
      return {
        phase: "confirm",
        draft: state.draft,
        attempt: state.attempt,
        result: { status: "error", message: action.message },
      };
    case "failedFinal":
      if (state.phase !== "sending") return state;
      return { phase: "edit", result: { status: "error", message: action.message } };
  }
}

/** The key the next request must carry: the current attempt's, or a fresh one for a new transfer. */
export function keyForSend(state: SendState, makeKey: () => string): string | null {
  if (state.phase !== "confirm") return null;
  return state.attempt?.key ?? makeKey();
}
