import { compareVisit, inRange, parseStored, type Clock, type ShownRecord, type VisitView } from "./since";
import { transact, type Transact } from "./store";

// The browser side of the comparison: ask the server, then read and save. Nothing is written for a
// load the page has dropped, or one that a "Forget my visit" in any tab overtook.

export async function readClock(signal: AbortSignal): Promise<Clock | null> {
  try {
    const res = await fetch("/api/visit-clock", { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
    const c = (await res.json()) as Clock;
    return res.ok && inRange(c.now) ? c : null;
  } catch {
    return null;
  }
}

/** Null when the load must leave no trace. */
export async function loadVisit(
  records: ShownRecord[],
  signal: AbortSignal,
  store: Transact = transact,
  clockRead: (signal: AbortSignal) => Promise<Clock | null> = readClock,
): Promise<VisitView | null> {
  try {
    const before = await store((state) => ({ out: state }));
    const clock = await clockRead(signal);
    return await store<VisitView | null>((state) => {
      // Forgotten while we waited, here or in another tab, or cleared by the browser.
      if (signal.aborted || state.resets !== before.resets || (before.visit !== null && state.visit === null)) return { out: null };
      const { view, save } = compareVisit(parseStored(state.visit), records, clock);
      return { next: save ? { resets: state.resets, visit: JSON.stringify(save) } : undefined, out: view };
    });
  } catch {
    // Storage missing or refused: no comparison, and nothing saved.
    return { kind: "hidden" };
  }
}

/** Removes the saved visit. False when the browser would not. */
export async function forgetVisit(store: Transact = transact): Promise<boolean> {
  try {
    await store((state) => ({ next: { resets: state.resets + 1, visit: null }, out: null }));
    return true;
  } catch {
    return false;
  }
}
