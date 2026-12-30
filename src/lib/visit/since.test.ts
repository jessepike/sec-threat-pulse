import { describe, expect, it } from "vitest";
import { compareVisit, parseStored, VISIT_GAP_MS, type PageState, type ShownRecord, type Stored } from "./since";

const T0 = Date.parse("2026-12-20T12:00:00Z");
const LATER = T0 + 24 * 3_600_000;
const rec = (id: string, over: Partial<ShownRecord> = {}): ShownRecord => ({
  id,
  href: `/events/${id}`,
  title: id,
  action: "Patch it.",
  verdict: "act_now",
  tier: "now",
  exploited: "reported",
  ...over,
});
const page = (now: number, records: ShownRecord[], over: Partial<PageState> = {}): PageState => ({
  current: true,
  recordsAt: new Date(now - 60_000).toISOString(),
  checkedAt: new Date(now - 60_000).toISOString(),
  records,
  ...over,
});
const first = () => compareVisit(null, page(T0, [rec("a"), rec("b")]), T0).save!;
const visit = (stored: Stored, now: number, records: ShownRecord[], over: Partial<PageState> = {}) => compareVisit(stored, page(now, records, over), now);

describe("compareVisit", () => {
  it("shows nothing on a first visit and saves what was shown", () => {
    const r = compareVisit(null, page(T0, [rec("a")]), T0);
    expect(r.view.kind).toBe("hidden");
    expect(r.save?.latest.shown).toEqual(["a"]);
  });

  it("reports no change on a later visit with the same records", () => {
    expect(visit(first(), LATER, [rec("a"), rec("b")]).view).toEqual({ kind: "compared", since: T0, compared: 2, gone: 0, changes: [] });
  });

  it("names verdict, exploitation and tier changes, and records that entered or left the page", () => {
    const { view } = visit(first(), LATER, [rec("a", { exploited: "confirmed", tier: "today" }), rec("c")]);
    expect(view).toMatchObject({ kind: "compared", gone: 1 });
    if (view.kind !== "compared") return;
    expect(view.changes.map((c) => [c.record.id, c.what])).toEqual([
      ["a", ["Exploitation: reported to confirmed", "Urgency: now marked Today"]],
      ["c", ["Not on this page at your earlier visits"]],
    ]);
    const down = visit(first(), LATER, [rec("a", { verdict: "watch", tier: null }), rec("b")]).view;
    expect(down.kind === "compared" && down.changes[0].what).toEqual(["Verdict: Act now to Watch"]);
  });

  it("does not call a returning record unseen after it left the page for a visit", () => {
    const second = visit(first(), LATER, [rec("a")]).save!;
    const { view } = visit(second, LATER * 1 + 86_400_000, [rec("a"), rec("b")]);
    expect(view.kind === "compared" && view.changes).toEqual([]);
  });

  it("keeps the same comparison across a reload within one visit", () => {
    const changed = [rec("a", { exploited: "confirmed" }), rec("b")];
    const second = visit(first(), LATER, changed);
    const reload = visit(second.save!, LATER + 60_000, changed);
    expect(reload.view).toEqual(second.view);
    const next = visit(reload.save!, LATER + 60_000 + VISIT_GAP_MS + 1, changed);
    expect(next.view.kind === "compared" && next.view.changes).toEqual([]);
  });

  it("compares an update that lands during the first visit", () => {
    const { view } = visit(first(), T0 + 5 * 60_000, [rec("a", { exploited: "confirmed" }), rec("b")]);
    expect(view.kind === "compared" && view.changes.length).toBe(1);
  });

  it.each<[string, Partial<PageState>]>([
    ["sample, snapshot (archive) or delayed data", { current: false }],
    ["no record time", { recordsAt: null }],
    ["an unreadable record time", { recordsAt: "soon" }],
    ["no last run", { checkedAt: null }],
    ["a long-cached copy", { checkedAt: new Date(LATER - 4 * 3_600_000).toISOString() }],
    ["an older copy than the saved one", { recordsAt: new Date(T0 - 3_600_000).toISOString() }],
    ["an empty list", { records: [] }],
  ])("pauses and leaves the saved visit alone for %s", (_, over) => {
    const r = visit(first(), LATER, [rec("a", { exploited: "confirmed" })], over);
    expect(r).toEqual({ view: { kind: "paused" }, save: null });
  });

  it("stays quiet when there is nothing saved and the data is not current", () => {
    expect(compareVisit(null, page(T0, [rec("a")], { current: false }), T0)).toEqual({ view: { kind: "hidden" }, save: null });
  });
});

describe("parseStored", () => {
  it("round trips a saved visit and rejects anything else", () => {
    expect(parseStored(JSON.stringify(first()))).toEqual(first());
    for (const bad of [null, "", "{", "[]", '{"v":2}', JSON.stringify({ v: 1, base: null, latest: { at: "x", seenAt: 1, shown: [], records: {} } })])
      expect(parseStored(bad)).toBeNull();
  });
});
