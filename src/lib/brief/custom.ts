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

export interface BriefChange {
  id: string;
  title: string;
  kind: "new" | "changed";
  url: string;
}

export interface BriefSource {
  mode: "live" | "archive" | "sample";
  weekOf: string;
  /** When the data was current. Null when unknown; never the time of the request. */
  asOf: string | null;
  /** When an archive copy was made. */
  archivedAt: string | null;
  /** Live data more than a day old. */
  stale: boolean;
  summary: string;
  counts: { act_now: number; watch: number; low: number };
  /** From the verdict history, in the 7 days before `asOf`. Null when that history cannot be checked. */
  changes: BriefChange[] | null;
  priorities: BriefPriority[];
  position: string[];
  questions: string[];
  sourcesLine: string;
}

export interface BriefChoices {
  selected: string[];
  detail: boolean;
  organization: string;
  decision: string;
  owner: string;
}

/** The default is meant to fit one page: the first three priorities, without detail. */
export const DEFAULT_PRIORITIES = 3;
export const MAX_CHANGES = 3;

export const emptyChoices = (s: BriefSource): BriefChoices => ({ selected: s.priorities.slice(0, DEFAULT_PRIORITIES).map((p) => p.id), detail: false, organization: "", decision: "", owner: "" });

export const NOTES_HEADING = "Reader's notes (not sourced evidence)";
export const NOTES_EXPLAIN = "Typed by the person who prepared this copy. Security Threat Pulse has not checked it.";
export const NOT_ASSESSED = "Not assessed";
export const FILTERED_NOTE = "Events left out of the priorities are not listed here.";
/** What a link to a Pulse event page is called; other links keep their publisher's label. */
export const PULSE_LINK = "Security Threat Pulse event page";

export function stamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function asOfLine(s: BriefSource): string {
  if (s.mode === "sample") return "Sample data. It does not describe real events.";
  return s.asOf ? `Data as of ${stamp(s.asOf)}.` : "The time of this data is unknown.";
}

export function caveatLine(s: BriefSource): string | null {
  if (s.mode === "sample") return "SAMPLE DATA. Do not use this to make decisions.";
  if (s.mode === "live") {
    if (!s.asOf) return "NOT CONFIRMED CURRENT. The time of this data is unknown.";
    return s.stale ? "NOT CURRENT. There has been no successful data update for over an hour." : null;
  }
  const made = s.archivedAt ? ` made ${stamp(s.archivedAt)}` : "";
  return `ARCHIVE COPY, NOT CURRENT. The database is not answering, so this uses a copy${made}. Later events and corrections may be missing.`;
}

export function selectionLine(shown: number, total: number): string | null {
  if (total === 0) return "No event is on the short list in this data.";
  if (shown === 0) return "No priorities selected.";
  return shown === total ? null : `Showing ${shown} of ${total} short-list priorities.`;
}

export function buildBrief(source: BriefSource, choices: BriefChoices) {
  const priorities = source.priorities.filter((p) => choices.selected.includes(p.id));
  // A priority the reader left out must not come back in through the change list.
  const left = new Set(source.priorities.filter((p) => !choices.selected.includes(p.id)).map((p) => p.id));
  const kept = source.changes?.filter((c) => !left.has(c.id)) ?? [];
  const decision = choices.decision.trim();
  const owner = choices.owner.trim();
  let changesNote: string | null = null;
  if (source.changes === null) {
    changesNote = source.mode === "archive" ? "Unavailable. No verified change history was saved with this data." : "Unavailable. The change history could not be checked.";
  } else if (source.changes.length === 0) changesNote = "No event was added or changed rating in the 7 days before the data date.";
  else if (kept.length === 0) changesNote = "Nothing to list among the events kept in this copy.";
  return {
    ...source,
    priorities,
    changes: kept.slice(0, MAX_CHANGES),
    changesNote,
    changesHeading: source.mode === "archive" ? "What changed" : "What changed this week",
    changesFiltered: kept.length < (source.changes?.length ?? 0),
    detail: choices.detail,
    asOfText: asOfLine(source),
    caveat: caveatLine(source),
    selection: selectionLine(priorities.length, source.priorities.length),
    organization: choices.organization.trim(),
    notes: decision || owner ? { decision, owner } : null,
  };
}

export type BriefDocument = ReturnType<typeof buildBrief>;

export const COUNTS_HEADING = "All tracked events, any age";
export const countsLine = (c: BriefSource["counts"]) => `Act now ${c.act_now}. Watch ${c.watch}.${c.low ? ` Low ${c.low}.` : ""}`;
export const changeLabel = (kind: BriefChange["kind"]) => (kind === "new" ? "New" : "Rating changed");

export function highestConfirmed(steps: BriefPriority["steps"]): string {
  const top = steps.filter((s) => s.state === "confirmed").at(-1);
  return top ? `Highest confirmed step: ${top.label.toLowerCase()}` : "No step is confirmed";
}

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
  const link = (l: BriefLink) => {
    const url = safeUrl(l.url);
    return url ? `${e(l.label)}: <${url}>` : null;
  };
  const out: string[] = ["# Security Threat Pulse: board brief", ""];
  if (doc.caveat) out.push(`> **${e(doc.caveat)}**`, "");
  if (doc.organization) out.push(`Prepared for (entered by the reader): ${e(doc.organization)}`, "");
  out.push(`Week of ${e(doc.weekOf)}. ${e(doc.asOfText)}`, "", "## Bottom line", "", e(doc.summary), "", `${COUNTS_HEADING}: ${countsLine(doc.counts)}`, "");
  out.push(`## ${doc.changesHeading}`, "");
  if (doc.changesNote) out.push(e(doc.changesNote), "");
  for (const c of doc.changes) out.push(`- ${changeLabel(c.kind)}: ${e(c.title)}. ${link({ label: PULSE_LINK, url: c.url }) ?? ""}`);
  if (doc.changes.length) out.push("");
  if (doc.changesFiltered) out.push(FILTERED_NOTE, "");
  out.push("## Priorities", "");
  if (doc.selection) out.push(e(doc.selection), "");
  doc.priorities.forEach((p, i) => {
    out.push(`### ${i + 1}. ${e(p.title)}`, "");
    if (p.doThis) out.push(`First step: ${e(p.doThis)}`, "");
    out.push(`${e(p.status)}. ${highestConfirmed(p.steps)}.`, "");
    if (doc.detail) {
      if (p.why) out.push(e(p.why), "");
      out.push(`Evidence: ${p.steps.map((s) => `${s.label.toLowerCase()} ${s.state}`).join(", ")}.`, "");
    }
    for (const l of p.links) {
      const line = link(l);
      if (line) out.push(line, "");
    }
  });
  out.push("## Our position", "", "| Item | Assessment | Note |", "| --- | --- | --- |");
  out.push(...doc.position.map((item) => `| ${e(item)} | ${NOT_ASSESSED} |  |`), "");
  out.push("## Questions for management", "");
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
