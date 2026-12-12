// nexxo-fp: 7db6ce89
// AGENTS.md rule 3: every commit message ends with "Agent: <tool> / <model>".
//   node scripts/check-commits.mjs            all commits on HEAD
//   node scripts/check-commits.mjs <range>    e.g. origin/main..HEAD
import { execFileSync } from "node:child_process";

const range = process.argv[2] ?? "HEAD";
const SEP = "\u001e";
const log = execFileSync("git", ["log", `--format=%h%x00%B${SEP}`, range], { encoding: "utf8" });
const commits = log
  .split(SEP)
  .map((c) => c.trim())
  .filter(Boolean);
const bad = [];
for (const commit of commits) {
  const [hash, body] = commit.split("\0");
  const last =
    body
      .trim()
      .split("\n")
      .filter((l) => l.trim())
      .at(-1) ?? "";
  if (!/^Agent: [^/]+ \/ [^/]+$/.test(last)) bad.push(`${hash}: last line is "${last}"`);
}
if (bad.length) {
  console.error(`✗ commit trailer: ${bad.length} of ${commits.length} commits\n  ${bad.join("\n  ")}`);
  process.exit(1);
}
console.log(`✓ commit trailer: ${commits.length}/${commits.length} commits`);
