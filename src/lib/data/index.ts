import { unstable_cache } from "next/cache";
import { RUNGS } from "@/lib/ladder/types";
import { countVerdicts, dbKevWeeks, dbVendor, dbVendors, dbBriefEvents, dbCorrections, dbEvent, dbEventEntries, dbEventsPage, dbHomeEvents, dbKevCounts, dbStatus } from "./db";
import { EVENTS_PAGE_SIZE, HOME_CHANGED_CAP, homeSelection, paginateListed, sortListed, type Listable } from "./listing";
import {
  HOME_STEPS,
  BRIEF_STATIC,
  LIVE_BRIEF_STATIC,
  DRIVERS,
  LIVE_BOTTOM_LINE,
  NOISE,
  RANSOMWARE,
  REPORT_KPIS,
  SAMPLE_BRIEF,
  SAMPLE_COUNTS_NOTE,
  SAMPLE_KEV_KPI,
  SAMPLE_WEEK_OF,
} from "./editorial";
import { weekOfLabel } from "./format";
import { SAMPLE_EVENTS } from "./sample";
import { changedThisWeek, topFive, weekLine } from "./top";
import { groupVendors, VENDOR_KEY_RE, type VendorItem, type VendorSummary } from "./vendors";
import { normKey } from "@/lib/products";
import { loadSnapshot, loadSnapshotEvent, withFallback, type Snapshot } from "@/lib/fallback/snapshot";
import { detailToView, snapshotEventsPage, snapshotHome, snapshotVendorItems, summaryToRow } from "@/lib/fallback/views";
import type { BriefData, CorrectionView, DataMode, EventRow, EventsIndexData, EventView, HomeData, KpiView, StatusView, TrendsData, VerdictFilter } from "./types";

export * from "./types";
export { EVENTS_PAGE_SIZE, parsePage, parseVerdictFilter } from "./listing";
export { RUNG_SHORT } from "./sample";

// The status strip refreshes on the 30 minute run cadence, so it shows a stopped cron within the hour.
const STATUS_REVALIDATE = 1800;
// Everything else changes only when a scheduled run changes the public record, and that run expires
// the "stp" tag (see src/lib/ingest/cache-policy.ts). This timer is a backstop for rolling date
// windows. A short one woke the database between runs on every visit and used up the Neon free
// plan's compute hours by Dec 15, 2026.
const REVALIDATE = 6 * 3600;

export function getMode(): DataMode {
  return process.env.DATABASE_URL ? "live" : "sample";
}

/** Sample NEW and CHANGED marks, so the preview shows both. */
const SAMPLE_MARKS: Record<string, "new" | "changed"> = { php2shell: "new", "palo-alto-pan-os": "changed" };

/** Newest dated evidence on the attack, exploitation and damage rungs of a sample event. */
const sampleSignal = (e: EventView): string | undefined =>
  e.rungs
    .filter((r) => (r.rung === "attempts" || r.rung === "exploited" || r.rung === "damage") && r.state !== "none")
    .map((r) => r.newestAt?.slice(0, 10))
    .filter((x): x is string => !!x)
    .sort()
    .at(-1);

const toRow = (e: EventView): EventRow => ({
  ...(SAMPLE_MARKS[e.id] ? { mark: SAMPLE_MARKS[e.id] } : {}),
  id: e.id,
  href: e.href,
  title: e.title,
  idsLabel: e.idsLabel,
  exposure: e.exposure,
  question: e.question,
  verdict: e.verdict,
  tier: e.tier,
  ladder: e.ladder,
  topConfirmed: e.topConfirmed,
  vendor: e.vendor,
  category: e.category,
  products: e.products,
  ...(sampleSignal(e) ? { lastSignal: sampleSignal(e) } : {}),
});

const SAMPLE_STATUS: StatusView = {
  mode: "sample",
  lastRunAt: "2026-10-23T17:40:00Z",
  nextRunAt: "2026-10-23T23:40:00Z",
  progress: 62,
  runsPerDay: "4 RUNS / DAY",
  sourceCount: 112,
};

