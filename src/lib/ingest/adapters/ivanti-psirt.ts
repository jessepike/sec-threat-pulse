import type { AdapterResult, ObservationInput, SourceAdapter } from "@/lib/ladder/types";
import { httpGet } from "../http";
import { extractCves, isCveId, truncate } from "../util";

// Ivanti security advisories, read from the "Security Advisory" topic of Ivanti's blog. Public, no
// key, allowed by robots.txt. Ivanti posts once per monthly patch day and once per out-of-band
// update, and each post states whether Ivanti knows of attacks. The advisories themselves sit on
// forums.ivanti.com, which does not answer plain requests, so the post is the statement we keep.
// - "aware of limited exploitation", "aware of a very limited number of customers whose solution
//   has been exploited": the vendor confirms attacks, kind `exploited`, strength `confirmed`.
// - "aware of attempted exploitation" or "exploitation attempts": kind `attempts`, `confirmed`.
// - "no evidence of ... being exploited", "not aware of ...": nothing.
// Only Ivanti speaking ("Ivanti is aware of", "we are aware of") counts: "made aware by a
// researcher", "be aware that", proof-of-concept and exploit code notes and hedged wording (could,
// may, likely, if) add nothing.
// A statement credits the CVE it names when it names exactly one. Naming several, it credits
// none, since one sentence can confirm one CVE and only mention another. One that names none
// ("this vulnerability") credits the CVE in the link of the one security advisory in its part of
// the post, only when that CVE is the only one the part mentions anywhere (text or links) and no
// sentence there names a CVE or denies exploitation.
// Anything else is counted as unattributed, never guessed. Any sentence about attempts is rung 3
// at most. Wording about techniques, research or a similar flaw elsewhere never counts.

export const IVANTI_RSS_URL = "https://www.ivanti.com/blog/topics/security-advisory/rss";
/** Posts published within this many days are read. */
export const IVANTI_LOOKBACK_DAYS = 365;

export type IvantiStatus = "exploited" | "attempts";

const NEGATION = /\b(?:not|no|never|without|nor|isn't|aren't|cannot|unable|unaware|unexploited)\b/i;
/** Ivanti itself ("Ivanti is aware of", "we are aware of"), never "made aware" or "be aware". */
const SUBJECT = String.raw`\b(?:Ivanti|we)\s+(?:is|are|was|were|has been|have been|remains?)\s+aware of\s+`;
const QUALIFIERS = String.raw`(?:(?:a|the|very|limited|active|ongoing|targeted|malicious|small|number of)\s+)*`;
/** Any sentence that speaks of attempts is read as attempts at most, never as confirmed exploitation. */
const ATTEMPT_WORD = /\battempt/i;
const ATTEMPTS = new RegExp(SUBJECT + QUALIFIERS + String.raw`(?:attempted exploitation|exploitation attempts?|attempts to exploit)\b`, "i");
const EXPLOITED = [
  // "Ivanti is aware of limited exploitation in the wild", "we are aware of very limited exploitation of CVE-..."
  new RegExp(SUBJECT + QUALIFIERS + String.raw`exploitation\b(?!\s+(?:attempts?|techniques?|methods?|research|scenarios?|requirements?|chains?|paths?|steps?|code|details|tools?|scripts?|guidance|write-?ups?)\b)`, "i"),
  // "we are aware of a very limited number of customers whose solution has been exploited"
  new RegExp(SUBJECT + String.raw`(?:a\s+)?(?:(?:very|limited|small)\s+)*(?:number of\s+)?customers\b[^.]{0,80}?\b(?:has|have|had)\s+been\s+exploited\b`, "i"),
];
/** Wording about code or conditions, not attacks: never counted, even beside a match. */
const NOT_ATTACKS = /proof.of.concept|\bpoc\b|exploit code|\b(?:could|may|might|would|likely|if|similar)\b|another vendor/i;
const PARTIAL = /\b(?:some|one|two|several|certain|a subset) of (?:these|the|them)\b|\b(?:one|a single) (?:vulnerability|issue|flaw)\b/i;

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

