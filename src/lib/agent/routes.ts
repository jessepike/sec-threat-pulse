/**
 * Which addresses have a Markdown view. The proxy uses this for requests that ask for text/markdown:
 * "markdown" paths are rewritten to the Markdown route, "html" paths keep their normal response, and
 * anything else gets a Markdown 404. routes.test.ts checks every folder in src/app is listed, so a
 * new page cannot fall into the 404 by accident.
 */
export type PathKind = "markdown" | "html" | "notfound";

/** Pages whose content is Markdown at the source (src/lib/content/agent-docs.ts) or built for it. */
export const MARKDOWN_PAGES = ["/", "/developers", "/docs/api", "/mcp", "/contact"] as const;

/** First path segments served as they are, whatever the Accept header says. */
export const HTML_SEGMENTS = new Set([
  "about",
  "privacy",
  "terms",
  "methodology",
  "track-record",
  "trends",
  "corrections",
  "vendors",
  "brief",
  "admin",
  "api",
  "md",
  "_next",
  ".well-known",
  "opengraph-image",
  "twitter-image",
]);

const EVENT_PAGE = /^\/events\/[a-z0-9-]{3,120}$/;

export function classifyPath(pathname: string): PathKind {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if ((MARKDOWN_PAGES as readonly string[]).includes(path)) return "markdown";
  if (EVENT_PAGE.test(path)) return "markdown";
  const segments = path.split("/").filter(Boolean);
  // Files (feeds, llms.txt, status.json, robots.txt, images) answer in their own format.
  if (segments.length && segments.at(-1)!.includes(".")) return "html";
  // /docs redirects to /docs/api in next.config.ts before the proxy runs.
  if (path === "/docs") return "html";
  if (path === "/events" || (segments[0] === "events" && segments.length > 2)) return "html";
  if (segments.length && HTML_SEGMENTS.has(segments[0])) return "html";
  return "notfound";
}

/** The internal Markdown route for a public path: "/" is "/md", "/mcp" is "/md/mcp". */
export function markdownRoute(pathname: string): string {
  return pathname === "/" ? "/md" : `/md${pathname.replace(/\/+$/, "")}`;
}
