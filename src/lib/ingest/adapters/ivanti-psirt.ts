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
// A statement credits the CVEs it names. One that names none credits the CVEs in the link of the
// one security advisory in its part of the post. A part with several advisories, or a statement
// about "some of" them, credits none, because Ivanti did not say which.

export const IVANTI_RSS_URL = "https://www.ivanti.com/blog/topics/security-advisory/rss";
/** Posts published within this many days are read. */
export const IVANTI_LOOKBACK_DAYS = 365;

export type IvantiStatus = "exploited" | "attempts";

const NEGATION = /\b(?:not|no|never|without|nor|isn't|aren't|cannot|unable)\b/i;
const ATTEMPTS = /\battempt(?:s|ed)?\b/i;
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

/** HTML to plain sentences: blocks and list items end a sentence even without a full stop. */
function sentences(html: string): string[] {
  const text = html
    .replace(/<\/(?:p|li|ul|ol|div|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/[\u2018\u2019]/g, "'");
  return text
    .split(/\n|(?<=[.!?])\s+/)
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
    const hits = sentences(part).filter((s) => /\baware\b/i.test(s) && /\bexploit/i.test(s) && !NEGATION.test(s));
    if (!hits.length) continue;
    const exploited = hits.filter((s) => !ATTEMPTS.test(s));
    const used = exploited.length ? exploited : hits;
    const status: IvantiStatus = exploited.length ? "exploited" : "attempts";
    const advisories = new Map<string, string>();
    for (const m of part.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      if (/^https:\/\/forums\.ivanti\.com\/.*security-advisory/i.test(m[1])) advisories.set(m[1], m[2].replace(/<[^>]*>/g, " ").replace(/&nbsp;|\u00a0/g, " ").replace(/\s+/g, " ").trim());
    }
    const named = extractCves(used);
    let cves: string[] = named;
    let product: string | undefined;
    if (advisories.size === 1) {
      const [[href, text]] = [...advisories];
      if (text && text.length <= 80 && !/advisory/i.test(text)) product = text;
      if (!named.length && !used.some((s) => PARTIAL.test(s))) cves = extractCves(href);
    }
    cves = cves.filter(isCveId);
    if (!cves.length) {
      unattributed++;
      continue;
    }
    findings.push({ status, cves, product });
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
