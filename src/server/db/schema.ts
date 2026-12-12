// nexxo-fp: 50f01d54
// Database schema. This is the contract between the ledger, auth and UI agents:
// change it only through a new migration (`pnpm db:generate`), never by editing old ones.
//
// Money: every amount is an integer number of minor units (cents) in a BIGINT column,
// read into TypeScript as `bigint`. There are no floating point columns anywhere.
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Lowercase handle used to send money: 3 to 32 chars of a-z, 0-9, "_" or "-". */
    username: text("username").notNull(),
    displayName: text("display_name").notNull(),
    /** Random WebAuthn user handle (base64url), never the database id. */
    webauthnUserId: text("webauthn_user_id").notNull(),
    /** Seeded demo users can receive money but cannot sign in. */
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("users_username_key").on(t.username),
    uniqueIndex("users_webauthn_user_id_key").on(t.webauthnUserId),
    check("users_username_format", sql`${t.username} ~ '^[a-z0-9][a-z0-9_-]{2,31}$'`),
    check("users_display_name_length", sql`char_length(${t.displayName}) between 1 and 64`),
  ],
);

export const passkeys = pgTable(
  "passkeys",
  {
    /** Credential id, base64url. */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    /** COSE-encoded public key. Only public material is stored. */
    publicKey: bytea("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull().default(0),
    transports: text("transports")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("passkeys_user_id_idx").on(t.userId)],
);

/** Single use WebAuthn challenges, bound to the browser by an HttpOnly cookie holding `id`. */
export const authChallenges = pgTable(
  "auth_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    challenge: text("challenge").notNull(),
    purpose: text("purpose").notNull(),
    userId: uuid("user_id").references(() => users.id),
    /** Registration context (username, display name, webauthn user id) until the user exists. */
    context: jsonb("context").$type<Record<string, string>>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [check("auth_challenges_purpose", sql`${t.purpose} in ('register', 'login', 'add_passkey')`)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the session token. The token itself is never stored. */
    tokenHash: bytea("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    /** "recovery" sessions may only register a new passkey. */
    kind: text("kind").notNull().default("full"),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId), check("sessions_kind", sql`${t.kind} in ('full', 'recovery')`)],
);

/** One active recovery code per user, stored as SHA-256. */
export const recoveryCodes = pgTable("recovery_codes", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  codeHash: bytea("code_hash").notNull(),
  createdAt: createdAt(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

/**
 * `balance` is a cache of SUM(ledger_entries.amount) for the account. Only the
 * ledger_entries insert trigger may change it (see migration 0001_ledger_guards).
 */
export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id),
    kind: text("kind").notNull(),
    currency: text("currency").notNull().default("USD"),
    balance: bigint("balance", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("accounts_user_id_key").on(t.userId),
    uniqueIndex("accounts_one_system_funding")
      .on(t.kind)
      .where(sql`${t.kind} = 'system_funding'`),
    check("accounts_kind", sql`${t.kind} in ('user_wallet', 'system_funding')`),
    check("accounts_currency", sql`${t.currency} = 'USD'`),
    check(
      "accounts_owner",
      sql`(${t.kind} = 'user_wallet' and ${t.userId} is not null) or (${t.kind} = 'system_funding' and ${t.userId} is null)`,
    ),
    check("accounts_wallet_not_negative", sql`${t.kind} <> 'user_wallet' or ${t.balance} >= 0`),
  ],
);

/** One row per business event. Append-only. */
export const ledgerTransactions = pgTable(
  "ledger_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    memo: text("memo"),
    initiatedBy: uuid("initiated_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check("ledger_transactions_kind", sql`${t.kind} in ('signup_grant', 'transfer')`),
    check("ledger_transactions_memo_length", sql`${t.memo} is null or char_length(${t.memo}) <= 140`),
  ],
);

/**
 * Signed amounts in minor units: positive credits the account, negative debits it.
 * The entries of one transaction always sum to zero (deferred constraint trigger). Append-only.
 */
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: bigint("id", { mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => ledgerTransactions.id),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id),
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("ledger_entries_account_id_idx").on(t.accountId, t.id),
    index("ledger_entries_transaction_id_idx").on(t.transactionId),
    check("ledger_entries_amount_not_zero", sql`${t.amount} <> 0`),
  ],
);

/** Stored results of POSTs made with an Idempotency-Key, scoped per user. */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    key: text("key").notNull(),
    /** SHA-256 (hex) of the canonical request body: same key + different body is rejected. */
    requestHash: text("request_hash").notNull(),
    responseStatus: integer("response_status"),
    responseBody: jsonb("response_body"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.key] }),
    check("idempotency_keys_key_length", sql`char_length(${t.key}) between 1 and 255`),
  ],
);

// ---------------------------------------------------------------------------
// Audit and abuse control
// ---------------------------------------------------------------------------

/** Append-only record of every security or money relevant action. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: bigint("id", { mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: text("action").notNull(),
    subject: text("subject"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    requestId: text("request_id"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("audit_events_actor_idx").on(t.actorUserId, t.id)],
);

/** Fixed window counters, e.g. bucket "login:ip:1.2.3.4". */
export const rateLimits = pgTable(
  "rate_limits",
  {
    bucket: text("bucket").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bucket, t.windowStart] })],
);
