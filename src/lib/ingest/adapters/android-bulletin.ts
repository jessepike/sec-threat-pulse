import type { AdapterResult, ObservationInput, SourceAdapter } from "@/lib/ladder/types";
import { httpGet } from "../http";
import { isCveId, truncate } from "../util";

// Android Security Bulletins (Google). Public, no key, robots.txt allows the pages. Each monthly
// bulletin lists the fixed flaws. When Google sees attacks, the bulletin carries a note box:
//   "Note: There are indications that the following may be under limited, targeted exploitation."
//   followed by a list with one CVE id per item, or, since 2026, the CVE inline:
//   "Note: There are indications that CVE-2026-21385 may be under limited, targeted exploitation."
// - Google hedges it ("indications", "may be"), so every statement is stored as kind `exploited`,
//   strength `reported`: one report, the Apple and Chrome "aware of reports" rule.
// - Only a note box (`<aside>`) counts. The list form credits each list item that is exactly one
//   CVE id. The inline form credits the CVE ids only when the subject is nothing but CVE ids
//   ("CVE-A", "CVE-A and CVE-B"). Anything else is counted as unattributed, never guessed.
// - Negations add nothing. The sentence outside a note box is counted as unattributed, so a change
//   in Google's layout shows in the run stats instead of crediting free text.
// - Dated by the page's "Updated" date when it has one, else its "Published" date: the note may
//   have been added in an update, so the date can run late, never early.
// - Google sometimes serves a machine translation of a page. Every request asks for English
//   (`?hl=en`, Accept-Language), and a page that still comes back in another language counts as
//   failed, so its statements wait for the next run instead of being missed.
// We store the bulletin month, the CVE id and the link to Google's page.

export const ANDROID_OVERVIEW_URL = "https://source.android.com/docs/security/bulletin/asb-overview";
const ANDROID_ORIGIN = "https://source.android.com";
/** The newest bulletins read each run. A note is almost always in the first version of a bulletin. */
export const ANDROID_BULLETINS_PER_RUN = 3;
/** No new bulletin page is started after this many ms, so a slow Google hands control back to the cron. */
export const ANDROID_RUN_BUDGET_MS = 45_000;
/** Pause between bulletin pages, to be gentle with Google's site. */
export const ANDROID_DELAY_MS = 1_000;

const NEGATION = /\b(?:not|no|never|without|nor|isn't|aren't|cannot|unable|unaware)\b/i;
const STATEMENT = /\bThere (?:are|is) (?:some )?indications? that (.+?) (?:may be|might be|is|are) under (?:limited,? )?(?:and )?(?:targeted )?exploitation\b/i;
const CVE_LIST = /^CVE-\d{4}-\d{4,}(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)CVE-\d{4}-\d{4,})*$/i;
const ENGLISH = { Accept: "text/html", "Accept-Language": "en" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface AndroidBulletinRef {
  /** Bulletin month as `YYYY-MM-01`. */
  id: string;
  url: string;
}

function text(html: string): string {
  // Strip tags until none is left, so a nested "<<b>x>" cannot rebuild one, then drop stray brackets.
  for (let prev = ""; prev !== html; ) {
    prev = html;
    html = html.replace(/<[^>]*>/g, " ");
  }
  return html
    .replace(/[<>]/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Monthly bulletins linked from the overview, newest first. Pure. */
export function parseAndroidOverview(html: string): AndroidBulletinRef[] {
  const byId = new Map<string, AndroidBulletinRef>();
  for (const m of html.matchAll(/href="(?:https:\/\/source\.android\.com)?(\/docs\/security\/bulletin\/(?:\d{4}\/)?(\d{4}-\d{2}-01))(?:\.html)?"/g)) {
    if (!byId.has(m[2])) byId.set(m[2], { id: m[2], url: ANDROID_ORIGIN + m[1] });
  }
  return [...byId.values()].sort((a, b) => b.id.localeCompare(a.id));
}

function parseDate(s: string | undefined): string | undefined {
  const m = s?.trim().match(/^([A-Z][a-z]+) (\d{1,2}), (\d{4})$/);
  const month = m ? MONTHS.indexOf(m[1]) : -1;
  if (!m || month < 0) return undefined;
  return new Date(Date.UTC(Number(m[3]), month, Number(m[2]))).toISOString();
}

/** The page's own language from `<html lang>`, when it says. Pure. */
export function pageLanguage(html: string): string | undefined {
  return /<html\b[^>]*\blang="([^"]+)"/i.exec(html)?.[1];
}

const english = (url: string) => `${url}?hl=en`;

/** The page without comments, scripts and styles, so text a reader never sees cannot credit. Pure. */
function visible(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, " ");
}

