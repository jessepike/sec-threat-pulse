import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ loadRecords: vi.fn(), changeMarks: vi.fn(), sync: vi.fn(), store: new Map<string, unknown>() }));
// The worst case for a cache: it ignores the time bucket and keeps serving its first good entry.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (bucket: number) => Promise<unknown>) => async (bucket: number) => {
    if (!db.store.has("k")) db.store.set("k", await fn(bucket));
    return db.store.get("k");
  },
}));
vi.mock("@/lib/db/client", async (original) => ({ ...(await original<object>()), getDb: () => ({}) }));
vi.mock("@/lib/data/db", async (original) => ({ ...(await original<object>()), loadRecords: db.loadRecords, changeMarks: db.changeMarks }));
vi.mock("@/lib/ingest/health", async (original) => ({ ...(await original<object>()), loadEventsSyncRecord: db.sync }));

const at = "2026-12-23T19:30:00.000Z";
const event = {
  id: "cve-1", url: "https://securitythreatpulse.com/events/cve-1", title: "Archived flaw", verdict: "act_now", tier: "today", rankScore: 1,
  ladder: { exploited: "confirmed" }, cves: [], vendor: null, product: null, summary: null,
  category: { id: "x", label: "X", why: "Why", doThis: "Patch" },
  firstSeenAt: at, updatedAt: at, newestEvidenceAt: at, lastSignalAt: at,
};
const list = JSON.stringify({ snapshotAt: "2026-12-23T19:38:00.000Z", events: [event] });
const status = JSON.stringify({ lastCompleteAt: at });
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

const rec = { e: { id: "cve-1", title: "Live flaw", titleOverride: null, tier: "today", vendor: null, product: null, ladder: { exploited: "confirmed" }, rankScore: 1 }, verdict: "act_now", evidenceAt: Date.parse(at), signalAt: Date.parse(at), reports: 2 };

/** A fresh module each time, so no cooldown carries from one case to the next. */
const loadBriefSource = async () => (await import("./load")).loadBriefSource();

function serve(events: string) {
  const files: Record<string, string> = {
    "manifest.json": JSON.stringify({ files: { "events.json": { sha256: hash(list) }, "status.json": { sha256: hash(status) } } }),
    "events.json": events,
    "status.json": status,
  };
  vi.stubGlobal("fetch", async (url: string) => new Response(files[url.split("/").pop()!]));
}

describe("board brief source", () => {
  beforeEach(() => {
    vi.resetModules();
    db.store.clear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(at) + 10 * 60_000);
    vi.stubEnv("DATABASE_URL", "postgres://test");
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.sync.mockResolvedValue({ lastSuccessAt: at });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it("takes counts, changes and priorities from one read, dated by the last sync", async () => {
    db.loadRecords.mockResolvedValue([rec]);
    db.changeMarks.mockResolvedValue(new Map([["cve-1", "new"]]));
    const source = (await loadBriefSource())!;
    expect(db.loadRecords).toHaveBeenCalledTimes(1);
    expect(db.changeMarks).toHaveBeenCalledWith({}, ["cve-1"], Date.parse(at), Date.parse(at));
    expect(source).toMatchObject({ mode: "live", asOf: at, stale: false, counts: { act_now: 1 }, changes: [{ id: "cve-1", kind: "new" }], priorities: [{ title: "Live flaw" }] });
  });

  it("marks steps without a source by kind, and never hides evidence", async () => {
    const make = (id: string, kind: string, ladder: object) => ({ ...rec, e: { ...rec.e, id, kind, ladder } });
    db.loadRecords.mockResolvedValue([make("v", "vulnerability", { exploited: "confirmed", damage: "reported" }), make("i", "incident", { exploited: "confirmed" })]);
    db.changeMarks.mockResolvedValue(new Map());
    const out = (await loadBriefSource())!.priorities;
    const [vuln, incident] = ["v", "i"].map((id) => out.find((p) => p.id === id)!);
    const states = (p: typeof vuln) => p.steps.map((s) => s.state);
    expect(states(vuln)).toEqual(["none", "untracked", "none", "confirmed", "reported"]);
    expect(states(incident)).toEqual(["none", "none", "none", "confirmed", "none"]);
  });

  it("carries the first changes and any changed priority, with the full total", async () => {
    // Sorted as the records are: eleven changed Watch events ahead of the one priority.
    const watch = Array.from({ length: 11 }, (_, i) => ({ ...rec, verdict: "watch", e: { ...rec.e, id: `w${i}` } }));
    db.loadRecords.mockResolvedValue([...watch, rec]);
    db.changeMarks.mockResolvedValue(new Map([...watch, rec].map((r) => [r.e.id, "changed"])));
    const source = (await loadBriefSource())!;
    expect(source.changesTotal).toBe(12);
    expect(source.changes!.map((c) => c.id)).toEqual([...watch.slice(0, 10).map((r) => r.e.id), "cve-1"]);
  });

  it("does not let an expired cached read hide an outage", async () => {
    db.loadRecords.mockResolvedValue([rec]);
    db.changeMarks.mockResolvedValue(new Map());
    const { loadBriefSource: load } = await import("./load");
    expect((await load())!.mode).toBe("live");
    db.loadRecords.mockRejectedValue(new Error("quota"));
    serve(list);
    vi.setSystemTime(Date.now() + 29 * 60_000);
    expect((await load())!.mode).toBe("live");
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect((await load())!.mode).toBe("archive");
  });

  it("marks live data stale after an hour without a sync", async () => {
    db.loadRecords.mockResolvedValue([rec]);
    db.changeMarks.mockResolvedValue(new Map());
    vi.setSystemTime(Date.parse(at) + 61 * 60_000);
    expect(await loadBriefSource()).toMatchObject({ mode: "live", stale: true });
  });

  it("is a dated archive with no change history during an outage", async () => {
    db.loadRecords.mockRejectedValue(new Error("quota"));
    serve(list);
    const source = (await loadBriefSource())!;
    expect(source).toMatchObject({ mode: "archive", asOf: at, archivedAt: "2026-12-23T19:38:00.000Z", changes: null, counts: { act_now: 1 } });
    expect(source.priorities[0].steps.map((s) => s.state)).toEqual(["none", "untracked", "none", "confirmed", "untracked"]);
    expect(source.priorities).toMatchObject([{ title: "Archived flaw", links: [{ label: "Security Threat Pulse event page", url: event.url }] }]);
    expect(source.summary).toBe("Recent: 1 Act now flaw had attack reports in the 30 days to 2026-12-23. 1 of them was in the most urgent tier on that date.");
    expect(JSON.stringify(source)).not.toMatch(/marked today|TODAY/);
  });

  it("gives nothing when the archive does not match its manifest", async () => {
    db.loadRecords.mockRejectedValue(new Error("quota"));
    serve(list.replace("Archived flaw", "Altered flaw"));
    expect(await loadBriefSource()).toBeNull();
  });
});
