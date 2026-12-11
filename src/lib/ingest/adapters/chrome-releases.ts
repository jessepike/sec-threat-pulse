import type { AdapterResult, ObservationInput, SourceAdapter } from "@/lib/ladder/types";
import { httpGet } from "../http";
import { extractCves, isCveId, truncate } from "../util";

// Chrome Releases, Google's blog of Chrome updates. Public, no key, robots.txt allows the feeds.
// When Google knows a fixed flaw is attacked, the update post says so in one fixed sentence:
// "Google is aware that an exploit for CVE-2026-125350 exists in the wild." One Atom request a run
// reads the newest posts labeled "Desktop Update" (Stable, Extended Stable and Early Stable desktop
// posts, where these statements appear).
// - "Google is aware that an exploit for CVE-X exists in the wild": Google confirms attacks, kind
//   `exploited`, strength `confirmed`.
// - "Google is aware of reports that an exploit for CVE-X exists in the wild": Google repeats a
//   report it has not confirmed, strength `reported`.
// - Negations and hedged wording (could, may, if) add nothing.
// A statement credits a CVE only when it names exactly one, between "exploit for" and "in the wild". One that names several or none is
// counted as unattributed, never guessed. We store the post id, title and link and the CVE id.

export const CHROME_FEED_URL = "https://chromereleases.googleblog.com/feeds/posts/default/-/Desktop%20Update?redirect=false&max-results=50";
/** Posts published within this many days are read. */
export const CHROME_LOOKBACK_DAYS = 365;

const NEGATION = /\b(?:not|no|never|without|nor|isn't|aren't|hasn't|haven't|cannot|unable|unaware)\b/i;
const HEDGE = /\b(?:could|may|might|would|can|should|likely|potentially|possible|possibly|if|unless|once|when)\b|proof.of.concept|\bpoc\b/i;
/** Google's own sentence. "exists in the wild" is the claim; the CVE sits between. */
const STATEMENT = /\bGoogle is aware (of reports )?that (?:an )?exploits? for\b(.*?)\bexists? in the wild\b/i;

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

/** Post HTML to plain sentences. Google splits one sentence across several spans, so only block ends break a line. */
export function chromeSentences(html: string): string[] {
  let text = html.replace(/<\/(?:p|li|div|h\d|tr)>|<br\s*\/?>/gi, "\n");
  // Strip tags until none is left, so a nested "<<b>x>" cannot rebuild one. The text is only matched, never shown.
  for (let prev = ""; prev !== text; ) {
    prev = text;
    text = text.replace(/<[^>]*>/g, "");
  }
  text = text
    .replace(/&nbsp;| /g, " ")
    .replace(/[‘’]/g, "'");
  return text
    // Spans are joined with no space, so "in V8.Google is aware" must split too.
    .split(/\n|(?<=[.!?])\s+|(?<=[a-z0-9)\]][.!?])(?=[A-Z])/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export interface ChromeStatement {
  strength: "confirmed" | "reported";
  /** The one CVE the sentence names, or none when it names zero or several. */
  cve?: string;
  sentence: string;
}

/** Google's in-the-wild statements in one post. Pure. */
export function classifyChromePost(html: string): ChromeStatement[] {
  const out: ChromeStatement[] = [];
  for (const s of chromeSentences(html)) {
    const m = STATEMENT.exec(s);
    if (!m || NEGATION.test(s) || HEDGE.test(s)) continue;
    // Only the CVE between "exploit for" and "in the wild" is the one Google speaks of.
    const named = [...new Set(extractCves(m[2]).filter(isCveId))];
    out.push({ strength: m[1] ? "reported" : "confirmed", cve: named.length === 1 ? named[0] : undefined, sentence: s });
  }
  return out;
}

export interface ChromePost {
  id: string;
  title: string;
  url: string;
  publishedAt?: string;
  html: string;
}

/** Atom entries with their decoded HTML. */
export function parseChromeFeed(xml: string): ChromePost[] {
  const out: ChromePost[] = [];
  for (const entry of xml.split(/<entry>/i).slice(1)) {
    const id = /<id>[^<]*\bpost-(\d+)<\/id>/i.exec(entry)?.[1];
    const url = decode(/<link rel='alternate' type='text\/html' href='([^']+)'/i.exec(entry)?.[1] ?? "").trim();
    if (!id || !/^https:\/\/chromereleases\.googleblog\.com\//.test(url)) continue;
    const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(entry)?.[1] ?? "").trim() || "Chrome update";
    const t = Date.parse(/<published>([^<]+)<\/published>/i.exec(entry)?.[1] ?? "");
    const html = decode(/<content[^>]*>([\s\S]*?)<\/content>/i.exec(entry)?.[1] ?? "");
    out.push({ id, title, url, publishedAt: Number.isNaN(t) ? undefined : new Date(t).toISOString(), html });
  }
  return out;
}

/**
 * Posts to observations, one per CVE and strength, from the earliest post. Strength is part of the
 * dedupe key, so a confirmation that follows an earlier "aware of reports" is stored, not dropped. Pure.
 */
export function chromeToObservations(posts: ChromePost[]): { observations: ObservationInput[]; statements: number; unattributed: number } {
  const best = new Map<string, { post: ChromePost; st: ChromeStatement }>();
  let statements = 0;
  let unattributed = 0;
  for (const post of posts) {
    for (const st of classifyChromePost(post.html)) {
      statements++;
      if (!st.cve) {
        unattributed++;
        continue;
      }
      const key = `${st.cve}:${st.strength}`;
      const cur = best.get(key);
      if (!cur || (post.publishedAt ?? "9") < (cur.post.publishedAt ?? "9")) best.set(key, { post, st });
    }
  }
  const observations = [...best.values()].map(({ post, st }): ObservationInput => ({
    sourceId: "chrome-releases",
    dedupeKey: `chrome-releases:${st.cve}:exploited${st.strength === "reported" ? ":reported" : ""}`,
    kind: "exploited",
    strength: st.strength,
    cveIds: [st.cve!],
    vendor: "Google",
    product: "Chrome",
    title: truncate(`${st.strength === "confirmed" ? "Google confirms an exploit in the wild" : "Google reports an exploit in the wild"}: Chrome (${post.title})`, 300),
    url: post.url,
    publishedAt: post.publishedAt,
    metadata: { post: post.id },
  }));
  return { observations, statements, unattributed };
}

export const chromeReleasesAdapter: SourceAdapter = {
  id: "chrome-releases",
  name: "Chrome Releases",
  intervalMinutes: 180,
  async run(ctx): Promise<AdapterResult> {
    const res = await httpGet(ctx.fetch, CHROME_FEED_URL, { sleep: ctx.sleep, retries: 1, headers: { Accept: "application/atom+xml, application/xml;q=0.9, */*;q=0.5" } });
    const posts = parseChromeFeed(res.body);
    if (posts.length === 0) throw new Error("Chrome Releases feed has no posts");
    const since = ctx.now.getTime() - CHROME_LOOKBACK_DAYS * 86_400_000;
    const recent = posts.filter((p) => !p.publishedAt || Date.parse(p.publishedAt) >= since);
    const r = chromeToObservations(recent);
    return {
      observations: r.observations,
      vulnerabilities: [],
      stats: { posts: posts.length, recent: recent.length, statements: r.statements, exploited: r.observations.filter((o) => o.strength === "confirmed").length, reported: r.observations.filter((o) => o.strength === "reported").length, unattributed: r.unattributed },
    };
  },
};
