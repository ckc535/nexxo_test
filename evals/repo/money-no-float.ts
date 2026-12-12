// nexxo-fp: 7d51a279
// money.no_float: amounts are bigint cents in TypeScript and BIGINT in SQL. This eval
// finds JS number / float operations applied to amount or balance values in src/, and
// float or numeric money columns in the schema and migrations.
//
// To keep false positives low, a float operation only counts when the value it is
// applied to (the call's arguments, or the receiver of .toFixed) names money:
// `Math.floor(ms / 1000)` is fine, `Math.round(balance * 100)` is a hit. Comments and
// the text inside string literals are ignored.
import { fail, pass, type Eval } from "../types";
import { readText, repoFiles } from "./files";

export type Hit = { file: string; line: number; rule: string; code: string };

const MONEY_WORDS = new Set([
  "amount",
  "amounts",
  "balance",
  "balances",
  "minor",
  "cents",
  "money",
  "funds",
  "price",
  "total",
  "sum",
]);
const AMOUNT_WORDS = new Set(["amount", "amounts", "balance", "balances", "minor", "cents"]);

/** Splits identifiers into lowercase words: amountMinor, AMOUNT_MINOR, amount_minor -> amount, minor. */
function words(text: string): string[] {
  return (text.match(/[A-Za-z_$][\w$]*/g) ?? []).flatMap((id) =>
    id
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .split(/[_$]+/)
      .filter(Boolean)
      .map((w) => w.toLowerCase()),
  );
}

export function mentionsMoney(text: string, set = MONEY_WORDS): boolean {
  return words(text).some((w) => set.has(w));
}
const SOURCE = /^src\/.*\.(ts|tsx|js|jsx|mjs|cjs)$/;
const MIGRATION = /^src\/server\/db\/migrations\/.*\.sql$/;
const SCHEMA = /^src\/server\/db\/.*\.ts$/;

// ---------------------------------------------------------------------------
// Lexing helpers
// ---------------------------------------------------------------------------

/**
 * Blanks out comments, and the text inside '...', "..." and template literals
 * (keeping `${...}` expressions), preserving every newline and column so that
 * offsets map back to the original file.
 */
export function maskJs(src: string, keepStrings = false): string {
  const out = src.split("");
  const blank = (i: number) => {
    if (out[i] !== "\n") out[i] = " ";
  };
  type Mode = "code" | "line" | "block" | "'" | '"' | "`";
  const stack: Mode[] = ["code"];
  const braces: number[] = []; // brace depth at each `${`
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];
    const mode = stack[stack.length - 1];
    if (mode === "code") {
      if (c === "/" && next === "/") {
        stack.push("line");
        blank(i);
      } else if (c === "/" && next === "*") {
        stack.push("block");
        blank(i);
      } else if (c === "'" || c === '"' || c === "`") stack.push(c);
      else if (c === "{") depth++;
      else if (c === "}") {
        if (braces.length && braces[braces.length - 1] === depth) {
          braces.pop();
          stack.pop(); // back into the template literal
        } else depth--;
      }
    } else if (mode === "line") {
      if (c === "\n") stack.pop();
      else blank(i);
    } else if (mode === "block") {
      blank(i);
      if (c === "*" && next === "/") {
        blank(i + 1);
        i++;
        stack.pop();
      }
    } else if (mode === "'" || mode === '"') {
      if (c === "\\") {
        if (!keepStrings) {
          blank(i);
          blank(i + 1);
        }
        i++;
      } else if (c === mode || c === "\n") stack.pop();
      else if (!keepStrings) blank(i);
    } else if (mode === "`") {
      if (c === "\\") {
        if (!keepStrings) {
          blank(i);
          blank(i + 1);
        }
        i++;
      } else if (c === "`") stack.pop();
      else if (c === "$" && next === "{") {
        braces.push(depth);
        stack.push("code");
        i++;
      } else if (!keepStrings) blank(i);
    }
  }
  return out.join("");
}

/** Index of the parenthesis closing the one at `open`, or -1. */
function closeParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/** The receiver expression ending just before `dot` (identifiers, member access, calls, indexing). */
function receiverBefore(text: string, dot: number): string {
  let i = dot - 1;
  while (i >= 0) {
    const c = text[i];
    if (c === ")" || c === "]") {
      const open = c === ")" ? "(" : "[";
      let depth = 0;
      for (; i >= 0; i--) {
        if (text[i] === c) depth++;
        else if (text[i] === open && --depth === 0) break;
      }
      i--;
    } else if (/[\w$.?!]/.test(c)) i--;
    else break;
  }
  return text.slice(i + 1, dot);
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === "\n") line++;
  return line;
}

function codeLine(src: string, line: number): string {
  return (src.split("\n")[line - 1] ?? "").trim().slice(0, 160);
}

// ---------------------------------------------------------------------------
// TypeScript sources
// ---------------------------------------------------------------------------

