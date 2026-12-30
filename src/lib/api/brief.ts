import { CURRENT_RULES_VERSION } from "@/lib/ladder/rules";
import { weekOfLabel, weekStartIso } from "@/lib/data/format";
import { loadSnapshot, type Snapshot } from "@/lib/fallback/snapshot";
import { snapshotApiBrief } from "@/lib/fallback/views";
import type { ApiBrief, LiveBrief } from "./v1";

/**
 * The one reader behind /api/v1/brief, MCP get_brief and the brief feed. The database is
 * authoritative: it alone knows what has since been hidden, renamed or merged. The nightly
 * publication is served only when the database fails, as a dated archive. A published file cannot
 * revoke itself, so an archive can still show what was corrected after it was made.
 *
 * Serving a fresh publication ahead of a working database is built but off (preferPublication)
 * until published corrections can be guaranteed.
 */

/** How long after its last complete source run a publication may count as fresh: one ingest interval. */
export const PUBLICATION_MAX_AGE_MS = 30 * 60 * 1000;
/** A database read older than this is marked stale. Also how long a read is cached before it is refreshed. */
export const LIVE_MAX_AGE_MS = 30 * 60 * 1000;
/** After a failed database read, how long this server instance serves the publication without retrying. */
export const DB_COOLDOWN_MS = 60 * 1000;
/** A slow publication host must not hold up the answer for long. */
export const PUBLICATION_TIMEOUT_MS = 5000;

export interface BriefPublication {
  snapshotAt: string;
  /** The last complete source run inside the publication. Null when it gives none that is coherent. */
  dataAsOf: string | null;
  /** Seconds since `asOf` (since `snapshotAt` when `asOf` is null), at the time of this answer. */
  ageSeconds: number;
  reason: "fresh" | "database_unavailable";
  coverage: { events: number; sourcesTotal: number | null; sourcesOk: number | null };
}

export interface BriefResult extends ApiBrief {
  /** When this answer's content was produced: the database read, or the publication. */
  generatedAt: string;
  /** When the data was current: the last successful sync behind it. Null when unknown, never the request time. */
  asOf: string | null;
  /** Set on a cached database read older than the refresh interval. It says nothing about why. */
  stale?: { reason: "cached_read"; ageSeconds: number };
  /** Set when the brief comes from the nightly publication. */
  publication?: BriefPublication;
}

interface Deps {
  /** Null only when no database is configured. An empty database is a brief with no items. */
  live: () => Promise<LiveBrief | null>;
  /** Caches successful live reads. A failed read must throw so it is never cached. */
  cache?: (read: () => Promise<BriefResult | null>) => () => Promise<BriefResult | null>;
  publication?: () => Promise<Snapshot>;
  preferPublication?: boolean;
}

/** The publication's last complete run. NaN when it does not give one that is coherent with when it was taken. */
function completeTime(snap: Snapshot, now: number): number {
  const taken = Date.parse(snap.snapshotAt);
  const complete = Date.parse(snap.status?.lastCompleteAt ?? "");
  return complete <= taken && taken <= now ? complete : NaN;
}

/** Recent, with coherent dates, a good status and the current rules. */
export function isFreshPublication(snap: Snapshot, now: number): boolean {
  const { status } = snap;
  return (
    now - completeTime(snap, now) < PUBLICATION_MAX_AGE_MS &&
    status?.state === "ok" &&
    status.sources?.failing === 0 &&
    status.sources.stale === 0 &&
    snap.rulesVersion === CURRENT_RULES_VERSION &&
    status.rulesVersion === CURRENT_RULES_VERSION
  );
}

/** Cache-Control for any brief answer: HTTP caches never hold it past its window or serve it stale. */
export function briefCacheControl(brief: Pick<BriefResult, "generatedAt" | "publication" | "stale">): string {
  const p = brief.publication;
  const left = p
    ? p.reason === "fresh"
      ? PUBLICATION_MAX_AGE_MS / 1000 - p.ageSeconds
      : DB_COOLDOWN_MS / 1000
    : brief.stale
      ? DB_COOLDOWN_MS / 1000
      : Math.floor((LIVE_MAX_AGE_MS - (Date.now() - Date.parse(brief.generatedAt))) / 1000);
  return `public, max-age=0, s-maxage=${Math.max(0, Math.min(left, 300))}, must-revalidate`;
}

