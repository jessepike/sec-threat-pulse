import { afterEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb } from "@/lib/ingest/testdb";
import { recordEventsSync } from "@/lib/ingest/health";
import * as schema from "@/lib/db/schema";
import type { Db } from "@/lib/ingest/db";

let db: Db;
let reads = 0;
vi.mock("@/lib/db/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/db/client")>()),
  getDb: () => {
    reads += 1;
    return db;
  },
}));
// The worst case for stale-while-revalidate: a cached entry is served for ever.
const cache = new Map<string, unknown>();
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, key: string[]) => async () => {
    if (!cache.has(key.join())) cache.set(key.join(), await fn());
    return cache.get(key.join());
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function setup() {
  db = await createTestDb();
  cache.clear();
  await db.insert(schema.sources).values({ id: "s", name: "S", category: "kev", homepage: "https://example.com", intervalMinutes: 30, lastSuccessAt: new Date("2026-12-20T12:00:00Z") });
  vi.stubEnv("DATABASE_URL", "postgres://test");
  return (await import("./index")).getStatus;
}
const at = (iso: string) => vi.useFakeTimers({ now: new Date(iso), toFake: ["Date"] });

describe("events sync time on the status read", () => {
  it("is fresh after quiet hours, is read once per half hour, and recovers after a failed run", async () => {
    const getStatus = await setup();
    at("2026-12-20T09:05:00Z");
    await recordEventsSync(db, true, undefined, new Date("2026-12-20T09:00:00Z"));
    expect((await getStatus()).eventsSyncAt).toBe("2026-12-20T09:00:00.000Z");
    const before = reads;
    at("2026-12-20T09:25:00Z");
    await getStatus();
    expect(reads).toBe(before);

    await recordEventsSync(db, true, undefined, new Date("2026-12-20T14:00:00Z"));
    at("2026-12-20T14:05:00Z");
    expect((await getStatus()).eventsSyncAt).toBe("2026-12-20T14:00:00.000Z");

    await recordEventsSync(db, false, "boom", new Date("2026-12-20T14:30:00Z"));
    at("2026-12-20T14:35:00Z");
    expect((await getStatus()).eventsSyncAt).toBeNull();

    await recordEventsSync(db, true, undefined, new Date("2026-12-20T15:00:00Z"));
    at("2026-12-20T15:05:00Z");
    expect((await getStatus()).eventsSyncAt).toBe("2026-12-20T15:00:00.000Z");
  });

  it("keeps the live status when the sync time cannot be read", async () => {
    const getStatus = await setup();
    await db.execute(sql`drop table settings`);
    const status = await getStatus();
    expect(status).toMatchObject({ mode: "live", sourceCount: 1, eventsSyncAt: null });
    expect(status.snapshotAt).toBeUndefined();
  });
});
