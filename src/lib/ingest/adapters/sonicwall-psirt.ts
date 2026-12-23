import type { AdapterResult, ObservationInput, ObservationStrength, SourceAdapter } from "@/lib/ladder/types";
import { httpGet } from "../http";
import { extractCves, isCveId, truncate } from "../util";

// SonicWall PSIRT advisories. Public, no key. The advisory site (psirt.global.sonicwall.com) is a
// web app that loads every advisory from one JSON list on psirtapi.global.sonicwall.com: id, title,
// dates, the CVE list and the summary. The summary is where SonicWall says when it knows of attacks.
// One request a run. Only SonicWall's own statement shapes count, each about a named object:
// - "SonicWall PSIRT has investigated (multiple cases | a case) indicating the active exploitation of
//   <object>": kind `exploited`, `confirmed`. "... a report indicating potential exploitation of" is
//   `reported`: a report, or a hedge (possible, potential, suspected), makes it a report.
// - "SonicWall (PSIRT) has been notified of / made aware of / is aware of (possible) (active)
//   exploitation of <object>": someone told SonicWall, so `reported`.
// - "... made aware of (suspected) exploitation attempts targeting <object>": kind `attempts`.
// - "<This vulnerability | CVE-X> is (potentially) being exploited in the wild": `confirmed`, or
//   `reported` when hedged.
// The object is "this vulnerability" (or "the referenced vulnerability", "this issue"), one CVE id,
// or "the vulnerabilities described in this advisory". Anything else ("one or more of", "end-of-life
// devices", "these vulnerabilities") matches nothing. A sentence with a negation, a conditional or
// an open question (whether, unknown, investigating, found, unrelated, false) is never a statement;
// when it speaks of exploitation it is a denial, and stops every statement of its kind in the
// advisory.
// Which CVE a statement credits: the CVE it names; every CVE of the advisory for "the
// vulnerabilities described in this advisory"; for "this vulnerability", the CVE of the numbered
// section it sits in ("4) CVE-X - ..."; a section ends after its CWE lines) when the advisory has
// sections, else the advisory's CVE when it has exactly one. Anything else is counted as
// unattributed, never guessed.
// We store the advisory id, title, product, CVE ids and the link to SonicWall's page, never the
// summary text or the indicators of compromise some advisories carry.

export const SONICWALL_LIST_URL = "https://psirtapi.global.sonicwall.com/api/v1/vulnsummary/?srch=";
export const SONICWALL_PAGE_URL = "https://psirt.global.sonicwall.com/vuln-detail/";
/** Advisories updated within this many days are read. */
export const SONICWALL_LOOKBACK_DAYS = 365;

export type SonicwallStatus = "exploited" | "attempts";

/** Negations, open questions and findings that turn a sentence away from an attack seen. */
const NEGATION = /\b(?:not|no|never|none|zero|without|nor|isn't|aren't|hasn't|haven't|wasn't|weren't|cannot|unable|unaware|unconfirmed|unverified|unknown|unclear|whether|investigating|determined|found|unrelated|false|refuted|disproved|improbable|unlikely)\b/i;
/** Conditions, capability, code or history, never an attack seen on this flaw. */
const NOT_ATTACKS = /proof.of.concept|\bpoc\b|exploit code|\b(?:could|may|might|would|can|should|likely|if|unless|when|once|risk|exploitable|requires?|allows?|enables?|research|researchers?|demonstrat\w*|similar|related|earlier|previous(?:ly)?|past|end.of.life|EOL|claims?|claimed|third.party)\b|another vendor/i;
const EXPLOIT_WORD = /\bexploit(?:ed|ation)\b/i;
/** What a statement is about. Anchored right after the verb phrase, so "one or more of" never matches. */
const OBJECT = String.raw`(this vulnerability|this issue|the (?:referenced |reported )?vulnerability|CVE-\d{4}-\d{4,}|the vulnerabilities (?:described|addressed|referenced|listed) in this advisory)`;
const LEAD = String.raw`^(?:(?:IMPORTANT|NOTE|UPDATE)\s*:\s*)?`;
const WHO = String.raw`SonicWall(?:\s+PSIRT)?\s+(?:has|have|is)\s+(?:also\s+)?`;
const HEDGE_WORDS = String.raw`(?:(?:possible|potential|suspected|limited|active)\s+)*`;
/** "SonicWall PSIRT has investigated multiple cases indicating the active exploitation of X". */
const INVESTIGATED = new RegExp(`${LEAD}${WHO}(?:investigated|observed|confirmed|identified)\\s+(?:(?:multiple|several|numerous|a|one|two|three|\\d+)\\s+)?(cases?|instances?|incidents?|reports?)\\s+indicating\\s+(?:the\\s+)?${HEDGE_WORDS}exploitation\\s+of\\s+${OBJECT}(?=[\\s.,;]|$)`, "i");
/** "SonicWall PSIRT has been notified of possible active exploitation of X (by threat actors)". */
const NOTIFIED = new RegExp(`${LEAD}${WHO}(?:been\\s+)?(?:notified|made aware|aware)\\s+of\\s+${HEDGE_WORDS}exploitation\\s+of\\s+${OBJECT}(?=[\\s.,;]|$)`, "i");
/** "SonicWall has been made aware of suspected exploitation attempts targeting X". */
const ATTEMPTS = new RegExp(`${LEAD}${WHO}(?:been\\s+)?(?:notified|made aware|aware|observed)\\s+(?:of\\s+)?${HEDGE_WORDS}exploitation\\s+attempts\\s+(?:targeting|against|on)\\s+${OBJECT}(?=[\\s.,;]|$)`, "i");
/** "This vulnerability is potentially being exploited in the wild". */
const PASSIVE = new RegExp(`${LEAD}${OBJECT}\\s+(?:is|has been)\\s+(?:(?:potentially|possibly|actively)\\s+)?(?:being\\s+)?exploited\\s+in\\s+the\\s+wild\\.?$`, "i");
const HEDGE = /\b(?:possible|possibly|potential|potentially|suspected)\b/i;
/** A numbered section heading: "4) CVE-2026-19868 - SSLVPN Authentication ...". */
const SECTION = /^\d+\)\s*(CVE-\d{4}-\d{4,})\b/i;
const SECTION_TAIL = /^(?:CWE-\d+|CVSS\b)/i;