/** Dated to the week of the data, never to the week of the request. Call only with a snapshot taken in the past. */
function fromPublication(snap: Snapshot, now: Date, reason: BriefPublication["reason"]): BriefResult {
  const complete = completeTime(snap, now.getTime());
  const asOf = Number.isFinite(complete) ? new Date(complete).toISOString() : null;
  // Without a complete run, the time it was taken is the latest the data can be. asOf stays null.
  const at = new Date(asOf ?? snap.snapshotAt);
  const sources = snap.status?.sources;
  const brief = snapshotApiBrief(snap.events, { week: weekStartIso(at), weekOf: weekOfLabel(at), rulesVersion: snap.rulesVersion ?? CURRENT_RULES_VERSION }, at.getTime());
  const taken = new Date(snap.snapshotAt).toISOString().slice(0, 10);
  return {
    ...brief,
    weekLine: reason === "database_unavailable" ? `Archive copy made ${taken}. Later corrections may be missing. ${brief.weekLine}` : brief.weekLine,
    generatedAt: snap.snapshotAt,
    asOf,
    snapshotAt: snap.snapshotAt,
    publication: {
      snapshotAt: snap.snapshotAt,
      dataAsOf: asOf,
      // Rounded up, so a cache is never given a second more than is left.
      ageSeconds: Math.ceil((now.getTime() - at.getTime()) / 1000),
      reason,
      coverage: { events: snap.events.length, sourcesTotal: sources?.total ?? null, sourcesOk: sources?.ok ?? null },
    },
  };
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer within ${ms} ms.`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export function createBriefReader({ live, cache = (read) => read, publication = loadSnapshot, preferPublication = false }: Deps) {
  let dbDownUntil = 0;

  // The failure is noted inside the cached read, so a failed background refresh counts too.
  const readLive = cache(async () => {
    const now = new Date();
    try {
      const brief = await live();
      dbDownUntil = 0;
      return brief && { ...brief, generatedAt: now.toISOString() };
    } catch (e) {
      dbDownUntil = Date.now() + DB_COOLDOWN_MS;
      throw e;
    }
  });

  /** The publication as a brief, or null when it cannot be verified, dated or converted. */
  async function published(now: Date, reason: BriefPublication["reason"]): Promise<BriefResult | null> {
    try {
      const snap = await within(PUBLICATION_TIMEOUT_MS, publication());
      if (!(Date.parse(snap.snapshotAt) <= now.getTime())) return null;
      if (reason === "fresh" && !isFreshPublication(snap, now.getTime())) return null;
      return fromPublication(snap, now, reason);
    } catch (e) {
      console.error("[stp] api brief: the publication could not be used.", e);
      return null;
    }
  }

  /** Null means unavailable: no database configured, or it failed and there is no usable publication. */
  return async function readBrief(): Promise<BriefResult | null> {
    const now = new Date();
    if (preferPublication) {
      const fresh = await published(now, "fresh");
      if (fresh) return fresh;
    }
    if (now.getTime() < dbDownUntil) {
      const archive = await published(now, "database_unavailable");
      if (archive) return archive;
    }
    try {
      const brief = await readLive();
      if (!brief) return null;
      // A cache can hand back an old read, whether or not anything is wrong.
      const age = Date.now() - Date.parse(brief.generatedAt);
      return age > LIVE_MAX_AGE_MS ? { ...brief, stale: { reason: "cached_read", ageSeconds: Math.floor(age / 1000) } } : brief;
    } catch (e) {
      console.error("[stp] api brief: the database read failed.", e);
      return published(now, "database_unavailable");
    }
  };
}
