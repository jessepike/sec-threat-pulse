import type { AdapterResult, ObservationInput, ObservationStrength, SourceAdapter } from "@/lib/ladder/types";
import { httpGet } from "../http";
import { extractCves, isCveId, truncate } from "../util";

// SonicWall PSIRT advisories. Public, no key. The advisory site (psirt.global.sonicwall.com) is a
// web app that loads every advisory from one JSON list on psirtapi.global.sonicwall.com: id, title,
// dates, the CVE list and the summary. The summary is where SonicWall says when it knows of attacks,
// for example "IMPORTANT: SonicWall PSIRT has investigated multiple cases indicating the active
// exploitation of the vulnerabilities described in this advisory". One request a run.
// - SonicWall speaking ("SonicWall PSIRT has investigated", "has been notified of", "has been made
//   aware of") or "is being exploited in the wild", with no hedge: kind `exploited`, `confirmed`.
// - The same with "possible", "potential", "suspected" and the like: `reported`.
// - Wording about attempts: kind `attempts`, rung 3 at most.
// - Negations, conditionals (could, may, if), proof-of-concept and exploit code notes add nothing.
//   A negation of one kind ("exploitation ... remains unconfirmed") stops every statement of that
//   kind in the same advisory, and is counted. Conditionals are read first, so "an attacker without
//   credentials could exploit" is neither a statement nor a negation.
// Which CVE a statement credits, in order: the one CVE it names (several named: none); every CVE of
// the advisory when it says "the vulnerabilities described in this advisory"; the CVE of the
// numbered section it sits in ("4) CVE-X - ..."), when the advisory has such sections; the
// advisory's CVE when it has exactly one. Anything else is counted as unattributed, never guessed.
// We store the advisory id, title, product, CVE ids and the link to SonicWall's page, never the
// summary text or the indicators of compromise some advisories carry.

export const SONICWALL_LIST_URL = "https://psirtapi.global.sonicwall.com/api/v1/vulnsummary/?srch=";
export const SONICWALL_PAGE_URL = "https://psirt.global.sonicwall.com/vuln-detail/";
/** Advisories updated within this many days are read. */
export const SONICWALL_LOOKBACK_DAYS = 365;

export type SonicwallStatus = "exploited" | "attempts";

const NEGATION = /\b(?:not|no|never|without|nor|isn't|aren't|hasn't|haven't|cannot|unable|unaware|unconfirmed|unverified)\b/i;
/** Conditions, capability or code, never an attack seen. */
const NOT_ATTACKS = /proof.of.concept|\bpoc\b|exploit code|\b(?:could|may|might|would|can|should|likely|if|unless|when|once|risk|exploitable)\b|another vendor/i;
/** SonicWall itself: "SonicWall PSIRT has investigated", "has been notified of", "has been made aware of". */
const SUBJECT = /\b(?:SonicWall(?:\s+PSIRT)?|we)\s+(?:is|are|was|were|has|have|had)\s+(?:been\s+|also\s+)*(?:investigated|observed|notified|made aware|aware|seen|detected|confirmed|received)\b/i;
/** "This vulnerability is (potentially) being exploited in the wild". */
const PASSIVE = /\b(?:is|are|was|were|has been|have been)\s+(?:(?:potentially|possibly|actively|being)\s+)*exploited\s+in\s+the\s+wild\b/i;
const EXPLOIT_WORD = /\bexploit(?:ed|ation)\b(?!\s+(?:techniques?|methods?|research|scenarios?|requirements?|code|details|tools?|scripts?|guidance)\b)/i;
/** A negation about attacks seen, not about a product or a condition ("is not aware of active exploitation"). */
const DENIAL_TOPIC = /\bin\s+the\s+wild\b|\bactive(?:ly)?\s+exploit|\bevidence\b|\bunconfirmed\b|\bmalicious use\b|\bexploitation\s+(?:affecting|of|attempts?)\b/i;
const ATTEMPT_WORD = /\battempt/i;
const HEDGE = /\b(?:possible|possibly|potential|potentially|suspected|alleged|apparent)\b/i;
/** "the vulnerabilities described in this advisory": SonicWall names every CVE of the advisory. */
const WHOLE_ADVISORY = /\b(?:all\s+(?:of\s+)?)?(?:the|these)\s+vulnerabilities\s+(?:described|addressed|referenced|listed|mentioned)\s+in\s+this\s+advisory\b/i;
const PARTIAL = /\b(?:some|one|two|several|certain|a subset) of (?:these|the|them)\b/i;
/** A numbered section heading: "4) CVE-2026-19868 - SSLVPN Authentication ...". */
const SECTION = /^\d+\)\s*(CVE-\d{4}-\d{4,})\b/i;

