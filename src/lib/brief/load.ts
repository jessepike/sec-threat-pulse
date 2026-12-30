import { cachedBrief } from "@/lib/api/cached";
import type { BriefResult } from "@/lib/api/brief";
import { getMode } from "@/lib/data";
import { BRIEF_STATIC, LIVE_BRIEF_STATIC, SAMPLE_BRIEF, SAMPLE_WEEK_OF } from "@/lib/data/editorial";
import { RUNG_SHORT, SAMPLE_EVENTS } from "@/lib/data/sample";
import { RUNGS } from "@/lib/ladder/types";
import type { BriefSource } from "./custom";

const steps = (ladder: Record<string, string>) =>
  RUNGS.map((r) => ({ label: RUNG_SHORT[r], state: ladder[r] === "confirmed" || ladder[r] === "reported" ? (ladder[r] as "confirmed" | "reported") : ("none" as const) }));

/** The shared brief reader's answer (the one behind the API, MCP and RSS) as the page's source. */
export function fromReader(b: BriefResult): BriefSource {
  return {
    mode: b.publication?.reason === "database_unavailable" ? "archive" : "live",
    weekOf: b.weekOf,
    asOf: b.asOf,
    archivedAt: b.publication?.snapshotAt ?? null,
    summary: b.weekLine,
    priorities: b.top.map((x) => ({
      id: x.id,
      title: x.title,
      status: x.tier === "today" ? "Act now, marked today" : "Act now",
      why: x.category.why,
      doThis: x.doThis,
      steps: steps(x.ladder),
      links: [{ label: "evidence and original reports", url: x.url }],
    })),
    position: LIVE_BRIEF_STATIC.position,
    notConcern: BRIEF_STATIC.notConcern,
    questions: BRIEF_STATIC.questions,
    sourcesLine: LIVE_BRIEF_STATIC.sourcesLine,
  };
}

function sampleSource(): BriefSource {
  return {
    mode: "sample",
    weekOf: SAMPLE_WEEK_OF,
    asOf: null,
    archivedAt: null,
    summary: SAMPLE_BRIEF.bottomLine,
    priorities: SAMPLE_EVENTS.filter((x) => x.verdict === "act_now")
      .slice(0, 5)
      .map((x) => ({
        id: x.id,
        title: x.title,
        status: "Act now (sample)",
        why: x.exposure,
        doThis: x.category?.doThis ?? "",
        steps: steps(x.ladder),
        links: x.sources.flatMap((s) => (s.url ? [{ label: s.label, url: s.url }] : [])).slice(0, 2),
      })),
    position: BRIEF_STATIC.position,
    notConcern: BRIEF_STATIC.notConcern,
    questions: BRIEF_STATIC.questions,
    sourcesLine: BRIEF_STATIC.sourcesLine,
  };
}

/** Null when there is a database, it did not answer, and no archive copy could be verified. */
export async function loadBriefSource(): Promise<BriefSource | null> {
  if (getMode() === "sample") return sampleSource();
  const b = await cachedBrief();
  return b ? fromReader(b) : null;
}
