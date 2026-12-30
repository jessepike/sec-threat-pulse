import type { ActTier } from "@/lib/ladder/rules";
import type { RungState, Verdict } from "@/lib/ladder/types";

// "Since your last visit" for the home page. It compares the list on the page with the list shown at
// the previous visit and nothing older, so a flaw entering the list is never reported as a new
// event. Pure; the component owns storage.

export const VISIT_KEY = "stp.visit.v1";
/** A load this long after the previous one starts a new visit. Sooner is a reload of the same one. */
export const VISIT_GAP_MS = 30 * 60_000;
/** The last successful events sync must be this recent. The server applies it with its own clock. */
export const SYNC_MAX_MS = 2 * 3_600_000;
export const SKEW_MS = 5 * 60_000;
const MAX_TIME = 8.64e15;

/** A time a Date can hold. */
export const inRange = (ms: unknown): ms is number => typeof ms === "number" && ms > 0 && ms <= MAX_TIME;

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

/** What /api/visit-clock answers. Nothing here comes from the browser's own clock. */
export interface Clock {
  /** The server's time. */
  now: number;
  /** The last successful events sync, or null when the data is not current. */
  syncedAt: string | null;
  /** The rows the site lists now, as rowsKey writes them. */
  rows: string;
}

/** The compared facts of a list, so a cached copy of the page can be matched against the current one. */
export function rowsKey(records: ShownRecord[]): string {
  return JSON.stringify(records.map((r) => [r.id, r.verdict, r.tier, r.exploited] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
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
export const time = (v: unknown) => (typeof v === "string" && ISO.test(v) ? Date.parse(v) : NaN);

const isSeen = (r: unknown) =>
  isObject(r) &&
  ["act_now", "watch", "low"].includes(r.verdict as string) &&
  [null, "today", "now"].includes(r.tier as string | null) &&
  ["none", "reported", "confirmed"].includes(r.exploited as string);

const isMark = (m: unknown): m is Mark =>
  isObject(m) &&
  Number.isFinite(time(m.at)) &&
  inRange(m.seenAt) &&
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

/** What to show, and what to save. `save` is null whenever the saved visit must stay as it is. */
export function compareVisit(saved: Stored | null, records: ShownRecord[], clock: Clock | null): { view: VisitView; save: Stored | null } {
  // A server answer with an impossible time, or a sync out of step with it, is no answer.
  if (clock && !(inRange(clock.now) && time(clock.syncedAt) - clock.now <= SKEW_MS && clock.now - time(clock.syncedAt) <= SYNC_MAX_MS)) clock = null;
  // A saved time from the future cannot be ordered against anything: drop it.
  const future = (m: Mark) => !!clock && (m.seenAt - clock.now > SKEW_MS || time(m.at) - clock.now > SKEW_MS);
  const stored = saved && !future(saved.latest) ? { ...saved, base: saved.base && !future(saved.base) ? saved.base : null } : null;
  // Not current, a copy of the page whose list has since moved, or an older sync than the saved one.
  if (!clock || clock.rows !== rowsKey(records) || (stored && time(clock.syncedAt) < time(stored.latest.at)))
    return { view: saved ? { kind: "paused" } : { kind: "hidden" }, save: null };

  const { now } = clock;
  const base = stored ? (now - stored.latest.seenAt > VISIT_GAP_MS ? stored.latest : stored.base) : null;
  const seen = Object.fromEntries(records.map(({ id, verdict, tier, exploited }) => [id, { verdict, tier, exploited }]));
  const save: Stored = { v: 1, base, latest: { at: clock.syncedAt!, seenAt: now, records: seen } };

  if (!base) return { view: { kind: "hidden" }, save };
  const changes = records
    .map((record) => ({ record, what: changesFor(Object.hasOwn(base.records, record.id) ? base.records[record.id] : undefined, record) }))
    .filter((c) => c.what.length > 0);
  const gone = Object.keys(base.records).filter((id) => !Object.hasOwn(seen, id)).length;
  return { view: { kind: "compared", since: base.seenAt, gone, changes }, save };
}
