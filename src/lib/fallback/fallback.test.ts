import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiEventDetail, ApiEventSummary } from "@/lib/api/v1";
import { snapshotHealth } from "@/lib/api/health";
import { judgeFreshness } from "../../../scripts/ops/judge-freshness.mjs";
import { loadSnapshot, loadSnapshotEvent, withFallback } from "./snapshot";
import { detailToView, snapshotApiBrief, snapshotApiEvents, snapshotCheckStack, snapshotEventsPage, snapshotHome, snapshotVendorItems, summaryToRow } from "./views";
import list from "./__fixtures__/events.json";
import detail from "./__fixtures__/event.json";
import status from "./__fixtures__/status.json";

// Recorded from the `data` branch snapshot of Dec 2, 2026 (no Low events that day): three Act now, three Watch and one event file.
const events = list.events as unknown as ApiEventSummary[];
const event = detail as unknown as ApiEventDetail;
const NOW = Date.parse("2026-12-02T12:00:00Z");

describe("snapshot views", () => {
  it("builds list rows the pages can show", () => {
    const row = summaryToRow(events[0]);
    expect(row).toMatchObject({ id: events[0].id, href: `/events/${events[0].id}`, verdict: "act_now", tier: "today" });
    expect(row.idsLabel).toMatch(/^CVE-/);
    expect(row.products?.length).toBeGreaterThan(0);
    expect(row.exposure.length).toBeGreaterThan(0);
  });

  it("builds an event page with every rung, the clock and linked sources", () => {
    const v = detailToView(event);
    expect(v.rungs.map((r) => r.rung)).toEqual(["talk", "exposure", "attempts", "exploited", "damage"]);
    expect(v.rungs.find((r) => r.rung === "exploited")?.state).toBe(event.ladder.exploited);
    expect(v.clock?.points.some((p) => p.date)).toBe(true);
    expect(v.sources.length).toBeGreaterThan(0);
    expect(v.sources.every((s) => s.url?.startsWith("http"))).toBe(true);
    expect(v.trackingSince).toBeTruthy();
    expect(v.roles).toEqual([]);
  });

  it("keeps the claimed-only label for exploit code", () => {
    const claimed = { ...event, exploitMaturity: "poc" as const, clock: { ...event.clock, exploitCode: undefined }, evidence: [...event.evidence.filter((x) => x.rung !== "exploit_available"), { rung: "exploit_available", strength: "claimed", title: "PoC repo", url: "https://github.com/x/y", publishedAt: null, source: { id: "github-poc", name: "GitHub", attribution: null } }] };
    const v = detailToView(claimed as ApiEventDetail);
    expect(v.facts.find((f) => f.label === "EXPLOIT CODE")?.value).toMatch(/CLAIMED/);
    expect(v.clock?.points.find((p) => p.key === "exploitCode")?.pending).toBe("CLAIMED");
  });

  it("selects the home list and ranks Act now first", () => {
    const h = snapshotHome(events, NOW);
    expect(h.counts).toEqual({ act_now: 3, watch: 3, low: 0, total: 6 });
    expect(h.top.map((t) => t.row.verdict)).toEqual(["act_now", "act_now", "act_now"]);
    expect(h.weekLine).toMatch(/need action now|needs action now/);
  });

  it("uses the attack-signal time for the 30-day Act now window when the snapshot has it", () => {
    const old = { ...events[0], lastSignalAt: "2026-09-01T00:00:00Z" };
    const recent = { ...events[1], lastSignalAt: "2026-11-30T00:00:00Z" };
    const none = { ...events[2], lastSignalAt: null };
    const ids = snapshotHome([old, recent, none], NOW).top.map((t) => t.row.id);
    // No dated attack report falls back to the newest evidence, as the live list does.
    expect([...ids].sort()).toEqual([recent.id, none.id].sort());
    // Older snapshots without the field fall back to the newest evidence.
    expect(snapshotHome(events.slice(0, 3), NOW).top).toHaveLength(3);
  });

  it("pages and filters the events index", () => {
    const p = snapshotEventsPage(events, "watch", 1);
    expect(p.total).toBe(3);
    expect(p.rows.every((r) => r.verdict === "watch")).toBe(true);
    expect(snapshotEventsPage(events, "all", 1, "SAP").rows.map((r) => r.id)).toContain("kev-2026-11-20-sap-netweaver");
  });

  it("answers the API filters", () => {
    expect(snapshotApiEvents(events, { verdict: "act_now", page: 1, product: null, cve: null, since: null }, 50).total).toBe(3);
    const cve = events[0].cves[0];
    expect(snapshotApiEvents(events, { verdict: null, page: 1, product: null, cve: cve.toLowerCase(), since: null }, 50).events.map((e) => e.id)).toEqual([events[0].id]);
    const paged = snapshotApiEvents(events, { verdict: null, page: 9, product: null, cve: null, since: null }, 4);
    expect(paged).toMatchObject({ total: 6, page: 2, pages: 2 });
    expect(paged.events).toHaveLength(2);
  });

  it("builds the brief and a stack check", () => {
    const b = snapshotApiBrief(events, { week: "2026-11-30", weekOf: "Nov 30, 2026", rulesVersion: "v3" });
    expect(b.top.map((t) => t.rank)).toEqual(b.top.map((_, i) => i + 1));
    expect(b.top.every((t) => t.verdict === "act_now" && t.doThis)).toBe(true);
    const s = snapshotCheckStack(events, ["sap"], 10);
    expect(s.results[0]).toMatchObject({ query: "sap", matched: 1, actNow: 0 });
  });

  it("groups vendors", () => {
    expect(snapshotVendorItems(events).find((v) => v.id === "kev-2026-11-20-sap-netweaver")?.products[0]?.vendorKey).toBe("sap");
  });
});

