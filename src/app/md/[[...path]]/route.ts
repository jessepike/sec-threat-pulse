import { getEvent, getHomeData } from "@/lib/data";
import { eventMarkdown, homeMarkdown, notFoundMarkdown } from "@/lib/agent/markdown-pages";
import { DOC_PAGES } from "@/lib/content/agent-docs";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

/**
 * Markdown views. src/proxy.ts rewrites a request that prefers text/markdown here, so /mcp with
 * Accept: text/markdown is answered by /md/mcp. Data comes from the same cached loaders as the HTML
 * pages, so the snapshot fallback applies here too.
 */
const UNAVAILABLE_MD = `# Data is not available right now

The database did not answer and the nightly snapshot could not stand in. Try again in a few minutes. ${SITE_URL}/status.json says whether the site is ok, delayed or down.
`;

function markdown(body: string, path: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Vary: "Accept",
      // Private: the CDN must never hand this body to a browser that asked the same URL for HTML.
      "Cache-Control": status === 200 ? "private, max-age=300" : status === 503 ? "no-store" : "private, max-age=60",
      ...(status === 503 ? { "Retry-After": "300" } : {}),
      "Access-Control-Allow-Origin": "*",
      ...(status === 200 ? { Link: `<${SITE_URL}${path === "/" ? "/" : path}>; rel="canonical"` } : {}),
    },
  });
}

export async function GET(_req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const { path: parts = [] } = await ctx.params;
  const path = `/${parts.map((p) => decodeURIComponent(p)).join("/")}`;

  if (path === "/") return markdown(homeMarkdown(await getHomeData()), "/");
  if (path in DOC_PAGES) return markdown(DOC_PAGES[path as keyof typeof DOC_PAGES].md, path);

  const ev = /^\/events\/([a-z0-9-]{3,120})$/.exec(path);
  if (ev) {
    let res: Awaited<ReturnType<typeof getEvent>>;
    try {
      res = await getEvent(ev[1]);
    } catch (e) {
      // The database and the snapshot both failed: a temporary outage, not a missing event.
      console.error("[stp] markdown event: load failed.", e);
      return markdown(UNAVAILABLE_MD, path, 503);
    }
    if (res) return markdown(eventMarkdown(res.event, res.status), path);
  }
  return markdown(notFoundMarkdown(path), path, 404);
}
