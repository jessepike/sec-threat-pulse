import { CURRENT_RULES_VERSION } from "@/lib/ladder/rules";
import type { SourceHealth } from "@/lib/ingest/health";
import { API_VERSION } from "./v1";
import { SITE_URL } from "@/lib/site";

/**
 * The public health report behind /status.json and /api/v1/health.
 *
 * Two clocks matter and they are kept apart, as Security Market Pulse does: `lastCompleteAt` is the
 * last time the events cron finished and the public pages were rebuilt from fresh evidence;
 * `lastAttemptAt` is the last time anything ran, success or not. A site that keeps attempting and
 * never completes is delayed, and this report says so.
 */

export type SiteState = "ok" | "delayed" | "down";

/** The site is delayed when nothing has completed for this long. Runs are due every 30 minutes, so this is one missed run. */
export const DELAYED_AFTER_MS = 60 * 60_000;
/** The scheduled run (ingest, then events sync) fires every 30 minutes. See vercel.json. */
export const RUN_INTERVAL_MS = 30 * 60_000;

export interface HealthInput {
  /** Per-source health from the ingest health check. */
  sources: SourceHealth[];
  /** Health of the events cron itself. */
  eventsSync: SourceHealth;
  /** Last run of the events cron, success or not. */
  eventsSyncAttemptAt: string | null;
  /** Newest run start across all sources, success or not. */
  sourcesAttemptAt: string | null;
  /** Database storage check, when available. */
  database: SourceHealth | null;
  counts: { act_now: number; watch: number; low: number; total: number };
  /** Newest dated evidence across visible events. */
  newestEvidenceAt: string | null;
}

export interface HealthReport {
  apiVersion: string;
  generatedAt: string;
  /** ok: fresh. delayed: alive but nothing completed within the hour. down: no data at all. */
  state: SiteState;
  /** One plain sentence a reader or an agent can show. */
  summary: string;
  lastCompleteAt: string | null;
  lastAttemptAt: string | null;
  /** When the next scheduled run is due, from the last complete run. */
  nextRunDueAt: string | null;
  rulesVersion: string;
  counts: HealthInput["counts"];
  newestEvidenceAt: string | null;
  sources: {
    total: number;
    ok: number;
    failing: number;
    stale: number;
    unconfigured: number;
    list: { id: string; name: string; state: SourceHealth["state"]; lastSuccessAt: string | null; reason: string }[];
  };
  eventsSync: { state: SourceHealth["state"]; lastSuccessAt: string | null; reason: string };
  database: { state: SourceHealth["state"]; reason: string } | null;
  /** Set when the database did not answer and pages and the API serve the nightly snapshot. */
  fallback?: { snapshotAt: string; reason: string };
  links: { site: string; api: string; methodology: string; alerts: string };
}

