import type { ApiBrief, ApiEventDetail, ApiEventSummary, ApiListFilters, ApiStackHit } from "@/lib/api/v1";
import { RUNGS, type Ladder, type RungState } from "@/lib/ladder/types";
import type { ActTier } from "@/lib/ladder/rules";
import { productName } from "@/lib/ladder/plain-title";
import { untrackedNote } from "@/lib/ladder/coverage";
import { normKey, productLabel, vendorName } from "@/lib/products";
import { asDisplayDate, clockView, collapseTimeline, countVerdicts, defaultQuestion, exploitCodeLabel, firstSentence, idsLabel, recMatchesProduct, starterQuestions } from "@/lib/data/db";
import { homeSelection, paginateListed, type Listable } from "@/lib/data/listing";
import { isoDayPT } from "@/lib/data/format";
import { RUNG_SHORT, topConfirmed } from "@/lib/data/sample";
import { topFive, weekLine } from "@/lib/data/top";
import type { VendorItem } from "@/lib/data/vendors";
import type { ClaimView, EventRow, EventView, RungView, SourceRef, VerdictFilter } from "@/lib/data/types";

// Pure conversions from the snapshot (the public API's shape) to what pages and the API serve.
// No network and no database, so they are unit tested.

function asLadder(raw: Record<string, string> | null | undefined): Ladder {
  const out = {} as Ladder;
  for (const r of RUNGS) {
    const v = raw?.[r];
    out[r] = v === "confirmed" || v === "reported" ? (v as RungState) : "none";
  }
  return out;
}

const asTier = (s: ApiEventSummary): ActTier | undefined => (s.verdict === "act_now" && (s.tier === "today" || s.tier === "now") ? s.tier : undefined);

/** The fields recMatchesProduct reads, from an API summary. */
const productFields = (s: ApiEventSummary) => ({ vendor: s.vendor, product: s.product, affectedProducts: s.affectedProducts ?? [] });

/** The ordering facts the list helpers sort and select by. The snapshot has no report counts, so early events count as reported twice. */
export function listableOf(s: ApiEventSummary): Listable & { s: ApiEventSummary } {
  const at = Date.parse(s.newestEvidenceAt);
  // Snapshots from Dec 3, 2026 on carry the attack-signal time; older ones fall back to the newest evidence.
  const signal = s.lastSignalAt ? Date.parse(s.lastSignalAt) : NaN;
  return {
    s,
    id: s.id,
    verdict: s.verdict,
    evidenceAt: Number.isFinite(at) ? at : Date.parse(s.updatedAt),
    // As live: with no dated attack report the newest evidence decides.
    ...(Number.isFinite(signal) ? { signalAt: signal } : {}),
    reports: 2,
    tier: asTier(s) ?? null,
    rankScore: s.rankScore,
  };
}

/** A list row, as the live lists build it, minus the NEW and CHANGED marks the snapshot cannot know. */
export function summaryToRow(s: ApiEventSummary): EventRow {
  const ladder = asLadder(s.ladder);
  const cat = s.category;
  return {
    vendor: productName(s.vendor, null) || undefined,
    products: (s.affectedProducts ?? []).map((p) => ({ label: productLabel(p), slug: p.slug, kind: p.kind, via: p.via, ref: p.ref })),
    category: cat ? { id: cat.id, label: cat.label, doThis: cat.doThis } : undefined,
    id: s.id,
    href: `/events/${s.id}`,
    title: s.title,
    idsLabel: idsLabel(s.cves ?? []),
    exposure: cat?.why || (s.summary ? firstSentence(s.summary) : "No summary written yet."),
    question: defaultQuestion(s.vendor, s.product),
    verdict: s.verdict,
    tier: asTier(s),
    ladder,
    topConfirmed: topConfirmed(ladder),
    ...(s.lastSignalAt ? { lastSignal: isoDayPT(new Date(s.lastSignalAt)) } : {}),
  };
}

