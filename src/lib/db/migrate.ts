import path from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { PG_OPTIONS } from "./client";

let pending: Promise<void> | null = null;

/**
 * Applies pending Drizzle migrations once per server instance. The cron routes call this first, so a
 * schema change ships with its code and needs no manual step. Drizzle records applied migrations in
 * __drizzle_migrations, so repeat calls are cheap no-ops. A failure is retried on the next call.
 */
export function ensureMigrated(url: string | undefined = process.env.DATABASE_URL): Promise<void> {
  if (!url) return Promise.resolve();
  if (!pending) {
    const client = postgres(url, { ...PG_OPTIONS, max: 1 });
    pending = migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), "drizzle") })
      .finally(() => client.end({ timeout: 5 }))
      .catch((e) => {
        pending = null;
        throw e;
      });
  }
  return pending;
}
