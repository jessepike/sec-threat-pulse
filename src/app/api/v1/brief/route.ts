import { API_HEADERS, v1Error, API_NOTICE, API_VERSION } from "@/lib/api/v1";
import { briefCacheControl } from "@/lib/api/brief";
import { cachedBrief } from "@/lib/api/cached";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

/** The week's short list: up to five Act now events in rank order and one sentence, as on the home page. */
export async function GET() {
  const data = await cachedBrief();
  if (!data) return v1Error("data_unavailable", "Data is not available right now.", { instance: "/api/v1/brief" });
  const cacheControl = briefCacheControl(data);
  return Response.json(
    { apiVersion: API_VERSION, notice: API_NOTICE, page: `${SITE_URL}/`, feed: `${SITE_URL}/brief/feed.xml`, ...data },
    { headers: cacheControl ? { ...API_HEADERS, "Cache-Control": cacheControl } : API_HEADERS },
  );
}
