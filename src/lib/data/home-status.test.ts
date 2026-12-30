import { afterEach, describe, expect, it, vi } from "vitest";

// The home content cache keeps for hours; model it as "never expires" and the status cache as
// "always fresh", which is the worst case for a quiet stretch between real changes.
let statusCalls = 0;
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...a: unknown[]) => unknown, key: string[]) => {
    if (key[0] !== "stp-home") return fn;
    let memo: unknown;
    return async (...a: unknown[]) => (memo ??= await fn(...a));
  },
}));
vi.mock("./db", async (orig) => ({
  ...(await orig<typeof import("./db")>()),
  dbHomeEvents: async () => ({ counts: { act_now: 0, watch: 0, low: 0, total: 0 }, items: [], changed: [], syncedAt: null }),
  dbKevCounts: async () => ({ d7: 0, d30: 0 }),
  dbKevWeeks: async () => [],
  dbStatus: async () => {
    statusCalls += 1;
    return { mode: "live", lastRunAt: `2026-12-15T0${statusCalls}:00:00.000Z`, nextRunAt: null, progress: null, runsPerDay: "4+ RUNS / DAY", sourceCount: 35 };
  },
}));

afterEach(() => vi.unstubAllEnvs());

describe("home page status strip", () => {
  it("reads a fresh status even while the home content comes from cache", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://test");
    const { getHomeData } = await import("./index");
    const first = await getHomeData();
    const second = await getHomeData();
    expect(second.status.lastRunAt).not.toBe(first.status.lastRunAt);
    expect(second.status.lastRunAt).toBe(`2026-12-15T0${statusCalls}:00:00.000Z`);
  });
});