const CALLS: { rule: string; re: RegExp }[] = [
  { rule: "parseFloat", re: /\bparseFloat\s*\(/g },
  { rule: "parseInt", re: /\bparseInt\s*\(/g },
  { rule: "Number()", re: /(?<![\w$.])Number\s*\(/g },
  { rule: "Math.*", re: /\bMath\.\w+\s*\(/g },
];
const METHODS: { rule: string; re: RegExp }[] = [
  { rule: "toFixed", re: /\.\s*toFixed\s*\(/g },
  { rule: "toPrecision", re: /\.\s*toPrecision\s*\(/g },
];

export function scanSource(file: string, src: string): Hit[] {
  const code = maskJs(src); // where to look: real code only
  const withStrings = maskJs(src, true); // what a call is applied to: strings count (row["amount"])
  const hits: Hit[] = [];
  const add = (index: number, rule: string) => {
    const line = lineOf(code, index);
    hits.push({ file, line, rule, code: codeLine(src, line) });
  };
  for (const { rule, re } of CALLS) {
    for (const m of code.matchAll(re)) {
      const open = m.index + m[0].length - 1;
      const close = closeParen(code, open);
      const args = withStrings.slice(open + 1, close === -1 ? undefined : close);
      if (mentionsMoney(args)) add(m.index, rule);
    }
  }
  for (const { rule, re } of METHODS) {
    for (const m of code.matchAll(re)) {
      if (mentionsMoney(receiverBefore(withStrings, m.index))) add(m.index, rule);
    }
  }
  // A money value declared as a JS number: `amount: number`, `balanceMinor?: number`.
  for (const m of code.matchAll(/\b([\w$]+)\s*\??\s*:\s*number\b/g)) {
    if (mentionsMoney(m[1], AMOUNT_WORDS)) add(m.index, "typed as number");
  }
  // Float casts in SQL strings (strings kept, comments removed).
  for (const m of withStrings.matchAll(
    /::\s*(real|float[48]?|double\s+precision)\b|\bas\s+(real|float[48]?|double\s+precision)\s*\)/gi,
  )) {
    add(m.index, "SQL float cast");
  }
  // Drizzle float/decimal column builders, and bigint money columns read as JS numbers.
  if (SCHEMA.test(file)) {
    for (const m of code.matchAll(/\b(real|doublePrecision|numeric|decimal)\s*\(/g)) add(m.index, `${m[1]}() column`);
    for (const m of withStrings.matchAll(/\bbigint\s*\(\s*["']([\w]+)["']\s*,\s*\{[^}]*mode\s*:\s*["']number["']/g)) {
      if (mentionsMoney(m[1])) add(m.index, "bigint money column in number mode");
    }
  }
  return dedupe(hits);
}

function dedupe(hits: Hit[]): Hit[] {
  const seen = new Set<string>();
  return hits.filter((h) => {
    const key = `${h.file}:${h.line}:${h.rule}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------
// SQL migrations
// ---------------------------------------------------------------------------

const FLOAT_TYPE = /^(real|float[48]?|float\s*\(\s*\d+\s*\)|double\s+precision)\b/i;
const EXACT_DECIMAL_TYPE = /^(numeric|decimal|money)\b/i;

/** Blanks SQL comments and dollar-quoted bodies (function code is not a column). */
export function maskSql(src: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return src
    .replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, blank)
    .replace(/--[^\n]*/g, blank)
    .replace(/\/\*[\s\S]*?\*\//g, blank);
}

function columnHit(file: string, src: string, index: number, name: string, type: string): Hit | null {
  const float = FLOAT_TYPE.test(type);
  const decimal = EXACT_DECIMAL_TYPE.test(type);
  // Floats are never acceptable for money; numeric/decimal only count on money-named columns.
  if (!float && !(decimal && (mentionsMoney(name) || /^money\b/i.test(type)))) return null;
  const line = lineOf(src, index);
  return { file, line, rule: `${type.split(/[\s(]/)[0].toLowerCase()} column "${name}"`, code: codeLine(src, line) };
}

export function scanMigration(file: string, src: string): Hit[] {
  const sql = maskSql(src);
  const hits: Hit[] = [];
  for (const m of sql.matchAll(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?[\w."]+\s*\(/gi)) {
    const open = m.index + m[0].length - 1;
    const close = closeParen(sql, open);
    const body = sql.slice(open + 1, close === -1 ? undefined : close);
    let depth = 0;
    let start = 0;
    const parts: [number, string][] = [];
    for (let i = 0; i <= body.length; i++) {
      const c = body[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if ((c === "," && depth === 0) || i === body.length) {
        parts.push([open + 1 + start, body.slice(start, i)]);
        start = i + 1;
      }
    }
    for (const [offset, part] of parts) {
      const lead = part.length - part.trimStart().length;
      const col = /^"?([\w]+)"?\s+(.+)$/s.exec(part.trim());
      if (!col || /^(constraint|primary|unique|check|foreign|exclude|like)$/i.test(col[1])) continue;
      const hit = columnHit(file, src, offset + lead, col[1], col[2].trim());
      if (hit) hits.push(hit);
    }
  }
  const alter =
    /\badd\s+column\s+(?:if\s+not\s+exists\s+)?"?(\w+)"?\s+([^,;]+)|\balter\s+column\s+"?(\w+)"?\s+(?:set\s+data\s+)?type\s+([^,;]+)/gi;
  for (const m of sql.matchAll(alter)) {
    const hit = columnHit(file, src, m.index, m[1] ?? m[3], (m[2] ?? m[4]).trim());
    if (hit) hits.push(hit);
  }
  return hits;
}

// ---------------------------------------------------------------------------

export const moneyNoFloat: Eval = {
  name: "money.no_float",
  kind: "repo",
  async run() {
    const files = repoFiles();
    const hits: Hit[] = [];
    let sources = 0;
    let migrations = 0;
    for (const file of files) {
      const isSource = SOURCE.test(file);
      const isMigration = MIGRATION.test(file);
      if (!isSource && !isMigration) continue;
      const text = readText(file);
      if (text === null) continue;
      if (isSource) {
        sources++;
        hits.push(...scanSource(file, text));
      } else {
        migrations++;
        hits.push(...scanMigration(file, text));
      }
    }
    const scanned = `${sources} source files, ${migrations} migrations scanned`;
    const lines = hits.map((h) => `${h.file}:${h.line}  ${h.rule}  ${h.code}`);
    return hits.length === 0
      ? pass(`0 float uses in money paths (${scanned})`)
      : fail(`${hits.length} float use(s) on money values (${scanned})`, lines);
  },
};
