import { unstable_cache } from "next/cache";
import { createBriefReader } from "@/lib/api/brief";
import { getMode } from "@/lib/data";
import { changeMarks, countVerdicts, homeRecs, loadRecords, type Rec } from "@/lib/data/db";
import { BRIEF_STATIC, LIVE_BRIEF_STATIC, SAMPLE_BRIEF, SAMPLE_WEEK_OF } from "@/lib/data/editorial";
import { weekOfLabel } from "@/lib/data/format";
import { EARLY_HOME_MIN_REPORTS, homeSelection, isEarlyEvent } from "@/lib/data/listing";
import { RUNG_SHORT, SAMPLE_EVENTS } from "@/lib/data/sample";
import { topFive } from "@/lib/data/top";
import { getDb } from "@/lib/db/client";
import { loadSnapshot, type Snapshot } from "@/lib/fallback/snapshot";
import { listableOf } from "@/lib/fallback/views";
import type { Db as IngestDb } from "@/lib/ingest/db";
import { loadEventsSyncRecord } from "@/lib/ingest/health";
import { categorize } from "@/lib/ladder/category";
import type { ActTier } from "@/lib/ladder/rules";
import { RUNGS } from "@/lib/ladder/types";
import { SITE_URL } from "@/lib/site";
import { PULSE_LINK, type BriefPriority, type BriefSource } from "./custom";

const DAY_MS = 86_400_000;
/** More than the page lists, so leaving priorities out does not empty the change list. */
const CHANGE_CANDIDATES = 10;

const steps = (ladder: Record<string, string>) =>
  RUNGS.map((r) => ({ label: RUNG_SHORT[r], state: ladder[r] === "confirmed" || ladder[r] === "reported" ? (ladder[r] as "confirmed" | "reported") : ("none" as const) }));

const pageUrl = (id: string) => `${SITE_URL}/events/${id}`;

function priority(e: { id: string; title: string; tier: string | null; why: string; doThis: string; ladder: Record<string, string> }): BriefPriority {
  return {
    id: e.id,
    title: e.title,
    status: e.tier === "today" ? "Act now, marked today" : "Act now",
    why: e.why,
    doThis: e.doThis,
    steps: steps(e.ladder),
    links: [{ label: PULSE_LINK, url: pageUrl(e.id) }],
  };
}

/** A neutral sentence from counts. It names no event and points at no list, so it holds for any selection. */
export function summaryLine(recent: number, today: number, actNow: number): string {
  if (!recent) return actNow ? "No Act now flaw has an attack report in the 30 days before the data date." : "No flaw is rated Act now.";
  const lead = `${recent} ${recent === 1 ? "flaw" : "flaws"} with attack reports in the last 30 days ${recent === 1 ? "is" : "are"} rated Act now.`;
  return today ? `${lead} ${today} ${today === 1 ? "is" : "are"} marked TODAY.` : lead;
}

const fixed = {
  position: LIVE_BRIEF_STATIC.position.map((p) => p.item),
  notConcern: BRIEF_STATIC.notConcern,
  questions: BRIEF_STATIC.questions,
  sourcesLine: LIVE_BRIEF_STATIC.sourcesLine,
};