/** An event page from the snapshot's event file. Written narratives are not in the snapshot, so those sections stay empty. */
export function detailToView(d: ApiEventDetail): EventView {
  const row = summaryToRow(d);
  const evidence = d.evidence ?? [];
  const ref = (x: (typeof evidence)[number]): SourceRef => ({ label: x.source?.name ? `${x.source.name}: ${x.title}` : x.title, url: x.url, at: x.publishedAt ?? undefined });
  const rungs: RungView[] = RUNGS.map((r, i) => {
    const own = evidence.filter((x) => x.rung === r);
    // An attempts rung set only by confirmed exploitation shows the exploitation reports, as the live page does.
    const entailed = r === "attempts" && !own.length && row.ladder.exploited !== "none" && row.ladder[r] !== "none";
    const mine = entailed ? evidence.filter((x) => x.rung === "exploited") : own;
    const untracked = row.ladder[r] === "none" ? (untrackedNote(null, r) ?? undefined) : undefined;
    const text = entailed
      ? `Attacks that worked are ${row.ladder.exploited} (step 4), so attempts count as ${row.ladder[r]} too.`
      : mine.length
        ? mine.slice(0, 2).map((x) => x.title).join(" ")
        : row.ladder[r] === "none"
          ? "No evidence yet."
          : "Evidence is recorded but is not in the snapshot.";
    const times = mine.map((x) => (x.publishedAt ? Date.parse(x.publishedAt) : NaN)).filter(Number.isFinite);
    const seen = new Set<string>();
    const sources = mine.map(ref).filter((s) => !seen.has(s.label) && !!seen.add(s.label)).slice(0, 4);
    return {
      rung: r,
      num: String(i + 1).padStart(2, "0"),
      step: RUNG_SHORT[r],
      state: row.ladder[r],
      evidence: untracked ?? text,
      sources,
      newestAt: times.length ? new Date(Math.max(...times)).toISOString() : undefined,
      sourceCount: d.ladderSources?.[r],
      untracked,
    };
  });
  const claims: ClaimView[] = evidence
    .filter((x) => x.rung === "claim")
    .slice(0, 8)
    .map((x) => ({ claim: `${x.title} (listed by a leak site)`, truth: "A criminal group made this claim. It has not been verified.", rating: "UNVERIFIED" }));
  const timeline = collapseTimeline(
    evidence.filter((x) => x.publishedAt).map((x) => ({ sourceId: x.source?.id ?? "", title: x.title, at: new Date(x.publishedAt!), hot: x.rung === "attempts" || x.rung === "exploited" || x.rung === "damage" })),
  );
  // At most 3 links per source, as the live page shows.
  const perSource = new Map<string, number>();
  const sources = new Map<string, SourceRef>();
  for (const x of evidence) {
    if (sources.has(x.url)) continue;
    const n = (perSource.get(x.source?.id ?? "") ?? 0) + 1;
    perSource.set(x.source?.id ?? "", n);
    if (n <= 3) sources.set(x.url, ref(x));
  }
  const top = topConfirmed(row.ladder);
  const clock = d.clock ? clockView(d.clock) : undefined;
  const exploitPoint = clock?.points.find((p) => p.key === "exploitCode");
  // Exploit code known only from an unverified claim has no date; say so in both places, as the live page does.
  const exploitObs = evidence.filter((x) => x.rung === "exploit_available");
  const claimedOnly = exploitObs.length > 0 && exploitObs.every((x) => x.strength === "claimed");
  if (exploitPoint && !exploitPoint.date && d.exploitMaturity && d.exploitMaturity !== "none") exploitPoint.pending = claimedOnly ? "CLAIMED" : "DATE UNKNOWN";
  return {
    ...row,
    cves: d.cves ?? [],
    cvss: d.cvss ?? undefined,
    summary: d.summary ?? "",
    verdictReason: d.verdictReason ?? undefined,
    rankWhy: d.rankWhy ?? undefined,
    exploitMaturity: d.exploitMaturity ?? "none",
    facts: [
      { label: "HIGHEST CONFIRMED RUNG", value: top ? RUNG_SHORT[top] : "NOTHING YET" },
      { label: "CISA KEV", value: d.kevListed ? "LISTED" : "NOT YET" },
      { label: "EXPLOIT CODE", value: exploitCodeLabel(d.exploitMaturity, claimedOnly) },
    ],
    rungs,
    clock,
    claims,
    timeline,
    roles: [],
    businessTerms: d.category?.why || undefined,
    doThis: d.category?.doThis,
    fix: d.fix ?? undefined,
    askYourTeam: starterQuestions(d.vendor, d.product),
    sources: [...sources.values()],
    updatedAt: d.updatedAt,
    trackingSince: asDisplayDate(new Date(d.firstSeenAt)),
  };
}

