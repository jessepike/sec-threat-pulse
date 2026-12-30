import type { ActTier } from "@/lib/ladder/rules";
import type { RungState, Verdict } from "@/lib/ladder/types";

// "Since your last visit" for the home page. It compares the list on the page with the list shown at
// the previous visit and nothing older, so a flaw entering the list is never reported as a new
// event. Pure; the component owns storage.

export const VISIT_KEY = "stp.visit.v1";
/** A load this long after the previous one starts a new visit. Sooner is a reload of the same one. */
export const VISIT_GAP_MS = 30 * 60_000;
/** The last successful events sync must be this recent. */
export const CHECKED_MAX_MS = 2 * 3_600_000;
/** The home content cache keeps rows for up to 6 hours, so rows older than this are not current. */
export const RECORDS_MAX_MS = 7 * 3_600_000;
/** How far the page's status (cached 30 minutes) may trail the rows it is shown with. */
const STATUS_LAG_MS = 35 * 60_000;
const SKEW_MS = 5 * 60_000;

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
  /** Set by the server only for live data that is not a snapshot. */
  current: boolean;
  /** The last successful events sync when these rows were read. */
  recordsAt: string | null;
  /** The last successful events sync the page's status reports. */
  checkedAt: string | null;
  records: ShownRecord[];
}

interface Mark {
  at: string;
  seenAt: number;
  /** Only the rows shown at that visit. */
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
  | { kind: "compared"; since: number; gone: number; changes: Change[] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** Milliseconds for a full ISO timestamp, NaN for anything else. */
const time = (v: unknown) => (typeof v === "string" && ISO.test(v) ? Date.parse(v) : NaN);

const isSeen = (r: unknown) =>
  isObject(r) &&
  ["act_now", "watch", "low"].includes(r.verdict as string) &&
  [null, "today", "now"].includes(r.tier as string | null) &&
  ["none", "reported", "confirmed"].includes(r.exploited as string);

const isMark = (m: unknown): m is Mark =>
  isObject(m) &&
  Number.isFinite(time(m.at)) &&
  typeof m.seenAt === "number" &&
  Number.isFinite(m.seenAt) &&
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
  if (!before) return ["New to this list"];
  const what: string[] = [];
  if (before.verdict !== now.verdict) what.push(`Verdict: ${VERDICT_WORD[before.verdict]} to ${VERDICT_WORD[now.verdict]}`);
  if (before.exploited !== now.exploited) what.push(`Exploitation: ${EVIDENCE_WORD[before.exploited]} to ${EVIDENCE_WORD[now.exploited]}`);
  // Leaving Act now drops the tier too; the verdict line already says it.
  if (before.verdict === "act_now" && now.verdict === "act_now" && (before.tier === "today") !== (now.tier === "today"))
    what.push(now.tier === "today" ? "Urgency: now marked Today" : "Urgency: no longer marked Today");
  return what;
}

function isCurrent(page: PageState, now: number): boolean {
  const at = time(page.recordsAt);
  const checked = time(page.checkedAt);
  const fresh = (t: number, max: number) => now - t <= max && t - now <= SKEW_MS;
  return page.current && fresh(at, RECORDS_MAX_MS) && fresh(checked, CHECKED_MAX_MS) && at - checked <= STATUS_LAG_MS && page.records.length > 0;
}

/** What to show, and what to save. `save` is null whenever the saved visit must stay as it is. */
export function compareVisit(saved: Stored | null, page: PageState, now: number): { view: VisitView; save: Stored | null } {
  // A saved time from the future cannot be ordered against anything: start over.
  const future = (m: Mark) => m.seenAt - now > SKEW_MS || time(m.at) - now > SKEW_MS;
  const stored = saved && !future(saved.latest) ? saved : null;
  // An older copy of the page (a back button, a lagging cache) must not rewind the saved visit.
  if (!isCurrent(page, now) || (stored && time(page.recordsAt) < time(stored.latest.at)))
    return { view: stored ? { kind: "paused" } : { kind: "hidden" }, save: null };

  const base = stored ? (now - stored.latest.seenAt > VISIT_GAP_MS ? stored.latest : stored.base) : null;
  const records = Object.fromEntries(page.records.map(({ id, verdict, tier, exploited }) => [id, { verdict, tier, exploited }]));
  const save: Stored = { v: 1, base, latest: { at: page.recordsAt!, seenAt: now, records } };

  if (!base) return { view: { kind: "hidden" }, save };
  const changes = page.records.map((record) => ({ record, what: changesFor(base.records[record.id], record) })).filter((c) => c.what.length > 0);
  const gone = Object.keys(base.records).filter((id) => !(id in records)).length;
  return { view: { kind: "compared", since: base.seenAt, gone, changes }, save };
}
