import type { ApiEventDetail, ApiEventSummary } from "@/lib/api/v1";

/**
 * The read-only fallback for a database outage. When Neon does not answer (the free plan's compute
 * hours ran out on Nov 28, 2026 and the site was down until Dec 1), pages and the API serve the
 * nightly snapshot that .github/workflows/snapshot.yml commits to the public `data` branch. Nothing
 * new is paid for: GitHub serves the files.
 */
export const SNAPSHOT_BASE = (process.env.STP_SNAPSHOT_BASE ?? "https://raw.githubusercontent.com/jessepike/sec-threat-pulse/data").replace(/\/$/, "");

const UA = "SecurityThreatPulse/0.1 (+https://securitythreatpulse.com; jp@jessepike.dev)";
/** The snapshot changes once a day, so an hour of caching keeps GitHub requests rare. */
const SNAPSHOT_REVALIDATE = 3600;
const EVENT_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/i;

/** The parts of the snapshot's status.json the fallback reads. */
export interface SnapshotStatus {
  lastCompleteAt?: string | null;
  rulesVersion?: string;
  sources?: { total?: number };
}

export interface Snapshot {
  snapshotAt: string;
  rulesVersion: string | null;
  events: ApiEventSummary[];
  status: SnapshotStatus | null;
}

async function getJson<T>(path: string): Promise<T | null> {
  const res = await fetch(`${SNAPSHOT_BASE}/${path}`, {
    headers: { "user-agent": UA, accept: "application/json" },
    next: { revalidate: SNAPSHOT_REVALIDATE, tags: ["stp-snapshot"] },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The snapshot file ${path} answered ${res.status}`);
  return (await res.json()) as T;
}

/** Every event in the last nightly snapshot, in the API's display order. */
export async function loadSnapshot(): Promise<Snapshot> {
  const [list, status] = await Promise.all([
    getJson<{ snapshotAt?: string; rulesVersion?: string | null; events?: ApiEventSummary[] }>("events.json"),
    getJson<SnapshotStatus>("status.json").catch(() => null),
  ]);
  if (!list?.snapshotAt || !Array.isArray(list.events) || list.events.length === 0) throw new Error("The snapshot has no events.");
  return { snapshotAt: list.snapshotAt, rulesVersion: list.rulesVersion ?? null, events: list.events, status };
}

/** One event with its evidence from the snapshot, or null when the snapshot does not have it. */
export async function loadSnapshotEvent(id: string): Promise<ApiEventDetail | null> {
  if (!EVENT_ID_RE.test(id)) return null;
  return getJson<ApiEventDetail>(`events/${encodeURIComponent(id)}.json`);
}

/**
 * Runs the live read; when it throws, logs the reason and serves the fallback instead. When the
 * fallback fails too, the live error is thrown, so the page shows the same error it did before.
 */
export async function withFallback<T>(what: string, live: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
  try {
    return await live();
  } catch (e) {
    console.error(`[stp] ${what}: the database read failed, serving the nightly snapshot.`, e);
    try {
      return await fallback();
    } catch (f) {
      console.error(`[stp] ${what}: the snapshot fallback failed too.`, f);
      throw e;
    }
  }
}
