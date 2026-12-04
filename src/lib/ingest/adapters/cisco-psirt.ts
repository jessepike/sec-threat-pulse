import type { AdapterResult, ObservationInput, SourceAdapter } from "@/lib/ladder/types";
import { httpGet } from "../http";
import { extractCves, isCveId, truncate } from "../util";

// Cisco PSIRT security advisories. Public, no key. The advisory RSS feed lists the 50 most
// recently published or revised advisories, and its pubDate is the advisory's last revision. Each
// advisory has a CSAF 2.0 file, whose "Exploitation and Public Announcements" note is Cisco's own
// statement about attacks:
// - "aware of active exploitation", "aware of limited exploitation", "aware of malicious use":
//   the vendor confirms attacks, kind `exploited`, strength `confirmed` (the MSRC pattern).
// - "aware of attempted exploitation": the vendor saw attacks, kind `attempts`, `confirmed`.
// - "not aware of any ... malicious use", proof-of-concept notes and notes that only repeat that
//   CISA added the flaw to KEV: nothing, because they are not independent evidence of attacks.
// We store the advisory id, title, product family, CVE ids and the link to Cisco's page.

export const CISCO_RSS_URL = "https://sec.cloudapps.cisco.com/security/center/psirtrss20/CiscoSecurityAdvisory.xml";
export const CISCO_CSAF_URL = (id: string) =>
  `https://sec.cloudapps.cisco.com/security/center/contentjson/CiscoSecurityAdvisory/${id}/csaf/${id}.json`;
export const CISCO_PAGE_URL = (id: string) => `https://sec.cloudapps.cisco.com/security/center/content/CiscoSecurityAdvisory/${id}`;
/** Advisories revised within this many days are read. */
export const CISCO_LOOKBACK_DAYS = 90;
/** At most this many CSAF files per run (some are 1 MB); the rest wait for the next run. */
export const CISCO_MAX_DOCS = 15;
/**
 * No new CSAF file is started after this many ms, and each file gets one retry of at most 30 s.
 * The cron shares one invocation across every source and only checks its budget between them, so
 * a slow Cisco must hand control back: at worst about 60 s + 2 x 30 s here.
 */
export const CISCO_RUN_BUDGET_MS = 60_000;

interface CsafBranch {
  category?: string;
  name?: string;
  branches?: CsafBranch[];
}

export interface CiscoCsaf {
  document?: {
    title?: string;
    notes?: { title?: string; text?: string }[];
    tracking?: {
      id?: string;
      initial_release_date?: string;
      current_release_date?: string;
      revision_history?: { date?: string; summary?: string }[];
    };
  };
  product_tree?: { branches?: CsafBranch[] };
  vulnerabilities?: { cve?: string }[];
}

export type CiscoStatus = "exploited" | "attempts" | "none";

const NEGATION = /\b(?:not|no|never|without|nor)\b/i;
const ATTEMPTS = /\battempted (?:exploitation|malicious use)\b|\b(?:exploitation|exploit|malicious use) attempts?\b|\battempts? to exploit\b/i;
const EXPLOITED = /\baware of (?:the )?(?:active |limited |ongoing |malicious )*(?:exploitation|malicious use)\b/i;
/** "some of these vulnerabilities": Cisco did not say which, so no CVE can be credited. */
const PARTIAL = /\b(?:some|one|two|several|certain|a subset|any) of (?:these|the)\b/i;

/**
 * Cisco's exploitation note to a status. Only sentences that say Cisco is aware of something
 * count, and any sentence with a negation is dropped. Attempts are read before exploitation, so
 * "aware of exploitation attempts" is never taken for confirmed exploitation.
 */
export function classifyCiscoNote(text: string | undefined): { status: CiscoStatus; cves: string[]; partial: boolean } {
  const sentences = (text ?? "").split(/(?<=\.)\s+/).filter((s) => /\baware\b/i.test(s) && !NEGATION.test(s));
  const attempts = sentences.filter((s) => ATTEMPTS.test(s));
  const exploited = sentences.filter((s) => !ATTEMPTS.test(s) && EXPLOITED.test(s));
  const hit = exploited.length ? exploited : attempts;
  if (!hit.length) return { status: "none", cves: [], partial: false };
  return { status: exploited.length ? "exploited" : "attempts", cves: extractCves(hit), partial: hit.some((s) => PARTIAL.test(s)) };
}

const iso = (d: string | undefined) => {
  const t = Date.parse(d ?? "");
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
};

function firstBranch(branches: CsafBranch[] | undefined, category: string): CsafBranch | undefined {
  for (const b of branches ?? []) {
    if (b.category === category) return b;
    const inner = firstBranch(b.branches, category);
    if (inner) return inner;
  }
  return undefined;
}

/**
 * When Cisco said it: the last revision whose summary mentions exploitation without a negation,
 * proof-of-concept code or KEV, else the first release if there is only one, else the newest
 * revision. The last such revision is when the note took its current form, so the date is never
 * earlier than Cisco said it.
 */
export function ciscoStatedAt(doc: CiscoCsaf): string | undefined {
  const t = doc.document?.tracking;
  const revs = (t?.revision_history ?? []).filter((r) => iso(r.date)).sort((a, b) => Date.parse(a.date!) - Date.parse(b.date!));
  const flagged = revs.filter((r) => /exploit/i.test(r.summary ?? "") && !/\b(?:not|no|without)\b|proof.of.concept|\bpoc\b|\bKEV\b|Known Exploited/i.test(r.summary ?? "")).at(-1);
  if (flagged) return iso(flagged.date);
  if (revs.length <= 1) return iso(t?.initial_release_date) ?? iso(revs[0]?.date);
  return iso(revs.at(-1)?.date) ?? iso(t?.current_release_date);
}

