import type { AdapterResult, ObservationInput, SourceAdapter } from "@/lib/ladder/types";
import { httpGet } from "../http";
import { extractCves, isCveId, truncate } from "../util";

// Apple security releases. Public, no key. The index page (support.apple.com/en-us/100100) lists
// every release with its date and a link to its security content page. Each page since about
// September 2026 has a CSAF 2.1 file, one `vulnerabilities` entry per CVE, and Apple writes its
// in-the-wild statement into that CVE's Impact note:
// "Apple is aware of a report that this issue may have been exploited in an extremely
// sophisticated attack against specific targeted individuals ..."
// - Apple's own wording is a report and is hedged ("may have been"), so every statement is stored
//   as kind `exploited`, strength `reported`: one report, the Chrome "aware of reports" rule.
// - A statement credits the CVE of the entry it sits in, only when the note names no other CVE.
//   A statement outside a CVE entry, or one naming another CVE, is counted as unattributed.
// - Negations, conditionals and proof-of-concept wording add nothing.
// We store the release id, its name, the CVE id and the link to Apple's page.

export const APPLE_INDEX_URL = "https://support.apple.com/en-us/100100";
export const APPLE_CSAF_URL = (id: string) => `https://support.apple.com/content/dam/edam/applecare/images/en_US/otherassets/security/${id}.json`;
export const APPLE_PAGE_URL = (id: string) => `https://support.apple.com/en-us/${id}`;
/** Releases dated within this many days are read. Apple sometimes adds a statement to an older page. */
export const APPLE_LOOKBACK_DAYS = 90;
/** At most this many CSAF files per run: never-read releases first, then the longest unchecked. */
export const APPLE_MAX_DOCS = 10;
/** No new CSAF file is started after this many ms, so a slow Apple hands control back to the cron. */
export const APPLE_RUN_BUDGET_MS = 45_000;
/** Pause between CSAF files, to be gentle with Apple's site. */
export const APPLE_DELAY_MS = 1_000;

const NEGATION = /\b(?:not|no|never|without|nor|isn't|aren't|hasn't|haven't|cannot|unable|unaware)\b/i;
// "may have been" is Apple's fixed wording and is already read as a report; other hedges add nothing.
const HEDGE = /\b(?:could|would|should|if|unless|once|when|potentially|possibly)\b|proof.of.concept|\bpoc\b/i;
const STATEMENT =
  /\bApple is aware (?:of (?:a |multiple |several )?reports? )?that (?:this|these|the) (?:issues?|vulnerabilit(?:y|ies)) (?:may have been|might have been|has been|have been|was|were|is being|are being) (?:actively |reportedly )?exploited\b/i;

export interface AppleRelease {
  id: string;
  name: string;
  /** Release date from the index, ISO. */
  releasedAt: string;
}

interface CsafBranch {
  category?: string;
  name?: string;
  branches?: CsafBranch[];
}

export interface AppleCsaf {
  document?: {
    title?: string;
    tracking?: { id?: string; version?: string; initial_release_date?: string; current_release_date?: string; revision_history?: unknown[] };
    notes?: { text?: string }[];
  };
  product_tree?: { branches?: CsafBranch[] };
  vulnerabilities?: { cve?: string; notes?: { title?: string; text?: string }[] }[];
}

