import { describe, expect, it } from "vitest";
import { publicDataChanged } from "./cache-policy";
import type { EventsRunResult } from "./events-run";

const quiet: EventsRunResult = {
  ok: true,
  durationMs: 1,
  titlesRefreshed: 0,
  considered: 180,
  created: 0,
  updated: 0,
  unchanged: 180,
  verdictChanges: 0,
  observationsAttached: 0,
  eventsHidden: 0,
  earlyCandidates: 0,
  earlyDeferred: 0,
  earlySkippedNoAge: 0,
};

describe("publicDataChanged", () => {
  it("keeps the cache when the sync changed nothing, even with new unattached observations", () => {
    expect(publicDataChanged([{ observationsNew: 12 }], quiet)).toBe(false);
  });
  it("expires the cache when an event was created, updated, hidden or retitled", () => {
    expect(publicDataChanged([], { ...quiet, created: 1 })).toBe(true);
    expect(publicDataChanged([], { ...quiet, updated: 2 })).toBe(true);
    expect(publicDataChanged([], { ...quiet, eventsHidden: 1 })).toBe(true);
    expect(publicDataChanged([], { ...quiet, titlesRefreshed: 1 })).toBe(true);
  });
  it("expires the cache when evidence was attached to an event", () => {
    expect(publicDataChanged([], { ...quiet, observationsAttached: 3 })).toBe(true);
  });
  it("falls back to new observations when the sync failed or did not run", () => {
    const failed: EventsRunResult = { ok: false, durationMs: 1, error: "boom" };
    expect(publicDataChanged([{ observationsNew: 1 }], failed)).toBe(true);
    expect(publicDataChanged([{ observationsNew: 0 }], failed)).toBe(false);
    expect(publicDataChanged([{ observationsNew: 1 }], null)).toBe(true);
  });
});