/** Summary HTML to plain sentences: paragraphs and line breaks end a sentence even without a full stop. */
export function sonicwallSentences(html: string): string[] {
  const text = html
    .replace(/<\/(?:p|li|div|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|[‘’]/g, "'")
    // Sentences sometimes run together ("...threat actors.We strongly").
    .replace(/([a-z)\]])\.(?=[A-Z])/g, "$1. ");
  return text
    .split(/\n|(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export interface SonicwallStatement {
  status: SonicwallStatus;
  strength: ObservationStrength;
  /** CVE ids credited; empty when the statement cannot be attributed. */
  cves: string[];
  sentence: string;
}

export interface SonicwallAdvisory {
  advisory_id?: string;
  title?: string;
  published_when?: string;
  last_updated_when?: string;
  cve?: string | null;
  summary?: string | null;
  vulnerable_products?: { name?: string }[];
}

/** The advisory's own CVE list ("CVE-A, CVE-B"), upper case, no duplicates. */
export function advisoryCves(a: SonicwallAdvisory): string[] {
  return [...new Set(extractCves(a.cve ?? "").map((c) => c.toUpperCase()).filter(isCveId))];
}

/** The statements of attacks in one advisory, with the CVEs each credits. Pure. */
export function classifySonicwall(a: SonicwallAdvisory): { statements: SonicwallStatement[]; denials: number; unattributed: number } {
  const own = advisoryCves(a);
  const found: SonicwallStatement[] = [];
  const denied = new Set<SonicwallStatus>();
  let section: string | undefined;
  let sectioned = false;
  for (const s of sonicwallSentences(a.summary ?? "")) {
    const head = SECTION.exec(s);
    if (head) {
      section = head[1].toUpperCase();
      sectioned = true;
    }
    if (!/\bexploit/i.test(s)) continue;
    const status: SonicwallStatus = ATTEMPT_WORD.test(s) ? "attempts" : "exploited";
    if (NOT_ATTACKS.test(s)) continue;
    if (NEGATION.test(s)) {
      if (DENIAL_TOPIC.test(s) || SUBJECT.test(s)) denied.add(status);
      continue;
    }
    const speaks = (SUBJECT.test(s) && EXPLOIT_WORD.test(s)) || PASSIVE.test(s);
    if (!speaks) continue;
    const named = [...new Set(extractCves(s).map((c) => c.toUpperCase()).filter(isCveId))];
    let cves: string[] = [];
    if (named.length === 1) cves = named;
    else if (named.length > 1 || PARTIAL.test(s)) cves = [];
    else if (WHOLE_ADVISORY.test(s)) cves = own;
    else if (sectioned) cves = section && own.includes(section) ? [section] : [];
    else if (own.length === 1) cves = own;
    found.push({ status, strength: HEDGE.test(s) ? "reported" : "confirmed", cves, sentence: s });
  }
  const statements: SonicwallStatement[] = [];
  let unattributed = 0;
  for (const st of found) {
    if (denied.has(st.status) || !st.cves.length) unattributed++;
    else statements.push(st);
  }
  return { statements, denials: denied.size, unattributed };
}

const isoDate = (d: string | undefined | null) => {
  const t = Date.parse(d ?? "");
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
};

/**
 * When SonicWall said it: the first publication when the advisory was never updated, else the last
 * update, because the list does not say which revision added the statement. Late, never early.
 */
export function sonicwallStatedAt(a: SonicwallAdvisory): string | undefined {
  const pub = isoDate(a.published_when);
  const upd = isoDate(a.last_updated_when);
  if (!upd) return pub;
  if (!pub) return upd;
  return upd > pub ? upd : pub;
}

const VERB: Record<SonicwallStatus, Record<string, string>> = {
  exploited: { confirmed: "SonicWall confirms exploitation", reported: "SonicWall reports possible exploitation" },
  attempts: { confirmed: "SonicWall confirms exploitation attempts", reported: "SonicWall reports suspected exploitation attempts" },
};

/** One advisory to observations. Pure: no network. */
export function sonicwallToObservations(a: SonicwallAdvisory): { observations: ObservationInput[]; unattributed: number; denials: number } {
  const id = a.advisory_id?.trim().toUpperCase() ?? "";
  const { statements, denials, unattributed } = classifySonicwall(a);
  if (!/^SNWLID-\d{4}-\d{4}$/.test(id)) return { observations: [], unattributed: unattributed + statements.length, denials };
  const products = [...new Set((a.vulnerable_products ?? []).map((p) => p.name?.trim() ?? "").filter(Boolean))];
  const product = products.length === 1 ? products[0] : undefined;
  const title = a.title?.trim() || id;
  const publishedAt = sonicwallStatedAt(a);
  const observations: ObservationInput[] = [];
  for (const st of statements) {
    for (const cve of st.cves) {
      const dedupeKey = `sonicwall-psirt:${cve}:${st.status}:${st.strength}`;
      if (observations.some((o) => o.dedupeKey === dedupeKey)) continue;
      observations.push({
        sourceId: "sonicwall-psirt",
        dedupeKey,
        kind: st.status,
        strength: st.strength,
        cveIds: [cve],
        vendor: "SonicWall",
        product,
        title: truncate(`${VERB[st.status][st.strength]}: ${title}`, 300),
        url: `${SONICWALL_PAGE_URL}${id}`,
        publishedAt,
        metadata: { advisory: id, updatedAt: isoDate(a.last_updated_when), advisoryCves: advisoryCves(a).length },
      });
    }
  }
  return { observations, unattributed, denials };
}

export const sonicwallPsirtAdapter: SourceAdapter = {
  id: "sonicwall-psirt",
  name: "SonicWall PSIRT advisories",
  intervalMinutes: 180,
  async run(ctx): Promise<AdapterResult> {
    const res = await httpGet(ctx.fetch, SONICWALL_LIST_URL, { sleep: ctx.sleep, timeoutMs: 30_000, retries: 1, headers: { Accept: "application/json" } });
    const list: unknown = JSON.parse(res.body);
    if (!Array.isArray(list) || list.length === 0) throw new Error("SonicWall PSIRT list is empty or not a list");
    const since = ctx.now.getTime() - SONICWALL_LOOKBACK_DAYS * 86_400_000;
    const recent = (list as SonicwallAdvisory[]).filter((a) => a && typeof a === "object" && Date.parse(sonicwallStatedAt(a) ?? "") >= since);
    const out: AdapterResult = { observations: [], vulnerabilities: [] };
    const stats = { advisories: list.length, recent: recent.length, exploited: 0, attempts: 0, unattributed: 0, denials: 0 };
    for (const a of recent) {
      const r = sonicwallToObservations(a);
      stats.unattributed += r.unattributed;
      stats.denials += r.denials;
      for (const o of r.observations) stats[o.kind === "exploited" ? "exploited" : "attempts"]++;
      out.observations.push(...r.observations);
    }
    return { ...out, stats };
  },
};
