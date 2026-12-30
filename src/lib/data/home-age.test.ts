import { afterEach, describe, expect, it, vi } from "vitest";

// Entries never expire here: the worst case for a quiet stretch.
const cache = new Map<string, unknown>();
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, key: string[]) => async () => {
    if (!cache.has(key.join())) cache.set(key.join(), await fn());
    return cache.get(key.join());
  },
}));
const HOUR = 3_600_000;
const START = Date.parse("2026-12-20T12:00:00Z");
let reads = 0;
let down = false;
/** When the lists age out. Each read reports the next one after it. */
let deadlines: number[] = [];
vi.mock("./db", async (orig) => ({
  ...(await orig<typeof import("./db")>()),
  dbHomeEvents: async () => {
    reads += 1;
    if (down) throw new Error("quota");
    return { counts: { act_now: 0, watch: 0, low: 0, total: reads }, items: [], changed: [], freshUntil: deadlines.find((d) => d > Date.now()) ?? null };
  },
  dbKevCounts: async () => ({ d7: 0, d30: 0 }),
  dbKevWeeks: async () => [],
  dbStatus: async () => ({ mode: "live", lastRunAt: null, nextRunAt: null, progress: null, runsPerDay: "", sourceCount: 1, eventsSyncAt: new Date().toISOString() }),
}));
vi.mock("@/lib/fallback/snapshot", async (orig) => ({
  ...(await orig<typeof import("@/lib/fallback/snapshot")>()),
  loadSnapshot: async () => ({ snapshotAt: "2026-12-20T08:00:00Z", events: [], status: null }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function setup(ages: number[]) {
  cache.clear();
  vi.resetModules();
  reads = 0;
  down = false;
  deadlines = ages;
  vi.stubEnv("DATABASE_URL", "postgres://test");
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
  const { getHomeData } = await import("./index");
  const clock = async () => (await (await import("@/app/api/visit-clock/route")).GET()).json();
  return { getHomeData, clock };
}
const at = (ms: number) => vi.setSystemTime(START + ms);
const every = (step: number, count: number) => Array.from({ length: count }, (_, i) => START + (i + 1) * step);

describe("home lists past their age", () => {
  it("are read again once, then shared", async () => {
    const { getHomeData } = await setup([START + HOUR]);
    expect((await getHomeData()).counts.total).toBe(1);
    at(HOUR - 60_000);
    expect((await getHomeData()).counts.total).toBe(1);
    at(HOUR);
    expect((await getHomeData()).counts.total).toBe(2);
    expect((await getHomeData()).counts.total).toBe(2);
    expect(reads).toBe(2);
  });

  it("cost one read after many quiet deadlines, however many visitors follow", async () => {
    const { getHomeData, clock } = await setup(every(HOUR, 24));
    // Twelve entries, one per deadline, as separate visits would have left them.
    for (let i = 0; i < 12; i++) {
      at(i * HOUR);
      await getHomeData();
    }
    at(20 * HOUR + 1);
    const before = reads;
    for (let i = 0; i < 10; i++) expect((await getHomeData()).freshUntil).toBe(START + 21 * HOUR);
    expect((await clock()).syncedAt).toBeTruthy();
    expect(reads).toBe(before + 1);
  });

  it("follow more than five deadlines inside one half hour", async () => {
    const { getHomeData, clock } = await setup(every(60_000, 25));
    for (let i = 0; i <= 8; i++) {
      at(i * 60_000);
      const home = await getHomeData();
      expect(home.status.snapshotAt).toBeUndefined();
      expect(home.freshUntil).toBeGreaterThan(Date.now());
    }
    const before = reads;
    await getHomeData();
    expect((await clock()).syncedAt).toBeTruthy();
    expect(reads).toBe(before);
  });

  it("give the snapshot, not the aged rows, when the refill fails, and recover", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { getHomeData, clock } = await setup([START + HOUR]);
    await getHomeData();
    down = true;
    at(HOUR);
    for (let i = 0; i < 5; i++) expect((await getHomeData()).status.snapshotAt).toBeTruthy();
    expect((await clock()).syncedAt).toBeNull();
    expect(reads).toBe(2);
    down = false;
    at(HOUR + 61_000);
    expect((await getHomeData()).status.snapshotAt).toBeUndefined();
    expect((await clock()).syncedAt).toBeTruthy();
    expect(reads).toBe(3);
  });
});
