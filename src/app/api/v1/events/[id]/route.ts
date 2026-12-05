import { unstable_cache } from "next/cache";
import { API_HEADERS, v1Error, API_NOTICE, API_VERSION, apiEvent } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

const cached = unstable_cache((id: string) => apiEvent(id), ["api-v1-event"], { revalidate: 1800, tags: ["stp"] });

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[a-z0-9-]{3,120}$/.test(id)) return v1Error("not_found", `Unknown event id: ${id}.`, { instance: `/api/v1/events/${id}` });
  const data = await cached(id);
  if (data === null) return v1Error("data_unavailable", "Data is not available right now.", { instance: `/api/v1/events/${id}` });
  if (data === false) return v1Error("not_found", `Unknown event id: ${id}.`, { instance: `/api/v1/events/${id}` });
  return Response.json({ apiVersion: API_VERSION, notice: API_NOTICE, generatedAt: new Date().toISOString(), event: data }, { headers: API_HEADERS });
}
