import { API_HEADERS, v1Error, API_NOTICE, API_VERSION } from "@/lib/api/v1";
import { ACT_NOW_HORIZON_DAYS, WATCH_HORIZON_DAYS } from "@/lib/track-record";
import { cachedTrackRecord } from "@/lib/track-record/cached";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

/** How the published verdicts held up: the live record since history began, and the backtest per rules version. */
export async function GET() {
  const data = await cachedTrackRecord().catch(() => {
    console.error("[stp] track record: the database read failed.");
    return null;
  });
  if (!data) return v1Error("data_unavailable", "Data is not available right now.", { instance: "/api/v1/track-record", headers: { "Cache-Control": "no-store" } });
  return Response.json(
    {
      apiVersion: API_VERSION,
      notice: API_NOTICE,
      generatedAt: new Date().toISOString(),
      page: `${SITE_URL}/track-record`,
      method: {
        unit: "CVE. A call is the first time the rules put the CVE at Act now (or Watch or higher). Before its listing a CVE is named only by its own early event (early-<cve>), so a cluster formed at listing never lends its earlier call to a CVE that joined later. Admin overrides are not scored.",
        truth: "Listing in CISA KEV or VulnCheck KEV, the earliest of the two.",
        actNowHorizonDays: ACT_NOW_HORIZON_DAYS,
        watchHorizonDays: WATCH_HORIZON_DAYS,
        scored: "Only calls made before the listing day. right: listed within the horizon. wrong: the horizon passed with no listing. pending: not settled yet.",
        interval: "95% Wilson interval on right / (right + wrong).",
      },
      ...data,
    },
    { headers: API_HEADERS },
  );
}