/** HTML to plain sentences: blocks and list items end a sentence even without a full stop. */
function sentences(html: string): string[] {
  const text = html
    .replace(/<\/(?:p|li|ul|ol|div|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/[\u2018\u2019]/g, "'");
  return text
    .split(/\n|;\s*|(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export interface IvantiFinding {
  status: IvantiStatus;
  cves: string[];
  product?: string;
}

/**
 * One post body (HTML) to the statements of attacks it makes, part by part. Parts are split at
 * headings, so a patch day section never borrows an out-of-band section's statement. Pure.
 */
export function classifyIvantiPost(html: string): { findings: IvantiFinding[]; unattributed: number } {
  const findings: IvantiFinding[] = [];
  let unattributed = 0;
  for (const part of html.split(/<h[1-6][^>]*>/i)) {
    const all = sentences(part);
    const usable = all.filter((x) => !NEGATION.test(x) && !NOT_ATTACKS.test(x));
    // Attempts are read first, so "aware of exploitation attempts" never becomes confirmed exploitation.
    const attempts = usable.filter((x) => ATTEMPTS.test(x));
    const exploited = usable.filter((x) => !ATTEMPT_WORD.test(x) && EXPLOITED.some((re) => re.test(x)));
    if (!attempts.length && !exploited.length) continue;
    const advisories = new Map<string, string>();
    for (const m of part.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      if (/^https:\/\/forums\.ivanti\.com\/.*security-advisory/i.test(m[1])) advisories.set(m[1], m[2].replace(/<[^>]*>/g, " ").replace(/&nbsp;|\u00a0/g, " ").replace(/\s+/g, " ").trim());
    }
    const only = advisories.size === 1 ? [...advisories][0] : undefined;
    const product = only && only[1] && only[1].length <= 80 && !/advisory/i.test(only[1]) ? only[1] : undefined;
    for (const [status, used] of [["exploited", exploited], ["attempts", attempts]] as const) {
      if (!used.length) continue;
      // Statement by statement: one that names CVEs credits those. One that names none ("this
      // vulnerability") borrows the advisory's CVEs only when no statement in the section names a
      // CVE, negated or not, and none denies exploitation ("the other vulnerability has not been
      // exploited"); otherwise Ivanti may have meant only some of the advisory's CVEs, so the
      // statement is counted as unattributed instead.
      const sectionNames = extractCves(all).length > 0 || all.some((x) => NEGATION.test(x) && /exploit/i.test(x));
      const cves = new Set<string>();
      for (const x of used) {
        // A statement credits a CVE it names only when it names exactly one. With several ("one of
        // CVE-A or CVE-B", "CVE-A, and we are investigating CVE-B") the sentence does not say which
        // were exploited, so none is credited.
        const listed = extractCves(x).filter(isCveId);
        const named = listed.length === 1 ? listed : [];
        if (listed.length && !named.length) {
          unattributed++;
          continue;
        }
        // Every CVE id anywhere in the part, links included: the advisory's CVE is lent only when it
        // is the only one the part mentions at all.
        const linked = only ? extractCves(only[0]).filter(isCveId) : [];
        const lendable = linked.length === 1 && extractCves(part).filter(isCveId).length === 1;
        const borrowed = !named.length && !sectionNames && lendable && !PARTIAL.test(x) ? linked : [];
        if (!named.length && !borrowed.length) unattributed++;
        for (const c of [...named, ...borrowed]) cves.add(c);
      }
      if (cves.size) findings.push({ status, cves: [...cves], product });
    }
  }
  return { findings, unattributed };
}

export interface IvantiItem {
  title: string;
  url: string;
  publishedAt?: string;
  html: string;
}

/** RSS items with their decoded body. */
export function parseIvantiRss(xml: string): IvantiItem[] {
  const out: IvantiItem[] = [];
  for (const item of xml.split(/<item>/i).slice(1)) {
    const title = decode(/<title>([\s\S]*?)<\/title>/i.exec(item)?.[1] ?? "").trim();
    const url = decode(/<link>([\s\S]*?)<\/link>/i.exec(item)?.[1] ?? "").trim();
    const pub = /<pubDate>\s*([^<]+?)\s*<\/pubDate>/i.exec(item)?.[1];
    const body = /<description>([\s\S]*?)<\/description>/i.exec(item)?.[1] ?? "";
    if (!title || !/^https:\/\/www\.ivanti\.com\//.test(url)) continue;
    const t = Date.parse((pub ?? "").replace(/ Z$/, " GMT"));
    out.push({ title, url, publishedAt: Number.isNaN(t) ? undefined : new Date(t).toISOString(), html: decode(body.replace(/^<!\[CDATA\[|\]\]>$/g, "")) });
  }
  return out;
}

/** One post to observations. Pure: no network. */
export function ivantiPostToObservations(item: IvantiItem): { observations: ObservationInput[]; unattributed: number } {
  const { findings, unattributed } = classifyIvantiPost(item.html);
  const observations: ObservationInput[] = [];
  for (const f of findings) {
    const verb = f.status === "exploited" ? "Ivanti confirms exploitation" : "Ivanti reports attempted exploitation";
    for (const cve of f.cves) {
      observations.push({
        sourceId: "ivanti-psirt",
        dedupeKey: `ivanti-psirt:${cve}:${f.status}`,
        kind: f.status,
        strength: "confirmed",
        cveIds: [cve],
        vendor: "Ivanti",
        product: f.product,
        title: truncate(`${verb}: ${f.product ? `${f.product} (${item.title})` : item.title}`, 300),
        url: item.url,
        publishedAt: item.publishedAt,
        metadata: { post: item.title },
      });
    }
  }
  return { observations, unattributed };
}

export const ivantiPsirtAdapter: SourceAdapter = {
  id: "ivanti-psirt",
  name: "Ivanti security advisories",
  intervalMinutes: 180,
  async run(ctx): Promise<AdapterResult> {
    const res = await httpGet(ctx.fetch, IVANTI_RSS_URL, { sleep: ctx.sleep, retries: 1, headers: { Accept: "application/rss+xml, application/xml;q=0.9, */*;q=0.5" } });
    const items = parseIvantiRss(res.body);
    if (items.length === 0) throw new Error("Ivanti security advisory RSS has no items");
    const since = ctx.now.getTime() - IVANTI_LOOKBACK_DAYS * 86_400_000;
    // Oldest first, so a CVE that a later post mentions again keeps the date Ivanti first said it.
    const recent = items.filter((i) => i.publishedAt && Date.parse(i.publishedAt) >= since).sort((a, b) => a.publishedAt!.localeCompare(b.publishedAt!));
    const out: AdapterResult = { observations: [], vulnerabilities: [] };
    const stats = { posts: items.length, read: recent.length, exploited: 0, attempts: 0, unattributed: 0 };
    for (const i of recent) {
      const r = ivantiPostToObservations(i);
      stats.unattributed += r.unattributed;
      for (const o of r.observations) {
        if (out.observations.some((x) => x.dedupeKey === o.dedupeKey)) continue;
        stats[o.kind === "exploited" ? "exploited" : "attempts"]++;
        out.observations.push(o);
      }
    }
    return { ...out, stats };
  },
};
