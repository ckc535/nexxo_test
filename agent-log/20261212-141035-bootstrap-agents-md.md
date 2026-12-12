<!-- nexxo-fp: 83b6a7b6 -->
# Bootstrap: AGENTS.md, CLAUDE.md, LICENSE

- **Tool / model:** Claude Code / claude-opus-5-5
- **Task:** Start the empty repository as the brief asks: save AGENTS.md at the root with the candidate code filled in, point CLAUDE.md to it, add an MIT license.

## Files changed
- `AGENTS.md`: the brief's file, verbatim, with `NX-0000` replaced by candidate code `1251935769115479`.
- `CLAUDE.md`: imports AGENTS.md (`@AGENTS.md`), because Claude Code reads CLAUDE.md.
- `LICENSE`: MIT. This plain-text file has no comment syntax, so it has no fingerprint.
- `agent-log/20261212-141035-bootstrap-agents-md.md`: this log.

## Decisions
- "Replace NX-0000 with your own candidate code": the whole token `NX-0000` is replaced, so the hash input is `1251935769115479:<path>`.

## How I checked
- Luhn check of `1251935769115479`, with two separate implementations (Python and awk). Digit sum is 60, which passes.
- Each fingerprint was computed with `printf '%s' "1251935769115479:<path>" | shasum -a 256 | cut -c1-8` and checked against line 1 of its file.
