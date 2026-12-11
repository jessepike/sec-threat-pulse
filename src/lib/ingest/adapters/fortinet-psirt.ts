import type { AdapterResult, ObservationInput, SourceAdapter } from "@/lib/ladder/types";
import { httpGet } from "../http";
import { extractCves, isCveId, truncate } from "../util";

// Fortinet PSIRT advisories. Public, no key, allowed by robots.txt (which asks for 2 s between
// requests). The IR advisory RSS lists the 50 newest advisories. Each item's description is the
// advisory summary, and that summary is where Fortinet says when it knows of attacks, for example
// "Fortinet has observed this to be exploited in the wild" or "This vulnerability was found being
// exploited in the wild". The CVE ids are not in the feed: each item links a CSAF 2.0 file, which
// carries them. Only items whose summary makes such a statement have their CSAF file read.
// - Fortinet speaking ("Fortinet is aware of", "Fortinet has observed", "was found being
//   exploited"): the vendor confirms attacks, kind `exploited`, strength `confirmed`.
// - The same wording about attempts: kind `attempts`, `confirmed`, rung 3 at most.
// - Negations, hedged wording (could, may, if), proof-of-concept and exploit code notes and talk
//   about techniques add nothing.
// A statement that names one CVE credits it. One that names several credits none. One that names
// none credits the advisory's CVE only when the CSAF file has exactly one and the summary mentions
// no other. Anything else is counted as unattributed, never guessed.
// We store the advisory id, title, product, CVE ids and the link to Fortinet's page, never the
// indicators of compromise some summaries carry.

export const FORTINET_RSS_URL = "https://www.fortiguard.com/rss/ir.xml";
/** Advisories published within this many days are read. */
export const FORTINET_LOOKBACK_DAYS = 365;
/** At most this many CSAF files per run; the rest wait for the next run. */
export const FORTINET_MAX_DOCS = 10;
/** robots.txt Crawl-delay. */
export const FORTINET_DELAY_MS = 2_000;

export type FortinetStatus = "exploited" | "attempts";

const NEGATION = /\b(?:not|no|never|without|nor|isn't|aren't|hasn't|haven't|cannot|unable|unaware|unexploited)\b/i;
/** Code, conditions or capability ("can be exploited", "is exploitable"), never an attack seen. */
const NOT_ATTACKS = /proof.of.concept|\bpoc\b|exploit code|\b(?:could|may|might|would|can|should|likely|potentially|possible|possibly|if|similar|able|exploitable|allows?|requires?|unless|once|when)\b|another vendor/i;
/** Fortinet itself: "Fortinet is aware of", "Fortinet has observed", "we have seen". */
const SUBJECT = /\b(?:Fortinet|we)\s+(?:is|are|was|were|has|have|had)\s+(?:been\s+|also\s+)*(?:aware of|observed|seen|detected)\b/i;
/** "This vulnerability was found being exploited", "has been observed to be exploited". */
const PASSIVE = /\b(?:is|are|was|were|has been|have been)\s+(?:found|observed|seen|detected|reported)\s+(?:being\s+|to be\s+|to have been\s+)?exploited\b/i;
const EXPLOIT_WORD = /\bexploit(?:ed|ation)\b(?!\s+(?:techniques?|methods?|research|scenarios?|requirements?|chains?|paths?|steps?|code|details|tools?|scripts?|guidance|write-?ups?)\b)/i;
const ATTEMPT_WORD = /\battempt/i;
/** "attempts to exploit", "attempted exploitation", "exploitation attempts": attacks seen, success not stated. */
const ATTEMPTS = /\battempt(?:s|ed)?\s+to\s+exploit\b|\battempted\s+exploitation\b|\bexploit(?:ation)?\s+attempts?\b/i;
const PARTIAL = /\b(?:some|one|two|several|certain|a subset) of (?:these|the|them)\b/i;

