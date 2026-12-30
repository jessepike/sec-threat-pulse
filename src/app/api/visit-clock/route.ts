import { getHomeData, getStatus } from "@/lib/data";
import { visitRecords } from "@/lib/visit/records";
import { rowsKey, SKEW_MS, SYNC_MAX_MS, time, type Clock } from "@/lib/visit/since";

export const dynamic = "force-dynamic";

/**
 * The home page's visit comparison asks this on load, because the page itself can be a cached copy.
 * Both reads go through the shared caches. A request reads the database only when an entry is missing
 * or old, and after a failed read this instance waits a minute before asking again.
 */
export async function GET() {
  const clock: Clock = { now: Date.now(), syncedAt: null, rows: "" };
  try {
    const status = await getStatus();
    const age = clock.now - time(status.eventsSyncAt);
    if (status.mode === "live" && !status.snapshotAt && age <= SYNC_MAX_MS && age >= -SKEW_MS) {
      const home = await getHomeData();
      if (!home.status.snapshotAt && !(home.freshUntil && clock.now >= home.freshUntil)) {
        clock.syncedAt = status.eventsSyncAt!;
        clock.rows = rowsKey(visitRecords(home));
      }
    }
  } catch {
    // Not current: the comparison pauses and nothing else is affected.
  }
  return Response.json(clock, { headers: { "cache-control": "no-store" } });
}
