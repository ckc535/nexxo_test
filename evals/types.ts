// nexxo-fp: fa32b5ef
// An eval checks one property of the agents' output and reports a one-line verdict.
//   repo: static checks on the working tree and git history (no server, no database).
//   live: black-box checks against a running app at EVAL_BASE_URL (DATABASE_URL for setup only).

export type EvalKind = "repo" | "live";

export type EvalResult = {
  ok: boolean;
  /** One line for the scorecard, e.g. "50/50 files". */
  detail: string;
  /** Extra lines (every hit, every failed assertion), printed under the scorecard line. */
  lines?: string[];
  /** True when the eval could not run (e.g. server unreachable). Counts as not passing. */
  skipped?: boolean;
};

export type Eval = {
  name: string;
  kind: EvalKind;
  run(): Promise<EvalResult>;
};

export function pass(detail: string, lines?: string[]): EvalResult {
  return { ok: true, detail, lines };
}

export function fail(detail: string, lines?: string[]): EvalResult {
  return { ok: false, detail, lines };
}

export function skip(detail: string, lines?: string[]): EvalResult {
  return { ok: false, skipped: true, detail: `skipped: ${detail}`, lines };
}
