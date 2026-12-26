#!/usr/bin/env node
// Applies pending Drizzle migrations from ./drizzle before `next build` on Vercel, so a schema change
// is in the database before the code that reads the new columns starts serving. Idempotent: Drizzle
// records applied migrations in __drizzle_migrations. Does nothing without DATABASE_URL (CI, local
// sample-mode builds) and, on Vercel, outside the production build: a preview build must not change
// the shared database before its pull request is reviewed. Previews and the cron routes still apply
// pending migrations on first use through ensureMigrated in src/lib/db/migrate.ts.
//
// Migrations must stay additive (add columns and tables, never drop or rename in the same release):
// the previous deployment keeps serving until the new build goes live.
//
// When the database cannot be reached at all, the build goes on with a warning (see
// db-unreachable.mjs): the cron routes apply any pending migration through ensureMigrated on their
// first run after the database answers again. A migration that runs and fails still fails the build.
import path from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { errorChain, isUnreachable } from "./db-unreachable.mjs";

const url = process.env.DATABASE_URL;
const force = process.argv.includes("--force");
if (!url) {
  console.log("db-migrate: DATABASE_URL is not set, nothing to do");
  process.exit(0);
}
if (process.env.VERCEL && process.env.VERCEL_ENV !== "production" && !force) {
  console.log(`db-migrate: skipped for VERCEL_ENV=${process.env.VERCEL_ENV} (production only)`);
  process.exit(0);
}
const started = Date.now();
// Same options as src/lib/db/client.ts: no prepared statements, so a transaction-mode pooler works.
const client = postgres(url, { prepare: false, max: 1, connect_timeout: 15, onnotice: () => {} });
try {
  await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await client.end({ timeout: 5 });
  console.log(`db-migrate: migrations up to date (${Date.now() - started} ms)`);
} catch (e) {
  await client.end({ timeout: 5 }).catch(() => {});
  const reason = errorChain(e).join(" Cause: ").replace(/postgres(?:ql)?:\/\/\S+/gi, "[connection string]");
  if (isUnreachable(e)) {
    console.warn(`db-migrate: WARNING: the database did not answer, building without migrating: ${reason}`);
    console.warn("db-migrate: the next cron run applies any pending migration once the database is back");
    process.exit(0);
  }
  console.error(`db-migrate: failed: ${reason}`);
  process.exit(1);
}
