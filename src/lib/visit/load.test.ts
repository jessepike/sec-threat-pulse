import { describe, expect, it } from "vitest";
import { forgetVisit, loadVisit } from "./load";
import { rowsKey, type Clock, type ShownRecord } from "./since";
import type { Transact, VisitState } from "./store";

const records: ShownRecord[] = [{ id: "a", href: "/events/a", title: "A", action: "", verdict: "act_now", tier: null, exploited: "reported" }];
const clock = (): Clock => ({ now: Date.now(), syncedAt: new Date(Date.now() - 60_000).toISOString(), rows: rowsKey(records) });

/** One store shared by every "tab", a step at a time, as an IndexedDB transaction is. */
function shared() {
  let state: VisitState = { resets: 0, visit: null };
  const store: Transact = async (step) => {
    const r = step(state);
    if (r.next) state = r.next;
    return r.out;
  };
  return { store, read: () => state, clear: () => (state = { resets: 0, visit: null }) };
}

/** A load whose server answer is held until `answer` is called. */
function tab(store: Transact) {
  let answer!: () => void;
  const pending = new Promise<Clock>((resolve) => (answer = () => resolve(clock())));
  const stop = new AbortController();
  return { stop, answer, done: loadVisit(records, stop.signal, store, () => pending) };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("loadVisit", () => {
  it("saves once the server answers", async () => {
    const s = shared();
    const a = tab(s.store);
    a.answer();
    expect(await a.done).toEqual({ kind: "hidden" });
    expect(s.read().visit).toBeTruthy();
  });

  it("writes nothing after the page dropped it", async () => {
    const s = shared();
    const a = tab(s.store);
    a.stop.abort();
    a.answer();
    expect(await a.done).toBeNull();
    expect(s.read().visit).toBeNull();
  });

  it("does not save a delayed first visit over a forget, with nothing saved to remove", async () => {
    const s = shared();
    const a = tab(s.store);
    await tick();
    expect(await forgetVisit(s.store)).toBe(true);
    a.answer();
    expect(await a.done).toBeNull();
    expect(s.read()).toEqual({ resets: 1, visit: null });
  });

  it("holds through repeated forgets, then saves the next visit", async () => {
    const s = shared();
    const a = tab(s.store);
    await tick();
    await forgetVisit(s.store);
    const b = tab(s.store);
    await tick();
    await forgetVisit(s.store);
    a.answer();
    b.answer();
    expect([await a.done, await b.done]).toEqual([null, null]);
    expect(s.read()).toEqual({ resets: 2, visit: null });

    const next = tab(s.store);
    next.answer();
    await next.done;
    expect(s.read().visit).toBeTruthy();
  });

  it("does not save over a visit the browser cleared while it waited", async () => {
    const s = shared();
    const first = tab(s.store);
    first.answer();
    await first.done;
    const a = tab(s.store);
    await tick();
    s.clear();
    a.answer();
    expect(await a.done).toBeNull();
    expect(s.read().visit).toBeNull();
  });

  it("saves nothing and reports failure when storage is refused", async () => {
    const refused: Transact = async () => {
      throw new Error("denied");
    };
    const a = tab(refused);
    a.answer();
    expect(await a.done).toEqual({ kind: "hidden" });
    expect(await forgetVisit(refused)).toBe(false);
  });
});
