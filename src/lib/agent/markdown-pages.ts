import type { EventView, HomeData, StatusView } from "@/lib/data/types";
import { RUNGS, VERDICT_LABELS } from "@/lib/ladder/types";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, SITE_URL } from "@/lib/site";

/**
 * Markdown views of pages whose HTML is built from data: the home page, event pages and the 404.
 * Served to clients that send Accept: text/markdown (see src/proxy.ts and lib/agent/routes.ts).
 */

/** Keeps data text from opening Markdown syntax: brackets, emphasis, backticks and line starts. */
export function mdText(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").replace(/([\\`*_[\]<>|])/g, "\\$1").trim();
}

const abs = (href: string) => (href.startsWith("http") ? href : `${SITE_URL}${href}`);
const link = (label: string, href: string) => `[${mdText(label)}](${abs(href)})`;

const AGENT_LINKS = `## For agents and developers

- ${link("API docs", "/docs/api")}: REST endpoints, errors, rate limits and versioning. Free, no key.
- ${link("OpenAPI 3.1", "/api/v1/openapi.json")}
- ${link("MCP server", "/mcp")}: ${SITE_URL}/api/mcp, Streamable HTTP, no key.
- ${link("llms.txt", "/llms.txt")}: when to use this site and how to call it.
- ${link("Developer portal", "/developers")}
- ${link("Health", "/status.json")}: check it before trusting a reading.`;

export function homeMarkdown(d: HomeData, now: Date = new Date()): string {
  const lines: string[] = [`# ${SITE_NAME}`, "", `> ${SITE_TAGLINE}`, "", SITE_DESCRIPTION, ""];
  const asOf = d.status.snapshotAt ? `Snapshot from ${d.status.snapshotAt}. The live database did not answer.` : d.status.lastRunAt ? `Last update ${d.status.lastRunAt}.` : `Read at ${now.toISOString()}.`;
  lines.push(`Week of ${mdText(d.weekOf)}. ${asOf}`, "");
  if (d.weekLine) lines.push(mdText(d.weekLine), "");
  lines.push("## Act first", "");
  if (!d.top.length) lines.push("Nothing is rated Act now this week.", "");
  for (const { rank, row } of d.top) {
    const ids = row.idsLabel ? ` (${mdText(row.idsLabel)})` : "";
    lines.push(`${rank}. ${link(row.title, row.href)}${ids}. ${VERDICT_LABELS[row.verdict]}${row.tier === "today" ? ", today" : ""}. ${mdText(row.exposure)}`);
    if (row.category?.doThis) lines.push(`   First step: ${mdText(row.category.doThis)}`);
  }
  lines.push("");
  lines.push("## Counts", "", `- Act now: ${d.counts.act_now}`, `- Watch: ${d.counts.watch}`, `- Low: ${d.counts.low}`, `- All tracked events: ${d.counts.total}`, "");
  if (d.countsNote) lines.push(mdText(d.countsNote), "");
  if (d.changed.length) {
    lines.push("## New or changed in the last 7 days", "");
    for (const row of d.changed) lines.push(`- ${link(row.title, row.href)}: ${VERDICT_LABELS[row.verdict]}`);
    lines.push("");
  }
  lines.push(
    "## How to read it",
    "",
    "Every event sits on a five-rung evidence ladder: 1 Talk, 2 Exposure, 3 Attack attempts, 4 Confirmed exploitation, 5 Confirmed damage. Each rung is confirmed, reported or none. Verdicts (Act now, Watch, Low) come from versioned, published rules. No model picks a verdict.",
    "",
    `- ${link("All events", "/events")}`,
    `- ${link("Methodology", "/methodology")}`,
    `- ${link("Track record", "/track-record")}`,
    `- ${link("Board brief", "/brief")}`,
    `- ${link("Corrections", "/corrections")}`,
    `- ${link("About", "/about")} and ${link("contact", "/contact")}`,
    "",
    AGENT_LINKS,
    "",
    "Not advice. Cite the event page URL and the date you read it.",
    "",
  );
  return lines.join("\n");
}

export function eventMarkdown(e: EventView, status?: Pick<StatusView, "snapshotAt">): string {
  const url = abs(e.href);
  const lines: string[] = [`# ${mdText(e.title)}`, ""];
  if (status?.snapshotAt) lines.push(`> Snapshot from ${status.snapshotAt}. The live database did not answer, so this may be out of date.`, "");
  lines.push(`- Verdict: **${VERDICT_LABELS[e.verdict]}**${e.tier === "today" ? " (today)" : ""}`);
  if (e.verdictReason) lines.push(`- Why: ${mdText(e.verdictReason)}`);
  if (e.cves.length) lines.push(`- CVE: ${e.cves.map(mdText).join(", ")}`);
  if (e.vendor) lines.push(`- Vendor: ${mdText(e.vendor)}`);
  if (typeof e.cvss === "number") lines.push(`- CVSS: ${e.cvss}`);
  lines.push(`- Updated: ${e.updatedAt}`, `- Tracking since: ${e.trackingSince}`, `- Page: ${url}`, `- JSON: ${SITE_URL}/api/v1/events/${e.id}`, "");
  if (e.summary) lines.push("## Summary", "", mdText(e.summary), "");
  if (e.doThis || e.fix) {
    lines.push("## What to do", "");
    if (e.doThis) lines.push(mdText(e.doThis), "");
    if (e.fix) lines.push(`Fix: ${mdText(e.fix)}`, "");
  }
  lines.push("## Evidence ladder", "");
  for (const r of [...e.rungs].sort((a, b) => RUNGS.indexOf(a.rung) - RUNGS.indexOf(b.rung))) {
    const state = r.untracked ? "not tracked yet" : r.state;
    lines.push(`${r.num}. **${mdText(r.step)}**: ${state}. ${mdText(r.evidence)}`);
    for (const s of r.sources) lines.push(`   - ${s.url ? link(s.label, s.url) : mdText(s.label)}${s.at ? `, ${s.at}` : ""}`);
  }
  lines.push("");
  const dated = e.clock?.points.filter((p) => p.date) ?? [];
  if (dated.length) {
    lines.push("## Clock", "");
    for (const p of dated) lines.push(`- ${mdText(p.label)}: ${p.date}${p.url ? ` (${link(p.source ?? "source", p.url)})` : p.source ? ` (${mdText(p.source)})` : ""}`);
    if (e.clock?.note) lines.push("", mdText(e.clock.note));
    lines.push("");
  }
  if (e.sources.length) {
    lines.push("## Sources", "");
    for (const s of e.sources) lines.push(`- ${s.url ? link(s.label, s.url) : mdText(s.label)}${s.at ? `, ${s.at}` : ""}`);
    lines.push("");
  }
  lines.push(`Verdicts follow the published rules at ${SITE_URL}/methodology. Not advice. Cite ${url} and the date you read it.`, "");
  return lines.join("\n");
}

export function notFoundMarkdown(path: string): string {
  return `# Page not found

There is no page or event at \`${path.replace(/`/g, "")}\` on ${SITE_NAME}. The link may be old, or the event may have been removed. The HTTP status is 404.

## Where to go instead

- [Home page](${SITE_URL}/): this week's short list.
- [All events](${SITE_URL}/events)
- [llms.txt](${SITE_URL}/llms.txt): an index of everything on the site for agents.
- [API docs](${SITE_URL}/docs/api): JSON for every event. Unknown /api addresses answer with a JSON error.
- [Sitemap](${SITE_URL}/sitemap.xml)
`;
}