/** One CSAF file to observations. Pure: no network. */
export function parseCiscoCsaf(doc: CiscoCsaf, id: string): ObservationInput[] {
  const note = doc.document?.notes?.find((n) => /^exploitation and public announcements$/i.test(n.title?.trim() ?? ""));
  const { status, cves: named, partial } = classifyCiscoNote(note?.text);
  if (status === "none") return [];
  const all = [...new Set((doc.vulnerabilities ?? []).map((v) => v.cve?.trim().toUpperCase() ?? "").filter(isCveId))];
  // A note that names CVEs applies to those only. One that names none applies to the advisory's
  // CVEs, unless it says only some of them ("some of these vulnerabilities"): then Cisco did not
  // say which, and nothing is credited.
  if (!named.length && partial && all.length > 1) return [];
  const cves = named.length ? all.filter((c) => named.includes(c)) : all;
  const product =
    firstBranch(doc.product_tree?.branches, "product_family")?.name?.trim() ||
    firstBranch(doc.product_tree?.branches, "product_name")?.name?.trim() ||
    undefined;
  const title = doc.document?.title?.trim() || id;
  const verb = status === "exploited" ? "Cisco confirms exploitation" : "Cisco reports attempted exploitation";
  return cves.map((cve) => ({
    sourceId: "cisco-psirt",
    dedupeKey: `cisco-psirt:${cve}:${status}`,
    kind: status,
    strength: "confirmed" as const,
    cveIds: [cve],
    vendor: "Cisco",
    product,
    title: truncate(`${verb}: ${title}`, 300),
    url: CISCO_PAGE_URL(id),
    publishedAt: ciscoStatedAt(doc),
    metadata: { advisory: id, revisedAt: iso(doc.document?.tracking?.current_release_date), advisoryCves: all.length },
  }));
}

/** RSS items to advisory id and last revision (pubDate "2026-12-04 17:26:50.0", UTC). */
export function parseCiscoRss(xml: string): { id: string; revisedAt: string }[] {
  const out: { id: string; revisedAt: string }[] = [];
  for (const item of xml.split(/<item>/i).slice(1)) {
    const id = /CiscoSecurityAdvisory\/(cisco-sa-[A-Za-z0-9-]+)/.exec(item)?.[1];
    const pub = /<pubDate>\s*([^<]+?)\s*<\/pubDate>/i.exec(item)?.[1];
    if (!id || !pub) continue;
    const at = iso(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(pub) ? `${pub.slice(0, 19).replace(" ", "T")}Z` : pub);
    if (at && !out.some((o) => o.id === id)) out.push({ id, revisedAt: at });
  }
  return out;
}

function readCursor(c: string | undefined): Record<string, string> {
  try {
    const o = c ? JSON.parse(c) : {};
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export const ciscoPsirtAdapter: SourceAdapter = {
  id: "cisco-psirt",
  name: "Cisco PSIRT security advisories",
  intervalMinutes: 180,
  async run(ctx): Promise<AdapterResult> {
    const seen = readCursor(ctx.cursor);
    const started = Date.now();
    const res = await httpGet(ctx.fetch, CISCO_RSS_URL, { sleep: ctx.sleep, retries: 1, headers: { Accept: "application/rss+xml, application/xml;q=0.9, */*;q=0.5" } });
    const items = parseCiscoRss(res.body);
    if (items.length === 0) throw new Error("Cisco advisory RSS has no items");
    const since = ctx.now.getTime() - CISCO_LOOKBACK_DAYS * 86_400_000;
    const recent = items.filter((i) => Date.parse(i.revisedAt) >= since);
    const todo = recent.filter((i) => seen[i.id] !== i.revisedAt);
    const batch = todo.slice(0, CISCO_MAX_DOCS);
    const next: Record<string, string> = {};
    for (const i of recent) if (seen[i.id] === i.revisedAt) next[i.id] = i.revisedAt;
    const out: AdapterResult = { observations: [], vulnerabilities: [] };
    const stats = { documents: 0, waiting: todo.length - batch.length, exploited: 0, attempts: 0, gone: 0, failed: 0 };
    let lastError: unknown;
    for (const i of batch) {
      if (Date.now() - started > CISCO_RUN_BUDGET_MS) {
        stats.waiting++;
        continue;
      }
      stats.documents++;
      // One bad file must not stop the others: a failed one stays out of the cursor and is retried next run.
      try {
        const d = await httpGet(ctx.fetch, CISCO_CSAF_URL(i.id), { sleep: ctx.sleep, timeoutMs: 30_000, retries: 1, allowStatus: [404], headers: { Accept: "application/json" } });
        if (d.status === 404) {
          // Not cursored: a 404 from Cisco's site may be passing, so the advisory is asked for again next run.
          stats.gone++;
          continue;
        }
        const obs = parseCiscoCsaf(JSON.parse(d.body) as CiscoCsaf, i.id);
        next[i.id] = i.revisedAt;
        for (const o of obs) stats[o.kind === "exploited" ? "exploited" : "attempts"]++;
        out.observations.push(...obs);
      } catch (e) {
        stats.failed++;
        lastError = e;
      }
    }
    if (stats.documents > 0 && stats.failed + stats.gone === stats.documents && stats.failed > 0) {
      throw new Error(`Cisco PSIRT: every CSAF fetch failed (${stats.failed}): ${lastError instanceof Error ? lastError.message : String(lastError)}`);
    }
    return { ...out, cursor: JSON.stringify(next), stats };
  },
};
