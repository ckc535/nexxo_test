// nexxo-fp: eae4601f
// Repo evals that reuse the project's own enforcement scripts, so the evals and
// the git hooks / CI can never disagree about the AGENTS.md rules.
import { spawnSync } from "node:child_process";
import { fail, pass, type Eval, type EvalResult } from "../types";
import { repoRoot } from "./files";

/**
 * Runs `node <script> [...args]` from the repo root. The scripts print
 * "✓ <label>: <detail>" on success, or "✗ <label>: <detail>" followed by one
 * indented line per problem, and exit 1 on failure.
 */
export function runCheckScript(script: string, args: string[] = []): EvalResult {
  const res = spawnSync(process.execPath, [script, ...args], { cwd: repoRoot(), encoding: "utf8" });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  const lines = output.split("\n").filter((l) => l.trim());
  const head = lines.find((l) => /^[✓✗] /.test(l));
  const detail = head ? head.replace(/^[✓✗] [^:]+:\s*/, "") : `no verdict from ${script}`;
  const rest = lines
    .filter((l) => l !== head)
    .map((l) => l.trim())
    .filter(Boolean);
  if (res.error) return fail(`could not run ${script}: ${res.error.message}`);
  return res.status === 0 && head?.startsWith("✓") ? pass(detail, rest) : fail(detail, rest);
}

export const fingerprints: Eval = {
  name: "agents.fingerprints",
  kind: "repo",
  // scripts/fp.mjs check: every tracked and untracked (not ignored) file that can hold a comment.
  run: async () => runCheckScript("scripts/fp.mjs", ["check"]),
};

export const logFormat: Eval = {
  name: "agents.log_format",
  kind: "repo",
  run: async () => runCheckScript("scripts/check-agent-logs.mjs"),
};

export const commitTrailer: Eval = {
  name: "agents.commit_trailer",
  kind: "repo",
  run: async () => runCheckScript("scripts/check-commits.mjs"),
};
