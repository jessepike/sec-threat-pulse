import { describe, expect, it } from "vitest";
import { compareVisit, parseStored, rowsKey, VISIT_GAP_MS, type Clock, type ShownRecord, type Stored } from "./since";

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
type Over = Partial<Clock>;
const run = (stored: Stored | null, now: number, records: ShownRecord[], over: Over = {}) =>
  compareVisit(stored, records, { now, syncedAt: new Date(now - 60_000).toISOString(), rows: rowsKey(records), ...over });
const first = () => run(null, T0, [rec("a"), rec("b")]).save!;
const visit = (stored: Stored, now: number, records: ShownRecord[], over: Over = {}) => run(stored, now, records, over);

describe("compareVisit", () => {
  it("shows nothing on a first visit and saves what was shown", () => {
    const r = run(null, T0, [rec("a")]);
    expect(r.view.kind).toBe("hidden");
    expect(Object.keys(r.save!.latest.records)).toEqual(["a"]);
  });

  it("reports no change on a later visit with the same records", () => {
    expect(visit(first(), LATER, [rec("a"), rec("b")]).view).toEqual({ kind: "compared", since: T0, gone: 0, changes: [] });
  });

  it("names verdict, exploitation and tier changes, and records that entered or left the page", () => {
    const { view } = visit(first(), LATER, [rec("a", { exploited: "confirmed", tier: "today" }), rec("c")]);
    expect(view).toMatchObject({ kind: "compared", gone: 1 });
    if (view.kind !== "compared") return;
    expect(view.changes.map((c) => [c.record.id, c.what])).toEqual([
      ["a", ["Exploitation: reported to confirmed", "Urgency: now marked Today"]],
      ["c", ["New to this list"]],
    ]);
    const down = visit(first(), LATER, [rec("a", { verdict: "watch", tier: null }), rec("b")]).view;
    expect(down.kind === "compared" && down.changes[0].what).toEqual(["Verdict: Act now to Watch"]);
  });

  it("compares with the previous visit only: A, then B, then A again", () => {
    const b = visit(first(), LATER, [rec("b", { exploited: "confirmed" })]).save!;
    expect(Object.keys(b.latest.records)).toEqual(["b"]);
    const { view } = visit(b, LATER + 86_400_000, [rec("a"), rec("b")]);
    expect(view.kind === "compared" && view.changes.map((c) => [c.record.id, c.what])).toEqual([
      ["a", ["New to this list"]],
      ["b", ["Exploitation: confirmed to reported"]],
    ]);
  });

  it("keeps the same comparison across a reload within one visit", () => {
    const changed = [rec("a", { exploited: "confirmed" }), rec("b")];
    const second = visit(first(), LATER, changed);
    const reload = visit(second.save!, LATER + 60_000, changed);
    expect(reload.view).toEqual(second.view);
    const next = visit(reload.save!, LATER + 60_000 + VISIT_GAP_MS + 1, changed);
    expect(next.view.kind === "compared" && next.view.changes).toEqual([]);
  });

  it("holds the 30 minute gap through reloads and updates", () => {
    const changed = [rec("a", { exploited: "confirmed" }), rec("b")];
    const soon = visit(first(), T0 + 5 * 60_000, changed);
    expect(soon.view.kind).toBe("hidden");
    const again = visit(soon.save!, T0 + 30 * 60_000, changed);
    expect(again.view.kind).toBe("hidden");

    const second = visit(first(), LATER, [rec("a"), rec("b")]).save!;
    const updated = visit(second, LATER + 60_000, changed);
    expect(updated.save!.base).toEqual(second.base);
    expect(updated.view).toMatchObject({ kind: "compared", since: T0 });
  });

  it.each<[string, Over]>([
    ["data that is not current", { syncedAt: null }],
    ["a malformed sync time", { syncedAt: "2026" }],
    ["a page whose list has since moved", { rows: "[]" }],
    ["a late sync", { syncedAt: new Date(LATER - 3 * 3_600_000).toISOString() }],
    ["a sync ahead of the server time", { syncedAt: new Date(LATER + 3_600_000).toISOString() }],
    ["an impossible server time", { now: 1e300 }],
    ["no server time", { now: NaN }],
  ])("pauses and leaves the saved visit alone for %s", (_, over) => {
    expect(visit(first(), LATER, [rec("a", { exploited: "confirmed" })], over)).toEqual({ view: { kind: "paused" }, save: null });
  });

  it("pauses on an older sync than the saved one", () => {
    const older = { syncedAt: new Date(T0 - 30 * 60_000).toISOString() };
    expect(visit(first(), T0 + 10 * 60_000, [rec("a")], older)).toEqual({ view: { kind: "paused" }, save: null });
  });

  it("orders ids by code unit, the same in every locale", () => {
    const keys = JSON.parse(rowsKey([rec("a"), rec("Z"), rec("ä")])) as [string][];
    expect(keys.map((k) => k[0])).toEqual(["Z", "a", "ä"]);
  });

  it("pauses when the clock cannot be read", () => {
    expect(compareVisit(first(), [rec("a")], null)).toEqual({ view: { kind: "paused" }, save: null });
  });

  it("matches a cached copy of the page in any row order", () => {
    expect(rowsKey([rec("a"), rec("b")])).toBe(rowsKey([rec("b"), rec("a")]));
  });

  it("counts flaws that left, with no changes among the rest", () => {
    expect(visit(first(), LATER, [rec("a")]).view).toEqual({ kind: "compared", since: T0, gone: 1, changes: [] });
    expect(visit(first(), LATER, []).view).toMatchObject({ gone: 2, changes: [] });
  });

  it("starts over from a saved visit dated in the future", () => {
    const ahead = run(null, LATER, [rec("a")]).save!;
    const r = run(ahead, T0, [rec("a")]);
    expect(r.view.kind).toBe("hidden");
    expect(r.save?.latest.seenAt).toBe(T0);
    const badBase = run({ ...first(), base: ahead.latest }, T0 + 60_000, [rec("a"), rec("b")]);
    expect(badBase.view.kind).toBe("hidden");
  });

  it("stays quiet when there is nothing saved and the data is not current", () => {
    expect(run(null, T0, [rec("a")], { syncedAt: null })).toEqual({ view: { kind: "hidden" }, save: null });
  });
});

describe("parseStored", () => {
  it("rejects times no date can hold", () => {
    for (const seenAt of [-1, 0, 1e300, "1", null]) {
      const bad = first();
      expect(parseStored(JSON.stringify({ ...bad, latest: { ...bad.latest, seenAt } }))).toBeNull();
    }
  });

  it("round trips a saved visit and rejects anything else", () => {
    expect(parseStored(JSON.stringify(first()))).toEqual(first());
    for (const bad of [null, "", "{", "[]", '{"v":2}', JSON.stringify({ v: 1, base: null, latest: { at: "x", seenAt: 1, records: {} } })])
      expect(parseStored(bad)).toBeNull();
  });
});
