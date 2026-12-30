import { afterEach, describe, expect, it, vi } from "vitest";

// Entries never expire here: the worst case for a quiet stretch.
const cache = new Map<string, unknown>();
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, key: string[]) => async () => {
    if (!cache.has(key.join())) cache.set(key.join(), await fn());
    return cache.get(key.join());
  },
}));
let reads = 0;
vi.mock("./db", async (orig) => ({
  ...(await orig<typeof import("./db")>()),
  dbHomeEvents: async () => {
    reads += 1;
    return { counts: { act_now: 0, watch: 0, low: 0, total: reads }, items: [], changed: [], freshUntil: Date.now() + 3_600_000 };
  },
  dbKevCounts: async () => ({ d7: 0, d30: 0 }),
  dbKevWeeks: async () => [],
  dbStatus: async () => ({ mode: "live", lastRunAt: null, nextRunAt: null, progress: null, runsPerDay: "", sourceCount: 1 }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("home lists past their age", () => {
  it("are read again once, then shared", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://test");
    vi.useFakeTimers({ now: new Date("2026-12-20T12:00:00Z"), toFake: ["Date"] });
    const { getHomeData } = await import("./index");
    expect((await getHomeData()).counts.total).toBe(1);
    vi.setSystemTime(new Date("2026-12-20T12:59:00Z"));
    expect((await getHomeData()).counts.total).toBe(1);
    vi.setSystemTime(new Date("2026-12-20T13:00:00Z"));
    expect((await getHomeData()).counts.total).toBe(2);
    expect((await getHomeData()).counts.total).toBe(2);
    expect(reads).toBe(2);
  });
});
