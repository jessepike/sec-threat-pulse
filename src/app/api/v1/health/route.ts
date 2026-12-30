import { describeHealthError, HEALTH_HEADERS, snapshotHealth } from "@/lib/api/health";
import { loadHealth } from "@/lib/api/health-db";
import { loadSnapshot } from "@/lib/fallback/snapshot";

export const dynamic = "force-dynamic";

/**
 * Public health report, no key. 200 when the site is fresh or delayed (the last good data is still
 * served, from the database or, when it does not answer, the nightly snapshot), 503 when there is
 * no data at all. The outside probe in .github/workflows/freshness.yml
 * reads this and opens an alert issue when the state is not ok.
 */
export async function GET() {
  try {
    const report = await loadHealth();
    return Response.json(report, { status: report.state === "down" ? 503 : 200, headers: HEALTH_HEADERS });
  } catch (e) {
    const reason = describeHealthError(e);
    // The database did not answer. If the snapshot loads, the site is up with old data: say so with a 200.
    const snap = await loadSnapshot().catch(() => null);
    if (snap) return Response.json(snapshotHealth(snap, reason), { headers: HEALTH_HEADERS });
    return Response.json({ state: "down", summary: `The health check failed: ${reason}.`, generatedAt: new Date().toISOString() }, { status: 503, headers: HEALTH_HEADERS });
  }
}
