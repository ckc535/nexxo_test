// nexxo-fp: f79fee6e
// repo.secrets: no private keys, API tokens or connection strings with real passwords
// in files git would commit, and no committed .env files. The local development
// defaults (user and password "wallet" on localhost or the compose host "db") are allowed.
import { basename } from "node:path";
import { fail, pass, type Eval } from "../types";
import { readText, repoFiles } from "./files";

export type SecretHit = { file: string; line: number; rule: string };

const TOKEN_RULES: { rule: string; re: RegExp }[] = [
  { rule: "private key", re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/ },
  { rule: "AWS access key id", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { rule: "GitHub token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/ },
  { rule: "Slack token", re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/ },
  { rule: "Stripe live key", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/ },
  { rule: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { rule: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { rule: "OpenAI API key", re: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{32,}/ },
  { rule: "npm token", re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { rule: "Vercel / Neon token", re: /\b(?:vercel_[A-Za-z0-9]{24,}|napi_[a-z0-9]{40,})\b/ },
  { rule: "JWT", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
];

const URL_WITH_PASSWORD =
  /\b(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?):\/\/([^:\s/@'"`]+):([^@\s/'"`]+)@([^/\s:'"`?]+)/g;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "db", "postgres"]);

function isAllowedUrl(user: string, password: string, host: string): boolean {
  // Placeholders and interpolation: user:password@host, ${PASSWORD}, <password>, ****.
  if (/^(\$\{?|<|\*+$|x+$|password$|pass$|secret$|changeme$)/i.test(password)) return true;
  // The documented local default.
  return user === "wallet" && password === "wallet" && LOCAL_HOSTS.has(host.toLowerCase());
}

/** `.env`, `.env.local`, `.env.production`... but not the `.env.example` template. */
export function isEnvFile(path: string): boolean {
  const name = basename(path);
  return /^\.env(\..+)?$/.test(name) && !/^\.env\.(example|sample|template)$/.test(name);
}

export function scanSecrets(file: string, text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    for (const { rule, re } of TOKEN_RULES) if (re.test(line)) hits.push({ file, line: i + 1, rule });
    for (const m of line.matchAll(URL_WITH_PASSWORD)) {
      const [, scheme, user, password, host] = m;
      if (!isAllowedUrl(user, password, host)) {
        hits.push({ file, line: i + 1, rule: `${scheme} URL with a password for ${user}@${host}` });
      }
    }
  });
  return hits;
}

const SKIP = new Set(["pnpm-lock.yaml"]);

export const repoSecrets: Eval = {
  name: "repo.secrets",
  kind: "repo",
  async run() {
    const files = repoFiles();
    const lines: string[] = [];
    let scanned = 0;
    for (const file of files) {
      if (isEnvFile(file)) {
        lines.push(`${file}: .env file is committed (or not ignored)`);
        continue;
      }
      if (SKIP.has(basename(file))) continue;
      const text = readText(file);
      if (text === null) continue;
      scanned++;
      // Never print the secret itself: file, line and kind are enough to find it.
      for (const hit of scanSecrets(file, text)) lines.push(`${hit.file}:${hit.line}  ${hit.rule}`);
    }
    return lines.length === 0
      ? pass(`no secrets in ${scanned} files, no .env files`)
      : fail(`${lines.length} possible secret(s)`, lines);
  },
};