/** The home page's events from the snapshot, in display order. */
export function snapshotHome(events: ApiEventSummary[], now: number = Date.now()) {
  const shown = homeSelection(events.map(listableOf), now).map((x) => summaryToRow(x.s));
  const top = topFive(shown);
  const counts = countVerdicts(events);
  return { rows: shown, top, counts, weekLine: weekLine(shown, top, counts.act_now) };
}

/** One page of the /events index from the snapshot. */
export function snapshotEventsPage(events: ApiEventSummary[], filter: VerdictFilter, page: number, product?: string) {
  const matching = product ? events.filter((s) => recMatchesProduct(productFields(s), product)) : events;
  const p = paginateListed(matching.map(listableOf), filter, page);
  return { counts: countVerdicts(matching), rows: p.items.map((x) => summaryToRow(x.s)), total: p.total, page: p.page, pages: p.pages };
}

/** Vendor items for the vendor pages, as the live page reads them. */
export function snapshotVendorItems(events: ApiEventSummary[]): VendorItem[] {
  return events.map((s) => ({
    id: s.id,
    verdict: s.verdict,
    products: (s.affectedProducts ?? []).map((p) => {
      const vendor = p.vendor ? vendorName(p.vendor) : p.vendor;
      return { vendorKey: p.vendor ? normKey(vendor) : p.vendorKey, vendor, slug: p.slug, label: productLabel({ vendor, product: p.product }), kind: p.kind };
    }),
  }));
}

/** The API list from the snapshot, with the same filters. */
export function snapshotApiEvents(events: ApiEventSummary[], opts: ApiListFilters, pageSize: number) {
  let list = events.filter((s) => !opts.verdict || s.verdict === opts.verdict);
  if (opts.product) list = list.filter((s) => recMatchesProduct(productFields(s), opts.product!));
  if (opts.since) {
    const t = Date.parse(opts.since);
    list = list.filter((s) => Date.parse(s.updatedAt) >= t || Date.parse(s.newestEvidenceAt) >= t);
  }
  if (opts.cve) {
    const cve = opts.cve.toUpperCase();
    list = list.filter((s) => (s.cves ?? []).some((c) => c.toUpperCase() === cve));
  }
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const page = Math.min(Math.max(1, opts.page), pages);
  return { total: list.length, page, pages, events: list.slice((page - 1) * pageSize, page * pageSize) };
}

/** The week's short list from the snapshot: the same selection and ranking as the live brief. */
export function snapshotApiBrief(events: ApiEventSummary[], base: Pick<ApiBrief, "week" | "weekOf" | "rulesVersion">, now: number = Date.now()): ApiBrief {
  const shown = homeSelection(events.map(listableOf), now).map((x) => ({ s: x.s, verdict: x.s.verdict, tier: asTier(x.s) ?? null }));
  const top = topFive(shown);
  return {
    ...base,
    weekLine: weekLine(shown, top, events.filter((s) => s.verdict === "act_now").length),
    actNowRecent: shown.filter((x) => x.verdict === "act_now").length,
    top: top.map(({ rank, row }) => ({ rank, ...row.s, doThis: row.s.category?.doThis ?? "" })),
  };
}

/** A stack check from the snapshot. */
export function snapshotCheckStack(events: ApiEventSummary[], products: string[], maxMatches: number): { results: ApiStackHit[]; actNowTotal: number } {
  const recs = events.filter((s) => s.verdict === "act_now" || s.verdict === "watch");
  const results = products.map((q) => ({ q, hits: recs.filter((s) => recMatchesProduct(productFields(s), q)) }));
  const actNowIds = new Set(results.flatMap((x) => x.hits.filter((s) => s.verdict === "act_now").map((s) => s.id)));
  return {
    actNowTotal: actNowIds.size,
    results: results.map(({ q, hits }) => ({ query: q, matched: hits.length, actNow: hits.filter((s) => s.verdict === "act_now").length, events: hits.slice(0, maxMatches) })),
  };
}
