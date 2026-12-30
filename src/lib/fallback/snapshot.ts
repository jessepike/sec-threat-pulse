import { createHash } from "node:crypto";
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
  state?: string;
  sources?: { total?: number; ok?: number; failing?: number; stale?: number };
}

export interface Snapshot {
  snapshotAt: string;
  rulesVersion: string | null;
  events: ApiEventSummary[];
  status: SnapshotStatus | null;
  /** SHA-256 of every file in this snapshot, from its manifest, so each event file can be checked against the same night. */
  hashes: Record<string, string>;
}

interface Manifest {
  snapshotAt?: string;
  files?: Record<string, { sha256?: string }>;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

async function getText(path: string, fresh = false): Promise<string | null> {
  const res = await fetch(`${SNAPSHOT_BASE}/${path}`, {
    headers: { "user-agent": UA, accept: "application/json" },
    ...(fresh ? { cache: "no-store" as const } : { next: { revalidate: SNAPSHOT_REVALIDATE, tags: ["stp-snapshot"] } }),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The snapshot file ${path} answered ${res.status}`);
  return res.text();
}

/**
 * Files are cached one by one, so a cached copy can be from an earlier night than its neighbours.
 * Each file is checked against the manifest's SHA-256; a mismatch is read again uncached.
 */
async function readChecked(path: string, hashes: Record<string, string>): Promise<string | null> {
  const want = hashes[path];
  if (!want) return null;
  for (const fresh of [false, true]) {
    const text = await getText(path, fresh);
    if (text !== null && sha256(text) === want) return text;
  }
  return null;
}

async function readManifest(fresh: boolean): Promise<Record<string, string>> {
  const text = await getText("manifest.json", fresh);
  const m = text ? (JSON.parse(text) as Manifest) : null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(m?.files ?? {})) if (typeof v?.sha256 === "string") out[k] = v.sha256;
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown) => typeof v === "string";
const isTime = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v));
const isTextOrNothing = (v: unknown) => v === null || v === undefined || typeof v === "string";
/** Older snapshots leave some dates out; a date that is there must read as one. */
const isTimeOrNothing = (v: unknown) => v === null || v === undefined || isTime(v);
const isCategory = (c: unknown) => isObject(c) && [c.id, c.label, c.why, c.doThis].every(isText);

/** A matching hash only says the file is the one published. This says the pages and the API can read it. */
function isEvent(e: unknown): boolean {
  return (
    isObject(e) &&
    isText(e.id) &&
    isText(e.title) &&
    (e.verdict === "act_now" || e.verdict === "watch" || e.verdict === "low") &&
    isTime(e.updatedAt) &&
    isTime(e.newestEvidenceAt) &&
    isTime(e.firstSeenAt) &&
    [e.lastSignalAt, e.kevDateAdded, e.kevDueDate].every(isTimeOrNothing) &&
    isObject(e.ladder) &&
    Array.isArray(e.cves) &&
    e.cves.every(isText) &&
    isTextOrNothing(e.vendor) &&
    isTextOrNothing(e.product) &&
    isTextOrNothing(e.summary) &&
    (e.affectedProducts === undefined || (Array.isArray(e.affectedProducts) && e.affectedProducts.every((p) => isObject(p) && isText(p.product) && isText(p.slug) && isTextOrNothing(p.vendor)))) &&
    isCategory(e.category)
  );
}

/** Every event in the last nightly snapshot, in the API's display order. The list matches its manifest. */
export async function loadSnapshot(): Promise<Snapshot> {
  let hashes = await readManifest(false);
  let listText = await readChecked("events.json", hashes);
  if (listText === null) {
    // The cached manifest can be the older one: read it again uncached and check once more.
    hashes = await readManifest(true);
    listText = await readChecked("events.json", hashes);
  }
  if (listText === null) throw new Error("The snapshot list does not match its manifest.");
  const list = JSON.parse(listText) as { snapshotAt?: string; rulesVersion?: string | null; events?: ApiEventSummary[] };
  if (!list.snapshotAt || !isTime(list.snapshotAt) || !Array.isArray(list.events) || list.events.length === 0) throw new Error("The snapshot has no events.");
  if (!list.events.every(isEvent)) throw new Error("The snapshot list has an event it cannot read.");
  const statusText = await readChecked("status.json", hashes).catch(() => null);
  const status = statusText ? (JSON.parse(statusText) as SnapshotStatus) : null;
  return { snapshotAt: list.snapshotAt, rulesVersion: list.rulesVersion ?? null, events: list.events, status, hashes };
}

/** One event with its evidence from the same snapshot as `snap`, or null when that snapshot does not have it. */
export async function loadSnapshotEvent(id: string, snap: Snapshot): Promise<ApiEventDetail | null> {
  if (!EVENT_ID_RE.test(id)) return null;
  const text = await readChecked(`events/${id}.json`, snap.hashes);
  if (!text) return null;
  const detail = JSON.parse(text) as ApiEventDetail;
  const clock: unknown = detail?.clock;
  const readable =
    isEvent(detail) &&
    (detail.evidence === undefined || (Array.isArray(detail.evidence) && detail.evidence.every((x) => isObject(x) && isText(x.rung) && isText(x.title) && isText(x.url) && isTimeOrNothing(x.publishedAt)))) &&
    (clock === undefined ||
      clock === null ||
      (isObject(clock) &&
        ["disclosed", "exploitCode", "firstReport", "kevListed", "kevDue"].every((k) => {
          const point = clock[k];
          return point === undefined || (isObject(point) && isTime(point.date));
        })));
  if (!readable) throw new Error(`The snapshot event ${id} cannot be read.`);
  return detail;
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
