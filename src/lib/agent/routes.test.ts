import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyPath, markdownRoute } from "./routes";

/** Every first URL segment the app serves, with route groups like (site) flattened. */
function topSegments(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (!statSync(full).isDirectory()) continue;
    if (name.startsWith("(") && name.endsWith(")")) out.push(...topSegments(full));
    else if (!name.startsWith("_") && !name.startsWith("[")) out.push(name);
  }
  return out;
}

describe("classifyPath", () => {
  it("serves Markdown for the home page, the developer pages and event pages", () => {
    for (const p of ["/", "/developers", "/docs/api", "/mcp", "/contact", "/events/kev-cve-2026-12345"]) expect(classifyPath(p)).toBe("markdown");
    expect(classifyPath("/mcp/")).toBe("markdown");
  });
  it("leaves other pages, feeds and files on their normal response", () => {
    for (const p of ["/about", "/events", "/vendors/fortinet", "/events/feed.xml", "/llms.txt", "/status.json", "/robots.txt", "/sitemap.xml", "/favicon.ico", "/api/v1/events", "/admin", "/events/x-1/opengraph-image"]) {
      expect(classifyPath(p)).toBe("html");
    }
  });
  it("sends unknown addresses to the Markdown 404", () => {
    for (const p of ["/__ora-404-probe-5klqnnfu", "/docs/other", "/nope/deeper"]) expect(classifyPath(p)).toBe("notfound");
  });
  it("covers every folder in src/app", () => {
    const app = path.join(process.cwd(), "src", "app");
    const unlisted = topSegments(app).filter((s) => classifyPath(`/${s}`) === "notfound");
    expect(unlisted).toEqual([]);
  });
  it("maps a public path to the internal route", () => {
    expect(markdownRoute("/")).toBe("/md");
    expect(markdownRoute("/docs/api")).toBe("/md/docs/api");
  });
});
