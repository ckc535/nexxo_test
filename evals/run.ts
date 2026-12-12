// nexxo-fp: 6e8252d2
// Eval runner: prints a scorecard, writes evals/report.md, exits 1 unless every eval passed.
//
//   pnpm eval                 every eval (live evals need the app running at EVAL_BASE_URL)
//   pnpm eval:repo            only the repo evals (no server, no database)
//   pnpm eval --live          only the live evals
//   pnpm eval --only a,b      only the named evals
//
// Environment: .env.local is loaded if present (the shell wins). EVAL_BASE_URL is the app
// (default: APP_ORIGIN, then http://localhost:3000). DATABASE_URL must be the app's database.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Eval, EvalKind, EvalResult } from "./types";
import { skip } from "./types";
import { repoRoot } from "./repo/files";
import { commitTrailer, fingerprints, logFormat } from "./repo/script-evals";
import { moneyNoFloat } from "./repo/money-no-float";
import { repoSecrets } from "./repo/secrets";

const REPORT = "evals/report.md";
const NAME_WIDTH = 24;
const MAX_CONSOLE_LINES = 40;
const UNREACHABLE_HINT = [
  "Live evals need the app running. Start it with the same DATABASE_URL (e.g. `pnpm build && pnpm start`,",
  "or `pnpm dev`), then run `EVAL_BASE_URL=<app origin> pnpm eval`. EVAL_BASE_URL is also sent as the",
  "Origin header, so it must equal the app's APP_ORIGIN.",
];

async function liveEvals(): Promise<Eval[]> {
  const [{ ledgerInvariants, ledgerConcurrency, idempotencyReplay }, { authAttacks, authSecretsAtRest }] =
    await Promise.all([import("./live/ledger"), import("./live/auth")]);
  return [ledgerInvariants, ledgerConcurrency, idempotencyReplay, authAttacks, authSecretsAtRest];
}

function parseArgs(argv: string[]): { kinds: Set<EvalKind>; only: Set<string> | null } {
  const kinds = new Set<EvalKind>();
  let only: Set<string> | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--repo") kinds.add("repo");
    else if (arg === "--live") kinds.add("live");
    else if (arg === "--only") only = new Set((argv[++i] ?? "").split(",").filter(Boolean));
    else if (arg.startsWith("--only=")) only = new Set(arg.slice(7).split(",").filter(Boolean));
    else if (arg !== "--") {
      console.error(`unknown argument: ${arg}\nusage: tsx evals/run.ts [--repo] [--live] [--only name,name]`);
      process.exit(2);
    }
  }
  if (kinds.size === 0) kinds.add("repo").add("live");
  return { kinds, only };
}

function symbol(r: EvalResult): string {
  return r.ok ? "✓" : r.skipped ? "○" : "✗";
}

function scoreLine(name: string, r: EvalResult): string {
  return `${symbol(r)} ${name.padEnd(NAME_WIDTH)}${r.detail}`;
}

async function runOne(e: Eval): Promise<EvalResult & { ms: number }> {
  const start = performance.now();
  let result: EvalResult;
  try {
    result = await e.run();
  } catch (err) {
    const cause = (err as { cause?: { message?: string } }).cause?.message;
    result = {
      ok: false,
      detail: `error: ${(err as Error).message.split("\n")[0]}`,
      lines: cause ? [`cause: ${cause}`] : undefined,
    };
  }
  return { ...result, ms: Math.round(performance.now() - start) };
}

async function writeReport(
  results: { e: Eval; r: EvalResult & { ms: number } }[],
  summary: string,
  target: string | null,
  notes: string[],
): Promise<void> {
  const fp = spawnSync(process.execPath, ["scripts/fp.mjs", "hash", REPORT], { cwd: repoRoot(), encoding: "utf8" });
  const header = fp.status === 0 ? `<!-- nexxo-fp: ${fp.stdout.trim()} -->\n\n` : "";
  const out: string[] = [
    `${header}# Eval scorecard`,
    "",
    `Generated ${new Date().toISOString()} by \`${["tsx evals/run.ts", ...process.argv.slice(2)].join(" ")}\`.`,
    target ? `Live target: ${target}.` : "Live evals were not selected.",
    "",
    "```text",
    ...results.map(({ e, r }) => scoreLine(e.name, r)),
    "```",
    "",
    `**${summary}**`,
    "",
    ...(notes.length ? [notes.join(" "), ""] : []),
    "## Details",
    "",
  ];
  for (const { e, r } of results) {
    out.push(`### ${symbol(r)} ${e.name} (${e.kind}, ${r.ms} ms)`, "", r.detail.replace(/([*_`<>[\]])/g, "\\$1"), "");
    if (r.lines?.length) out.push("```text", ...r.lines, "```", "");
  }
  let text = out.join("\n");
  try {
    const prettier = await import("prettier");
    const path = join(repoRoot(), REPORT);
    const config = (await prettier.resolveConfig(path)) ?? {};
    text = await prettier.format(text, { ...config, filepath: path });
  } catch {
    // prettier missing: the report is still valid markdown
  }
  writeFileSync(join(repoRoot(), REPORT), text);
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile(join(repoRoot(), ".env.local"));
  } catch {
    // no .env.local: use the shell environment
  }
  const { kinds, only } = parseArgs(process.argv.slice(2));
  const all: Eval[] = [fingerprints, logFormat, commitTrailer, moneyNoFloat, repoSecrets];
  if (kinds.has("live")) all.push(...(await liveEvals()));
  const selected = all.filter((e) => kinds.has(e.kind) && (!only || only.has(e.name)));
  if (only) {
    const unknown = [...only].filter((n) => !all.some((e) => e.name === n));
    if (unknown.length) {
      console.error(`unknown eval(s): ${unknown.join(", ")}`);
      process.exit(2);
    }
  }

  let target: string | null = null;
  let unreachable: string | null = null;
  if (selected.some((e) => e.kind === "live")) {
    const client = await import("./live/client");
    target = client.baseUrl();
    unreachable = await client.reachability();
  }

  const results: { e: Eval; r: EvalResult & { ms: number } }[] = [];
  for (const e of selected) {
    const r = e.kind === "live" && unreachable ? { ...skip(unreachable), ms: 0 } : await runOne(e);
    results.push({ e, r });
    console.log(scoreLine(e.name, r));
    const lines = r.lines ?? [];
    for (const line of lines.slice(0, MAX_CONSOLE_LINES)) console.log(`    ${line}`);
    if (lines.length > MAX_CONSOLE_LINES) console.log(`    ... ${lines.length - MAX_CONSOLE_LINES} more in ${REPORT}`);
  }

  if (target && !unreachable) {
    try {
      await (await import("./live/client")).closeDatabase();
    } catch {
      // already closed or never opened
    }
  }

  const notes = unreachable ? UNREACHABLE_HINT : [];
  if (notes.length) console.log(`\n${notes.join("\n")}`);

  const passed = results.filter(({ r }) => r.ok).length;
  const skipped = results.filter(({ r }) => r.skipped).length;
  const failed = results.length - passed - skipped;
  const summary = `${passed} passed, ${failed} failed, ${skipped} skipped`;
  console.log(`\n${summary}  (report: ${REPORT})`);
  await writeReport(results, summary, target, notes);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
