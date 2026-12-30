import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BriefSheet } from "@/app/brief/BriefBuilder";
import { buildBrief, emptyChoices, escapeMarkdown, NOTES_HEADING, safeUrl, toMarkdown, type BriefSource } from "./custom";

vi.mock("@/components/PrintButton", () => ({ PrintButton: () => null }));

const priority = (id: string) => ({ id, title: `Title ${id}`, status: "Act now", why: `Why ${id}`, doThis: "Patch it", steps: [{ label: "DAMAGE", state: "none" as const }], links: [{ label: "Security Threat Pulse event page", url: `https://example.test/events/${id}` }] });
const change = (id: string) => ({ id, title: `Title ${id}`, kind: "new" as const, url: `https://example.test/events/${id}` });
const source: BriefSource = {
  mode: "archive",
  weekOf: "Dec 21, 2026",
  asOf: "2026-12-23T19:30:22.582Z",
  archivedAt: "2026-12-23T19:38:39.870Z",
  stale: false,
  summary: "2 flaws are rated Act now.",
  counts: { act_now: 41, watch: 7, low: 0 },
  changes: null,
  priorities: ["a", "b", "c", "d"].map(priority),
  position: ["Patched"],
  questions: ["Who decides?"],
  sourcesLine: "SRC: CISA KEV",
};
const sheet = (doc: ReturnType<typeof buildBrief>) => renderToStaticMarkup(createElement(BriefSheet, { doc }));
const both = (doc: ReturnType<typeof buildBrief>) => [sheet(doc), toMarkdown(doc)];

describe("customized board brief", () => {
  it("starts, and resets to, three concise priorities with no notes", () => {
    expect(emptyChoices(source)).toEqual({ selected: ["a", "b", "c"], detail: false, organization: "", decision: "", owner: "" });
  });

  it("puts the same content on the page and in Markdown, with one archive warning", () => {
    const doc = buildBrief(source, { selected: ["b"], detail: true, organization: "Acme", decision: "Fund it", owner: "Sam" });
    for (const out of both(doc)) {
      for (const text of ["Title b", "Why b", "https://example.test/events/b", "Data as of 2026-12-23 19:30 UTC.", "Showing 1 of 4", "All tracked events, any age", "41", "No verified change history", "Not assessed", "Acme", "Fund it", "Sam", "not sourced evidence", "SRC: CISA KEV"]) {
        expect(out.toLowerCase()).toContain(text.toLowerCase());
      }
      expect(out.match(/archive copy, not current/gi)).toHaveLength(1);
      expect(out).not.toMatch(/\[STATUS\]|\[DAYS\]/);
      expect(out).not.toMatch(/not a concern|ransomware|this week/i);
    }
  });

  it("warns when live data is old or undated", () => {
    const live = { ...source, mode: "live" as const };
    expect(toMarkdown(buildBrief({ ...live, stale: true }, emptyChoices(live)))).toContain("NOT CURRENT");
    expect(sheet(buildBrief({ ...live, asOf: null }, emptyChoices(live)))).toContain("NOT CONFIRMED CURRENT");
    expect(buildBrief(live, emptyChoices(live)).caveat).toBeNull();
  });

  it("leaves no trace of an unselected priority, including in the change list", () => {
    const changes = ["a", "d", "x"].map(change);
    for (const out of both(buildBrief({ ...source, mode: "live", changes }, { ...emptyChoices(source), selected: ["b"] }))) {
      expect(out).not.toMatch(/Title [acd]|events\/[acd]|Why [acd]/);
      expect(out).toContain("Title x");
      expect(out).toContain("left out of the priorities");
    }
  });

  it("leaves detail out unless asked", () => {
    for (const out of both(buildBrief(source, emptyChoices(source)))) expect(out).not.toContain("Why a");
  });

  it("keeps the reader's notes after all sourced content, and omits them when empty", () => {
    const md = toMarkdown(buildBrief(source, { ...emptyChoices(source), decision: "Fund it" }));
    expect(md.indexOf("Fund it")).toBeGreaterThan(md.indexOf("Who decides?"));
    expect(toMarkdown(buildBrief(source, emptyChoices(source)))).not.toContain("Reader's notes");
    expect(sheet(buildBrief(source, emptyChoices(source)))).not.toContain(NOTES_HEADING.toUpperCase());
  });

  it("escapes markup typed by the reader", () => {
    const doc = buildBrief(source, { ...emptyChoices(source), organization: "A\n# Fake", decision: "<script>x</script>\n[a](javascript:1)\n- item\n1. one", owner: "![i](u) | `c`" });
    const md = toMarkdown(doc);
    expect(md).not.toContain("<script>");
    expect(md).not.toContain("\n# Fake");
    expect(md).not.toMatch(/(^|[^\\])\]\(/);
    expect(md).toContain("> \\- item");
    expect(md).toContain("> 1\\. one");
    expect(sheet(doc)).not.toContain("<script>");
    expect(escapeMarkdown("a*b_c")).toBe("a\\*b\\_c");
  });

  it("links only web addresses", () => {
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("https://a.test/x y>")).toBe("https://a.test/x%20y%3E");
  });
});
