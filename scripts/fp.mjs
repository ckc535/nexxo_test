#!/usr/bin/env node
// nexxo-fp: d52dd0c0
// AGENTS.md rule 1: every file that can hold a comment starts (after any
// shebang) with "nexxo-fp: <hash>", where hash is the first 8 hex chars of
// SHA-256("<candidate code>:<path from repo root>").
//
//   node scripts/fp.mjs check            check every tracked + untracked file
//   node scripts/fp.mjs check --staged   check only staged files (pre-commit)
//   node scripts/fp.mjs fix [paths...]   add or correct fingerprints
//   node scripts/fp.mjs hash <path>      print the hash for one path
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
process.chdir(root);

export function candidateCode() {
  const match = readFileSync("AGENTS.md", "utf8").match(/^Candidate code:\s*(\d{16})\b/m);
  if (!match) throw new Error("AGENTS.md has no 16 digit candidate code");
  return match[1];
}

export function fingerprint(path, code = candidateCode()) {
  return createHash("sha256").update(`${code}:${path}`).digest("hex").slice(0, 8);
}

const SLASH = (h) => `// nexxo-fp: ${h}`;
const HASH = (h) => `# nexxo-fp: ${h}`;
const SQL = (h) => `-- nexxo-fp: ${h}`;
const BLOCK = (h) => `/* nexxo-fp: ${h} */`;
const HTML = (h) => `<!-- nexxo-fp: ${h} -->`;

const BY_EXT = {
  ".ts": SLASH,
  ".tsx": SLASH,
  ".mts": SLASH,
  ".cts": SLASH,
  ".js": SLASH,
  ".jsx": SLASH,
  ".mjs": SLASH,
  ".cjs": SLASH,
  ".css": BLOCK,
  ".sql": SQL,
  ".md": HTML,
  ".html": HTML,
  ".yml": HASH,
  ".yaml": HASH,
  ".toml": HASH,
  ".sh": HASH,
};
const BY_NAME = {
  Dockerfile: HASH,
  ".gitignore": HASH,
  ".dockerignore": HASH,
  ".prettierignore": HASH,
  ".env.example": HASH,
  ".npmrc": HASH,
  ".gitattributes": HASH,
};
// Files that cannot hold comments, or that tools regenerate.
const SKIP_EXT = new Set([".json", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".woff", ".woff2"]);
const SKIP_NAME = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "LICENSE", "next-env.d.ts"]);

export function commentStyle(path) {
  const name = basename(path);
  if (SKIP_NAME.has(name) || SKIP_EXT.has(extname(name))) return null;
  if (BY_NAME[name]) return BY_NAME[name];
  if (path.startsWith(".githooks/")) return HASH; // shell scripts without extension
  return BY_EXT[extname(name)] ?? null;
}

function listFiles(staged) {
  const args = staged
    ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR"]
    : ["ls-files", "--cached", "--others", "--exclude-standard"];
  return execFileSync("git", args, { encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .filter((p) => existsSync(p));
}

// Returns { ok, expected, lineIndex, lines } for a file.
function inspect(path, code) {
  const style = commentStyle(path);
  if (!style) return null;
  const expected = style(fingerprint(path, code));
  const lines = readFileSync(path, "utf8").split("\n");
  const lineIndex = lines[0]?.startsWith("#!") ? 1 : 0;
  return { ok: lines[lineIndex] === expected, expected, lineIndex, lines };
}

function check(staged) {
  const code = candidateCode();
  const bad = [];
  let checked = 0;
  for (const path of listFiles(staged)) {
    const result = inspect(path, code);
    if (!result) continue;
    checked++;
    if (!result.ok) bad.push(`${path}: line ${result.lineIndex + 1} should be "${result.expected}"`);
  }
  if (bad.length) {
    console.error(`✗ fingerprints: ${bad.length} of ${checked} files wrong\n  ${bad.join("\n  ")}`);
    console.error("  fix with: node scripts/fp.mjs fix");
    process.exit(1);
  }
  console.log(`✓ fingerprints: ${checked}/${checked} files`);
}

function fix(paths) {
  const code = candidateCode();
  let changed = 0;
  for (const path of paths.length ? paths : listFiles(false)) {
    const result = inspect(path, code);
    if (!result || result.ok) continue;
    const { lines, lineIndex, expected } = result;
    if ((lines[lineIndex] ?? "").includes("nexxo-fp:")) lines[lineIndex] = expected;
    else lines.splice(lineIndex, 0, expected);
    writeFileSync(path, lines.join("\n"));
    console.log(`fixed ${path}`);
    changed++;
  }
  console.log(`${changed} file(s) changed`);
}

const [command, ...rest] = process.argv.slice(2);
if (command === "check") check(rest.includes("--staged"));
else if (command === "fix") fix(rest);
else if (command === "hash" && rest[0]) console.log(fingerprint(rest[0]));
else {
  console.error("usage: fp.mjs check [--staged] | fix [paths...] | hash <path>");
  process.exit(2);
}
