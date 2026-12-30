import type { Metadata } from "next";
import { Hero, MainShell, Mission, MoreLinks, Steps } from "@/components/home";
import { SiteHeader } from "@/components/SiteHeader";
import { HomeStrip, isDelayed } from "@/components/StatusStrip";
import { SinceLastVisit } from "@/components/SinceLastVisit";
import { KevWeeks } from "@/components/KevWeeks";
import { getHomeData, type HomeData } from "@/lib/data";
import type { PageState } from "@/lib/visit/since";
import { HOME_KEYWORDS, homeJsonLd, jsonLdScript } from "@/lib/agent/jsonld";
import { SITE_NAME } from "@/lib/site";

export const revalidate = 1800;

export const metadata: Metadata = {
  title: { absolute: `${SITE_NAME}: security flaws under attack this week` },
  keywords: HOME_KEYWORDS,
  alternates: { canonical: "/" },
};

/** The rows this page shows, for the browser's "since your last visit" line. */
function visitState({ status, recordsAt, top, changed }: HomeData): PageState {
  return {
    current: status.mode === "live" && !status.snapshotAt && !isDelayed(status),
    recordsAt: recordsAt ?? null,
    checkedAt: status.lastRunAt,
    records: [...top.map((t) => t.row), ...changed].map((r) => ({
      id: r.id,
      href: r.href,
      title: r.title,
      action: r.category?.doThis ?? "",
      verdict: r.verdict,
      tier: r.tier ?? null,
      exploited: r.ladder.exploited,
    })),
  };
}

/**
 * The home page answers one question: what do I do first. The top list, the counts, what changed
 * this week and one live chart. Every other event is on /events; report figures are on /trends.
 */
export default async function HomePage() {
  const data = await getHomeData();
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(homeJsonLd()) }} />
      <SiteHeader active="week" strip={<HomeStrip status={data.status} />} />
      <MainShell>
        <Mission />
        <SinceLastVisit page={visitState(data)} />
        <Hero data={data} />
        <Steps steps={data.actions} />
        <KevWeeks weeks={data.kevWeeks} />
        <MoreLinks total={data.counts.total} />
      </MainShell>
    </>
  );
}
