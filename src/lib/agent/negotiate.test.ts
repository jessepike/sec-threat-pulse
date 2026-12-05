import { describe, expect, it } from "vitest";
import { negotiate } from "./negotiate";

describe("negotiate", () => {
  it("serves Markdown to agents that ask for it", () => {
    expect(negotiate("text/markdown")).toBe("markdown");
    expect(negotiate("text/markdown, text/html;q=0.9")).toBe("markdown");
    expect(negotiate("text/markdown;q=0.8, */*;q=0.5")).toBe("markdown");
    expect(negotiate("TEXT/MARKDOWN; charset=utf-8")).toBe("markdown");
  });
  it("prefers Markdown on a tie, since the client named it", () => {
    expect(negotiate("text/html, text/markdown")).toBe("markdown");
  });
  it("keeps HTML for browsers and for clients that prefer it", () => {
    expect(negotiate("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")).toBe("html");
    expect(negotiate("text/html, text/markdown;q=0.5")).toBe("html");
    expect(negotiate("*/*")).toBe("html");
    expect(negotiate(null)).toBe("html");
    expect(negotiate("")).toBe("html");
  });
  it("treats q=0 as a refusal", () => {
    expect(negotiate("text/markdown;q=0, text/html")).toBe("html");
    expect(negotiate("text/markdown;q=0")).toBe("none");
    expect(negotiate("text/markdown;q=0, text/html;q=0")).toBe("none");
  });
});
