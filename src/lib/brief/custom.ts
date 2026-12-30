// The board brief as the reader arranged it. One document feeds the page, the printout and the
// Markdown file, so all three carry the same content. Pure: runs in the browser and in tests.

export interface BriefLink {
  label: string;
  url: string;
}

export interface BriefPriority {
  id: string;
  title: string;
  status: string;
  why: string;
  doThis: string;
  steps: { label: string; state: "confirmed" | "reported" | "none" }[];
  links: BriefLink[];
}

export interface BriefSource {
  mode: "live" | "archive" | "sample";
  weekOf: string;
  /** When the data was current. Null when unknown; never the time of the request. */
  asOf: string | null;
  /** When an archive copy was made. */
  archivedAt: string | null;
  summary: string;
  priorities: BriefPriority[];
  position: { item: string; status: string; note: string }[];
  notConcern: string;
  questions: string[];
  sourcesLine: string;
}

export interface BriefChoices {
  selected: string[];
  organization: string;
  decision: string;
  owner: string;
}

export const emptyChoices = (s: BriefSource): BriefChoices => ({ selected: s.priorities.map((p) => p.id), organization: "", decision: "", owner: "" });

export const NOTES_HEADING = "Reader's notes (not sourced evidence)";
export const NOTES_EXPLAIN = "Typed by the person who prepared this copy. Security Threat Pulse has not checked it.";

export function stamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function asOfLine(s: BriefSource): string {
  if (s.mode === "sample") return "Sample data. It does not describe real events.";
  return s.asOf ? `Data as of ${stamp(s.asOf)}.` : "The time of this data is unknown.";
}

export function caveatLine(s: BriefSource): string | null {
  if (s.mode === "sample") return "SAMPLE DATA. Do not use this to make decisions.";
  if (s.mode !== "archive") return null;
  const made = s.archivedAt ? ` made ${stamp(s.archivedAt)}` : "";
  return `ARCHIVE COPY, NOT CURRENT. The database is not answering, so this uses a copy${made}. Later events and corrections may be missing.`;
}

/** Said whenever the reader left something out, because the summary counts the whole list. */
export function selectionLine(shown: number, total: number): string | null {
  if (total === 0) return "No event is on the short list in this data.";
  if (shown === total) return null;
  return `The person who prepared this copy chose ${shown} of ${total} listed priorities. The summary above describes the whole list.`;
}

export function buildBrief(source: BriefSource, choices: BriefChoices) {
  const priorities = source.priorities.filter((p) => choices.selected.includes(p.id));
  const organization = choices.organization.trim();
  const decision = choices.decision.trim();
  const owner = choices.owner.trim();
  return {
    ...source,
    priorities,
    asOfText: asOfLine(source),
    caveat: caveatLine(source),
    selection: selectionLine(priorities.length, source.priorities.length),
    organization,
    notes: decision || owner ? { decision, owner } : null,
  };
}

export type BriefDocument = ReturnType<typeof buildBrief>;

/** One line of plain text that Markdown cannot read as markup or HTML. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/[\r\n\t\u2028\u2029]+/g, " ")
    .trim()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_{}[\]#|~]/g, "\\$&")
    .replace(/^([-+=])/, "\\$1")
    .replace(/^(\d+)([.)])/, "$1\\$2");
}

/** A link target, only for web addresses. */
export function safeUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href.replace(/</g, "%3C").replace(/>/g, "%3E") : null;
  } catch {
    return null;
  }
}

export function toMarkdown(doc: BriefDocument): string {
  const e = escapeMarkdown;
  const out: string[] = ["# Security Threat Pulse: board brief", ""];
  if (doc.caveat) out.push(`> **${e(doc.caveat)}**`, "");
  if (doc.organization) out.push(`Prepared for (entered by the reader): ${e(doc.organization)}`, "");
  out.push(`Week of ${e(doc.weekOf)}. ${e(doc.asOfText)}`, "", "## Bottom line", "", e(doc.summary), "", "## Priorities", "");
  if (doc.selection) out.push(e(doc.selection), "");
  doc.priorities.forEach((p, i) => {
    out.push(`### ${i + 1}. ${e(p.title)}`, "", e([p.status, p.why].filter(Boolean).join(". ")), "");
    if (p.doThis) out.push(`First step: ${e(p.doThis)}`, "");
    out.push(`Evidence: ${p.steps.map((s) => `${s.label.toLowerCase()} ${s.state}`).join(", ")}.`, "");
    for (const l of p.links) {
      const url = safeUrl(l.url);
      if (url) out.push(`Source: ${e(l.label)} <${url}>`, "");
    }
  });
  out.push("## Our position", "", "| Item | Status | Note |", "| --- | --- | --- |");
  out.push(...doc.position.map((p) => `| ${e(p.item)} | ${e(p.status)} | ${e(p.note)} |`), "");
  out.push("## Not a concern", "", e(doc.notConcern), "", "## Questions for management", "");
  out.push(...doc.questions.map((q, i) => `${i + 1}. ${e(q)}`), "");
  if (doc.notes) {
    out.push("---", "", `## ${e(NOTES_HEADING)}`, "", e(NOTES_EXPLAIN), "");
    for (const [label, text] of [["Decision", doc.notes.decision], ["Owner", doc.notes.owner]]) {
      if (!text) continue;
      out.push(`${label}:`, "", ...text.split(/\r\n|\r|\n/).map((line) => `> ${e(line)}  `), "");
    }
  }
  out.push("---", "", e(doc.sourcesLine), "", "securitythreatpulse.com. Not advice. Pre-launch preview.", "");
  return out.join("\n");
}