/** When Google said it: the "Updated" date when there is one, else "Published". Pure. */
export function androidStatedAt(html: string): string | undefined {
  const body = text(visible(html));
  const published = parseDate(/Published\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/.exec(body)?.[1].replace(/\s+/g, " "));
  if (!published) return undefined;
  // "Updated" is read wherever it sits on the header line, whatever the separator, and the later date wins.
  const updated = parseDate(/Published\s+[A-Z][a-z]+\s+\d{1,2},\s+\d{4}[^.]{0,20}?Updated\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/.exec(body)?.[1].replace(/\s+/g, " "));
  // A header that mentions an update we cannot read gives no date, so the note is never dated early.
  if (!updated && /Published\s+[A-Z][a-z]+\s+\d{1,2},\s+\d{4}[^.]{0,40}?\bupdated\b/i.test(body)) return undefined;
  return updated && updated > published ? updated : published;
}

export interface AndroidStatement {
  cve?: string;
  sentence: string;
}

/** True when the sentence is Google's own exploitation note. Pure. */
export function isAndroidStatement(sentence: string): boolean {
  return STATEMENT.test(sentence) && !NEGATION.test(sentence);
}

/** Google's statements on one bulletin page, with the CVE each credits (none when unattributed). Pure. */
export function androidStatements(html: string): AndroidStatement[] {
  const out: AndroidStatement[] = [];
  html = visible(html);
  const asides = [...html.matchAll(/<aside\b[^>]*>([\s\S]*?)<\/aside>/gi)];
  for (const [, inner] of asides) {
    const sentence = text(inner.replace(/<ul\b[\s\S]*?<\/ul>/gi, " "));
    if (!isAndroidStatement(sentence)) {
      // The wording with a negation somewhere in the box: counted, never credited.
      if (STATEMENT.test(sentence)) out.push({ sentence: truncate(sentence, 400) });
      continue;
    }
    const subject = STATEMENT.exec(sentence)![1].trim();
    const short = truncate(sentence, 400);
    if (/^the following$/i.test(subject)) {
      const lists = [...inner.matchAll(/<ul\b[\s\S]*?<\/ul>/gi)];
      // Exactly one list, or nothing: a second list in the box may be about something else.
      const items = lists.length === 1 ? [...lists[0][0].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => text(m[1])) : [];
      if (items.length === 0) out.push({ sentence: short });
      for (const item of items) out.push({ cve: isCveId(item) ? item.toUpperCase() : undefined, sentence: short });
    } else if (CVE_LIST.test(subject)) {
      for (const cve of subject.match(/CVE-\d{4}-\d{4,}/gi)!) out.push({ cve: cve.toUpperCase(), sentence: short });
    } else {
      out.push({ sentence: short });
    }
  }
  // The same wording outside a note box is not read; count it so a layout change shows in the stats.
  const outside = text(html.replace(/<aside\b[\s\S]*?<\/aside>/gi, " "));
  for (const m of outside.matchAll(/There (?:are|is) (?:some )?indications? that .{1,300}? under (?:limited,? )?(?:and )?(?:targeted )?exploitation/gi)) {
    out.push({ sentence: truncate(m[0], 400) });
  }
  return out;
}

function monthName(id: string): string {
  const [y, m] = id.split("-");
  return `${MONTHS[Number(m) - 1] ?? m} ${y}`;
}

