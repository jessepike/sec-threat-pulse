import { unstable_cache } from "next/cache";
import { createBriefReader, LIVE_MAX_AGE_MS, type BriefResult } from "@/lib/api/brief";
import type { LiveBrief } from "@/lib/api/v1";
import { getMode } from "@/lib/data";
import { changeMarks, countVerdicts, homeRecs, loadRecords, type Rec } from "@/lib/data/db";
import { BRIEF_STATIC, LIVE_BRIEF_STATIC, SAMPLE_BRIEF, SAMPLE_WEEK_OF } from "@/lib/data/editorial";
import { weekOfLabel, weekStartIso } from "@/lib/data/format";
import { EARLY_HOME_MIN_REPORTS, homeSelection, isEarlyEvent } from "@/lib/data/listing";
import { RUNG_SHORT, SAMPLE_EVENTS } from "@/lib/data/sample";
import { topFive } from "@/lib/data/top";
import { getDb } from "@/lib/db/client";
import { loadSnapshot, type Snapshot } from "@/lib/fallback/snapshot";
import { listableOf } from "@/lib/fallback/views";
import type { Db as IngestDb } from "@/lib/ingest/db";
import { loadEventsSyncRecord } from "@/lib/ingest/health";
import { categorize } from "@/lib/ladder/category";
import { CURRENT_RULES_VERSION, type ActTier } from "@/lib/ladder/rules";
import { untrackedNote } from "@/lib/ladder/coverage";
import { RUNGS, type Rung } from "@/lib/ladder/types";
import { SITE_URL } from "@/lib/site";
import { PULSE_LINK, type BriefPriority, type BriefSource } from "./custom";

/** More than the page lists, so leaving priorities out does not empty the change list. */
const CHANGE_CANDIDATES = 10;

/** Evidence always shows. Only an empty step we have no source for reads as untracked. */
const steps = (ladder: Record<string, string>, untracked: (rung: Rung) => boolean) =>
  RUNGS.map((r) => ({
    label: RUNG_SHORT[r],
    state: ladder[r] === "confirmed" || ladder[r] === "reported" ? (ladder[r] as "confirmed" | "reported") : untracked(r) ? ("untracked" as const) : ("none" as const),
  }));

const byKind = (kind: string | null | undefined) => (rung: Rung) => untrackedNote(kind, rung) !== null;

const pageUrl = (id: string) => `${SITE_URL}/events/${id}`;
const dataDate = (asOf: string | null) => (asOf ? asOf.slice(0, 10) : "the data date");

function priority(e: { id: string; title: string; tier: string | null; why: string; doThis: string; ladder: Record<string, string>; untracked: (rung: Rung) => boolean }, asOf: string | null): BriefPriority {
  return {
    id: e.id,
    title: e.title,
    // Dated, so an old copy never reads as urgent "today".
    status: e.tier === "today" ? `Act now, most urgent tier as of ${dataDate(asOf)}` : "Act now",
    why: e.why,
    doThis: e.doThis,
    steps: steps(e.ladder, e.untracked),
    links: [{ label: PULSE_LINK, url: pageUrl(e.id) }],
  };
}

/** A neutral, dated sentence from counts. It names no event and points at no list, so it holds for any selection. */
export function summaryLine(recent: number, urgent: number, asOf: string | null): string {
  const window = `in the 30 days to ${dataDate(asOf)}`;
  if (!recent) return `Recent: no Act now flaw had an attack report ${window}.`;
  const lead = `Recent: ${recent} Act now ${recent === 1 ? "flaw" : "flaws"} had attack reports ${window}.`;
  return urgent ? `${lead} ${urgent} of them ${urgent === 1 ? "was" : "were"} in the most urgent tier on that date.` : lead;
}

