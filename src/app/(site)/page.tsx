import type { Metadata } from "next";
import { Hero, MainShell, Mission, MoreLinks, Steps } from "@/components/home";
import { SinceLastVisit } from "@/components/SinceLastVisit";
import { visitRecords } from "@/lib/visit/records";
import { SiteHeader } from "@/components/SiteHeader";
import { HomeStrip } from "@/components/StatusStrip";
import { KevWeeks } from "@/components/KevWeeks";
import { getHomeData } from "@/lib/data";
import { HOME_KEYWORDS, homeJsonLd, jsonLdScript } from "@/lib/agent/jsonld";
import { SITE_NAME } from "@/lib/site";

export const revalidate = 1800;

export const metadata: Metadata = {
  title: { absolute: `${SITE_NAME}: security flaws under attack this week` },
  keywords: HOME_KEYWORDS,
  alternates: { canonical: "/" },
};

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
        <SinceLastVisit records={visitRecords(data)} />
        <Hero data={data} />
        <Steps steps={data.actions} />
        <KevWeeks weeks={data.kevWeeks} />
        <MoreLinks total={data.counts.total} />
      </MainShell>
    </>
  );
}
