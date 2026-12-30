import { beforeEach, describe, expect, it, vi } from "vitest";

const getStatus = vi.fn();
const getHomeData = vi.fn();
vi.mock("@/lib/data", () => ({ getStatus: () => getStatus(), getHomeData: () => getHomeData() }));

const row = { id: "a", href: "/events/a", title: "A", verdict: "act_now", ladder: { exploited: "confirmed" } };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const ask = async () => (await (await import("./route")).GET()).json();

beforeEach(() => {
  getHomeData.mockReset().mockResolvedValue({ status: {}, top: [{ rank: 1, row }], changed: [] });
  getStatus.mockReset().mockResolvedValue({ mode: "live", eventsSyncAt: ago(20) });
});

describe("GET /api/visit-clock", () => {
  it("gives the sync time and the listed rows while the sync is recent", async () => {
    const out = await ask();
    expect(out.syncedAt).toBeTruthy();
    expect(out.rows).toBe('[["a","act_now",null,"confirmed"]]');
  });

  it.each([
    ["a late sync", { mode: "live", eventsSyncAt: ago(121) }],
    ["a sync time from the future", { mode: "live", eventsSyncAt: ago(-10) }],
    ["no sync time", { mode: "live", eventsSyncAt: null }],
    ["the snapshot", { mode: "live", eventsSyncAt: ago(1), snapshotAt: ago(1) }],
    ["sample data", { mode: "sample", eventsSyncAt: ago(1) }],
  ])("says not current for %s, without reading the home data", async (_, status) => {
    getStatus.mockResolvedValue(status);
    expect((await ask()).syncedAt).toBeNull();
    expect(getHomeData).not.toHaveBeenCalled();
  });

  it("says not current when the cached lists have aged", async () => {
    getHomeData.mockResolvedValue({ status: {}, freshUntil: Date.now() - 1, top: [{ rank: 1, row }], changed: [] });
    expect((await ask()).syncedAt).toBeNull();
  });

  it("answers not current, never an error, when a read fails", async () => {
    getStatus.mockRejectedValue(new Error("down"));
    expect((await ask()).syncedAt).toBeNull();
  });
});
