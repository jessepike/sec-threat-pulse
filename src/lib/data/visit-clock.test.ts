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
const loadSnapshot = vi.fn();
vi.mock("@/lib/fallback/snapshot", async (orig) => ({ ...(await orig<typeof import("@/lib/fallback/snapshot")>()), loadSnapshot: () => loadSnapshot() }));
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
  vi.resetModules();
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

  it("reads again at the half hour", async () => {
    const getStatus = await setup();
    await recordEventsSync(db, true, undefined, new Date("2026-12-20T11:30:00Z"));
    at("2026-12-20T11:59:59Z");
    await getStatus();
    await recordEventsSync(db, true, undefined, new Date("2026-12-20T12:00:00Z"));
    at("2026-12-20T12:00:00Z");
    expect((await getStatus()).eventsSyncAt).toBe("2026-12-20T12:00:00.000Z");
  });

  it("asks a failed database at most once a minute, whatever the number of visitors", async () => {
    const getStatus = await setup();
    loadSnapshot.mockResolvedValue({ snapshotAt: "2026-12-20T08:00:00Z", events: [], status: null });
    vi.spyOn(console, "error").mockImplementation(() => {});
    db = { select: () => { throw new Error("quota"); } } as unknown as Db;
    at("2026-12-20T12:00:00Z");
    const before = reads;
    for (let i = 0; i < 5; i++) expect((await getStatus()).snapshotAt).toBeTruthy();
    expect(reads).toBe(before + 1);
    at("2026-12-20T12:01:01Z");
    await getStatus();
    expect(reads).toBe(before + 2);
  });

  it("gives the time the home lists age out", async () => {
    await setup();
    const { dbHomeEvents } = await import("./db");
    const ladder = { talk: "confirmed", exposure: "none", attempts: "none", exploited: "confirmed", damage: "none" };
    const changedAt = new Date();
    await db.insert(schema.events).values({ id: "w", title: "W", ladder, verdict: "watch", rulesVersion: "v3" });
    await db.insert(schema.verdictHistory).values({ eventId: "w", verdict: "watch", ladder, rulesVersion: "v3", actor: "rules", changedAt });
    expect((await dbHomeEvents()).freshUntil).toBe(changedAt.getTime() + 7 * 86_400_000 + 1);
  });

  // Last: the test database is shared, and this drops one of its tables.
  it("keeps the live status when the sync time cannot be read", async () => {
    const getStatus = await setup();
    await db.execute(sql`drop table settings`);
    const status = await getStatus();
    expect(status).toMatchObject({ mode: "live", sourceCount: 1, eventsSyncAt: null });
    expect(status.snapshotAt).toBeUndefined();
  });
});
