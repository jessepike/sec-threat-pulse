import { describe, expect, it } from "vitest";
import { getHomeData } from "@/lib/data";
import { SAMPLE_EVENTS } from "@/lib/data/sample";
import { eventMarkdown, homeMarkdown, mdText, notFoundMarkdown } from "./markdown-pages";
import { DOC_PAGES } from "@/lib/content/agent-docs";

describe("Markdown views", () => {
  it("home page: title, the short list with links, counts and the agent links", async () => {
    delete process.env.DATABASE_URL;
    const data = await getHomeData();
    const md = homeMarkdown(data);
    expect(md.startsWith("# Security Threat Pulse\n")).toBe(true);
    expect(md).toContain("## Act first");
    for (const { row } of data.top) expect(md).toContain(`https://securitythreatpulse.com${row.href}`);
    expect(md).toContain(`- Act now: ${data.counts.act_now}`);
    expect(md).toContain("https://securitythreatpulse.com/docs/api");
    expect(md).toContain("https://securitythreatpulse.com/api/mcp");
    expect(md).not.toContain("<");
  });
  it("event page: verdict, ladder in rung order with sources, and the JSON link", () => {
    const e = SAMPLE_EVENTS[0];
    const md = eventMarkdown(e);
    expect(md.split("\n")[0]).toBe(`# ${mdText(e.title)}`);
    expect(md).toContain("- Verdict: **");
    expect(md).toContain(`/api/v1/events/${e.id}`);
    expect(md).toContain("## Evidence ladder");
    expect(md.indexOf("1. **")).toBeLessThan(md.indexOf("5. **"));
  });
  it("event page: says when it is served from the snapshot", () => {
    const e = SAMPLE_EVENTS[0];
    expect(eventMarkdown(e, { snapshotAt: "2026-12-04T06:09:00Z" })).toContain("> Snapshot from 2026-12-04T06:09:00Z.");
    expect(eventMarkdown(e, {})).not.toContain("Snapshot from");
  });
  it("404: explains the error and links the docs, llms.txt and the sitemap", () => {
    const md = notFoundMarkdown("/__probe");
    expect(md.length).toBeGreaterThan(20);
    expect(md).toContain("`/__probe`");
    for (const u of ["/llms.txt", "/sitemap.xml", "/docs/api"]) expect(md).toContain(u);
  });
  it("escapes Markdown syntax in data text", () => {
    expect(mdText("a [link](x) *b* `c`")).toBe("a \\[link\\](x) \\*b\\* \\`c\\`");
  });
  it("developer docs: one H1 each, no em dashes, and the API docs cover auth, errors, rate limits and versioning", () => {
    for (const { md } of Object.values(DOC_PAGES)) {
      expect(md.match(/^# /gm)?.length).toBe(1);
      expect(md).not.toContain("—");
    }
    const api = DOC_PAGES["/docs/api"].md;
    for (const h of ["## Authentication", "## Endpoints", "## Errors", "## Rate limits", "## Versioning and deprecation", "## Quickstart"]) expect(api).toContain(h);
    expect(DOC_PAGES["/contact"].md.length).toBeGreaterThan(500);
  });
});
