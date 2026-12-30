import { API_HEADERS, v1Error, API_NOTICE, API_VERSION } from "@/lib/api/v1";
import { briefCacheControl } from "@/lib/api/brief";
import { cachedBrief } from "@/lib/api/cached";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

/** The week's short list: up to five Act now events in rank order and one sentence, as on the home page. */
export async function GET() {
  const data = await cachedBrief();
  if (!data) {
    const unavailable = v1Error("data_unavailable", "Data is not available right now.", { instance: "/api/v1/brief" });
    // No cache may keep the outage answer after the brief is back.
    unavailable.headers.set("Cache-Control", "no-store");
    return unavailable;
  }
  return Response.json(
    { apiVersion: API_VERSION, notice: API_NOTICE, page: `${SITE_URL}/`, feed: `${SITE_URL}/brief/feed.xml`, ...data },
    { headers: { ...API_HEADERS, "Cache-Control": briefCacheControl(data) } },
  );
}
