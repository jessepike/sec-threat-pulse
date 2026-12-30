import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BriefSheet } from "@/app/brief/BriefBuilder";
import { buildBrief, emptyChoices, escapeMarkdown, NOTES_HEADING, safeUrl, toMarkdown, type BriefSource } from "./custom";

vi.mock("@/components/PrintButton", () => ({ PrintButton: () => null }));

const priority = (id: string) => ({ id, title: `Title ${id}`, status: "Act now", why: "Why it matters", doThis: "Patch it", steps: [{ label: "DAMAGE", state: "none" as const }], links: [{ label: "evidence", url: `https://example.test/events/${id}` }] });
const source: BriefSource = {
  mode: "archive",
  weekOf: "Dec 21, 2026",
  asOf: "2026-12-23T19:30:22.582Z",
  archivedAt: "2026-12-23T19:38:39.870Z",
  summary: "2 flaws need action now.",
  priorities: [priority("a"), priority("b")],
  position: [{ item: "Patched", status: "[STATUS]", note: "[WHICH]" }],
  notConcern: "Noise.",
  questions: ["Who decides?"],
  sourcesLine: "SRC: CISA KEV",
};
const sheet = (doc: ReturnType<typeof buildBrief>) => renderToStaticMarkup(createElement(BriefSheet, { doc }));

describe("customized board brief", () => {
  it("puts the same selection, caveat, date, sources and notes on the page and in Markdown", () => {
    const doc = buildBrief(source, { selected: ["b"], organization: "Acme", decision: "Fund it", owner: "Sam" });
    for (const out of [sheet(doc), toMarkdown(doc)]) {
      for (const text of ["Title b", "https://example.test/events/b", "ARCHIVE COPY, NOT CURRENT", "Data as of 2026-12-23 19:30 UTC.", "chose 1 of 2", "Acme", "Fund it", "Sam", "not sourced evidence", "SRC: CISA KEV"]) {
        expect(out.toLowerCase()).toContain(text.toLowerCase());
      }
      expect(out).not.toContain("Title a");
    }
  });

  it("keeps the reader's notes after all sourced content, and omits them when empty", () => {
    const md = toMarkdown(buildBrief(source, { ...emptyChoices(source), decision: "Fund it" }));
    expect(md.indexOf("Fund it")).toBeGreaterThan(md.indexOf("Who decides?"));
    const plain = toMarkdown(buildBrief(source, emptyChoices(source)));
    expect(plain).not.toContain("Reader's notes");
    expect(sheet(buildBrief(source, emptyChoices(source)))).not.toContain(NOTES_HEADING.toUpperCase());
  });

  it("starts, and resets to, every priority with no notes", () => {
    expect(emptyChoices(source)).toEqual({ selected: ["a", "b"], organization: "", decision: "", owner: "" });
    expect(buildBrief(source, emptyChoices(source)).selection).toBeNull();
  });

  it("keeps the caveat when nothing is selected", () => {
    const md = toMarkdown(buildBrief(source, { ...emptyChoices(source), selected: [] }));
    expect(md).toContain("ARCHIVE COPY");
    expect(md).toContain("chose 0 of 2");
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
