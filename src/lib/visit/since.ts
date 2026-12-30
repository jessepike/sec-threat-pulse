import type { ActTier } from "@/lib/ladder/rules";
import type { RungState, Verdict } from "@/lib/ladder/types";

// "Since your last visit" for the home page. It compares only the flaws the page showed this
// browser, so a flaw entering the list is never reported as a new event. Pure; the component owns
// storage.

export const VISIT_KEY = "stp.visit.v1";
/** A load this long after the previous one starts a new visit. Sooner is a reload of the same one. */
export const VISIT_GAP_MS = 30 * 60_000;
/** A rendered copy whose last run is older than this is not current, whatever it said when built. */
export const STALE_COPY_MS = 3 * 3_600_000;
const KEEP = 100;

export interface SeenRecord {
  verdict: Verdict;
  tier: ActTier | null;
  exploited: RungState;
}

export interface ShownRecord extends SeenRecord {
  id: string;
  href: string;
  title: string;
  action: string;
}

export interface PageState {
  /** Set by the server only for live data that is neither a snapshot nor delayed. */
  current: boolean;
  /** The last run when these records were read. Orders one copy of the page against another. */
  recordsAt: string | null;
  /** The last run the status strip reports. */
  checkedAt: string | null;
  records: ShownRecord[];
}

interface Mark {
  at: string;
  seenAt: number;
  shown: string[];
  records: Record<string, SeenRecord>;
}

export interface Stored {
  v: 1;
  base: Mark | null;
  latest: Mark;
}

export interface Change {
  record: ShownRecord;
  what: string[];
}

export type VisitView =
  | { kind: "hidden" }
  | { kind: "paused" }
  | { kind: "compared"; since: number; compared: number; gone: number; changes: Change[] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const isSeen = (r: unknown) =>
  isObject(r) &&
  ["act_now", "watch", "low"].includes(r.verdict as string) &&
  [null, "today", "now"].includes(r.tier as string | null) &&
  ["none", "reported", "confirmed"].includes(r.exploited as string);

const isMark = (m: unknown): m is Mark =>
  isObject(m) &&
  typeof m.at === "string" &&
  Number.isFinite(Date.parse(m.at)) &&
  typeof m.seenAt === "number" &&
  Number.isFinite(m.seenAt) &&
  Array.isArray(m.shown) &&
  m.shown.every((x) => typeof x === "string") &&
  isObject(m.records) &&
  Object.values(m.records).every(isSeen);

/** Anything unreadable counts as no saved visit. */
export function parseStored(raw: string | null): Stored | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as unknown;
    if (!isObject(s) || s.v !== 1 || !isMark(s.latest) || !(s.base === null || isMark(s.base))) return null;
    return s as unknown as Stored;
  } catch {
    return null;
  }
}

const VERDICT_WORD: Record<Verdict, string> = { act_now: "Act now", watch: "Watch", low: "Low" };
const EVIDENCE_WORD: Record<RungState, string> = { none: "no evidence", reported: "reported", confirmed: "confirmed" };

export function changesFor(before: SeenRecord | undefined, now: SeenRecord): string[] {
  if (!before) return ["Not on this page at your earlier visits"];
  const what: string[] = [];
  if (before.verdict !== now.verdict) what.push(`Verdict: ${VERDICT_WORD[before.verdict]} to ${VERDICT_WORD[now.verdict]}`);
  if (before.exploited !== now.exploited) what.push(`Exploitation: ${EVIDENCE_WORD[before.exploited]} to ${EVIDENCE_WORD[now.exploited]}`);
  // Leaving Act now drops the tier too; the verdict line already says it.
  if (before.verdict === "act_now" && now.verdict === "act_now" && (before.tier === "today") !== (now.tier === "today"))
    what.push(now.tier === "today" ? "Urgency: now marked Today" : "Urgency: no longer marked Today");
  return what;
}

/** What to show, and what to save. `save` is null whenever the saved visit must stay as it is. */
export function compareVisit(stored: Stored | null, page: PageState, now: number): { view: VisitView; save: Stored | null } {
  const at = page.recordsAt ? Date.parse(page.recordsAt) : NaN;
  const checked = page.checkedAt ? Date.parse(page.checkedAt) : NaN;
  const usable = page.current && Number.isFinite(at) && now - checked <= STALE_COPY_MS && page.records.length > 0;
  // An older copy of the page (a back button, a lagging cache) must not rewind the saved visit.
  if (!usable || (stored && at < Date.parse(stored.latest.at))) return { view: stored ? { kind: "paused" } : { kind: "hidden" }, save: null };

  let base: Mark | null = null;
  if (stored) {
    const newVisit = now - stored.latest.seenAt > VISIT_GAP_MS;
    const updated = at > Date.parse(stored.latest.at);
    base = newVisit || (!stored.base && updated) ? stored.latest : stored.base;
  }

  const shown = page.records.map((r) => r.id);
  const merged = new Map(Object.entries(stored?.latest.records ?? {}));
  for (const { id, verdict, tier, exploited } of page.records) {
    merged.delete(id);
    merged.set(id, { verdict, tier, exploited });
  }
  const save: Stored = { v: 1, base, latest: { at: page.recordsAt!, seenAt: now, shown, records: Object.fromEntries([...merged].slice(-KEEP)) } };

  if (!base) return { view: { kind: "hidden" }, save };
  const changes = page.records.map((record) => ({ record, what: changesFor(base.records[record.id], record) })).filter((c) => c.what.length > 0);
  const gone = base.shown.filter((id) => !shown.includes(id)).length;
  return { view: { kind: "compared", since: base.seenAt, compared: page.records.length, gone, changes }, save };
}
