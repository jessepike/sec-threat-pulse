import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

let cached: ReturnType<typeof drizzle<typeof schema>> | null = null;

/**
 * Options for every connection to the database. Any standard Postgres works (Supabase, Neon or a
 * local server). `prepare: false` because poolers in transaction mode (Supabase's Supavisor on port
 * 6543, Neon's -pooler host) do not keep prepared statements between transactions. A few connections
 * per server instance and a short idle timeout suit serverless functions.
 */
export const PG_OPTIONS = { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 15 } as const;

/** Returns the database, or null when DATABASE_URL is not set (local preview with sample data). */
export function getDb() {
  if (cached) return cached;
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  cached = drizzle(postgres(url, PG_OPTIONS), { schema });
  return cached;
}

export { schema };
