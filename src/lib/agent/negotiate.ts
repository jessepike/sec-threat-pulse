/**
 * Accept header negotiation between the HTML page and its Markdown view (RFC 9110 section 12.5.1).
 * Browsers never ask for text/markdown, so they always get HTML. An agent that lists text/markdown
 * gets Markdown when its q-value for text/markdown is at least the q-value it gives HTML. An explicit
 * q=0 is a refusal. When the client refuses both, the answer is 406.
 */
export type Negotiated = "markdown" | "html" | "none";

interface Range {
  type: string;
  sub: string;
  q: number;
}

function parseAccept(accept: string): Range[] {
  return accept
    .split(",")
    .map((part) => {
      const [media, ...params] = part.trim().split(";");
      const [type = "", sub = ""] = media.trim().toLowerCase().split("/");
      let q = 1;
      for (const p of params) {
        const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(p);
        if (m) q = Math.min(1, Math.max(0, Number(m[1]) || 0));
      }
      return { type, sub, q };
    })
    .filter((r) => r.type && r.sub);
}

/** The q-value the client gives one media type, from its most specific matching range. */
function qualityOf(ranges: Range[], type: string, sub: string): number {
  const exact = ranges.filter((r) => r.type === type && r.sub === sub);
  if (exact.length) return Math.max(...exact.map((r) => r.q));
  const typeWild = ranges.filter((r) => r.type === type && r.sub === "*");
  if (typeWild.length) return Math.max(...typeWild.map((r) => r.q));
  const any = ranges.filter((r) => r.type === "*" && r.sub === "*");
  if (any.length) return Math.max(...any.map((r) => r.q));
  return 0;
}

export function negotiate(accept: string | null | undefined): Negotiated {
  if (!accept || !accept.trim()) return "html";
  const ranges = parseAccept(accept);
  if (!ranges.length) return "html";
  // Only an explicit text/markdown range asks for Markdown; */* and text/* keep the HTML default.
  const mdRanges = ranges.filter((r) => r.type === "text" && r.sub === "markdown");
  const md = mdRanges.length ? Math.max(...mdRanges.map((r) => r.q)) : 0;
  const html = Math.max(qualityOf(ranges, "text", "html"), qualityOf(ranges, "application", "xhtml+xml"));
  if (md > 0 && md >= html) return "markdown";
  if (html > 0) return "html";
  return "none";
}
