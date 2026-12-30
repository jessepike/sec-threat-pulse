import { compareVisit, inRange, parseStored, VISIT_KEY, type Clock, type ShownRecord, type VisitView } from "./since";

// The browser side of the comparison: ask the server, then read and save. Nothing is written for a
// load the page has dropped, or one that a "Forget my visit" overtook.

const CHANNEL = "stp-visit";
/** Counts forgets in this tab. */
let forgets = 0;

const channel = () => (typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL));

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
  storage: () => Storage = () => window.localStorage,
  clockRead: (signal: AbortSignal) => Promise<Clock | null> = readClock,
): Promise<VisitView | null> {
  const mine = forgets;
  let elsewhere = false;
  const other = channel();
  if (other) other.onmessage = () => (elsewhere = true);
  try {
    const before = storage().getItem(VISIT_KEY);
    const clock = await clockRead(signal);
    if (signal.aborted || elsewhere || mine !== forgets) return null;
    const raw = storage().getItem(VISIT_KEY);
    // Cleared while we waited, here or in another tab.
    if (before !== null && raw === null) return null;
    const { view, save } = compareVisit(parseStored(raw), records, clock);
    if (save) storage().setItem(VISIT_KEY, JSON.stringify(save));
    return view;
  } catch {
    // Storage refused (some private windows): no comparison.
    return { kind: "hidden" };
  } finally {
    other?.close();
  }
}

/** False when the browser would not clear it. */
export function forgetVisit(storage: () => Storage = () => window.localStorage): boolean {
  forgets += 1;
  const other = channel();
  other?.postMessage("forget");
  other?.close();
  try {
    storage().removeItem(VISIT_KEY);
    return true;
  } catch {
    return false;
  }
}
