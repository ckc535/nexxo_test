// nexxo-fp: a9a6aea7
// AGENTS.md rule 2: every finished task leaves agent-log/<UTC YYYYMMDD-HHMMSS>-<short-task-name>.md
// recording the tool and model, the task, the files changed and how the work was checked.
//   node scripts/check-agent-logs.mjs
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const dir = join(root, "agent-log");

const NAME = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-[a-z0-9-]+\.md$/;
// Clock skew allowance for "not in the future".
const MAX_FUTURE_MS = 24 * 60 * 60 * 1000;

// Each field is found by a label or heading, written in any of the usual ways
// ("**Tool / model:** ...", "## Files changed", "## How I checked", ...).
const FIELDS = [
  ["tool and model", (t) => /\btool\b/i.test(t) && /\bmodel\b/i.test(t)],
  ["task", (t) => /\btasks?\b/i.test(t)],
  ["files changed", (t) => /\bfiles?\b[^\n]{0,40}\b(changed|touched|created|edited|modified|added|written)\b/i.test(t)],
  [
    "how the work was checked",
    (t) => /\b(how (i|we|it was|the work was) (checked|verified|tested)|checked|verif\w*|validat\w*|tested)\b/i.test(t),
  ],
];

/** Returns a problem string for an invalid "YYYYMMDD-HHMMSS" stamp, or null. */
export function timestampProblem(match, now = Date.now()) {
  const [y, mo, d, h, mi, s] = match.slice(1, 7).map((x) => Number.parseInt(x, 10));
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const date = new Date(ms);
  const roundTrips =
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d &&
    date.getUTCHours() === h &&
    date.getUTCMinutes() === mi &&
    date.getUTCSeconds() === s;
  if (!roundTrips || y < 2000) return "timestamp is not a valid UTC date and time";
  if (ms - now > MAX_FUTURE_MS) return `timestamp ${date.toISOString()} is in the future`;
  return null;
}

/** Returns the problems with one log file (empty when it is fine). */
export function logProblems(name, text, now = Date.now()) {
  const match = NAME.exec(name);
  if (!match) return ["name must match YYYYMMDD-HHMMSS-<short-task-name>.md (lowercase a-z, 0-9, -)"];
  const problems = [];
  const stamp = timestampProblem(match, now);
  if (stamp) problems.push(stamp);
  const body = text.replace(/<!--[\s\S]*?-->/g, "");
  if (!body.trim()) problems.push("file is empty");
  const missing = FIELDS.filter(([, found]) => !found(body)).map(([label]) => label);
  if (missing.length) problems.push(`missing: ${missing.join(", ")}`);
  return problems;
}

function main() {
  let names;
  try {
    names = readdirSync(dir).filter((n) => !n.startsWith(".") && statSync(join(dir, n)).isFile());
  } catch {
    names = [];
  }
  names.sort();
  if (names.length === 0) {
    console.error("✗ agent logs: no files in agent-log/");
    process.exit(1);
  }
  const bad = [];
  for (const name of names) {
    const problems = logProblems(name, readFileSync(join(dir, name), "utf8"));
    if (problems.length) bad.push(`agent-log/${name}: ${problems.join("; ")}`);
  }
  if (bad.length) {
    console.error(`✗ agent logs: ${bad.length} of ${names.length} logs invalid\n  ${bad.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`✓ agent logs: ${names.length} logs, all fields present`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
