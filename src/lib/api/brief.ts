import { CURRENT_RULES_VERSION } from "@/lib/ladder/rules";
import { weekOfLabel, weekStartIso } from "@/lib/data/format";
import { loadSnapshot, type Snapshot } from "@/lib/fallback/snapshot";
import { snapshotApiBrief } from "@/lib/fallback/views";
import type { ApiBrief, LiveBrief } from "./v1";

/**
 * The one reader behind /api/v1/brief, MCP get_brief and the brief feed. A verified nightly
 * publication that is fresh enough is served without touching the database; otherwise the database
 * is read, and the publication is the fallback. The nightly snapshot copies the events and status
 * endpoints, which still read the database, so it never reads its own publication.
 */

/**
 * How long after its last complete source run a publication may be served ahead of the database:
 * one ingest interval. HTTP caches get only what is left of it (see briefCacheControl).
 */
export const PUBLICATION_MAX_AGE_MS = 30 * 60 * 1000;
/** After a failed database read, how long this server instance serves the publication without retrying. */
export const DB_COOLDOWN_MS = 60 * 1000;
/** A slow publication host must not hold up an answer the database can give. */
export const PUBLICATION_TIMEOUT_MS = 5000;

export interface BriefPublication {
  snapshotAt: string;
  /** The last complete source run inside the publication, as it says. */
  dataAsOf: string | null;
  /** Seconds since `asOf` (since `snapshotAt` when `asOf` is null), at the time of this answer. */
  ageSeconds: number;
  reason: "fresh" | "newer_data" | "database_unavailable";
  coverage: { events: number; sourcesTotal: number | null; sourcesOk: number | null };
}

export interface BriefResult extends ApiBrief {
  /** When this answer's content was produced: the database read, or the publication. */
  generatedAt: string;
  /** When the data was current: the last successful sync behind it. Null when unknown, never the request time. */
  asOf: string | null;
  /** Set on a database answer kept from before the database stopped answering. */
  held?: { reason: "database_unavailable" };
  /** Set when the brief comes from the nightly publication. */
  publication?: BriefPublication;
}

interface Deps {
  live: () => Promise<LiveBrief | null>;
  /** Caches successful live reads. A failed read must throw so it is never cached. */
  cache?: (read: () => Promise<BriefResult | null>) => () => Promise<BriefResult | null>;
  publication?: () => Promise<Snapshot>;
}

/** The publication's last complete run. NaN when it does not give one that is coherent with when it was taken. */
function completeTime(snap: Snapshot, now: number): number {
  const taken = Date.parse(snap.snapshotAt);
  const complete = Date.parse(snap.status?.lastCompleteAt ?? "");
  return complete <= taken && taken <= now ? complete : NaN;
}

/** Coherent dates, a good status and the current rules. */
function isGoodPublication(snap: Snapshot, now: number): boolean {
  const { status } = snap;
  return (
    Number.isFinite(completeTime(snap, now)) &&
    status?.state === "ok" &&
    status.sources?.failing === 0 &&
    status.sources.stale === 0 &&
    snap.rulesVersion === CURRENT_RULES_VERSION &&
    status.rulesVersion === CURRENT_RULES_VERSION
  );
}

/** Whether a publication may be served instead of reading a database that works. */
export function isFreshPublication(snap: Snapshot, now: number): boolean {
  return isGoodPublication(snap, now) && now - completeTime(snap, now) < PUBLICATION_MAX_AGE_MS;
}

/** Cache-Control that keeps HTTP caches from holding a publication or held answer too long. Null for a current database answer. */
export function briefCacheControl(brief: Partial<Pick<BriefResult, "publication" | "held">>): string | null {
  const p = brief.publication;
  if (!p && !brief.held) return null;
  const left = p?.reason === "fresh" ? PUBLICATION_MAX_AGE_MS / 1000 - p.ageSeconds : DB_COOLDOWN_MS / 1000;
  return `public, max-age=0, s-maxage=${Math.max(0, Math.min(left, 300))}, must-revalidate`;
}

/** Dated to the week of the data, never to the week of the request. Call only with a snapshot taken in the past. */
function fromPublication(snap: Snapshot, now: Date, reason: BriefPublication["reason"]): BriefResult {
  const complete = completeTime(snap, now.getTime());
  const known = Number.isFinite(complete);
  // Without a complete run, the time it was taken is the latest the data can be. asOf stays null.
  const at = new Date(known ? complete : Date.parse(snap.snapshotAt));
  const sources = snap.status?.sources;
  return {
    ...snapshotApiBrief(snap.events, { week: weekStartIso(at), weekOf: weekOfLabel(at), rulesVersion: snap.rulesVersion ?? CURRENT_RULES_VERSION }, at.getTime()),
    generatedAt: snap.snapshotAt,
    asOf: known ? at.toISOString() : null,
    snapshotAt: snap.snapshotAt,
    publication: {
      snapshotAt: snap.snapshotAt,
      dataAsOf: snap.status?.lastCompleteAt ?? null,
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

export function createBriefReader({ live, cache = (read) => read, publication = loadSnapshot }: Deps) {
  /** When the database last failed here. */
  let failedAt = -Infinity;
  /** The last database answer this instance served, kept for outages. */
  let lastLive: BriefResult | null = null;

  // The failure is noted inside the cached read, so a failed background refresh counts too.
  const readLive = cache(async () => {
    const now = new Date();
    try {
      const brief = await live();
      failedAt = -Infinity;
      return brief && { ...brief, generatedAt: now.toISOString() };
    } catch (e) {
      failedAt = Date.now();
      throw e;
    }
  });

  return async function readBrief(): Promise<BriefResult | null> {
    const now = new Date();
    const found = await within(PUBLICATION_TIMEOUT_MS, publication()).catch((e) => {
      console.error("[stp] api brief: the publication could not be verified.", e);
      return null;
    });
    // A publication not taken at a past time cannot be dated, so it is not used.
    const snap = found && Date.parse(found.snapshotAt) <= now.getTime() ? found : null;
    if (snap && isFreshPublication(snap, now.getTime())) return fromPublication(snap, now, "fresh");
    const held = (b: BriefResult): BriefResult => ({ ...b, held: { reason: "database_unavailable" } });
    // In an outage, a database answer already held wins unless the publication's data is newer.
    const fallback = (s: Snapshot) => {
      const complete = completeTime(s, now.getTime());
      const holds = lastLive?.asOf && !(complete > Date.parse(lastLive.asOf));
      return holds ? held(lastLive!) : fromPublication(s, now, "database_unavailable");
    };
    if (snap && now.getTime() < failedAt + DB_COOLDOWN_MS) return fallback(snap);
    try {
      const brief = await readLive();
      if (!brief) return snap ? fromPublication(snap, now, "database_unavailable") : null;
      lastLive = brief;
      // A database that answers can still be frozen. Newer published data wins; the time the file was copied never does.
      if (snap && brief.asOf && isGoodPublication(snap, now.getTime()) && completeTime(snap, now.getTime()) > Date.parse(brief.asOf)) return fromPublication(snap, now, "newer_data");
      // A cache can hand back a read from before a failure.
      return Date.parse(brief.generatedAt) <= failedAt ? held(brief) : brief;
    } catch (e) {
      console.error("[stp] api brief: the database read failed.", e);
      if (!snap) {
        if (lastLive) return held(lastLive);
        throw e;
      }
      return fallback(snap);
    }
  };
}