/** Everything on the page from one read of the records, dated by the last successful events sync. */
async function readLive(): Promise<BriefSource> {
  const db = getDb();
  if (!db) throw new Error("No database is configured.");
  const [recs, sync] = await Promise.all([loadRecords(db), loadEventsSyncRecord(db as unknown as IngestDb)]);
  const synced = Date.parse(sync?.lastSuccessAt ?? "");
  const known = Number.isFinite(synced);
  const newest = Math.max(...recs.map((r) => r.evidenceAt).filter(Number.isFinite));
  const at = known ? synced : Number.isFinite(newest) ? newest : Date.now();
  // Without a data date there is no week to measure changes in.
  const marks = known ? await changeMarks(db, recs.map((r) => r.e.id), at) : null;
  const shown = homeRecs(recs, at).map((r) => ({ r, verdict: r.verdict, tier: r.verdict === "act_now" && (r.e.tier === "today" || r.e.tier === "now") ? (r.e.tier as ActTier) : null }));
  const recent = shown.filter((x) => x.verdict === "act_now");
  const counts = countVerdicts(recs);
  const title = (r: Rec) => r.e.titleOverride ?? r.e.title;
  return {
    ...fixed,
    mode: "live",
    weekOf: weekOfLabel(new Date(at)),
    asOf: known ? new Date(synced).toISOString() : null,
    archivedAt: null,
    stale: false,
    summary: summaryLine(recent.length, recent.filter((x) => x.tier === "today").length, counts.act_now),
    counts,
    changes:
      marks &&
      recs
        .filter((r) => marks.has(r.e.id) && !(r.verdict === "watch" && isEarlyEvent(r.e.id) && r.reports < EARLY_HOME_MIN_REPORTS))
        .slice(0, CHANGE_CANDIDATES)
        .map((r) => ({ id: r.e.id, title: title(r), kind: marks.get(r.e.id)!, url: pageUrl(r.e.id) })),
    priorities: topFive(shown).map(({ row: { r, tier } }) => {
      const cat = categorize(r.e.vendor, r.e.product);
      return priority({ id: r.e.id, title: title(r), tier, why: cat.why, doThis: cat.doThis, ladder: r.e.ladder });
    }),
  };
}

// One read, kept like the other pages: a run that changes the record expires the "stp" tag.
const cachedLive = unstable_cache(readLive, ["stp-brief-page"], { revalidate: 6 * 3600, tags: ["stp"] });

/** The nightly publication, checked and dated by the shared brief reader. All figures come from one copy. */
async function readArchive(cause: unknown): Promise<BriefSource | null> {
  let snap: Snapshot | undefined;
  const brief = await createBriefReader({ live: () => Promise.reject(cause), publication: async () => (snap = await loadSnapshot()) })();
  if (!brief || !snap) return null;
  const at = Date.parse(brief.asOf ?? snap.snapshotAt);
  const recent = homeSelection(snap.events.map(listableOf), at).filter((x) => x.s.verdict === "act_now");
  const counts = countVerdicts(snap.events);
  return {
    ...fixed,
    mode: "archive",
    weekOf: brief.weekOf,
    asOf: brief.asOf,
    archivedAt: snap.snapshotAt,
    stale: false,
    summary: summaryLine(recent.length, recent.filter((x) => x.s.tier === "today").length, counts.act_now),
    counts,
    changes: null,
    priorities: brief.top.map((x) => priority({ id: x.id, title: x.title, tier: x.tier, why: x.category.why, doThis: x.doThis, ladder: x.ladder })),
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
    priorities: SAMPLE_EVENTS.filter((x) => x.verdict === "act_now")
      .slice(0, 5)
      .map((x) => ({
        id: x.id,
        title: x.title,
        status: "Act now (sample)",
        why: x.exposure,
        doThis: x.category?.doThis ?? "",
        steps: steps(x.ladder),
        links: x.sources.flatMap((s) => (s.url ? [{ label: s.label, url: s.url }] : [])).slice(0, 2),
      })),
    position: BRIEF_STATIC.position.map((p) => p.item),
    notConcern: BRIEF_STATIC.notConcern,
    questions: BRIEF_STATIC.questions,
    sourcesLine: BRIEF_STATIC.sourcesLine,
  };
}

/** Null when there is a database, it did not answer, and no archive copy could be verified. */
export async function loadBriefSource(): Promise<BriefSource | null> {
  if (getMode() === "sample") return sampleSource();
  try {
    const live = await cachedLive();
    return { ...live, stale: !!live.asOf && Date.now() - Date.parse(live.asOf) > DAY_MS };
  } catch (e) {
    return readArchive(e);
  }
}
