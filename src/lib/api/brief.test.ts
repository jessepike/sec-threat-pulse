import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "@/lib/fallback/snapshot";
import { briefFeed } from "@/lib/feed";
import list from "@/lib/fallback/__fixtures__/events.json";
import { briefCacheControl, createBriefReader, DB_COOLDOWN_MS, LIVE_MAX_AGE_MS, PUBLICATION_MAX_AGE_MS } from "./brief";
import type { ApiEventSummary, LiveBrief } from "./v1";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const status = (age: number, over: object = {}) => ({ lastCompleteAt: iso(NOW - age), state: "ok", rulesVersion: "v3", sources: { total: 37, ok: 36, failing: 0, stale: 0 }, ...over });
const snapAt = (age: number, over: Partial<Snapshot> = {}): Snapshot => ({
  snapshotAt: iso(NOW - age),
  rulesVersion: "v3",
  events: list.events as unknown as ApiEventSummary[],
  status: status(age),
  hashes: {},
  ...over,
});
const liveBrief: LiveBrief = { asOf: iso(NOW), week: "2026-11-30", weekOf: "Nov 30, 2026", weekLine: "live", rulesVersion: "v3", actNowRecent: 0, top: [] };
const STALE = PUBLICATION_MAX_AGE_MS;
const down = async () => Promise.reject(new Error("HTTP 402"));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("brief reader with a working database", () => {
  it("serves the database even when a newer publication exists, without fetching it", async () => {
    const publication = vi.fn(async () => snapAt(0));
    const frozen = { ...liveBrief, asOf: iso(NOW - 6 * 86_400_000) };
    for (const answer of [frozen, { ...liveBrief, asOf: null }, liveBrief]) {
      const b = (await createBriefReader({ live: async () => answer, publication })())!;
      expect(b).toEqual({ ...answer, generatedAt: iso(NOW) });
      expect(briefCacheControl(b)).toBe("public, max-age=0, s-maxage=300, must-revalidate");
    }
    expect(publication).not.toHaveBeenCalled();
  });

  it("is unavailable, not archived, when no database is configured", async () => {
    expect(await createBriefReader({ live: async () => null, publication: async () => snapAt(0) })()).toBeNull();
  });

  it("gives HTTP caches only what is left of a cached read", async () => {
    const cached = { ...liveBrief, generatedAt: iso(NOW - LIVE_MAX_AGE_MS + 40_000) };
    const b = (await createBriefReader({ live: async () => liveBrief, cache: () => async () => cached })())!;
    expect(briefCacheControl(b)).toBe("public, max-age=0, s-maxage=40, must-revalidate");
  });

  it("keys the cache by 30-minute bucket", async () => {
    const buckets: number[] = [];
    const read = createBriefReader({ live: async () => liveBrief, cache: (inner) => (bucket) => (buckets.push(bucket), inner(bucket)) });
    for (const at of [NOW, NOW + LIVE_MAX_AGE_MS - 1, NOW + LIVE_MAX_AGE_MS]) {
      vi.setSystemTime(at);
      await read();
    }
    expect(buckets[1]).toBe(buckets[0]);
    expect(buckets[2]).toBe(buckets[0] + 1);
  });
});

/** A cache that ignores the key and keeps serving its first answer, as a stale-while-refresh cache does while refreshes fail. */
describe("brief reader behind a cache that returns an expired read", () => {
  const expired = { ...liveBrief, weekLine: "expired, holds a since hidden event", generatedAt: iso(NOW - LIVE_MAX_AGE_MS), asOf: iso(NOW - LIVE_MAX_AGE_MS) };
  const cache = () => async () => expired;

  it("serves a new read instead, one shared by concurrent requests and not kept", async () => {
    const live = vi.fn(async () => liveBrief);
    const read = createBriefReader({ live, cache });
    const answers = await Promise.all([read(), read(), read()]);
    expect(answers.map((b) => b?.weekLine)).toEqual(["live", "live", "live"]);
    expect(live).toHaveBeenCalledTimes(1);
    await read();
    expect(live).toHaveBeenCalledTimes(2);
  });

  it("serves the dated archive when the refresh fails, and leaves the database alone for the cooldown", async () => {
    const live = vi.fn(down);
    const read = createBriefReader({ live, cache, publication: async () => snapAt(STALE) });
    const answers = await Promise.all([read(), read()]);
    answers.push(await read());
    expect(answers.map((b) => b?.publication?.reason)).toEqual(Array(3).fill("database_unavailable"));
    expect(live).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + DB_COOLDOWN_MS);
    await read();
    expect(live).toHaveBeenCalledTimes(2);
  });

  it("is unavailable when the refresh and the archive both fail, without asking again in the cooldown", async () => {
    const live = vi.fn(down);
    const read = createBriefReader({ live, cache, publication: async () => Promise.reject(new Error("GitHub is down")) });
    expect(await read()).toBeNull();
    expect(await read()).toBeNull();
    expect(live).toHaveBeenCalledTimes(1);
  });
});

