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
  /** "untracked" is no evidence on a step we have no source for. */
  steps: { label: string; state: "confirmed" | "reported" | "none" | "untracked" }[];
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
  /** Every changed event, including those `changes` does not carry. */
  changesTotal: number;
  priorities: BriefPriority[];
  position: string[];
  questions: string[];
}

export interface BriefChoices {
  selected: string[];
  /** Priorities the reader unchecked. One that was never checked is not here. */
  excluded: string[];
  detail: boolean;
  organization: string;
  decision: string;
  owner: string;
}

/** The default is meant to fit one page: the first three priorities, without detail. */
export const DEFAULT_PRIORITIES = 3;
export const MAX_CHANGES = 3;

export const emptyChoices = (s: BriefSource): BriefChoices => ({ selected: s.priorities.slice(0, DEFAULT_PRIORITIES).map((p) => p.id), excluded: [], detail: false, organization: "", decision: "", owner: "" });

export const NOTES_HEADING = "Reader's notes (not sourced evidence)";
export const NOTES_EXPLAIN = "Typed by the person who prepared this copy. Security Threat Pulse has not checked it.";
export const NOT_ASSESSED = "Not assessed";
export const UNTRACKED_EXPLAIN = "Not tracked yet: we have no source for that step. It does not mean nothing happened.";

export function togglePriority(c: BriefChoices, id: string, on: boolean): BriefChoices {
  const without = (list: string[]) => list.filter((x) => x !== id);
  return { ...c, selected: on ? [...without(c.selected), id] : without(c.selected), excluded: on ? without(c.excluded) : [...without(c.excluded), id] };
}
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
  // Only what the reader unchecked is kept out of the change list, which covers all tracked events.
  const all = source.changes ?? [];
  const kept = all.filter((c) => !choices.excluded.includes(c.id));
  const removed = all.length - kept.length;
  const total = source.changesTotal - removed;
  const changes = kept.slice(0, MAX_CHANGES);
  const decision = choices.decision.trim();
  const owner = choices.owner.trim();
  const date = source.asOf?.slice(0, 10);
  let changesNote: string | null = null;
  let changesScope: string | null = null;
  if (source.changes === null) {
    changesNote = source.mode === "archive" ? "Unavailable. No verified change history was saved with this data." : "Unavailable. The change history could not be checked.";
  } else {
    changesScope = [
      `All tracked events, not only the priorities, in the 7 days to ${date}. Early Watch items with one report are not listed.`,
      total > changes.length ? `Showing ${changes.length} of ${total}.` : "",
      removed ? `${removed} unchecked in this copy ${removed === 1 ? "is" : "are"} not listed.` : "",
    ].filter(Boolean).join(" ");
    if (source.changesTotal === 0) changesNote = "No tracked event was added, or had a rating or evidence change.";
    else if (total === 0) changesNote = "Every changed event was unchecked in this copy.";
  }
  const untracked = priorities.some((p) => p.steps.some((s) => s.state === "untracked"));
  const footerLines = [
    source.mode === "sample" ? "Sample data. Its links are illustrative." : "Sources for each event are listed on its Security Threat Pulse event page.",
    ...(untracked ? [UNTRACKED_EXPLAIN] : []),
  ];
  return {
    ...source,
    priorities,
    changes,
    changesNote,
    changesScope,
    footerLines,
    changesHeading: source.mode === "archive" ? "What changed" : "What changed this week",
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
export const changeLabel = (kind: BriefChange["kind"]) => (kind === "new" ? "New" : "Rating or evidence changed");

export function highestConfirmed(steps: BriefPriority["steps"]): string {
  const top = steps.filter((s) => s.state === "confirmed").at(-1);
  return top ? `Highest confirmed step: ${top.label.toLowerCase()}` : "No step is confirmed";
}

export const stepState = (state: BriefPriority["steps"][number]["state"]) => (state === "untracked" ? "not tracked yet" : state);

/** The compact line: the highest confirmed step, and the gaps that must not read as good news. */
export function evidenceLine(steps: BriefPriority["steps"]): string {
  const gaps = steps.filter((s) => s.state === "untracked").map((s) => s.label.toLowerCase());
  return `${highestConfirmed(steps)}.${gaps.length ? ` Not tracked yet: ${gaps.join(", ")}.` : ""}`;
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
  if (doc.changesScope) out.push(e(doc.changesScope), "");
  if (doc.changesNote) out.push(e(doc.changesNote), "");
  for (const c of doc.changes) out.push(`- ${changeLabel(c.kind)}: ${e(c.title)}. ${link({ label: PULSE_LINK, url: c.url }) ?? ""}`);
  if (doc.changes.length) out.push("");
  out.push("## Priorities", "");
  if (doc.selection) out.push(e(doc.selection), "");
  doc.priorities.forEach((p, i) => {
    out.push(`### ${i + 1}. ${e(p.title)}`, "");
    if (p.doThis) out.push(`First step: ${e(p.doThis)}`, "");
    out.push(`${e(p.status)}. ${evidenceLine(p.steps)}`, "");
    if (doc.detail) {
      if (p.why) out.push(e(p.why), "");
      out.push(`Evidence: ${p.steps.map((s) => `${s.label.toLowerCase()} ${stepState(s.state)}`).join(", ")}.`, "");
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
  out.push("---", "", ...doc.footerLines.flatMap((line) => [e(line), ""]), "securitythreatpulse.com. Not advice. Pre-launch preview.", "");
  return out.join("\n");
}
