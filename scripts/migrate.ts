// nexxo-fp: 7d011370
// pnpm db:migrate                 -> DATABASE_URL_UNPOOLED if set (Neon's direct
//                                    connection, recommended for DDL), else DATABASE_URL
// pnpm db:migrate <database-url>  -> e.g. a test database
import { runMigrations } from "../src/server/db/migrate";

const url = process.argv[2] ?? process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

runMigrations(url).then(
  () => console.log("✓ migrations applied"),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