export async function getStatus(): Promise<StatusView> {
  if (getMode() === "sample") return SAMPLE_STATUS;
  return liveStatus();
}
// After a failed status or home read, this instance leaves the database alone for a minute, so
// visitors during an outage do not each retry it. A cached answer is still served meanwhile.
const DB_COOLDOWN_MS = 60_000;
// A read that has not answered by now counts as failed, so callers sharing it are not held. Below the
// 8 seconds the visit comparison waits. The query is not cancelled; its late answer is dropped.
const DB_TIMEOUT_MS = 6_000;
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The database did not answer within ${ms} ms.`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
let dbDownUntil = 0;
async function unlessDown<T>(read: () => Promise<T>): Promise<T> {
  if (Date.now() < dbDownUntil) throw new Error("The database failed a moment ago and is not being asked again yet.");
  try {
    return await within(DB_TIMEOUT_MS, read());
  } catch (e) {
    dbDownUntil = Date.now() + DB_COOLDOWN_MS;
    throw e;
  }
}
// Misses that arrive together share one database read on this instance. Only the pending read of
// public data is shared, inside the cache callback: each request still makes its own cache call, so
// Next records the tags for it. A miss just after a tag expiry can join a read that began before it.
const pending = new Map<string, Promise<unknown>>();
function together<T>(key: string, read: () => Promise<T>): Promise<T> {
  let work = pending.get(key) as Promise<T> | undefined;
  if (!work) {
    work = read().finally(() => pending.delete(key));
    pending.set(key, work);
  }
  return work;
}
// A new cache key every 30 minutes. A timer alone serves the old copy to the first reader after a
// quiet stretch, which could be hours old; a new key has no old copy. Instances read it separately.
const cachedStatus = () => {
  const bucket = String(Math.floor(Date.now() / (STATUS_REVALIDATE * 1000)));
  return unstable_cache(() => together(`stp-status:${bucket}`, () => unlessDown(dbStatus)), ["stp-status", bucket], { revalidate: STATUS_REVALIDATE, tags: ["stp"] })();
};
const liveStatus = () => withFallback("status", cachedStatus, async () => snapshotStatus(await loadSnapshot()));

/** The status strip while pages show the snapshot: the snapshot's own last complete run, no next run. */
function snapshotStatus(snap: Snapshot): StatusView {
  return {
    mode: "live",
    lastRunAt: snap.status?.lastCompleteAt ?? snap.snapshotAt,
    nextRunAt: null,
    progress: null,
    runsPerDay: "4+ RUNS / DAY",
    sourceCount: snap.status?.sources?.total ?? null,
    snapshotAt: snap.snapshotAt,
  };
}

/** Sample events in the same shape the live lists use, so both modes share one ordering. */
const SAMPLE_LISTED: (Listable & { view: EventView })[] = SAMPLE_EVENTS.map((view) => {
  const times = [view.updatedAt, ...view.rungs.map((r) => r.newestAt)].filter((x): x is string => !!x).map((x) => Date.parse(x));
  return { id: view.id, verdict: view.verdict, tier: view.tier, evidenceAt: Math.max(...times), reports: view.sources.length, view };
});

/** Sample weekly KEV additions ending the sample week (Oct 19, 2026). Illustrative, not real counts. */
const SAMPLE_KEV_WEEKS = [4, 7, 3, 5, 9, 6, 4, 8, 5, 11, 7, 3].map((count, i) => {
  const d = new Date(Date.UTC(2026, 9, 19 - 7 * (11 - i)));
  return { week: d.toISOString().slice(0, 10), count, partial: i === 11 };
});

/** The live "confirmed exploited" tile. Its numbers come from the CISA KEV rows we hold. */
function kevTile(kev: { d7: number; d30: number }): KpiView {
  return {
    label: "NEW CONFIRMED EXPLOITED · 7D",
    value: String(kev.d7),
    delta: `${kev.d30} IN 30 DAYS`,
    deltaTone: "muted",
    meaning: "Flaws CISA confirmed are used in real attacks.",
    source: "CISA KEV",
    sourceUrl: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
  };
}

function sampleHome(): HomeData {
  // Sample dates are fixed, so measure the 30-day Act now window from the newest sample evidence.
  const shown = homeSelection(SAMPLE_LISTED, Math.max(...SAMPLE_LISTED.map((x) => x.evidenceAt))).map((x) => x.view);
  const events = shown.map(toRow);
  const top = topFive(events);
  return {
    status: SAMPLE_STATUS,
    weekOf: SAMPLE_WEEK_OF,
    top,
    weekLine: weekLine(events, top, countVerdicts(SAMPLE_EVENTS).act_now),
    kevWeeks: SAMPLE_KEV_WEEKS,
    counts: countVerdicts(SAMPLE_EVENTS),
    countsNote: SAMPLE_COUNTS_NOTE,
    kpis: [SAMPLE_KEV_KPI],
    changed: changedThisWeek(events, top, HOME_CHANGED_CAP),
    actions: HOME_STEPS,
  };
}

async function liveHome(): Promise<HomeData> {
  const [{ counts, items: list, changed, freshUntil }, status, kev, kevWeeks] = await Promise.all([dbHomeEvents(), dbStatus(), dbKevCounts(), dbKevWeeks()]);
  const events = list.map((x) => x.row);
  const top = topFive(events);
  return {
    status,
    freshUntil,
    weekOf: weekOfLabel(new Date()),
    top,
    weekLine: weekLine(events, top, counts.act_now),
    kevWeeks,
    counts,
    countsNote: counts.total === 0 ? "No events are tracked yet." : "Counts follow the published verdict rules.",
    kpis: [kevTile(kev)],
    changed: changedThisWeek(changed.map((x) => x.row), top, HOME_CHANGED_CAP),
    actions: HOME_STEPS,
  };
}
const homeEntry = (after: string) =>
  unstable_cache(() => together(`stp-home:${after}`, () => unlessDown(liveHome)), ["stp-home", after], { revalidate: REVALIDATE, tags: ["stp"] })();

/** Deadlines followed inside one half hour. Rows that enter the lists can bring more; past this the snapshot shows. */
const AGED_STEPS = 20;
const aged = (home: HomeData) => !!home.freshUntil && Date.now() >= home.freshUntil;

/**
 * The cached home content. Once its lists have aged, it is read under a key for the current half
 * hour, which skips older deadlines. A deadline that has passed since that entry was built takes one
 * more key. Content still aged after that, or whose deadline does not move on, is never returned:
 * the caller falls back to the snapshot until a later half hour reads it again.
 *
 * Database reads are not limited to one. Each instance or region can read each key once (more if the
 * cache drops it), an aged first entry adds up to a read per half hour until it is refreshed, and
 * Next can also refresh an old entry in the background.
 */
async function cachedLiveHome(): Promise<HomeData> {
  let home = await homeEntry("first");
  if (!aged(home)) return home;
  const window = Math.floor(Date.now() / (STATUS_REVALIDATE * 1000));
  home = await homeEntry(`aged-${window}`);
  for (let i = 0; i < AGED_STEPS && aged(home); i++) {
    const past = home.freshUntil!;
    home = await homeEntry(`aged-${window}-${past}`);
    if (home.freshUntil && home.freshUntil <= past) break;
  }
  if (aged(home)) throw new Error("The home lists are still past their age after being read again.");
  return home;
}

/** The home page from the snapshot. KEV counts cover every flaw CISA lists, which the snapshot does not hold, so the chart and tile stay off. */
async function snapshotHomeData(): Promise<HomeData> {
  const snap = await loadSnapshot();
  const h = snapshotHome(snap.events);
  return {
    status: snapshotStatus(snap),
    weekOf: weekOfLabel(new Date()),
    top: h.top,
    weekLine: h.weekLine,
    kevWeeks: [],
    counts: h.counts,
    countsNote: "Counts are from the nightly snapshot.",
    kpis: [],
    changed: [],
    actions: HOME_STEPS,
  };
}

export async function getHomeData(): Promise<HomeData> {
  if (getMode() === "sample") return sampleHome();
  const home = await withFallback("home", cachedLiveHome, snapshotHomeData);
  if (home.status.snapshotAt) return home;
  // The home content keeps for hours between real changes; the status strip must not, or a quiet
  // run would show DELAYED. Read it from its own 30 minute cache.
  return { ...home, status: await liveStatus(), weekOf: weekOfLabel(new Date()) };
}

/** Report figures and context: the /trends page. Nothing here comes from the database. */
export function getTrendsData(): TrendsData {
  const sample = getMode() === "sample";
  const ransomware = RANSOMWARE.filter((r) => !r.needsApproval);
  const dates = [...REPORT_KPIS.map((k) => k.asOf), ...ransomware.map((r) => r.asOf)].filter((x): x is string => !!x).sort();
  return {
    asOf: dates.at(-1) ?? "",
    kpis: REPORT_KPIS,
    noise: sample ? NOISE : NOISE.filter((n) => !n.title.includes("PHP2Shell")),
    drivers: DRIVERS,
    ransomware,
  };
}

const cachedLiveEvent = unstable_cache(async (id: string) => dbEvent(id), ["stp-event"], { revalidate: REVALIDATE, tags: ["stp"] });

export async function getEvent(id: string): Promise<{ event: EventView; status: StatusView } | null> {
  if (getMode() === "sample") {
    const event = SAMPLE_EVENTS.find((e) => e.id === id);
    return event ? { event, status: SAMPLE_STATUS } : null;
  }
  return withFallback(
    "event",
    async () => {
      const [event, status] = await Promise.all([cachedLiveEvent(id), cachedStatus()]);
      return event ? { event, status } : null;
    },
    async () => {
      const snap = await loadSnapshot();
      const detail = await loadSnapshotEvent(id, snap);
      return detail ? { event: detailToView(detail), status: snapshotStatus(snap) } : null;
    },
  );
}

function sampleBrief(): BriefData {
  const flagship = SAMPLE_EVENTS[0];
  return {
    weekOf: SAMPLE_WEEK_OF,
    bottomLine: SAMPLE_BRIEF.bottomLine,
    counts: countVerdicts(SAMPLE_EVENTS),
    changes: SAMPLE_BRIEF.changes,
    flagship: { title: flagship.title, ladder: flagship.ladder },
    position: BRIEF_STATIC.position,
    notConcern: BRIEF_STATIC.notConcern,
    questions: BRIEF_STATIC.questions,
    sourcesLine: BRIEF_STATIC.sourcesLine,
  };
}

/** One factual sentence pair from live counts. No judgment words beyond the published verdict names. */
export function briefBottomLine(kev: { d7: number; d30: number }, actNow: number): string {
  const flaws = (n: number) => (n === 1 ? "1 newly exploited flaw" : `${n} newly exploited flaws`);
  return `CISA confirmed ${flaws(kev.d7)} in the last 7 days and ${kev.d30} in the last 30 days. ${actNow === 1 ? "1 event is" : `${actNow} events are`} rated Act now.`;
}

/** A board reader gets the plain "what it is" line and the first step, never the advisory's own wording. */
export function briefChangeText(row: Pick<EventRow, "exposure" | "category">): string {
  const step = row.category?.doThis?.trim();
  return [row.exposure.trim(), step ? `First step: ${step}` : ""].filter(Boolean).join(" ");
}

async function liveBrief(): Promise<BriefData> {
  const [{ counts, top, recent }, kev] = await Promise.all([dbBriefEvents(), dbKevCounts()]);
  return {
    weekOf: weekOfLabel(new Date()),
    bottomLine: briefBottomLine(kev, counts.act_now) || LIVE_BOTTOM_LINE,
    counts,
    changes: recent.map((x) => ({ lead: `${x.row.title}.`, text: briefChangeText(x.row) })),
    flagship: top ? { title: top.row.title, ladder: top.row.ladder } : null,
    position: LIVE_BRIEF_STATIC.position,
    notConcern: BRIEF_STATIC.notConcern,
    questions: BRIEF_STATIC.questions,
    sourcesLine: LIVE_BRIEF_STATIC.sourcesLine,
  };
}
const cachedLiveBrief = unstable_cache(liveBrief, ["stp-brief"], { revalidate: REVALIDATE, tags: ["stp"] });

/** The board brief from the snapshot. The KEV sentence needs every CISA listing, so the fixed line stands in. */
async function snapshotBrief(): Promise<BriefData> {
  const snap = await loadSnapshot();
  const week = Date.now() - 7 * 86_400_000;
  const recent = snap.events.filter((s) => Date.parse(s.updatedAt) >= week).slice(0, 3).map(summaryToRow);
  const first = snap.events[0] ? summaryToRow(snap.events[0]) : null;
  return {
    weekOf: weekOfLabel(new Date()),
    bottomLine: `${LIVE_BOTTOM_LINE} The database is not answering, so this brief uses the nightly snapshot from ${snap.snapshotAt.slice(0, 10)}.`,
    counts: countVerdicts(snap.events),
    changes: recent.map((row) => ({ lead: `${row.title}.`, text: briefChangeText(row) })),
    flagship: first ? { title: first.title, ladder: first.ladder } : null,
    position: LIVE_BRIEF_STATIC.position,
    notConcern: BRIEF_STATIC.notConcern,
    questions: BRIEF_STATIC.questions,
    sourcesLine: LIVE_BRIEF_STATIC.sourcesLine,
  };
}

export async function getBriefData(): Promise<{ brief: BriefData; mode: DataMode }> {
  const mode = getMode();
  return { brief: mode === "sample" ? sampleBrief() : await withFallback("brief", cachedLiveBrief, snapshotBrief), mode };
}

const cachedLiveEventsPage = unstable_cache(async (filter: VerdictFilter, page: number, product: string) => dbEventsPage(filter, page, product || undefined), ["stp-events-page"], { revalidate: REVALIDATE, tags: ["stp"] });

/** A product filter from the query string: short, printable, or nothing. */
export function parseProductFilter(raw: string | string[] | undefined): string | undefined {
  const v = Array.isArray(raw) ? raw[0] : raw;
  const t = v?.trim().slice(0, 80);
  return t && /^[\w .&/+()-]+$/.test(t) ? t : undefined;
}

/** The /events index: filterable by verdict and product, 25 events a page. */
export async function getEventsIndex(filter: VerdictFilter, page: number, product?: string): Promise<EventsIndexData> {
  const mode = getMode();
  if (mode === "sample") {
    // Vendor pages link sample products by the fixed sample vendor map, so the filter honours it too.
    const listed = product ? SAMPLE_LISTED.filter((x) => (x.view.products ?? []).some((p) => p.slug === product || p.label.toLowerCase() === product.toLowerCase()) || x.view.vendor?.toLowerCase() === product.toLowerCase() || sampleVendorRef(x.view.id)?.slug === product) : SAMPLE_LISTED;
    const p = paginateListed(listed, filter, page);
    return {
      status: SAMPLE_STATUS,
      mode,
      filter,
      product,
      counts: countVerdicts(SAMPLE_EVENTS),
      rows: p.items.map((x) => toRow(x.view)),
      total: p.total,
      page: p.page,
      pages: p.pages,
      pageSize: EVENTS_PAGE_SIZE,
    };
  }
  const [r, status] = await withFallback(
    "events index",
    () => Promise.all([cachedLiveEventsPage(filter, page, product ?? ""), cachedStatus()]),
    async () => {
      const snap = await loadSnapshot();
      return [snapshotEventsPage(snap.events, filter, page, product), snapshotStatus(snap)] as const;
    },
  );
  return { status, mode, filter, product, counts: r.counts, rows: r.rows, total: r.total, page: r.page, pages: r.pages, pageSize: EVENTS_PAGE_SIZE };
}

const cachedLiveVendors = unstable_cache(async () => dbVendors(), ["stp-vendors"], { revalidate: REVALIDATE, tags: ["stp"] });
const cachedLiveVendor = unstable_cache(async (key: string) => dbVendor(key), ["stp-vendor"], { revalidate: REVALIDATE, tags: ["stp"] });

/** Sample events carry few product chips, so vendors come from this fixed list. */
const SAMPLE_VENDOR: Record<string, [string, string, string]> = {
  php2shell: ["php", "PHP", "PHP"],
  "citrix-netscaler": ["citrix", "Citrix", "Citrix NetScaler ADC"],
  "beyondtrust-remote-support": ["beyondtrust", "BeyondTrust", "BeyondTrust Remote Support"],
  "ivanti-connect-secure": ["ivanti", "Ivanti", "Ivanti Connect Secure"],
  "palo-alto-pan-os": ["paloaltonetworks", "Palo Alto Networks", "PAN-OS"],
  "atlassian-file-exposure": ["atlassian", "Atlassian", "Atlassian Confluence"],
  "php-unpatched-flaw": ["php", "PHP", "PHP"],
  "plex-media-server": ["plex", "Plex", "Plex Media Server"],
};

function sampleVendorRef(id: string) {
  const v = SAMPLE_VENDOR[id];
  return v ? { vendorKey: v[0], vendor: v[1], slug: `${v[0]}/${normKey(v[2])}`, label: v[2], kind: "direct" as const } : undefined;
}

function sampleVendorItems(): VendorItem[] {
  return sortListed(SAMPLE_LISTED).map((x) => {
    const ref = sampleVendorRef(x.view.id);
    return { id: x.view.id, verdict: x.view.verdict, products: ref ? [ref] : [] };
  });
}

/** Every vendor named by an event, Act now count first. */
export async function getVendors(): Promise<{ mode: DataMode; status: StatusView; vendors: VendorSummary[] }> {
  const mode = getMode();
  if (mode === "sample") return { mode, status: SAMPLE_STATUS, vendors: groupVendors(sampleVendorItems()) };
  const [vendors, status] = await withFallback(
    "vendors",
    () => Promise.all([cachedLiveVendors(), cachedStatus()]),
    async () => {
      const snap = await loadSnapshot();
      return [groupVendors(snapshotVendorItems(snap.events)), snapshotStatus(snap)] as const;
    },
  );
  return { mode, status, vendors };
}

/** One vendor page, or null when no event names the vendor. */
export async function getVendor(key: string): Promise<{ mode: DataMode; status: StatusView; vendor: VendorSummary; rows: EventRow[] } | null> {
  if (!VENDOR_KEY_RE.test(key)) return null;
  const mode = getMode();
  if (mode === "sample") {
    const vendor = groupVendors(sampleVendorItems()).find((v) => v.key === key);
    if (!vendor) return null;
    const ids = new Set(vendor.eventIds);
    return { mode, status: SAMPLE_STATUS, vendor, rows: sortListed(SAMPLE_LISTED).filter((x) => ids.has(x.view.id)).map((x) => toRow(x.view)) };
  }
  const [r, status] = await withFallback(
    "vendor",
    () => Promise.all([cachedLiveVendor(key), cachedStatus()]),
    async () => {
      const snap = await loadSnapshot();
      const vendor = groupVendors(snapshotVendorItems(snap.events)).find((v) => v.key === key);
      if (!vendor) return [null, snapshotStatus(snap)] as const;
      const ids = new Set(vendor.eventIds.slice(0, 100));
      return [{ vendor, rows: snap.events.filter((s) => ids.has(s.id)).map(summaryToRow) }, snapshotStatus(snap)] as const;
    },
  );
  return r ? { mode, status, ...r } : null;
}

const cachedLiveCorrections = unstable_cache(async () => dbCorrections(), ["stp-corrections"], { revalidate: REVALIDATE, tags: ["stp"] });

/** The public corrections log, newest first. Sample mode has none. */
export async function getCorrections(): Promise<{ mode: DataMode; rows: CorrectionView[]; unavailable?: boolean }> {
  const mode = getMode();
  if (mode === "sample") return { mode, rows: [] };
  // The snapshot does not carry the log, so a database outage says the log is unavailable rather than empty.
  return withFallback("corrections", async () => ({ mode, rows: await cachedLiveCorrections() }), async () => ({ mode, rows: [], unavailable: true }));
}

const cachedLiveEventEntries = unstable_cache(async () => dbEventEntries(), ["stp-event-entries"], { revalidate: 3600, tags: ["stp"] });

/** Every public event id with its last update, for the sitemap. */
export async function getEventEntries(): Promise<{ id: string; updatedAt: string }[]> {
  if (getMode() === "sample") return SAMPLE_EVENTS.map((e) => ({ id: e.id, updatedAt: e.updatedAt }));
  try {
    return await withFallback("sitemap", cachedLiveEventEntries, async () => (await loadSnapshot()).events.map((s) => ({ id: s.id, updatedAt: s.updatedAt })));
  } catch {
    return [];
  }
}

export const RUNG_ORDER = RUNGS;