function later(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/** The ingest health check appends the stored error for the admin console. The public report drops it. */
function publicReason(reason: string): string {
  return reason.split(" Last error:")[0];
}

export function buildHealth(input: HealthInput, now: Date = new Date()): HealthReport {
  const lastCompleteAt = input.eventsSync.lastSuccessAt ?? null;
  const lastAttemptAt = later(input.eventsSyncAttemptAt, input.sourcesAttemptAt);
  const age = lastCompleteAt ? now.getTime() - Date.parse(lastCompleteAt) : Infinity;
  const state: SiteState = !lastCompleteAt && input.counts.total === 0 ? "down" : age > DELAYED_AFTER_MS ? "delayed" : "ok";
  const failing = input.sources.filter((s) => s.state === "failing").length;
  const stale = input.sources.filter((s) => s.state === "stale").length;
  const unhealthy = failing + stale;
  const mins = Number.isFinite(age) ? Math.round(age / 60_000) : null;
  const summary =
    state === "down"
      ? "No data is available. The site has not completed a run."
      : state === "delayed"
        ? `Delayed. The last complete run was ${mins} minutes ago; runs are due every 30 minutes. The site shows the last good data.`
        : unhealthy
          ? `Fresh. The last complete run was ${mins} minutes ago. ${unhealthy} of ${input.sources.length} sources ${unhealthy === 1 ? "needs" : "need"} attention; the rest are current.`
          : `Fresh. The last complete run was ${mins} minutes ago and every source is current.`;
  return {
    apiVersion: API_VERSION,
    generatedAt: now.toISOString(),
    state,
    summary,
    lastCompleteAt,
    lastAttemptAt,
    nextRunDueAt: lastCompleteAt ? new Date(Date.parse(lastCompleteAt) + RUN_INTERVAL_MS).toISOString() : null,
    rulesVersion: CURRENT_RULES_VERSION,
    counts: input.counts,
    newestEvidenceAt: input.newestEvidenceAt,
    sources: {
      total: input.sources.length,
      ok: input.sources.filter((s) => s.state === "ok").length,
      failing,
      stale,
      unconfigured: input.sources.filter((s) => s.state === "unconfigured").length,
      list: input.sources
        .map((s) => ({ id: s.id, name: s.name, state: s.state, lastSuccessAt: s.lastSuccessAt ?? null, reason: publicReason(s.reason) }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    },
    eventsSync: { state: input.eventsSync.state, lastSuccessAt: lastCompleteAt, reason: publicReason(input.eventsSync.reason) },
    database: input.database ? { state: input.database.state, reason: input.database.reason } : null,
    links: {
      site: SITE_URL,
      api: `${SITE_URL}/api/v1/events`,
      methodology: `${SITE_URL}/methodology`,
      alerts: "https://github.com/jessepike/sec-threat-pulse/issues?q=is%3Aissue+is%3Aopen+label%3Aalert",
    },
  };
}

/** The report when there is no database at all (local preview or a broken deploy). */
export function downReport(now: Date = new Date()): HealthReport {
  return buildHealth(
    {
      sources: [],
      eventsSync: { id: "events-sync", name: "Event builder (events sync)", state: "unconfigured", reason: "", lastSuccessAt: null },
      eventsSyncAttemptAt: null,
      sourcesAttemptAt: null,
      database: null,
      counts: { act_now: 0, watch: 0, low: 0, total: 0 },
      newestEvidenceAt: null,
    },
    now,
  );
}

/**
 * The report while the database does not answer but the nightly snapshot loaded. The site is up with
 * old data, so the state is delayed, never ok. Per-source health is unknown, so the source list is
 * empty: the probe neither opens nor closes a source alert from it.
 */
export function snapshotHealth(
  snap: { snapshotAt: string; events: { verdict: "act_now" | "watch" | "low"; newestEvidenceAt: string }[]; status: { lastCompleteAt?: string | null } | null },
  reason: HealthErrorReason,
  now: Date = new Date(),
): HealthReport {
  const base = downReport(now);
  const lastCompleteAt = snap.status?.lastCompleteAt ?? null;
  const counts = { act_now: 0, watch: 0, low: 0, total: snap.events.length };
  for (const e of snap.events) counts[e.verdict] += 1;
  const newest = snap.events.map((e) => Date.parse(e.newestEvidenceAt)).filter(Number.isFinite);
  return {
    ...base,
    state: "delayed",
    summary: `Delayed. The database is not answering (${reason}). Pages and the API show the nightly snapshot from ${snap.snapshotAt}.`,
    lastCompleteAt,
    lastAttemptAt: null,
    nextRunDueAt: null,
    counts,
    newestEvidenceAt: newest.length ? new Date(Math.max(...newest)).toISOString() : null,
    eventsSync: { state: "failing", lastSuccessAt: lastCompleteAt, reason },
    fallback: { snapshotAt: snap.snapshotAt, reason },
  };
}

export const HEALTH_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  // Five minutes at the edge: fresh enough for a probe that alerts after 75 minutes, and a client
  // that polls every minute cannot keep the database awake.
  "Cache-Control": "public, s-maxage=300, stale-while-revalidate=300",
  "Access-Control-Allow-Origin": "*",
  "X-Robots-Tag": "noindex",
};

/**
 * The only reasons a failed health check may publish. Error text can carry SQL, parameters, host
 * names and provider payloads, so it picks one of these and is never copied into the report.
 */
export const HEALTH_ERROR_REASONS = {
  quota: "the database usage quota has run out",
  unreachable: "the database could not be reached",
  unknown: "the reason is not known",
} as const;

export type HealthErrorReason = (typeof HEALTH_ERROR_REASONS)[keyof typeof HEALTH_ERROR_REASONS];

const QUOTA = /\bexceeded the (?:(?:compute time|data transfer) )?quota\b/i;
const UNREACHABLE = /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT)\b|\bfetch failed\b|\bError connecting to database\b|\bendpoint (?:is )?(?:disabled|suspended)\b/i;

/**
 * Classifies a failed health check. Drizzle wraps the driver error as "Failed query: ...", so walk
 * the cause chain. The wrapper holds our SQL and its parameters and says nothing about the cause,
 * so it is skipped.
 */
export function describeHealthError(e: unknown): HealthErrorReason {
  let unreachable = false;
  let cur: unknown = e;
  for (let depth = 0; cur != null && depth < 5; depth++) {
    const msg = cur instanceof Error ? cur.message : typeof cur === "string" ? cur : "";
    if (!msg.startsWith("Failed query:")) {
      if (QUOTA.test(msg)) return HEALTH_ERROR_REASONS.quota;
      const code = cur instanceof Error ? (cur as Error & { code?: unknown }).code : null;
      unreachable ||= UNREACHABLE.test(msg) || (typeof code === "string" && UNREACHABLE.test(code));
    }
    cur = cur instanceof Error ? cur.cause : null;
  }
  return unreachable ? HEALTH_ERROR_REASONS.unreachable : HEALTH_ERROR_REASONS.unknown;
}
