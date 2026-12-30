import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import { loadEventsSyncRecord } from "@/lib/ingest/health";
import { RUNGS, type ExploitMaturity, type Ladder, type RungState, type Verdict } from "@/lib/ladder/types";
import type { ActTier } from "@/lib/ladder/rules";
import { RUNG_SHORT, topConfirmed } from "./sample";
import { firstQuestion, questionLines } from "@/lib/narrative/model";
import { EARLY_HOME_MIN_REPORTS, HOME_ACT_NOW_DAYS, HOME_CHANGED_CAP, homeSelection, isEarlyEvent, paginateListed, sortListed, type Listable } from "./listing";
import { TOP_SIZE } from "./top";
import { fmtDay, fmtDayYear, isoDayPT, joinSentences } from "./format";
import { productName } from "@/lib/ladder/plain-title";
import { categorize } from "@/lib/ladder/category";
import type { ClaimView, ClockPointView, ClockView, CorrectionView, CountsView, EventRow, EventView, ProductChip, RungView, SourceRef, StatusView, TimelineItem, VerdictFilter } from "./types";
import { computeClock, sourceCounts, type Clock } from "@/lib/ladder/clock";
import { untrackedNote } from "@/lib/ladder/coverage";
import { matchesProductQuery, normKey, productLabel, resolveAffectedProducts, vendorName, type AffectedProduct } from "@/lib/products";
import { groupVendors, type VendorItem, type VendorSummary } from "./vendors";
import { bucketWeeks, chartStart, type WeekCount } from "./weeks";

type Db = NonNullable<ReturnType<typeof getDb>>;

/**
 * The last successful events sync, or null when the latest run failed and rows may be half updated.
 * Only the visit comparison needs it, so a failed read is null and never takes the site to the snapshot.
 */
async function eventsSyncAt(db: Db): Promise<string | null> {
  try {
    const r = await loadEventsSyncRecord(db as unknown as Parameters<typeof loadEventsSyncRecord>[0]);
    return r && !r.failures ? (r.lastSuccessAt ?? null) : null;
  } catch {
    return null;
  }
}

const asTier = (t: string | null | undefined): ActTier | undefined => (t === "today" || t === "now" ? t : undefined);
/** The stored tier, unless an admin override moved the event out of Act now. */
const tierOf = (e: { tier: string | null }, verdict: Verdict): ActTier | undefined => (verdict === "act_now" ? asTier(e.tier) : undefined);

function asVerdict(v: string | null | undefined): Verdict {
  return v === "act_now" || v === "watch" ? v : "low";
}

function asLadder(raw: Record<string, string> | null | undefined): Ladder {
  const out = {} as Ladder;
  for (const r of RUNGS) {
    const v = raw?.[r];
    out[r] = v === "confirmed" || v === "reported" ? (v as RungState) : "none";
  }
  return out;
}

