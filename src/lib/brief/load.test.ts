import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBriefSource } from "./load";

const db = vi.hoisted(() => ({ loadRecords: vi.fn(), changeMarks: vi.fn(), sync: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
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
    vi.stubEnv("DATABASE_URL", "postgres://test");
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.sync.mockResolvedValue({ lastSuccessAt: at });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it("takes counts, changes and priorities from one read, dated by the last sync", async () => {
    const rec = { e: { id: "cve-1", title: "Live flaw", titleOverride: null, tier: "today", vendor: null, product: null, ladder: { exploited: "confirmed" }, rankScore: 1 }, verdict: "act_now", evidenceAt: Date.parse(at), signalAt: Date.parse(at), reports: 2 };
    db.loadRecords.mockResolvedValue([rec]);
    db.changeMarks.mockResolvedValue(new Map([["cve-1", "new"]]));
    const source = (await loadBriefSource())!;
    expect(db.loadRecords).toHaveBeenCalledTimes(1);
    expect(db.changeMarks).toHaveBeenCalledWith({}, ["cve-1"], Date.parse(at));
    expect(source).toMatchObject({ mode: "live", asOf: at, counts: { act_now: 1 }, changes: [{ id: "cve-1", kind: "new" }], priorities: [{ title: "Live flaw" }] });
  });

  it("is a dated archive with no change history during an outage", async () => {
    db.loadRecords.mockRejectedValue(new Error("quota"));
    serve(list);
    const source = (await loadBriefSource())!;
    expect(source).toMatchObject({ mode: "archive", asOf: at, archivedAt: "2026-12-23T19:38:00.000Z", changes: null, counts: { act_now: 1 } });
    expect(source.priorities).toMatchObject([{ title: "Archived flaw", links: [{ label: "Security Threat Pulse event page", url: event.url }] }]);
    expect(source.summary).not.toMatch(/archive/i);
  });

  it("gives nothing when the archive does not match its manifest", async () => {
    db.loadRecords.mockRejectedValue(new Error("quota"));
    serve(list.replace("Archived flaw", "Altered flaw"));
    expect(await loadBriefSource()).toBeNull();
  });
});