describe("snapshot health", () => {
  const snap = { snapshotAt: list.snapshotAt, events, status };

  it("reports delayed with the reason, and no source list for the probe to act on", () => {
    const r = snapshotHealth(snap, "Your project has exceeded the compute time quota.", new Date(NOW));
    expect(r.state).toBe("delayed");
    expect(r.summary).toContain("compute time quota");
    expect(r.summary).toContain(list.snapshotAt);
    expect(r.fallback).toEqual({ snapshotAt: list.snapshotAt, reason: "Your project has exceeded the compute time quota." });
    expect(r.sources.list).toEqual([]);
    expect(r.database).toBeNull();
    expect(r.counts.total).toBe(6);
  });

  it("makes the outside probe open a stale alert that names the database", () => {
    const body = snapshotHealth(snap, "compute time quota", new Date(NOW));
    const judged = judgeFreshness({ ok: true, status: 200, body }, new Date(NOW));
    expect(judged.state).toBe("stale");
    expect(judged.reason).toContain("compute time quota");
  });
});

describe("snapshot loader", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Serves the files as GitHub would, with a manifest of their hashes unless `manifestOf` says otherwise. */
  const serve = (files: Record<string, unknown>, manifestOf: Record<string, unknown> = files) => {
    const text = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
    const manifest = { files: Object.fromEntries(Object.entries(manifestOf).map(([k, v]) => [k, { sha256: createHash("sha256").update(text(v)).digest("hex") }])) };
    const all: Record<string, unknown> = { ...files, "manifest.json": manifest };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const key = Object.keys(all).find((k) => url.endsWith(`/${k}`));
        return key ? new Response(text(all[key])) : new Response("missing", { status: 404 });
      }),
    );
  };

  it("reads the list, the status and one event", async () => {
    serve({ "events.json": list, "status.json": status, [`events/${event.id}.json`]: event });
    const s = await loadSnapshot();
    expect(s.snapshotAt).toBe(list.snapshotAt);
    expect(s.events).toHaveLength(6);
    expect(s.status?.lastCompleteAt).toBe(status.lastCompleteAt);
    expect((await loadSnapshotEvent(event.id, s))?.id).toBe(event.id);
    expect(await loadSnapshotEvent("no-such-event", s)).toBeNull();
    expect(await loadSnapshotEvent("../events", s)).toBeNull();
  });

  it("never pairs an event file from another night with the list", async () => {
    const tonight = { "events.json": list, "status.json": status, [`events/${event.id}.json`]: event };
    serve({ ...tonight, [`events/${event.id}.json`]: { ...event, verdict: "watch" } }, tonight);
    const s = await loadSnapshot();
    expect(await loadSnapshotEvent(event.id, s)).toBeNull();
  });

  it("refuses a list that does not match its manifest", async () => {
    serve({ "events.json": list }, { "events.json": { ...list, snapshotAt: "2026-11-01T00:00:00Z" } });
    await expect(loadSnapshot()).rejects.toThrow(/manifest/);
  });

  it.each([
    ["a null event", null],
    ["no ladder", { ...events[0], ladder: undefined }],
    ["cves that are not a list", { ...events[0], cves: "CVE-2026-1" }],
    ["a bad date", { ...events[0], newestEvidenceAt: "soon" }],
    ["a broken product", { ...events[0], affectedProducts: [null] }],
    ["no category", { ...events[0], category: undefined }],
    ["a category without its first step", { ...events[0], category: { ...events[0].category, doThis: undefined } }],
    ["a bad first-seen date", { ...events[0], firstSeenAt: "soon" }],
    ["a bad attack-report date", { ...events[0], lastSignalAt: "soon" }],
    ["a bad deadline", { ...events[0], kevDueDate: "soon" }],
  ])("refuses a list that matches its manifest but holds %s", async (_why, bad) => {
    serve({ "events.json": { ...list, events: [bad] } });
    await expect(loadSnapshot()).rejects.toThrow(/cannot read/);
  });

  it.each([
    ["an evidence date", { evidence: [{ ...event.evidence[0], publishedAt: "soon" }] }],
    ["a clock date", { clock: { disclosed: { date: "soon" } } }],
  ])("refuses an event file with a bad %s", async (_what, over) => {
    serve({ "events.json": list, [`events/${event.id}.json`]: { ...event, ...over } });
    await expect(loadSnapshotEvent(event.id, await loadSnapshot())).rejects.toThrow(/cannot be read/);
  });

  it("refuses an empty snapshot", async () => {
    serve({ "events.json": { snapshotAt: "2026-12-02T00:00:00Z", events: [] } });
    await expect(loadSnapshot()).rejects.toThrow(/no events/);
  });

  it("falls back only when the live read fails, and keeps the live error when both fail", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await withFallback("t", async () => "live", async () => "snap")).toBe("live");
    expect(await withFallback("t", async () => Promise.reject(new Error("db down")), async () => "snap")).toBe("snap");
    await expect(withFallback("t", async () => Promise.reject(new Error("db down")), async () => Promise.reject(new Error("no snapshot")))).rejects.toThrow("db down");
    err.mockRestore();
  });
});