function isoOrNull(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

export function idsLabel(cves: string[]): string {
  if (cves.length === 0) return "No CVE yet";
  if (cves.length === 1) return cves[0];
  if (cves.length === 2) return `${cves[0]} / -${cves[1].split("-").slice(2).join("-")}`;
  return `${cves[0]} and ${cves.length - 1} more`;
}

async function cvesByEvent(db: Db, ids: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (ids.length === 0) return map;
  const rows = await db.select().from(schema.eventCves).where(inArray(schema.eventCves.eventId, ids));
  for (const r of rows) map.set(r.eventId, [...(map.get(r.eventId) ?? []), r.cveId]);
  for (const [k, v] of map) map.set(k, v.sort());
  return map;
}

type EventRecord = typeof schema.events.$inferSelect;
type NarrativeRecord = typeof schema.eventNarratives.$inferSelect;

/** Only published narratives reach public pages. */
async function publishedNarratives(db: Db, ids: string[]): Promise<Map<string, NarrativeRecord>> {
  const map = new Map<string, NarrativeRecord>();
  if (ids.length === 0) return map;
  const rows = await db
    .select()
    .from(schema.eventNarratives)
    .where(and(inArray(schema.eventNarratives.eventId, ids), eq(schema.eventNarratives.status, "published")));
  for (const r of rows) map.set(r.eventId, r);
  return map;
}

/** The first sentence, cut at a word near `max` characters, for list views. Event pages show the full text. */
export function firstSentence(text: string, max = 170): string {
  const t = text.replace(/\s+/g, " ").trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  const first = m && m[1].length >= 40 ? m[1] : t;
  if (first.length <= max) return first;
  const cut = first.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > 60 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

/** A factual starter question when no one has written one: does the team run the product, and is it fixed? */
export function defaultQuestion(vendor: string | null, product: string | null): string | null {
  const name = productName(vendor, product);
  return name ? `Do we run ${name}? If yes, is it patched or cut off from the internet?` : null;
}

/** Factual starter questions for an event page with no written ones. */
export function starterQuestions(vendor: string | null, product: string | null): string[] | undefined {
  const first = defaultQuestion(vendor, product);
  if (!first) return undefined;
  return [first, "Who owns fixing it, and by what date?", "Have we checked for signs of attack since the first report, not just since the patch?"];
}

/** Products for display. Events synced before the products column existed fall back to their vendor and product names. */
export function productChips(e: Pick<EventRecord, "vendor" | "product" | "affectedProducts">): ProductChip[] {
  const list: AffectedProduct[] = e.affectedProducts?.length ? e.affectedProducts : resolveAffectedProducts([{ vendor: e.vendor, product: e.product, evidence: "kev" }]);
  return list.map((p) => ({ label: productLabel(p), slug: p.slug, kind: p.kind, via: p.via, ref: p.ref }));
}

const CLOCK_LABELS: Record<ClockPointView["key"], string> = {
  disclosed: "Disclosed",
  exploitCode: "Exploit code public",
  firstReport: "First attack report",
  kevListed: "CISA KEV listing",
  kevDue: "US federal deadline",
};

/** The clock as the page shows it: every point in order, known or not, plus one plain sentence. */
export function clockView(c: Clock): ClockView | undefined {
  const keys: ClockPointView["key"][] = ["disclosed", "exploitCode", "firstReport", "kevListed", "kevDue"];
  const points = keys.map((key) => {
    const p = c[key];
    return { key, label: CLOCK_LABELS[key], date: p?.date, source: p?.label, url: p?.url };
  });
  if (!points.some((p) => p.date)) return undefined;
  const parts: string[] = [];
  if (c.daysToFirstReport !== undefined) {
    parts.push(
      c.daysToFirstReport <= 0
        ? "Attacks were reported on or before the day the flaw was disclosed."
        : `Attacks were reported ${c.daysToFirstReport} day${c.daysToFirstReport === 1 ? "" : "s"} after disclosure.`,
    );
  }
  if (c.daysToKev !== undefined && c.daysToKev > 0) parts.push(`CISA listed it ${c.daysToKev} day${c.daysToKev === 1 ? "" : "s"} after disclosure.`);
  // CISA can list a flaw before its CVE record is published. Say so, or the dates look out of order.
  if (c.daysToKev !== undefined && c.daysToKev < 0) {
    const n = -c.daysToKev;
    parts.push(`CISA listed it ${n} day${n === 1 ? "" : "s"} before the CVE record was published.`);
  }
  return { points, note: parts.length ? parts.join(" ") : undefined };
}

function toRow(e: EventRecord, cves: string[], n?: Pick<NarrativeRecord, "askYourTeam">): EventRow {
  const ladder = asLadder(e.ladder);
  const verdict = asVerdict(e.overrideVerdict ?? e.verdict);
  const cat = categorize(e.vendor, e.product);
  const vendor = productName(e.vendor, null) || undefined;
  return {
    vendor,
    products: productChips(e),
    category: { id: cat.id, label: cat.label, doThis: cat.doThis },
    id: e.id,
    href: `/events/${e.id}`,
    title: e.titleOverride ?? e.title,
    idsLabel: idsLabel(cves),
    exposure: cat.why || (e.summary ? firstSentence(e.summary) : "No summary written yet."),
    question: firstQuestion(n?.askYourTeam) ?? defaultQuestion(e.vendor, e.product),
    verdict,
    tier: tierOf(e, verdict),
    ladder,
    topConfirmed: topConfirmed(ladder),
  };
}

export interface EventSummary {
  row: EventRow;
  summary: string;
  updatedAt: string;
  cvss?: number;
}

export interface Rec {
  e: EventRecord;
  verdict: Verdict;
  evidenceAt: number;
  /** Newest time an observation was attached to the event (ingest time), for change feeds. */
  seenAt?: number;
  signalAt?: number;
  reports: number;
}

/** Every visible event with its report count and newest evidence time, in display order. */
export async function loadRecords(db: Db): Promise<Rec[]> {
  const agg = db
    .select({
      eventId: schema.observations.eventId,
      n: sql<number>`count(*)`.as("n"),
      latest: sql<string | Date | null>`max(coalesce(${schema.observations.publishedAt}, ${schema.observations.observedAt}))`.as("latest"),
      seen: sql<string | Date | null>`max(${schema.observations.observedAt})`.as("seen"),
      // Newest dated report of attacks, exploitation or damage. Ingest time does not count.
      signal: sql<string | Date | null>`max(${schema.observations.publishedAt}) filter (where ${schema.observations.kind} in ('attempts', 'exploited', 'damage'))`.as("signal"),
    })
    .from(schema.observations)
    .where(isNotNull(schema.observations.eventId))
    .groupBy(schema.observations.eventId)
    .as("agg");
  const rows = await db
    .select({ e: schema.events, n: agg.n, latest: agg.latest, seen: agg.seen, signal: agg.signal })
    .from(schema.events)
    .leftJoin(agg, eq(agg.eventId, schema.events.id))
    .where(eq(schema.events.hidden, false));
  const recs = rows.map((r): Rec => {
    const latest = r.latest ? new Date(r.latest).getTime() : NaN;
    const signal = r.signal ? new Date(r.signal).getTime() : NaN;
    const seen = r.seen ? new Date(r.seen).getTime() : NaN;
    return {
      signalAt: Number.isFinite(signal) ? signal : undefined,
      seenAt: Number.isFinite(seen) ? seen : undefined,
      e: r.e,
      verdict: asVerdict(r.e.overrideVerdict ?? r.e.verdict),
      evidenceAt: Number.isFinite(latest) ? latest : r.e.updatedAt.getTime(),
      reports: Number(r.n ?? 0),
    };
  });
  return sortListed(recs.map((r) => ({ ...r, id: r.e.id, tier: tierOf(r.e, r.verdict), rankScore: r.e.rankScore }))).map(({ e, verdict, evidenceAt, seenAt, signalAt, reports }) => ({ e, verdict, evidenceAt, seenAt, signalAt, reports }));
}

const listable = (r: Rec): Listable => ({ id: r.e.id, verdict: r.verdict, evidenceAt: r.evidenceAt, signalAt: r.signalAt, reports: r.reports, tier: tierOf(r.e, r.verdict), rankScore: r.e.rankScore });

/** How long an event reads NEW or CHANGED after its first or latest verdict or ladder change. */
export const MARK_DAYS = 7;

/**
 * NEW when the event's first history row is within the last 7 days; CHANGED when a later row is.
 * History rows are written only when an event is created or its verdict or ladder moves, so a
 * routine sync never marks anything.
 */
export async function changeMarks(db: Db, ids: string[], now: number = Date.now()): Promise<Map<string, "new" | "changed">> {
  const out = new Map<string, "new" | "changed">();
  if (!ids.length) return out;
  const since = new Date(now - MARK_DAYS * 86_400_000);
  const rows = await db
    .select({ eventId: schema.verdictHistory.eventId, first: sql<string>`min(${schema.verdictHistory.changedAt})`, last: sql<string>`max(${schema.verdictHistory.changedAt})` })
    .from(schema.verdictHistory)
    .where(inArray(schema.verdictHistory.eventId, ids))
    .groupBy(schema.verdictHistory.eventId);
  for (const r of rows) {
    if (new Date(r.first) >= since) out.set(r.eventId, "new");
    else if (new Date(r.last) >= since) out.set(r.eventId, "changed");
  }
  return out;
}

async function summarize(db: Db, recs: Rec[]): Promise<EventSummary[]> {
  const rows = recs.map((r) => r.e);
  const signalOf = new Map(recs.map((r) => [r.e.id, r.signalAt]));
  const ids = rows.map((r) => r.id);
  const cves = await cvesByEvent(db, ids);
  const narratives = await publishedNarratives(db, ids);
  const marks = await changeMarks(db, ids);
  const all = [...cves.values()].flat();
  const vulns = all.length ? await db.select({ cveId: schema.vulnerabilities.cveId, cvss: schema.vulnerabilities.cvssScore }).from(schema.vulnerabilities).where(inArray(schema.vulnerabilities.cveId, all)) : [];
  const cvssOf = new Map(vulns.map((v) => [v.cveId, v.cvss]));
  return rows.map((e) => {
    const list = cves.get(e.id) ?? [];
    const scores = list.map((c) => cvssOf.get(c)).filter((x): x is number => typeof x === "number");
    const row = toRow(e, list, narratives.get(e.id));
    const mark = marks.get(e.id);
    if (mark) row.mark = mark;
    const signal = signalOf.get(e.id);
    if (signal !== undefined) row.lastSignal = isoDayPT(new Date(signal));
    return { row, summary: e.summary ?? "", updatedAt: e.updatedAt.toISOString(), cvss: scores.length ? Math.max(...scores) : undefined };
  });
}

function countsOf(recs: Rec[]): CountsView {
  return countVerdicts(recs.map((r) => ({ verdict: r.verdict })));
}

/** Home page events: Act now with evidence in the last 30 days, up to 12 Watch and 6 Low, early Watch events need 2+ reports. */
function vendorItems(recs: Rec[]): VendorItem[] {
  return recs.map((r) => {
    const list: AffectedProduct[] = r.e.affectedProducts?.length ? r.e.affectedProducts : resolveAffectedProducts([{ vendor: r.e.vendor, product: r.e.product, evidence: "kev" }]);
    // Vendor names are read through the alias table again, so a new alias applies before the next sync rewrites the stored list.
    return {
      id: r.e.id,
      verdict: r.verdict,
      products: list.map((p) => {
        const vendor = p.vendor ? vendorName(p.vendor) : p.vendor;
        return { vendorKey: p.vendor ? normKey(vendor) : p.vendorKey, vendor, slug: p.slug, label: productLabel({ vendor, product: p.product }), kind: p.kind };
      }),
    };
  });
}

/** Every vendor named by a visible event, Act now count first. */
export async function dbVendors(): Promise<VendorSummary[]> {
  const db = getDb();
  if (!db) return [];
  return groupVendors(vendorItems(await loadRecords(db)));
}

/** One vendor with its events in display order (at most 100), or null when no visible event names it. */
export async function dbVendor(key: string): Promise<{ vendor: VendorSummary; rows: EventRow[] } | null> {
  const db = getDb();
  if (!db) return null;
  const recs = await loadRecords(db);
  const vendor = groupVendors(vendorItems(recs)).find((v) => v.key === key);
  if (!vendor) return null;
  const ids = new Set(vendor.eventIds.slice(0, 100));
  const items = await summarize(db, recs.filter((r) => ids.has(r.e.id)));
  return { vendor, rows: items.map((x) => x.row) };
}

/** The events the home page shows, in display order. */
export function homeRecs(recs: Rec[], now?: number): Rec[] {
  const byId = new Map(recs.map((r) => [r.e.id, r]));
  return homeSelection(recs.map(listable), now).map((x) => byId.get(x.id)!);
}

export async function dbHomeEvents(): Promise<{ counts: CountsView; items: EventSummary[]; changed: EventSummary[]; freshUntil: number | null }> {
  const db = getDb();
  if (!db) return { counts: countVerdicts([]), items: [], changed: [], freshUntil: null };
  const recs = await loadRecords(db);
  const picked = homeSelection(recs.map(listable));
  const keep = new Set(picked.map((x) => x.id));
  // New or changed events come from every visible event, so the home caps cannot hide a change.
  // Early Watch events with one report stay off the home page here too. A few extra are read
  // because the caller drops the ones its top list already shows.
  const marks = await changeMarks(db, recs.map((r) => r.e.id));
  const changedRecs = recs
    .filter((r) => marks.has(r.e.id) && !(r.verdict === "watch" && isEarlyEvent(r.e.id) && r.reports < EARLY_HOME_MIN_REPORTS))
    .slice(0, HOME_CHANGED_CAP + TOP_SIZE);
  const [items, changed] = await Promise.all([summarize(db, recs.filter((r) => keep.has(r.e.id))), summarize(db, changedRecs)]);
  const freshUntil = await listedUntil(db, picked, changedRecs.map((r) => r.e.id));
  return { counts: countsOf(recs), items, changed, freshUntil };
}

/**
 * The first moment the home lists change with no new data: a top flaw passes the Act now window, or
 * a listed NEW or CHANGED mark runs out. Rows cached past it are not the list any more.
 */
async function listedUntil(db: Db, picked: Listable[], markedIds: string[]): Promise<number | null> {
  const DAY = 86_400_000;
  const ends = picked
    .filter((x) => x.verdict === "act_now")
    .slice(0, TOP_SIZE)
    .map((x) => (x.signalAt ?? x.evidenceAt) + HOME_ACT_NOW_DAYS * DAY + 1);
  if (markedIds.length) {
    const rows = await db
      .select({ last: sql<string>`max(${schema.verdictHistory.changedAt})` })
      .from(schema.verdictHistory)
      .where(inArray(schema.verdictHistory.eventId, markedIds))
      .groupBy(schema.verdictHistory.eventId);
    ends.push(...rows.map((r) => new Date(r.last).getTime() + MARK_DAYS * DAY + 1));
  }
  return ends.length ? Math.min(...ends) : null;
}

/** True when the event names this product (slug, vendor, product or label). Older events without the column match on vendor and product. */
export function recMatchesProduct(e: Pick<EventRecord, "vendor" | "product" | "affectedProducts">, query: string): boolean {
  const list: AffectedProduct[] = e.affectedProducts?.length ? e.affectedProducts : resolveAffectedProducts([{ vendor: e.vendor, product: e.product, evidence: "kev" }]);
  return matchesProductQuery(list, query);
}

/** One page of the /events index. Hidden events never appear. `product` narrows to events that name that product. */
export async function dbEventsPage(filter: VerdictFilter, page: number, product?: string) {
  const db = getDb();
  if (!db) return { counts: countVerdicts([]), rows: [] as EventRow[], total: 0, page: 1, pages: 1 };
  const all = await loadRecords(db);
  const recs = product ? all.filter((r) => recMatchesProduct(r.e, product)) : all;
  const byId = new Map(recs.map((r) => [r.e.id, r]));
  const p = paginateListed(recs.map(listable), filter, page);
  const items = await summarize(db, p.items.map((x) => byId.get(x.id)!));
  return { counts: countsOf(recs), rows: items.map((x) => x.row), total: p.total, page: p.page, pages: p.pages };
}

/** Inputs for the board brief: counts, the lead event and events updated in the last 7 days. */
export async function dbBriefEvents(): Promise<{ counts: CountsView; top: EventSummary | null; recent: EventSummary[] }> {
  const db = getDb();
  if (!db) return { counts: countVerdicts([]), top: null, recent: [] };
  const recs = await loadRecords(db);
  const week = Date.now() - 7 * 86_400_000;
  const recentRecs = recs.filter((r) => r.e.updatedAt.getTime() >= week).slice(0, 3);
  const wanted = recs.length ? [recs[0], ...recentRecs.filter((r) => r.e.id !== recs[0].e.id)] : [];
  const sums = await summarize(db, wanted);
  const byId = new Map(sums.map((x) => [x.row.id, x]));
  return {
    counts: countsOf(recs),
    top: recs.length ? (byId.get(recs[0].e.id) ?? null) : null,
    recent: recentRecs.map((r) => byId.get(r.e.id)).filter((x): x is EventSummary => !!x),
  };
}

/** Ids and update times of every visible event, for the sitemap. */
export async function dbEventEntries(): Promise<{ id: string; updatedAt: string }[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db.select({ id: schema.events.id, updatedAt: schema.events.updatedAt }).from(schema.events).where(eq(schema.events.hidden, false)).orderBy(desc(schema.events.updatedAt));
  return rows.map((r) => ({ id: r.id, updatedAt: r.updatedAt.toISOString() }));
}

/** The public corrections log, newest first. The editor login is never returned. */
export async function dbCorrections(): Promise<CorrectionView[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select({ c: schema.corrections, title: sql<string>`coalesce(${schema.events.titleOverride}, ${schema.events.title})`, hidden: schema.events.hidden })
    .from(schema.corrections)
    .leftJoin(schema.events, eq(schema.events.id, schema.corrections.eventId))
    .orderBy(desc(schema.corrections.createdAt), desc(schema.corrections.id));
  return rows.map(({ c, title, hidden }) => {
    const visible = !!c.eventId && title != null && hidden === false;
    return {
      id: c.id,
      at: c.createdAt.toISOString(),
      eventId: c.eventId,
      eventTitle: visible ? title : null,
      eventHref: visible ? `/events/${c.eventId}` : null,
      text: c.text,
    };
  });
}

export function countVerdicts(rows: { verdict: Verdict }[]): CountsView {
  const c: CountsView = { act_now: 0, watch: 0, low: 0, total: rows.length };
  for (const r of rows) c[r.verdict] += 1;
  return c;
}

export async function dbStatus(): Promise<StatusView> {
  const db = getDb();
  const base: StatusView = { mode: "live", lastRunAt: null, nextRunAt: null, progress: null, runsPerDay: "4+ RUNS / DAY", sourceCount: null };
  if (!db) return base;
  const rows = await db.select().from(schema.sources).where(eq(schema.sources.enabled, true));
  if (rows.length === 0) return base;
  const synced = await eventsSyncAt(db);
  let last: Date | null = null;
  let next: Date | null = null;
  for (const s of rows) {
    const l = s.lastSuccessAt ?? s.lastRunAt;
    if (l && (!last || l > last)) last = l;
    if (l) {
      const due = new Date(l.getTime() + s.intervalMinutes * 60_000);
      if (!next || due < next) next = due;
    }
  }
  let progress: number | null = null;
  if (last && next && next > last) {
    progress = Math.min(100, Math.max(0, Math.round(((Date.now() - last.getTime()) / (next.getTime() - last.getTime())) * 100)));
  }
  return { ...base, lastRunAt: isoOrNull(last), nextRunAt: isoOrNull(next), progress, sourceCount: rows.length, eventsSyncAt: synced };
}

/** Count of CISA KEV additions in the last 7 and 30 days, from vulnerability facts. */
/** CISA KEV additions per week, the last 12 weeks, oldest first. */
export async function dbKevWeeks(now: Date = new Date()): Promise<WeekCount[]> {
  const db = getDb();
  if (!db) return bucketWeeks([], now);
  const rows = await db
    .select({ d: schema.vulnerabilities.kevCisaDateAdded })
    .from(schema.vulnerabilities)
    .where(gte(schema.vulnerabilities.kevCisaDateAdded, chartStart(now)));
  return bucketWeeks(rows.map((r) => r.d).filter((d): d is string => !!d), now);
}

export async function dbKevCounts(): Promise<{ d7: number; d30: number }> {
  const db = getDb();
  if (!db) return { d7: 0, d30: 0 };
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const [r] = await db
    .select({
      d7: sql<number>`count(*) filter (where ${schema.vulnerabilities.kevCisaDateAdded} >= ${day(7)})`,
      d30: sql<number>`count(*) filter (where ${schema.vulnerabilities.kevCisaDateAdded} >= ${day(30)})`,
    })
    .from(schema.vulnerabilities)
    .where(gte(schema.vulnerabilities.kevCisaDateAdded, day(30)));
  return { d7: Number(r?.d7 ?? 0), d30: Number(r?.d30 ?? 0) };
}

/**
 * When no one has written a fix, restate CISA's own instruction and deadline from the KEV entries.
 * Every part comes from the catalog: the required action, the federal due date and the ransomware flag.
 */
export function kevFix(obs: { sourceId: string; metadata?: unknown }[], now: Date = new Date()): string | undefined {
  const kev = obs.filter((o) => o.sourceId === "cisa-kev");
  if (!kev.length) return undefined;
  const meta = kev.map((o) => (o.metadata ?? {}) as { dueDate?: string; ransomware?: string });
  const due = meta
    .map((m) => m.dueDate)
    .filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()[0];
  const parts = ["CISA's instruction: apply the vendor's fix, or stop using the product if no fix exists."];
  if (due) {
    const d = new Date(`${due}T12:00:00Z`);
    const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const today = now.toISOString().slice(0, 10);
    parts.push(
      due < today
        ? `The deadline CISA set for US federal agencies, ${label}, has passed. It is a US government deadline; use it as a guide.`
        : `CISA set ${label} as the deadline for US federal agencies. It is a US government deadline; use it as a guide.`,
    );
  }
  if (meta.some((m) => m.ransomware === "Known")) parts.push("CISA reports that ransomware groups use this flaw.");
  return parts.join(" ");
}

/**
 * Collapses evidence rows that say the same thing: the same source, the same link, the same title
 * and the same day. Sighting feeds re-list a CVE on every poll, which showed as nine identical rows.
 * Two reports from different publishers keep different links, so both stay. The first row in the
 * given order (newest first) is kept.
 */
export function dedupeEvidence<T>(rows: T[], pick: (row: T) => { sourceId: string; title: string; url: string; publishedAt: Date | null; observedAt?: Date }): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    const o = pick(row);
    const day = (o.publishedAt ?? o.observedAt)?.toISOString().slice(0, 10) ?? "";
    const key = `${o.sourceId}\u0000${o.url}\u0000${o.title.replace(/\s+/g, " ").trim().toLowerCase()}\u0000${day}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

/**
 * The timeline as the page shows it, oldest first. Reports from one source with the same title
 * (a sighting feed lists each sighting as its own row, with its own link) become one line with a
 * count and the day of the latest one. Dates read like every other date on the page.
 */
export function collapseTimeline(rows: { sourceId: string; title: string; at: Date; hot: boolean }[], limit = 12): TimelineItem[] {
  const groups = new Map<string, { first: Date; last: Date; n: number; title: string; hot: boolean }>();
  for (const r of [...rows].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const title = r.title.replace(/\s+/g, " ").trim();
    const key = `${r.sourceId}\u0000${title.toLowerCase()}`;
    const g = groups.get(key);
    if (g) {
      g.n++;
      g.last = r.at;
      g.hot ||= r.hot;
    } else groups.set(key, { first: r.at, last: r.at, n: 1, title, hot: r.hot });
  }
  return [...groups.values()].slice(0, limit).map((g) => {
    const first = isoDayPT(g.first);
    const last = isoDayPT(g.last);
    const count = g.n > 1 ? ` (${g.n} reports${last !== first ? `, latest ${fmtDay(last)}` : ""})` : "";
    return { when: fmtDayYear(first), what: `${g.title}${count}`, hot: g.hot };
  });
}

/** Display label for the exploit code fact, saying so when the only evidence is an unverified claim. */
export function exploitCodeLabel(maturity: string | null | undefined, claimedOnly: boolean): string {
  if (maturity === "weaponized") return "READY TO USE";
  if (maturity === "poc") return claimedOnly ? "PROOF OF CONCEPT CLAIMED" : "PROOF OF CONCEPT";
  return "NONE KNOWN";
}

function uniqueBy<T>(rows: T[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(key(r)) ? false : (seen.add(key(r)), true)));
}

/** A timestamp at exactly midnight UTC came from a date-only source (a KEV listing day); show it as that date everywhere. */
export function asDisplayDate(d: Date): string {
  const iso = d.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso;
}

export async function dbEvent(id: string): Promise<EventView | null> {
  const db = getDb();
  if (!db) return null;
  const [e] = await db.select().from(schema.events).where(and(eq(schema.events.id, id), eq(schema.events.hidden, false))).limit(1);
  if (!e) return null;
  const cveRows = await db.select().from(schema.eventCves).where(eq(schema.eventCves.eventId, id));
  const cves = cveRows.map((c) => c.cveId).sort();
  const vulns = cves.length ? await db.select().from(schema.vulnerabilities).where(inArray(schema.vulnerabilities.cveId, cves)) : [];
  const allObs = await db
    .select({ o: schema.observations, sourceName: schema.sources.name, sourceHome: schema.sources.homepage })
    .from(schema.observations)
    .leftJoin(schema.sources, eq(schema.sources.id, schema.observations.sourceId))
    .where(eq(schema.observations.eventId, id))
    .orderBy(desc(schema.observations.publishedAt));
  const obs = dedupeEvidence(allObs, (x) => x.o);

  const ref = (x: (typeof obs)[number]): SourceRef => ({
    label: x.sourceName ? `${x.sourceName}: ${x.o.title}` : x.o.title,
    url: x.o.url,
    at: isoOrNull(x.o.publishedAt ?? x.o.observedAt) ?? undefined,
  });

  const ladder = asLadder(e.ladder);
  const counts = sourceCounts(allObs.map((x) => x.o));
  const clock = clockView(computeClock(vulns, allObs.map((x) => ({ ...x.o, sourceName: x.sourceName }))));
  // Exploit code known only from an unverified claim (a repository that says it is a proof of concept)
  // has no date on the clock. Say that in both places so the page does not contradict itself.
  const exploitObs = allObs.filter((x) => x.o.kind === "exploit_available");
  const claimedOnly = exploitObs.length > 0 && exploitObs.every((x) => x.o.strength === "claimed");
  const exploitPoint = clock?.points.find((p) => p.key === "exploitCode");
  if (exploitPoint && !exploitPoint.date && e.exploitMaturity && e.exploitMaturity !== "none") {
    exploitPoint.pending = claimedOnly ? "CLAIMED" : "DATE UNKNOWN";
  }
  const rungViews: RungView[] = RUNGS.map((r, i) => {
    const mine = obs.filter((x) => x.o.kind === r);
    const entailed = r === "attempts" && !mine.length && ladder.exploited !== "none" && ladder[r] !== "none";
    const text = mine.length
      ? joinSentences(mine.slice(0, 2).map((x) => x.o.summary || x.o.title))
      : ladder[r] === "none"
        ? "No evidence yet."
        : entailed
          ? `Attacks that worked are ${ladder.exploited} (step 4), so attempts count as ${ladder[r]} too.`
          : "Evidence is recorded but no summary is available.";
    // An attempts rung set only by confirmed exploitation shows the exploitation reports as its evidence.
    const shown = entailed ? obs.filter((x) => x.o.kind === "exploited") : mine;
    const times = shown.map((x) => x.o.publishedAt ?? x.o.observedAt).filter(Boolean).map((d) => d.getTime());
    const newestAt = times.length ? new Date(Math.max(...times)).toISOString() : undefined;
    const untracked = ladder[r] === "none" ? (untrackedNote(e.kind, r) ?? undefined) : undefined;
    return { rung: r, num: String(i + 1).padStart(2, "0"), step: RUNG_SHORT[r], state: ladder[r], evidence: untracked ?? text, sources: uniqueBy(shown.map(ref), (s) => s.label).slice(0, 4), newestAt, sourceCount: counts[r], untracked };
  });

  const [narrative] = (await publishedNarratives(db, [id])).values();
  const leakClaims: ClaimView[] = obs
    .filter((x) => x.o.kind === "claim")
    .slice(0, 8)
    .map((x) => ({ claim: x.o.orgName ? `${x.o.orgName} (listed by a leak site)` : x.o.title, truth: x.o.summary || "A criminal group made this claim. It has not been verified.", rating: "UNVERIFIED" as const }));
  const claims: ClaimView[] = [...(narrative?.claimChecks ?? []), ...leakClaims];
  const roleLabels = [["CISO", "ciso"], ["CIO", "cio"], ["CEO", "ceo"], ["BOARD", "board"]] as const;
  const roles = narrative ? roleLabels.map(([role, k]) => ({ role, items: narrative.roles[k] ?? [] })).filter((r) => r.items.length > 0) : [];

  const timeline = collapseTimeline(
    obs.filter((x) => x.o.publishedAt).map((x) => ({ sourceId: x.o.sourceId, title: x.o.title, at: x.o.publishedAt!, hot: x.o.kind === "attempts" || x.o.kind === "exploited" || x.o.kind === "damage" })),
  );

  const scores = vulns.map((v) => v.cvssScore).filter((n): n is number => typeof n === "number");
  const kev = vulns.some((v) => v.kevCisaDateAdded);
  const top = topConfirmed(ladder);
  const row = toRow(e, cves, narrative);
  // At most 3 links per source; the rest collapse into one line that links to the source's home page.
  const sourceMap = new Map<string, SourceRef>();
  const perSource = new Map<string, number>();
  const seenLabels = new Set<string>();
  const extra = new Map<string, { n: number; home: string | null; name: string }>();
  for (const x of obs) {
    if (sourceMap.has(x.o.url)) continue;
    const key = x.o.sourceId;
    // The same source repeating the same title (a sighting feed) gets one link; the rest are counted.
    const labelKey = `${key}\u0000${x.o.title.replace(/\s+/g, " ").trim().toLowerCase()}`;
    const repeat = seenLabels.has(labelKey);
    seenLabels.add(labelKey);
    const n = repeat ? Infinity : (perSource.get(key) ?? 0) + 1;
    if (!repeat) perSource.set(key, n);
    if (n <= 3) sourceMap.set(x.o.url, ref(x));
    else {
      const cur = extra.get(key) ?? { n: 0, home: x.sourceHome ?? null, name: x.sourceName ?? key };
      cur.n++;
      extra.set(key, cur);
    }
  }
  for (const [key, x] of extra) {
    if (x.home) sourceMap.set(`more:${key}`, { label: `${x.name}: ${x.n} more reports`, url: x.home });
  }

  const technicalNames = [...new Set(vulns.map((v) => v.title?.trim()).filter((t): t is string => !!t && t !== row.title))].slice(0, 3);

  return {
    ...row,
    cves,
    technicalNames: technicalNames.length ? technicalNames : undefined,
    cvss: scores.length ? Math.max(...scores) : undefined,
    summary: e.summary ?? "",
    verdictReason: e.overrideReason ?? e.verdictReason ?? undefined,
    // Every verdict ranks, so every event can say why. An admin override replaces the rule's reasoning.
    rankWhy: e.overrideVerdict ? undefined : (e.rankWhy ?? undefined),
    exploitMaturity: (e.exploitMaturity as ExploitMaturity) ?? "none",
    facts: [
      { label: "HIGHEST CONFIRMED RUNG", value: top ? RUNG_SHORT[top] : "NOTHING YET" },
      { label: "CISA KEV", value: kev ? "LISTED" : "NOT YET" },
      { label: "EXPLOIT CODE", value: exploitCodeLabel(e.exploitMaturity, claimedOnly) },
    ],
    rungs: rungViews,
    clock,
    claims,
    timeline,
    roles,
    businessTerms: narrative?.businessExposure?.trim() || categorize(e.vendor, e.product).why || undefined,
    doThis: categorize(e.vendor, e.product).doThis,
    whyAct: narrative?.whyAct?.trim() || undefined,
    fix: narrative?.fix?.trim() || kevFix(obs.map((x) => x.o)),
    askYourTeam: narrative && questionLines(narrative.askYourTeam).length ? questionLines(narrative.askYourTeam) : starterQuestions(e.vendor, e.product),
    aiDrafted: narrative?.source === "ai_draft",
    sources: [...sourceMap.values()],
    updatedAt: e.updatedAt.toISOString(),
    trackingSince: asDisplayDate(e.firstSeenAt),
  };
}

export async function dbSourceCountForEvent(id: string): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  const [r] = await db
    .select({ n: sql<number>`count(distinct ${schema.observations.sourceId})` })
    .from(schema.observations)
    .where(eq(schema.observations.eventId, id));
  return Number(r?.n ?? 0);
}