const items = (position: { item: string }[]) => position.map((p) => p.item.replace(/^This week's (\w)/, (_, c: string) => c.toUpperCase()));

const fixed = {
  position: items(LIVE_BRIEF_STATIC.position),
  questions: BRIEF_STATIC.questions,
};

type LivePage = LiveBrief & { page: BriefSource };

/** Everything on the page from one read of the records, dated by the last successful events sync. */
async function readLive(): Promise<LivePage> {
  const db = getDb();
  if (!db) throw new Error("No database is configured.");
  const [recs, sync] = await Promise.all([loadRecords(db), loadEventsSyncRecord(db as unknown as IngestDb)]);
  const synced = Date.parse(sync?.lastSuccessAt ?? "");
  const asOf = Number.isFinite(synced) ? new Date(synced).toISOString() : null;
  const newest = Math.max(...recs.map((r) => r.evidenceAt).filter(Number.isFinite));
  const at = asOf ? synced : Number.isFinite(newest) ? newest : Date.now();
  // Without a data date there is no week to measure changes in.
  const marks = asOf ? await changeMarks(db, recs.map((r) => r.e.id), at, at) : null;
  const shown = homeRecs(recs, at).map((r) => ({ r, verdict: r.verdict, tier: r.verdict === "act_now" && (r.e.tier === "today" || r.e.tier === "now") ? (r.e.tier as ActTier) : null }));
  const recent = shown.filter((x) => x.verdict === "act_now");
  const title = (r: Rec) => r.e.titleOverride ?? r.e.title;
  const weekOf = weekOfLabel(new Date(at));
  const summary = summaryLine(recent.length, recent.filter((x) => x.tier === "today").length, asOf);
  const top = topFive(shown);
  const topIds = new Set(top.map((t) => t.row.r.e.id));
  const changed = marks ? recs.filter((r) => marks.has(r.e.id) && !(r.verdict === "watch" && isEarlyEvent(r.e.id) && r.reports < EARLY_HOME_MIN_REPORTS)) : null;
  const page: BriefSource = {
    ...fixed,
    mode: "live",
    weekOf,
    asOf,
    archivedAt: null,
    stale: false,
    summary,
    counts: countVerdicts(recs),
    // The first few, plus any that are also priorities so unchecking one is counted correctly.
    changes:
      changed &&
      changed
        .filter((r, i) => i < CHANGE_CANDIDATES || topIds.has(r.e.id))
        .map((r) => ({ id: r.e.id, title: title(r), kind: marks!.get(r.e.id)!, url: pageUrl(r.e.id) })),
    changesTotal: changed?.length ?? 0,
    priorities: top.map(({ row: { r, tier } }) => {
      const cat = categorize(r.e.vendor, r.e.product);
      return priority({ id: r.e.id, title: title(r), tier, why: cat.why, doThis: cat.doThis, ladder: r.e.ladder, untracked: byKind(r.e.kind) }, asOf);
    }),
  };
  // The reader's own fields, plus the page built from the same read.
  return { asOf, week: weekStartIso(new Date(at)), weekOf, weekLine: summary, rulesVersion: CURRENT_RULES_VERSION, actNowRecent: recent.length, top: [], page };
}

/** Publications by their time, so the page's counts come from the copy the reader checked. */
const publications = new Map<string, Snapshot>();

// The same reader, 30 minute buckets and expiry as the public brief API: a read 30 minutes old is
// never served, a failed database falls back to the dated publication and is left alone for a minute.
const readBrief = createBriefReader({
  live: readLive,
  cache: (read) => unstable_cache(read, ["stp-brief-page"], { revalidate: LIVE_MAX_AGE_MS / 1000, tags: ["stp"] }),
  publication: async () => {
    const snap = await loadSnapshot();
    publications.clear();
    publications.set(snap.snapshotAt, snap);
    return snap;
  },
});

/** The nightly publication, checked and dated by the shared brief reader. All figures come from one copy. */
function fromPublication(brief: BriefResult, snap: Snapshot): BriefSource {
  const at = Date.parse(brief.asOf ?? snap.snapshotAt);
  const recent = homeSelection(snap.events.map(listableOf), at).filter((x) => x.s.verdict === "act_now");
  return {
    ...fixed,
    mode: "archive",
    weekOf: brief.weekOf,
    asOf: brief.asOf,
    archivedAt: snap.snapshotAt,
    stale: false,
    summary: summaryLine(recent.length, recent.filter((x) => x.s.tier === "today").length, brief.asOf),
    counts: countVerdicts(snap.events),
    changes: null,
    changesTotal: 0,
    // The publication carries no kind, only the steps it could not track. An older one without that list is read as a vulnerability.
    priorities: brief.top.map((x) =>
      priority({ id: x.id, title: x.title, tier: x.tier, why: x.category.why, doThis: x.doThis, ladder: x.ladder, untracked: x.untrackedRungs ? (r) => x.untrackedRungs.includes(r) : byKind(null) }, brief.asOf),
    ),
  };
}

function sampleSource(): BriefSource {
  return {
    mode: "sample",
    weekOf: SAMPLE_WEEK_OF,
    asOf: null,
    archivedAt: null,
    stale: false,
    summary: SAMPLE_BRIEF.bottomLine,
    counts: countVerdicts(SAMPLE_EVENTS),
    changes: null,
    changesTotal: 0,
    priorities: SAMPLE_EVENTS.filter((x) => x.verdict === "act_now")
      .slice(0, 5)
      .map((x) => ({
        id: x.id,
        title: x.title,
        status: "Act now (sample)",
        why: x.exposure,
        doThis: x.category?.doThis ?? "",
        steps: steps(x.ladder, byKind(null)),
        links: x.sources.flatMap((s) => (s.url ? [{ label: s.label, url: s.url }] : [])).slice(0, 2),
      })),
    position: items(BRIEF_STATIC.position),
    questions: BRIEF_STATIC.questions,
  };
}

/** An hour without a successful sync is when the site's status strip says DELAYED. */
const STALE_MS = 60 * 60 * 1000;

/** Null when there is a database, it did not answer, and no archive copy could be verified. */
export async function loadBriefSource(): Promise<BriefSource | null> {
  if (getMode() === "sample") return sampleSource();
  const brief = (await readBrief()) as (BriefResult & { page?: BriefSource }) | null;
  if (!brief) return null;
  if (brief.publication) {
    const snap = publications.get(brief.publication.snapshotAt);
    return snap ? fromPublication(brief, snap) : null;
  }
  const page = brief.page!;
  // Judged at request time, outside the cache.
  return { ...page, stale: !!page.asOf && Date.now() - Date.parse(page.asOf) > STALE_MS };
}