/** Summary HTML to plain sentences: paragraphs and line breaks end a sentence even without a full stop. */
export function sonicwallSentences(html: string): string[] {
  const text = html
    // A line break inside a sentence ("no evidence that<br>this vulnerability") does not end it.
    .replace(/<br\s*\/?>(?=\s*[a-z])/g, " ")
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
  return [...new Set(extractCves(typeof a.cve === "string" ? a.cve : "").map((c) => c.toUpperCase()).filter(isCveId))];
}

/** The statements of attacks in one advisory, with the CVEs each credits. Pure. */
export function classifySonicwall(a: SonicwallAdvisory): { statements: SonicwallStatement[]; denials: number; unattributed: number } {
  const own = advisoryCves(a);
  const found: SonicwallStatement[] = [];
  const denied = new Set<SonicwallStatus>();
  let section: string | undefined;
  let sectioned = false;
  let tail = false;
  for (const s of sonicwallSentences(typeof a.summary === "string" ? a.summary : "")) {
    const head = SECTION.exec(s);
    if (head) {
      section = head[1].toUpperCase();
      sectioned = true;
      tail = false;
      continue;
    }
    // A section ends at the first line after its CVSS and CWE lines.
    if (SECTION_TAIL.test(s)) tail = true;
    else if (tail) {
      section = undefined;
      tail = false;
    }
    if (!EXPLOIT_WORD.test(s)) continue;
    const status: SonicwallStatus = /\battempt/i.test(s) ? "attempts" : "exploited";
    if (NEGATION.test(s)) {
      denied.add(status);
      continue;
    }
    if (NOT_ATTACKS.test(s)) continue;
    const inv = INVESTIGATED.exec(s);
    const told = inv ? null : (NOTIFIED.exec(s) ?? ATTEMPTS.exec(s));
    const m = inv ?? told ?? PASSIVE.exec(s);
    if (!m) continue;
    const object = (inv ? inv[2] : m[1]).toUpperCase();
    // A report, or anything SonicWall was told, is a report; its own investigation of cases, or a
    // plain "is being exploited in the wild", confirms.
    const reported = HEDGE.test(s) || (inv ? /^reports?$/i.test(inv[1]) : !!told);
    const named = [...new Set(extractCves(s).map((c) => c.toUpperCase()).filter(isCveId))];
    let cves: string[] = [];
    if (named.length > 1) cves = [];
    else if (isCveId(object)) cves = named.length === 1 && named[0] === object ? [object] : [];
    else if (named.length === 1) cves = [];
    else if (object.startsWith("THE VULNERABILITIES")) cves = own;
    else if (sectioned) cves = section && own.includes(section) ? [section] : [];
    else if (own.length === 1) cves = own;
    found.push({ status, strength: reported ? "reported" : "confirmed", cves, sentence: s });
  }
  const statements: SonicwallStatement[] = [];
  let unattributed = 0;
  for (const st of found) {
    if (denied.has(st.status) || !st.cves.length) unattributed++;
    else statements.push(st);
  }
  return { statements, denials: denied.size, unattributed };
}

const isoDate = (d: unknown) => {
  const t = typeof d === "string" ? Date.parse(d) : NaN;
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
  const id = typeof a.advisory_id === "string" ? a.advisory_id.trim().toUpperCase() : "";
  const { statements, denials, unattributed } = classifySonicwall(a);
  if (!/^SNWLID-\d{4}-\d{4}$/.test(id)) return { observations: [], unattributed: unattributed + statements.length, denials };
  const products = [...new Set((Array.isArray(a.vulnerable_products) ? a.vulnerable_products : []).map((p) => (p && typeof p.name === "string" ? p.name.trim() : "")).filter(Boolean))];
  const product = products.length === 1 ? products[0] : undefined;
  const title = (typeof a.title === "string" && a.title.trim()) || id;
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
    const stats = { advisories: list.length, recent: recent.length, exploited: 0, attempts: 0, unattributed: 0, denials: 0, malformed: 0 };
    for (const a of recent) {
      // One malformed advisory must not stop the others.
      let r: ReturnType<typeof sonicwallToObservations>;
      try {
        r = sonicwallToObservations(a);
      } catch {
        stats.malformed++;
        continue;
      }
      stats.unattributed += r.unattributed;
      stats.denials += r.denials;
      for (const o of r.observations) stats[o.kind === "exploited" ? "exploited" : "attempts"]++;
      out.observations.push(...r.observations);
    }
    return { ...out, stats };
  },
};
