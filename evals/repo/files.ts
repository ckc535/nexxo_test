// nexxo-fp: ceed68ea
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

let root: string | undefined;

export function repoRoot(): string {
  root ??= execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  return root;
}

/**
 * Files git would commit with `git add -A`: tracked files plus untracked files
 * that are not ignored. Paths are relative to the repo root.
 */
export function repoFiles(): string[] {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: repoRoot(),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .filter(Boolean)
    .filter((p) => existsSync(join(repoRoot(), p)));
}

/** Reads a repo file as UTF-8 text, or null if it is binary or too large to be source. */
export function readText(path: string, maxBytes = 1024 * 1024): string | null {
  const abs = join(repoRoot(), path);
  if (statSync(abs).size > maxBytes) return null;
  const buf = readFileSync(abs);
  if (buf.subarray(0, 8000).includes(0)) return null;
  return buf.toString("utf8");
}
