<!-- nexxo-fp: 650135c6 -->

# Eval scorecard

Generated 2026-12-12T23:12:44.871Z by `tsx evals/run.ts`.
Live target: http://localhost:3000.

```text
✓ agents.fingerprints     140/140 files
✓ agents.log_format       9 logs, all fields present
✓ agents.commit_trailer   35/35 commits
✓ money.no_float          0 float uses in money paths (65 source files, 2 migrations scanned)
✓ repo.secrets            no secrets in 148 files, no .env files
✓ ledger.invariants       4/4 checks ok; DB cross-check: 42 transactions, 84 entries, sum=0, balances match entries
✓ ledger.concurrency      50 parallel $5 sends from $100: 20 of 50 succeeded, 30 insufficient_funds, 0 overdrafts, invariants hold
✓ idempotency.replay      10 parallel retries -> 1 transaction, identical bodies (9 marked Idempotent-Replayed)
✓ auth.attacks            17/17 rejected: no session, forged token, wrong Origin, IDOR, challenge replay, recovery brute force
✓ auth.secrets_at_rest    no raw token in 8 tables; 30 sessions, 3 recovery codes stored as SHA-256 (32 bytes)
```

**10 passed, 0 failed, 0 skipped**

## Details

### ✓ agents.fingerprints (repo, 59 ms)

140/140 files

### ✓ agents.log_format (repo, 43 ms)

9 logs, all fields present

### ✓ agents.commit_trailer (repo, 47 ms)

35/35 commits

### ✓ money.no_float (repo, 26 ms)

0 float uses in money paths (65 source files, 2 migrations scanned)

### ✓ repo.secrets (repo, 26 ms)

no secrets in 148 files, no .env files

### ✓ ledger.invariants (live, 244 ms)

4/4 checks ok; DB cross-check: 42 transactions, 84 entries, sum=0, balances match entries

### ✓ ledger.concurrency (live, 326 ms)

50 parallel $5 sends from $100: 20 of 50 succeeded, 30 insufficient\_funds, 0 overdrafts, invariants hold

### ✓ idempotency.replay (live, 47 ms)

10 parallel retries -\> 1 transaction, identical bodies (9 marked Idempotent-Replayed)

### ✓ auth.attacks (live, 117 ms)

17/17 rejected: no session, forged token, wrong Origin, IDOR, challenge replay, recovery brute force

### ✓ auth.secrets_at_rest (live, 21 ms)

no raw token in 8 tables; 30 sessions, 3 recovery codes stored as SHA-256 (32 bytes)