function decode(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

/** Summary HTML to plain sentences: paragraphs end a sentence even without a full stop. */
export function fortinetSentences(html: string): string[] {
  const text = html
    .replace(/<\/(?:p|li|div|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;| /g, " ")
    .replace(/[‘’]/g, "'")
    // Fortinet's summaries run sentences together ("...requests.This vulnerability was found").
    .replace(/([a-z)\]])\.(?=[A-Z])/g, "$1. ");
  return text
    // A colon before a capital ends a clause too, so an indicator list ("compromise:IP:...You can
    // check it") never joins the statement before it.
    .split(/\n|;\s*|:\s*(?=[A-Z[])|(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export interface FortinetStatement {
  status: FortinetStatus;
  /** CVE ids the statement names, if any. */
  named: string[];
  /** The sentence named several CVEs or said "some of these": no CVE can be credited. */
  unclear: boolean;
  sentence: string;
}

/** The statements of attacks in one advisory summary. Pure. */
export function classifyFortinetSummary(html: string): { statements: FortinetStatement[]; denials: number; cvesMentioned: string[] } {
  const all = fortinetSentences(html);
  const statements: FortinetStatement[] = [];
  let denials = 0;
  for (const s of all) {
    if (!/\bexploit/i.test(s)) continue;
    if (NEGATION.test(s)) {
      denials++;
      continue;
    }
    if (NOT_ATTACKS.test(s)) continue;
    const speaks = (SUBJECT.test(s) && (EXPLOIT_WORD.test(s) || ATTEMPTS.test(s))) || PASSIVE.test(s);
    if (!speaks) continue;
    const status: FortinetStatus = ATTEMPT_WORD.test(s) ? "attempts" : "exploited";
    const listed = extractCves(s).filter(isCveId);
    statements.push({ status, named: listed.length === 1 ? listed : [], unclear: listed.length > 1 || PARTIAL.test(s), sentence: s });
  }
  return { statements, denials, cvesMentioned: extractCves(all).filter(isCveId) };
}

export interface FortinetItem {
  id: string;
  title: string;
  url: string;
  csafUrl?: string;
  publishedAt?: string;
  revisedAt?: string;
  html: string;
}

const isoDate = (d: string | undefined) => {
  const t = Date.parse(d ?? "");
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
};
/** Fortinet's dates are local midnight with no zone ("2026-12-09T00:00:00"): read them as UTC days. */
const dayIso = (d: string | undefined) => {
  const m = /^(\d{4}-\d\d-\d\d)/.exec(d?.trim() ?? "");
  return m ? isoDate(`${m[1]}T00:00:00Z`) : undefined;
};

/** RSS items with their decoded summary. */
export function parseFortinetRss(xml: string): FortinetItem[] {
  const out: FortinetItem[] = [];
  for (const item of xml.split(/<item>/i).slice(1)) {
    const url = decode(/<link>([\s\S]*?)<\/link>/i.exec(item)?.[1] ?? "").trim();
    const id = /\b(FG-IR-\d{2}-\d+)\b/i.exec(url)?.[1]?.toUpperCase();
    if (!id || !/^https:\/\/(?:fortiguard\.fortinet\.com|www\.fortiguard\.com)\//.test(url)) continue;
    const title = decode(/<title>([\s\S]*?)<\/title>/i.exec(item)?.[1] ?? "").trim() || id;
    const csaf = decode(/<csaf:link>([\s\S]*?)<\/csaf:link>/i.exec(item)?.[1] ?? "").trim();
    const pub = /<pubDate>\s*([^<]+?)\s*<\/pubDate>/i.exec(item)?.[1];
    const body = decode((/<description>([\s\S]*?)<\/description>/i.exec(item)?.[1] ?? "").replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, ""));
    // pubDate is the advisory's first publication day, written as local midnight ("Wed, 09 Dec 2026 00:00:00 -0700").
    const pubDay = /\d{1,2} \w{3} \d{4}/.exec(pub ?? "")?.[0];
    const revised = /Revised on\s+(\d{4}-\d\d-\d\d)/i.exec(body)?.[1];
    out.push({
      id,
      title,
      url,
      csafUrl: /^https:\/\/filestore\.fortinet\.com\/fortiguard\/psirt\/[\w.-]+\.json$/i.test(csaf) ? csaf : undefined,
      publishedAt: pubDay ? isoDate(`${pubDay} 00:00:00 GMT`) : undefined,
      revisedAt: dayIso(revised),
      html: body,
    });
  }
  return out;
}

interface CsafBranch {
  category?: string;
  name?: string;
  branches?: CsafBranch[];
}

export interface FortinetCsaf {
  document?: {
    title?: string;
    tracking?: { id?: string; initial_release_date?: string; current_release_date?: string; revision_history?: { date?: string; summary?: string }[] };
  };
  product_tree?: { branches?: CsafBranch[] };
  vulnerabilities?: { cve?: string }[];
}

function productNames(branches: CsafBranch[] | undefined, out = new Set<string>()): Set<string> {
  for (const b of branches ?? []) {
    if (b.category === "product" && b.name?.trim()) out.add(b.name.trim());
    else productNames(b.branches, out);
  }
  return out;
}

/**
 * When Fortinet said it: the last revision whose summary mentions exploitation without a
 * negation, else the first publication when the advisory was never revised, else the latest
 * revision. Never earlier than Fortinet said it.
 */
export function fortinetStatedAt(item: FortinetItem, doc: FortinetCsaf): string | undefined {
  const t = doc.document?.tracking;
  const revs = (t?.revision_history ?? []).filter((r) => dayIso(r.date)).sort((a, b) => a.date!.localeCompare(b.date!));
  const flagged = revs.filter((r) => /exploit/i.test(r.summary ?? "") && !NEGATION.test(r.summary ?? "") && !NOT_ATTACKS.test(r.summary ?? "")).at(-1);
  if (flagged) return dayIso(flagged.date);
  const first = item.publishedAt ?? dayIso(t?.initial_release_date);
  const latest = [item.revisedAt, dayIso(t?.current_release_date), revs.length > 1 ? dayIso(revs.at(-1)?.date) : undefined].filter((d): d is string => !!d).sort().at(-1);
  if (!latest || (first && latest <= first)) return first ?? latest;
  return latest;
}

/** One advisory (summary plus CSAF file) to observations. Pure: no network. */
export function fortinetToObservations(item: FortinetItem, doc: FortinetCsaf): { observations: ObservationInput[]; unattributed: number } {
  const { statements, denials, cvesMentioned } = classifyFortinetSummary(item.html);
  const advisoryCves = [...new Set((doc.vulnerabilities ?? []).map((v) => v.cve?.trim().toUpperCase() ?? "").filter(isCveId))];
  const products = [...productNames(doc.product_tree?.branches)];
  const statedAt = fortinetStatedAt(item, doc);
  const observations: ObservationInput[] = [];
  let unattributed = 0;
  for (const st of statements) {
    let cves: string[] = [];
    if (st.named.length) cves = st.named;
    else if (!st.unclear && !denials && advisoryCves.length === 1 && cvesMentioned.every((c) => c === advisoryCves[0])) cves = advisoryCves;
    if (!cves.length) {
      unattributed++;
      continue;
    }
    const inSentence = products.filter((p) => new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(st.sentence));
    const product = inSentence.length === 1 ? inSentence[0] : products.length === 1 ? products[0] : undefined;
    const verb = st.status === "exploited" ? "Fortinet confirms exploitation" : "Fortinet reports attempted exploitation";
    for (const cve of cves) {
      const dedupeKey = `fortinet-psirt:${cve}:${st.status}`;
      if (observations.some((o) => o.dedupeKey === dedupeKey)) continue;
      observations.push({
        sourceId: "fortinet-psirt",
        dedupeKey,
        kind: st.status,
        strength: "confirmed",
        cveIds: [cve],
        vendor: "Fortinet",
        product,
        title: truncate(`${verb}: ${product ? `${product} (${item.title})` : item.title}`, 300),
        url: item.url,
        publishedAt: statedAt,
        metadata: { advisory: item.id, revisedAt: item.revisedAt, advisoryCves: advisoryCves.length },
      });
    }
  }
  return { observations, unattributed };
}

function readCursor(c: string | undefined): Record<string, string> {
  try {
    const o = c ? JSON.parse(c) : {};
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export const fortinetPsirtAdapter: SourceAdapter = {
  id: "fortinet-psirt",
  name: "Fortinet PSIRT advisories",
  intervalMinutes: 180,
  async run(ctx): Promise<AdapterResult> {
    // Cursor: advisory id to the revision whose CSAF file was read, so an unchanged advisory is not fetched again.
    const seen = readCursor(ctx.cursor);
    const res = await httpGet(ctx.fetch, FORTINET_RSS_URL, { sleep: ctx.sleep, retries: 1, headers: { Accept: "application/rss+xml, application/xml;q=0.9, */*;q=0.5" } });
    const items = parseFortinetRss(res.body);
    if (items.length === 0) throw new Error("Fortinet PSIRT RSS has no items");
    const since = ctx.now.getTime() - FORTINET_LOOKBACK_DAYS * 86_400_000;
    const recent = items.filter((i) => !i.publishedAt || Date.parse(i.publishedAt) >= since);
    const flagged = recent.filter((i) => classifyFortinetSummary(i.html).statements.length > 0);
    const rev = (i: FortinetItem) => i.revisedAt ?? i.publishedAt ?? "";
    const todo = flagged.filter((i) => seen[i.id] !== rev(i));
    const batch = todo.slice(0, FORTINET_MAX_DOCS);
    const next: Record<string, string> = {};
    for (const i of flagged) if (seen[i.id] === rev(i)) next[i.id] = rev(i);
    const out: AdapterResult = { observations: [], vulnerabilities: [] };
    const stats = { advisories: items.length, flagged: flagged.length, documents: 0, waiting: todo.length - batch.length, exploited: 0, attempts: 0, unattributed: 0, noCsaf: 0, failed: 0 };
    let lastError: unknown;
    for (const i of batch) {
      if (!i.csafUrl) {
        stats.noCsaf++;
        continue;
      }
      if (stats.documents > 0) await (ctx.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(FORTINET_DELAY_MS);
      stats.documents++;
      // One bad file must not stop the others: a failed one stays out of the cursor and is retried next run.
      try {
        const d = await httpGet(ctx.fetch, i.csafUrl, { sleep: ctx.sleep, timeoutMs: 30_000, retries: 1, headers: { Accept: "application/json" } });
        const r = fortinetToObservations(i, JSON.parse(d.body) as FortinetCsaf);
        next[i.id] = rev(i);
        stats.unattributed += r.unattributed;
        for (const o of r.observations) stats[o.kind === "exploited" ? "exploited" : "attempts"]++;
        out.observations.push(...r.observations);
      } catch (e) {
        stats.failed++;
        lastError = e;
      }
    }
    if (stats.documents > 0 && stats.failed === stats.documents) {
      throw new Error(`Fortinet PSIRT: every CSAF fetch failed (${stats.failed}): ${lastError instanceof Error ? lastError.message : String(lastError)}`);
    }
    return { ...out, cursor: JSON.stringify(next), stats };
  },
};
