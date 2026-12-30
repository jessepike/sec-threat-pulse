import { afterEach, describe, expect, it, vi } from "vitest";

// Entries never expire here: the worst case for a quiet stretch. Calls that arrive together all miss.
const cache = new Map<string, unknown>();
let cacheCalls = 0;
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, key: string[]) => async () => {
    cacheCalls += 1;
    if (!cache.has(key.join())) cache.set(key.join(), await fn());
    return cache.get(key.join());
  },
}));
const HOUR = 3_600_000;
const START = Date.parse("2026-12-20T12:00:00Z");
let reads = 0;
let down = false;
let statusReads = 0;
/** While set, home reads do not answer until it resolves. */
let stall: Promise<void> | null = null;
/** A read that keeps reporting the same passed deadline. */
let stuck: number | null = null;
/** When the lists age out. Each read reports the next one after it. */
let deadlines: number[] = [];
vi.mock("./db", async (orig) => ({
  ...(await orig<typeof import("./db")>()),
  dbHomeEvents: async () => {
    reads += 1;
    const n = reads;
    if (stall) await stall;
    if (down) throw new Error("quota");
    return { counts: { act_now: 0, watch: 0, low: 0, total: n }, items: [], changed: [], freshUntil: stuck ?? deadlines.find((d) => d > Date.now()) ?? null };
  },
  dbKevCounts: async () => ({ d7: 0, d30: 0 }),
  dbKevWeeks: async () => [],
  dbStatus: async () => {
    statusReads += 1;
    if (down) throw new Error("quota");
    return { mode: "live", lastRunAt: null, nextRunAt: null, progress: null, runsPerDay: "", sourceCount: 1, eventsSyncAt: new Date().toISOString() };
  },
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
  stuck = null;
  stall = null;
  statusReads = 0;
  cacheCalls = 0;
  deadlines = ages;
  vi.stubEnv("DATABASE_URL", "postgres://test");
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
  const { getHomeData, getStatus } = await import("./index");
  const clock = async () => (await (await import("@/app/api/visit-clock/route")).GET()).json();
  return { getHomeData, getStatus, clock };
}
const at = (ms: number) => vi.setSystemTime(START + ms);
const every = (step: number, count: number) => Array.from({ length: count }, (_, i) => START + (i + 1) * step);

const burst = <T,>(n: number, call: () => Promise<T>) => Promise.all(Array.from({ length: n }, call));

describe("misses that arrive together", () => {
  it("share one read, while each request still makes its own cache call", async () => {
    const { getStatus, getHomeData } = await setup([START + HOUR]);
    await burst(10, getStatus);
    expect(statusReads).toBe(1);
    expect(cacheCalls).toBe(10);
    await burst(10, getHomeData);
    expect(reads).toBe(1);
    at(HOUR);
    const aged = await burst(10, getHomeData);
    expect(reads).toBe(2);
    expect(aged.every((h) => !h.status.snapshotAt)).toBe(true);
  });

  it("share one failure, then one recovery", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { getStatus, getHomeData } = await setup([]);
    down = true;
    expect((await burst(10, getStatus)).every((s) => s.snapshotAt)).toBe(true);
    expect(statusReads).toBe(1);
    at(61_000);
    expect((await burst(10, getHomeData)).every((h) => h.status.snapshotAt)).toBe(true);
    expect(reads).toBe(1);
    down = false;
    at(122_000);
    expect((await burst(10, getHomeData)).every((h) => !h.status.snapshotAt)).toBe(true);
    expect(reads).toBe(2);
  });
});

describe("a read that does not answer", () => {
  const fakeTimers = () => vi.useFakeTimers({ now: START, toFake: ["Date", "setTimeout", "clearTimeout"] });

  it("releases every caller after 6 seconds, drops the late answer and recovers after the cooldown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { getHomeData, clock } = await setup([]);
    fakeTimers();
    let answer!: () => void;
    stall = new Promise<void>((resolve) => (answer = resolve));
    let settled = false;
    const callers = burst(5, getHomeData).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(5_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await callers).every((h) => h.status.snapshotAt)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    // The query was not cancelled. Its answer arrives and is not cached.
    stall = null;
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect([...cache.keys()].filter((k) => k.startsWith("stp-home"))).toEqual([]);

    // Repeat callers inside the cooldown get the snapshot at once, with no new read.
    expect((await getHomeData()).status.snapshotAt).toBeTruthy();
    expect((await clock()).syncedAt).toBeNull();
    expect(reads).toBe(1);

    await vi.advanceTimersByTimeAsync(60_001);
    const back = await getHomeData();
    expect(back.status.snapshotAt).toBeUndefined();
    expect(back.counts.total).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});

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

  it("show the snapshot past 20 deadlines in one half hour, and read again in the next", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { getHomeData } = await setup(every(60_000, 40));
    const shown: boolean[] = [];
    for (let i = 0; i < 30; i++) {
      at(i * 60_000);
      const home = await getHomeData();
      shown.push(!home.status.snapshotAt);
      if (!home.status.snapshotAt) expect(home.freshUntil).toBeGreaterThan(Date.now());
    }
    expect(shown.slice(0, 21).every(Boolean)).toBe(true);
    expect(shown.at(-1)).toBe(false);
    const before = reads;
    await getHomeData();
    expect(reads).toBe(before);
    at(30 * 60_000);
    const next = await getHomeData();
    expect(next.status.snapshotAt).toBeUndefined();
    expect(next.freshUntil).toBeGreaterThan(Date.now());
  });

  it("stop at a deadline that does not move on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { getHomeData } = await setup([]);
    stuck = START - 1;
    expect((await getHomeData()).status.snapshotAt).toBeTruthy();
    // The first entry, the half hour's entry, and one step that shows no progress.
    expect(reads).toBe(3);
  });
});