function decode(s: string): string {
  // Strip tags until none is left, so a nested "<<b>x>" cannot rebuild one, then drop stray brackets.
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(/<[^>]*>/g, "");
  }
  return s
    .replace(/[<>]/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Rows of the security releases table that link to a security content page. */
export function parseAppleIndex(html: string): AppleRelease[] {
  const out: AppleRelease[] = [];
  const seen = new Set<string>();
  for (const [row] of html.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
    const a = /<a\b[^>]*href="(?:https:\/\/support\.apple\.com)?\/en-us\/(\d{5,7})"[^>]*>([\s\S]*?)<\/a>/i.exec(row);
    if (!a || seen.has(a[1])) continue;
    const cells = [...row.matchAll(/<td\b[\s\S]*?<\/td>/gi)].map((m) => decode(m[0]));
    const date = cells.map((c) => (/^\d{1,2} [A-Z][a-z]{2} \d{4}$/.test(c) ? Date.parse(`${c} UTC`) : NaN)).find((t) => !Number.isNaN(t));
    if (date === undefined) continue;
    seen.add(a[1]);
    out.push({ id: a[1], name: decode(a[2]) || "Apple release", releasedAt: new Date(date).toISOString() });
  }
  return out;
}

/** True when the sentence is Apple's own in-the-wild statement. Pure. */
export function isAppleStatement(sentence: string): boolean {
  return STATEMENT.test(sentence) && !NEGATION.test(sentence) && !HEDGE.test(sentence.replace(/\bmay have been\b/gi, ""));
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

function firstProduct(branches: CsafBranch[] | undefined): string | undefined {
  for (const b of branches ?? []) {
    if (b.category === "product_name" && b.name) return b.name;
    const inner = firstProduct(b.branches);
    if (inner) return inner;
  }
  return undefined;
}

export interface AppleStatement {
  cve?: string;
  sentence: string;
}

/** Apple's statements in one CSAF file, with the CVE each credits (none when unattributed). Pure. */
export function appleStatements(doc: AppleCsaf): AppleStatement[] {
  const out: AppleStatement[] = [];
  for (const n of doc.document?.notes ?? []) {
    for (const s of sentences(n.text ?? "")) if (isAppleStatement(s)) out.push({ sentence: s });
  }
  for (const v of doc.vulnerabilities ?? []) {
    const cve = v.cve && isCveId(v.cve) ? v.cve : undefined;
    for (const n of v.notes ?? []) {
      const text = n.text ?? "";
      const others = extractCves(text).filter((c) => c !== cve);
      for (const s of sentences(text)) {
        if (isAppleStatement(s)) out.push({ cve: cve && others.length === 0 ? cve : undefined, sentence: s });
      }
    }
  }
  return out;
}

/**
 * When Apple said it. A file with one revision is dated by its release; a revised file by its
 * latest revision, because the statement may have been added then (late, never early).
 */
export function appleStatedAt(doc: AppleCsaf): string | undefined {
  const t = doc.document?.tracking;
  const revisions = Math.max(Number(t?.version ?? 1) || 1, t?.revision_history?.length ?? 1);
  const raw = revisions > 1 ? (t?.current_release_date ?? t?.initial_release_date) : (t?.initial_release_date ?? t?.current_release_date);
  const ms = Date.parse(raw ?? "");
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

/** One CSAF file to observations, one per credited CVE. Pure. */
export function parseAppleCsaf(doc: AppleCsaf, release: AppleRelease): { observations: ObservationInput[]; statements: number; unattributed: number } {
  const statements = appleStatements(doc);
  const publishedAt = appleStatedAt(doc);
  const name = (doc.document?.title ?? "").replace(/^About the security content of /i, "").trim() || release.name;
  const product = firstProduct(doc.product_tree?.branches);
  const byCve = new Map<string, AppleStatement>();
  let unattributed = 0;
  for (const st of statements) {
    if (!st.cve) unattributed++;
    else if (!byCve.has(st.cve)) byCve.set(st.cve, st);
  }
  const observations = [...byCve.values()].map(
    (st): ObservationInput => ({
      sourceId: "apple-security",
      dedupeKey: `apple-security:${st.cve}:exploited:reported`,
      kind: "exploited",
      strength: "reported",
      cveIds: [st.cve!],
      vendor: "Apple",
      ...(product ? { product } : {}),
      title: truncate(`Apple reports possible exploitation: ${name}`, 300),
      url: APPLE_PAGE_URL(release.id),
      publishedAt,
      metadata: { release: release.id, sentence: truncate(st.sentence, 400) },
    }),
  );
  return { observations, statements: statements.length, unattributed };
}

function readCursor(c: string | undefined): Record<string, string> {
  try {
    const o = c ? JSON.parse(c) : {};
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export const appleSecurityAdapter: SourceAdapter = {
  id: "apple-security",
  name: "Apple security releases",
  intervalMinutes: 180,
  async run(ctx): Promise<AdapterResult> {
    // Cursor: release id to the time its CSAF file was last read.
    const checked = readCursor(ctx.cursor);
    const started = Date.now();
    const res = await httpGet(ctx.fetch, APPLE_INDEX_URL, { sleep: ctx.sleep, retries: 1, headers: { Accept: "text/html" } });
    const releases = parseAppleIndex(res.body);
    if (releases.length === 0) throw new Error("Apple security releases page has no releases");
    const since = ctx.now.getTime() - APPLE_LOOKBACK_DAYS * 86_400_000;
    const recent = releases.filter((r) => Date.parse(r.releasedAt) >= since);
    // Never-read releases first, oldest first: the same statement often appears again in later
    // releases, and the row is stored once, so the earliest page must be read first. Then the
    // release checked longest ago, so a statement Apple adds to an older page is found too.
    const order = [...recent].sort((a, b) => (checked[a.id] ?? "").localeCompare(checked[b.id] ?? "") || a.releasedAt.localeCompare(b.releasedAt));
    const batch = order.slice(0, APPLE_MAX_DOCS);
    const next: Record<string, string> = {};
    for (const r of recent) if (checked[r.id]) next[r.id] = checked[r.id];
    const best = new Map<string, ObservationInput>();
    const stats = { releases: releases.length, recent: recent.length, documents: 0, missing: 0, failed: 0, waiting: recent.length - batch.length, statements: 0, unattributed: 0 };
    let lastError: unknown;
    for (const [i, r] of batch.entries()) {
      if (Date.now() - started > APPLE_RUN_BUDGET_MS) {
        stats.waiting++;
        continue;
      }
      if (i > 0) await (ctx.sleep ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))))(APPLE_DELAY_MS);
      stats.documents++;
      // One bad file must not stop the others: a failed one keeps its old check time and comes back soon.
      try {
        const d = await httpGet(ctx.fetch, APPLE_CSAF_URL(r.id), { sleep: ctx.sleep, timeoutMs: 30_000, retries: 1, allowStatus: [404], headers: { Accept: "application/json" } });
        next[r.id] = ctx.now.toISOString();
        if (d.status === 404) {
          // Older pages and pages without CVE entries have no CSAF file. Checked, so it waits its turn.
          stats.missing++;
          continue;
        }
        const p = parseAppleCsaf(JSON.parse(d.body) as AppleCsaf, r);
        stats.statements += p.statements;
        stats.unattributed += p.unattributed;
        for (const o of p.observations) {
          const cur = best.get(o.dedupeKey);
          if (!cur || (o.publishedAt ?? "9") < (cur.publishedAt ?? "9")) best.set(o.dedupeKey, o);
        }
      } catch (e) {
        if (checked[r.id]) next[r.id] = checked[r.id];
        else delete next[r.id];
        stats.failed++;
        lastError = e;
      }
    }
    // A statement is stored once (insert-or-skip), so it must come from the earliest page. While
    // an older release in the window is still unread (failed or not reached), hold back statements
    // from newer releases and read those releases again next run.
    const pending = recent.filter((r) => !next[r.id]).map((r) => r.releasedAt).sort()[0];
    const releasedAt = new Map(recent.map((r) => [r.id, r.releasedAt]));
    let held = 0;
    for (const [key, o] of best) {
      const id = String(o.metadata?.release ?? "");
      if (pending === undefined || (releasedAt.get(id) ?? "") <= pending) continue;
      best.delete(key);
      held++;
      if (checked[id]) next[id] = checked[id];
      else delete next[id];
    }
    if (stats.documents > 0 && stats.failed === stats.documents) {
      throw new Error(`Apple security: every CSAF fetch failed (${stats.failed}): ${lastError instanceof Error ? lastError.message : String(lastError)}`);
    }
    return { observations: [...best.values()], vulnerabilities: [], cursor: JSON.stringify(next), stats: { ...stats, held } };
  },
};
