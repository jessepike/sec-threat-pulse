import { getCorrections } from "@/lib/data";
import { correctionsFeed } from "@/lib/feed";
import { indexingAllowed } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function GET() {
  const { rows, unavailable } = await getCorrections();
  if (unavailable) return new Response("The corrections log is not available while the database is not answering.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "1800" } });
  const headers: Record<string, string> = {
    "Content-Type": "application/rss+xml; charset=utf-8",
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600",
  };
  if (!indexingAllowed()) headers["X-Robots-Tag"] = "noindex";
  return new Response(correctionsFeed(rows), { headers });
}