describe("brief reader in an outage", () => {
  it("still serves a current cached read during the cooldown, without asking the database", async () => {
    let hit: object | null = null;
    const live = vi.fn(down);
    const read = createBriefReader({
      live,
      cache: (inner) => async (bucket) => (hit as Awaited<ReturnType<typeof inner>>) ?? inner(bucket),
      publication: async () => snapAt(STALE),
    });
    expect((await read())?.publication?.reason).toBe("database_unavailable");
    // Another instance has since filled the shared cache.
    hit = { ...liveBrief, weekLine: "corrected", generatedAt: iso(NOW) };
    expect((await read())?.weekLine).toBe("corrected");
    expect(live).toHaveBeenCalledTimes(1);
  });

  it("serves a labeled, dated archive without retrying until the cooldown ends, then recovers", async () => {
    let up = false;
    const live = vi.fn(async () => (up ? liveBrief : down()));
    const read = createBriefReader({ live, publication: async () => snapAt(STALE) });
    for (let i = 0; i < 3; i++) {
      const b = (await read())!;
      expect(b.publication).toMatchObject({ reason: "database_unavailable", dataAsOf: b.asOf, coverage: { events: 6, sourcesTotal: 37, sourcesOk: 36 } });
      expect(b.weekLine).toMatch(/^Archive copy made 2026-12-02\. Later corrections may be missing\. /);
      expect(briefCacheControl(b)).toBe("public, max-age=0, s-maxage=60, must-revalidate");
    }
    expect(live).toHaveBeenCalledTimes(1);
    up = true;
    vi.setSystemTime(NOW + DB_COOLDOWN_MS);
    expect((await read())?.publication).toBeUndefined();
    expect(live).toHaveBeenCalledTimes(2);
  });

  it("keeps no answer of its own that could bring back what was since hidden", async () => {
    let up = true;
    const read = createBriefReader({ live: async () => (up ? liveBrief : down()), publication: async () => Promise.reject(new Error("GitHub is down")) });
    expect((await read())?.weekLine).toBe("live");
    up = false;
    expect(await read()).toBeNull();
  });

  it("dates an old answer to the week of its data", async () => {
    const age = 9 * 86_400_000;
    const b = (await createBriefReader({ live: down, publication: async () => snapAt(age) })())!;
    expect(b).toMatchObject({ week: "2026-11-23", weekOf: "Nov 23, 2026", asOf: iso(NOW - age) });
    expect(briefFeed(b)).toContain(`Data as of ${iso(NOW - age)}.`);
    expect(briefFeed(b)).toContain("week-2026-11-23");
  });

  it.each([
    ["has no status", null],
    ["says it completed after it was taken", status(-60_000)],
  ])("never calls data current when the publication %s", async (_why, s) => {
    const b = (await createBriefReader({ live: down, publication: async () => snapAt(STALE, { status: s }) })())!;
    expect(b.asOf).toBeNull();
    expect(b.publication?.dataAsOf).toBeNull();
    expect(briefFeed(b)).toContain("The time of this data is unknown.");
    const said = briefFeed({ ...b, weekLine: `The time of this data is unknown. ${b.weekLine}` });
    expect(said.split("The time of this data is unknown.")).toHaveLength(2);
  });

  it.each([
    ["cannot be verified", async () => Promise.reject(new Error("The snapshot list does not match its manifest."))],
    ["is dated in the future", async () => snapAt(-60_000)],
    ["cannot be converted", async () => snapAt(0, { events: [null] as unknown as ApiEventSummary[] })],
  ])("is unavailable when the publication %s", async (_why, publication) => {
    expect(await createBriefReader({ live: down, publication })()).toBeNull();
  });
});

describe("publication first (off by default)", () => {
  const on = (snap: Snapshot, live = async () => liveBrief) => createBriefReader({ live, publication: async () => snap, preferPublication: true })();

  it("serves a fresh publication without a database call, for what is left of 30 minutes", async () => {
    const live = vi.fn(async () => liveBrief);
    const b = (await on(snapAt(STALE - 40_000), live))!;
    expect(live).not.toHaveBeenCalled();
    expect(b.publication?.reason).toBe("fresh");
    expect(briefCacheControl(b)).toBe("public, max-age=0, s-maxage=40, must-revalidate");
  });

  it.each([
    ["30 minutes old", snapAt(STALE)],
    ["built under other rules", snapAt(0, { rulesVersion: "v2" })],
    ["labeled with other rules in its status", snapAt(0, { status: status(0, { rulesVersion: "v2" }) })],
    ["missing its status", snapAt(0, { status: null })],
    ["delayed", snapAt(0, { status: status(0, { state: "delayed" }) })],
    ["missing a source", snapAt(0, { status: status(0, { sources: { failing: 1, stale: 0 } }) })],
    ["holding a stale source", snapAt(0, { status: status(0, { sources: { failing: 0, stale: 1 } }) })],
    ["copied from old data", snapAt(0, { status: status(STALE) })],
    ["said to be complete after it was taken", snapAt(60_000, { status: status(0) })],
    ["dated in the future", snapAt(-60_000)],
    ["malformed", snapAt(0, { events: [null] as unknown as ApiEventSummary[] })],
  ])("reads the database when the publication is %s", async (_why, snap) => {
    const b = (await on(snap))!;
    expect(b.weekLine).toBe("live");
    expect(b.publication).toBeUndefined();
  });
});