/** One bulletin page to observations, one per credited CVE. Pure. */
export function parseAndroidBulletin(html: string, ref: AndroidBulletinRef): { observations: ObservationInput[]; statements: number; unattributed: number; undated: boolean } {
  const statements = androidStatements(html);
  const publishedAt = androidStatedAt(html);
  const unattributed = statements.filter((s) => !s.cve).length;
  // An undated page credits nothing: a statement must carry a time.
  if (!publishedAt) return { observations: [], statements: statements.length, unattributed, undated: true };
  const byCve = new Map<string, AndroidStatement>();
  for (const st of statements) if (st.cve && !byCve.has(st.cve)) byCve.set(st.cve, st);
  const observations = [...byCve.values()].map(
    (st): ObservationInput => ({
      sourceId: "android-bulletin",
      dedupeKey: `android-bulletin:${st.cve}:exploited:reported`,
      kind: "exploited",
      strength: "reported",
      cveIds: [st.cve!],
      vendor: "Google",
      product: "Android",
      title: `Google reports possible exploitation: Android Security Bulletin, ${monthName(ref.id)}`,
      url: ref.url,
      publishedAt,
      metadata: { bulletin: ref.id, sentence: st.sentence },
    }),
  );
  return { observations, statements: statements.length, unattributed, undated: false };
}

export const androidBulletinAdapter: SourceAdapter = {
  id: "android-bulletin",
  name: "Android Security Bulletins",
  intervalMinutes: 360,
  async run(ctx): Promise<AdapterResult> {
    const started = Date.now();
    const res = await httpGet(ctx.fetch, english(ANDROID_OVERVIEW_URL), { sleep: ctx.sleep, retries: 1, headers: ENGLISH });
    const today = ctx.now.toISOString().slice(0, 10);
    const bulletins = parseAndroidOverview(res.body).filter((b) => b.id <= today);
    if (bulletins.length === 0) throw new Error("Android bulletin overview links no monthly bulletins");
    // Oldest first, so a CVE noted in two bulletins is stored from the earlier one.
    const batch = bulletins.slice(0, ANDROID_BULLETINS_PER_RUN).reverse();
    const best = new Map<string, ObservationInput>();
    const stats = { bulletins: bulletins.length, read: 0, failed: 0, waiting: 0, undated: 0, statements: 0, unattributed: 0, held: 0 };
    let oldestFailed: string | undefined;
    let lastError: unknown;
    for (const [i, b] of batch.entries()) {
      if (Date.now() - started > ANDROID_RUN_BUDGET_MS) {
        // Out of time: this page waits for the next run, and like a failed page it holds newer statements.
        stats.waiting++;
        oldestFailed ??= b.id;
        continue;
      }
      if (i > 0) await (ctx.sleep ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))))(ANDROID_DELAY_MS);
      // One bad page must not stop the others.
      try {
        const page = await httpGet(ctx.fetch, english(b.url), { sleep: ctx.sleep, timeoutMs: 30_000, retries: 1, headers: ENGLISH });
        const lang = pageLanguage(page.body);
        if (lang && !/^en(?:-[A-Za-z]+)?$/i.test(lang)) throw new Error(`Android bulletin ${b.id} came back in ${lang}`);
        const p = parseAndroidBulletin(page.body, b);
        stats.read++;
        stats.statements += p.statements;
        stats.unattributed += p.unattributed;
        if (p.undated) {
          // An undated page credits nothing, and like a failed page it holds newer statements.
          stats.undated++;
          oldestFailed ??= b.id;
        }
        for (const o of p.observations) {
          if (oldestFailed !== undefined) {
            // An older bulletin is unread, so this CVE might belong to it: wait for the next run.
            stats.held++;
            continue;
          }
          const cur = best.get(o.dedupeKey);
          if (!cur || (o.publishedAt ?? "9") < (cur.publishedAt ?? "9")) best.set(o.dedupeKey, o);
        }
      } catch (e) {
        stats.failed++;
        oldestFailed ??= b.id;
        lastError = e;
      }
    }
    if (stats.failed > 0 && stats.failed + stats.waiting === batch.length) {
      throw new Error(`Android bulletins: every page failed (${stats.failed}): ${lastError instanceof Error ? lastError.message : String(lastError)}`);
    }
    return { observations: [...best.values()], vulnerabilities: [], stats };
  },
};
