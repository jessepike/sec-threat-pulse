import { describe, expect, it } from "vitest";
import { forgetVisit, loadVisit } from "./load";
import { rowsKey, VISIT_KEY, type Clock, type ShownRecord } from "./since";

const records: ShownRecord[] = [{ id: "a", href: "/events/a", title: "A", action: "", verdict: "act_now", tier: null, exploited: "reported" }];
const clock = (): Clock => ({ now: Date.now(), syncedAt: new Date(Date.now() - 60_000).toISOString(), rows: rowsKey(records) });

function setup() {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) } as Storage;
  let answer!: () => void;
  const pending = new Promise<Clock>((resolve) => (answer = () => resolve(clock())));
  const stop = new AbortController();
  const load = () => loadVisit(records, stop.signal, () => store, () => pending);
  return { data, store, stop, load, answer };
}

describe("loadVisit", () => {
  it("saves once the server answers", async () => {
    const t = setup();
    const done = t.load();
    t.answer();
    expect(await done).toEqual({ kind: "hidden" });
    expect(t.data.has(VISIT_KEY)).toBe(true);
  });

  it("writes nothing after the page dropped it", async () => {
    const t = setup();
    const done = t.load();
    t.stop.abort();
    t.answer();
    expect(await done).toBeNull();
    expect(t.data.size).toBe(0);
  });

  it("does not save over a forget in this tab, even on a first visit", async () => {
    const t = setup();
    const done = t.load();
    forgetVisit(() => t.store);
    t.answer();
    expect(await done).toBeNull();
    expect(t.data.size).toBe(0);
  });

  it("does not save over a visit cleared elsewhere while it waited", async () => {
    const t = setup();
    t.data.set(VISIT_KEY, "saved");
    const done = t.load();
    t.data.clear();
    t.answer();
    expect(await done).toBeNull();
    expect(t.data.size).toBe(0);
  });

  it("hears a forget from another tab", async () => {
    const t = setup();
    const done = t.load();
    const other = new BroadcastChannel("stp-visit");
    other.postMessage("forget");
    await new Promise((r) => setTimeout(r, 50));
    other.close();
    t.answer();
    expect(await done).toBeNull();
    expect(t.data.size).toBe(0);
  });
});
