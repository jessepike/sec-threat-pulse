import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "@/lib/fallback/snapshot";
import { briefFeed } from "@/lib/feed";
import list from "@/lib/fallback/__fixtures__/events.json";
import { briefCacheControl, createBriefReader, DB_COOLDOWN_MS, PUBLICATION_MAX_AGE_MS } from "./brief";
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("brief reader", () => {
  it("serves a fresh publication without a database call, with its age and coverage", async () => {
    const live = vi.fn(async () => liveBrief);
    const b = (await createBriefReader({ live, publication: async () => snapAt(600_000) })())!;
    expect(live).not.toHaveBeenCalled();
    expect(b.generatedAt).toBe(iso(NOW - 600_000));
    expect(b.asOf).toBe(iso(NOW - 600_000));
    expect(b.snapshotAt).toBe(b.generatedAt);
    expect(b.publication).toMatchObject({ reason: "fresh", ageSeconds: 600, coverage: { events: 6, sourcesTotal: 37, sourcesOk: 36 } });
    expect(briefCacheControl(b)).toContain("s-maxage=300,");
  });

  it("gives HTTP caches only what is left of the 30 minutes", async () => {
    const b = (await createBriefReader({ live: async () => liveBrief, publication: async () => snapAt(STALE - 40_000) })())!;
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
  ])("prefers the database when the publication is %s", async (_why, snap) => {
    const b = (await createBriefReader({ live: async () => liveBrief, publication: async () => snap })())!;
    expect(b).toMatchObject({ weekLine: "live", generatedAt: iso(NOW), asOf: iso(NOW) });
    expect(b.publication).toBeUndefined();
    expect(b.snapshotAt).toBeUndefined();
    expect(briefCacheControl(b)).toBeNull();
  });

  it("uses the database when the publication cannot be verified, and throws when both fail", async () => {
    const publication = async () => Promise.reject(new Error("The snapshot list does not match its manifest."));
    expect((await createBriefReader({ live: async () => liveBrief, publication })())?.weekLine).toBe("live");
    await expect(createBriefReader({ live: async () => Promise.reject(new Error("db down")), publication })()).rejects.toThrow("db down");
  });

  it("serves a stale publication through an outage without retrying until the cooldown ends, then recovers", async () => {
    let up = false;
    const live = vi.fn(async () => {
      if (!up) throw new Error("HTTP 402");
      return liveBrief;
    });
    const read = createBriefReader({ live, publication: async () => snapAt(STALE) });
    for (let i = 0; i < 3; i++) expect((await read())?.publication?.reason).toBe("database_unavailable");
    expect(live).toHaveBeenCalledTimes(1);
    up = true;
    vi.setSystemTime(NOW + DB_COOLDOWN_MS);
    expect((await read())?.publication).toBeUndefined();
    expect(live).toHaveBeenCalledTimes(2);
  });

  it("never replaces a database answer because the publication file is newer", async () => {
    const cached = { ...liveBrief, generatedAt: iso(NOW - 2 * STALE), asOf: iso(NOW - 2 * STALE) };
    const publication = async () => snapAt(0, { status: status(3 * STALE) });
    const b = await createBriefReader({ live: async () => liveBrief, cache: () => async () => cached, publication })();
    expect(b).toEqual(cached);
  });

  it("keeps a newer database answer over an older publication in an outage", async () => {
    let up = true;
    const live = async () => (up ? liveBrief : Promise.reject(new Error("HTTP 402")));
    const read = createBriefReader({ live, publication: async () => snapAt(STALE) });
    const first = await read();
    expect(briefCacheControl(first!)).toBeNull();
    up = false;
    for (let i = 0; i < 2; i++) {
      const b = (await read())!;
      expect(b).toEqual({ ...first, held: { reason: "database_unavailable" } });
      expect(briefCacheControl(b)).toBe("public, max-age=0, s-maxage=60, must-revalidate");
    }
  });

  it("holds the last answer when the database fails and there is no publication", async () => {
    let up = true;
    const live = async () => (up ? liveBrief : Promise.reject(new Error("HTTP 402")));
    const read = createBriefReader({ live, publication: async () => Promise.reject(new Error("GitHub is down")) });
    await read();
    up = false;
    expect((await read())?.held).toEqual({ reason: "database_unavailable" });
  });

  it("serves newer published data over a database that answers but is frozen", async () => {
    const frozen = { ...liveBrief, asOf: iso(NOW - 6 * 86_400_000) };
    const b = (await createBriefReader({ live: async () => frozen, publication: async () => snapAt(2 * STALE) })())!;
    expect(b).toMatchObject({ asOf: iso(NOW - 2 * STALE), publication: { reason: "newer_data" } });
  });

  it("never calls a missing sync time current", async () => {
    const live = async () => ({ ...liveBrief, asOf: null });
    const b = (await createBriefReader({ live, publication: async () => snapAt(STALE) })())!;
    expect(b.asOf).toBeNull();
    expect(briefFeed(b)).toContain("The time of this data is unknown.");
    const p = (await createBriefReader({ live: async () => Promise.reject(new Error("db down")), publication: async () => snapAt(STALE, { status: null }) })())!;
    expect(p.asOf).toBeNull();
  });

  it("dates an old outage answer to the week of its data", async () => {
    const age = 9 * 86_400_000;
    const b = (await createBriefReader({ live: async () => Promise.reject(new Error("HTTP 402")), publication: async () => snapAt(age) })())!;
    expect(b).toMatchObject({ week: "2026-11-23", weekOf: "Nov 23, 2026", asOf: iso(NOW - age) });
    expect(briefFeed(b)).toContain(`Data as of ${iso(NOW - age)}.`);
    expect(briefFeed(b)).toContain("week-2026-11-23");
  });

  it("does not serve a publication that cannot be dated", async () => {
    const read = createBriefReader({ live: async () => Promise.reject(new Error("db down")), publication: async () => snapAt(-60_000) });
    await expect(read()).rejects.toThrow("db down");
  });
});
