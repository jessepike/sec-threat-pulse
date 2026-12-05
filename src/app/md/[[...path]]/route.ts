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
function markdown(body: string, path: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Vary: "Accept",
      // Private: the CDN must never hand this body to a browser that asked the same URL for HTML.
      "Cache-Control": status === 200 ? "private, max-age=300" : "private, max-age=60",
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
    const res = await getEvent(ev[1]).catch(() => null);
    if (res) return markdown(eventMarkdown(res.event), path);
  }
  return markdown(notFoundMarkdown(path), path, 404);
}
