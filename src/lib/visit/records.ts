import type { HomeData } from "@/lib/data/types";
import type { ShownRecord } from "./since";

/** The rows the home page lists. The page and /api/visit-clock both build them here. */
export function visitRecords({ top, changed }: Pick<HomeData, "top" | "changed">): ShownRecord[] {
  return [...top.map((t) => t.row), ...changed].map((r) => ({
    id: r.id,
    href: r.href,
    title: r.title,
    action: r.category?.doThis ?? "",
    verdict: r.verdict,
    tier: r.tier ?? null,
    exploited: r.ladder.exploited,
  }));
}
