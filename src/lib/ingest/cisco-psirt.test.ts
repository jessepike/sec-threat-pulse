import { describe, expect, it, vi } from "vitest";
import type { AdapterContext } from "@/lib/ladder/types";
import { fakeFetch, fixture, noSleep } from "./testing";
import {
  CISCO_MAX_DOCS,
  CISCO_RUN_BUDGET_MS,
  ciscoPsirtAdapter,
  ciscoStatedAt,
  classifyCiscoNote,
  parseCiscoCsaf,
  parseCiscoRss,
  type CiscoCsaf,
} from "./adapters/cisco-psirt";

// Fixtures recorded Dec 4, 2026 from sec.cloudapps.cisco.com, trimmed to the fields the adapter
// reads: the RSS feed (4 items) and five CSAF files.
const now = new Date("2026-12-04T18:00:00Z");
const ctx = (f: typeof fetch, extra: Partial<AdapterContext> = {}): AdapterContext => ({ fetch: f, now, sleep: noSleep, ...extra });
const doc = (id: string) => JSON.parse(fixture(`cisco-psirt/${id}.json`)) as CiscoCsaf;
const routes = () =>
  fakeFetch([
    ["psirtrss20", fixture("cisco-psirt/rss.xml")],
    ...["cisco-sa-esa-afw-zqYJkjxp", "cisco-sa-sdwan-rpa-EHchtZk", "cisco-sa-vcs-static-cred-hr7EWZ8t", "cisco-sa-clamav-multi-e93M3vdA"].map(
      (id) => [`/csaf/${id}.json`, fixture(`cisco-psirt/${id}.json`)] as [string, string],
    ),
  ]);

describe("cisco-psirt", () => {
  it("reads the RSS items with their last revision", () => {
    const items = parseCiscoRss(fixture("cisco-psirt/rss.xml"));
    expect(items).toHaveLength(4);
    expect(items[0]).toEqual({ id: "cisco-sa-clamav-multi-e93M3vdA", revisedAt: "2026-12-04T17:26:50.000Z" });
  });

  it("keeps only advisories where Cisco says it saw attacks", async () => {
    const ff = routes();
    const r = await ciscoPsirtAdapter.run(ctx(ff.fetch));
    expect(ff.calls).toHaveLength(5);
    expect(ff.calls[0].headers["User-Agent"]).toMatch(/^SecurityThreatPulse\//);
    // Active exploitation (Oct 2026) and limited exploitation (SD-WAN). The KEV-only note and the
    // "not aware" ClamAV note add nothing.
    expect(r.observations.map((o) => o.cveIds[0]).sort()).toEqual(["CVE-2026-20127", "CVE-2026-76519"].sort());
    const afw = r.observations.find((o) => o.url.endsWith("cisco-sa-esa-afw-zqYJkjxp"))!;
    expect(afw).toMatchObject({
      sourceId: "cisco-psirt",
      kind: "exploited",
      strength: "confirmed",
      vendor: "Cisco",
      url: "https://sec.cloudapps.cisco.com/security/center/content/CiscoSecurityAdvisory/cisco-sa-esa-afw-zqYJkjxp",
      publishedAt: "2026-10-14T16:00:00.000Z",
    });
    expect(afw.dedupeKey).toBe(`cisco-psirt:${afw.cveIds[0]}:exploited`);
    expect(afw.title).toMatch(/^Cisco confirms exploitation: Cisco Secure Email Gateway/);
    expect(r.vulnerabilities).toEqual([]);
    expect(Object.keys(JSON.parse(r.cursor!))).toHaveLength(4);
  });

  it("skips advisories whose revision it has already read", async () => {
    const first = await ciscoPsirtAdapter.run(ctx(routes().fetch));
    const ff = routes();
    const r = await ciscoPsirtAdapter.run(ctx(ff.fetch, { cursor: first.cursor }));
    expect(ff.calls).toHaveLength(1);
    expect(r.observations).toEqual([]);
  });

  it("keeps a failed file out of the cursor and fails only when every file fails", async () => {
    const ff = fakeFetch([
      ["psirtrss20", fixture("cisco-psirt/rss.xml")],
      ["esa-afw", "not json"],
      ["/csaf/", (u) => fixture(`cisco-psirt/${u.split("/").pop()}`)],
    ]);
    const r = await ciscoPsirtAdapter.run(ctx(ff.fetch));
    expect(JSON.parse(r.cursor!)).not.toHaveProperty("cisco-sa-esa-afw-zqYJkjxp");
    expect(r.stats).toMatchObject({ failed: 1 });
    const bad = fakeFetch([["psirtrss20", fixture("cisco-psirt/rss.xml")], ["/csaf/", "not json"]]);
    await expect(ciscoPsirtAdapter.run(ctx(bad.fetch))).rejects.toThrow(/every CSAF fetch failed/);
    await expect(ciscoPsirtAdapter.run(ctx(fakeFetch([["psirtrss20", "<html>blocked</html>"]]).fetch))).rejects.toThrow();
  });

  it("caps the files read per run", async () => {
    const many = Array.from({ length: CISCO_MAX_DOCS + 3 }, (_, i) => `<item><link>https://x/CiscoSecurityAdvisory/cisco-sa-t${i}-abc</link><pubDate>2026-12-01 10:00:00.0</pubDate></item>`).join("");
    const ff = fakeFetch([["psirtrss20", `<rss><channel>${many}</channel></rss>`], ["/csaf/", JSON.stringify({ document: {} })]]);
    const r = await ciscoPsirtAdapter.run(ctx(ff.fetch));
    expect(ff.calls).toHaveLength(1 + CISCO_MAX_DOCS);
    expect(r.stats).toMatchObject({ waiting: 3 });
  });

  it("starts no new file once the run's time budget is spent", async () => {
    let t = 0;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => t);
    try {
      const ff = fakeFetch([
        ["psirtrss20", fixture("cisco-psirt/rss.xml")],
        ["/csaf/", (u) => {
          t += CISCO_RUN_BUDGET_MS; // each file takes the whole budget
          return fixture(`cisco-psirt/${u.split("/").pop()}`);
        }],
      ]);
      const r = await ciscoPsirtAdapter.run(ctx(ff.fetch));
      expect(ff.calls).toHaveLength(3);
      expect(r.stats).toMatchObject({ documents: 2, waiting: 2 });
      expect(Object.keys(JSON.parse(r.cursor!))).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("reads attempted exploitation as the attempts rung", () => {
    const obs = parseCiscoCsaf(doc("cisco-sa-asaftd-webvpn-z5xP8EUB"), "cisco-sa-asaftd-webvpn-z5xP8EUB");
    expect(obs).toHaveLength(1);
    expect(obs[0]).toMatchObject({ kind: "attempts", strength: "confirmed", cveIds: ["CVE-2025-20333"] });
    expect(obs[0].title).toMatch(/^Cisco reports attempted exploitation:/);
  });

  it("classifies the note text conservatively", () => {
    expect(classifyCiscoNote("The Cisco PSIRT is not aware of any public announcements or malicious use of the vulnerabilities that are described in this advisory.").status).toBe("none");
    expect(classifyCiscoNote("The Cisco PSIRT is aware that proof-of-concept exploit code is available for the vulnerability described in this advisory.  The Cisco PSIRT is not aware of any malicious use of the vulnerability.").status).toBe("none");
    expect(classifyCiscoNote("In November 2026, this vulnerability was added to the Known Exploited Vulnerability (KEV) database of the U.S. Cybersecurity and Infrastructure Security Agency (CISA).").status).toBe("none");
    expect(classifyCiscoNote("Except as otherwise noted previously, the Cisco PSIRT is not aware of any public announcements or malicious use of the vulnerabilities.").status).toBe("none");
    expect(classifyCiscoNote("In September 2026, the Cisco PSIRT became aware of active exploitation of this vulnerability.").status).toBe("exploited");
    expect(classifyCiscoNote("The Cisco PSIRT is aware of limited exploitation of this vulnerability.").status).toBe("exploited");
    expect(classifyCiscoNote("The Cisco PSIRT is aware of attempted exploitation of this vulnerability.").status).toBe("attempts");
    expect(classifyCiscoNote("The Cisco PSIRT is aware of attempted exploitation of CVE-2025-20333 and CVE-2025-20362.")).toEqual({ status: "attempts", cves: ["CVE-2025-20333", "CVE-2025-20362"], partial: false });
    // Attempts are never read as confirmed exploitation.
    expect(classifyCiscoNote("The Cisco PSIRT is aware of exploitation attempts targeting CVE-2025-20111.").status).toBe("attempts");
    expect(classifyCiscoNote("Cisco PSIRT is aware of malicious use attempts of this vulnerability.").status).toBe("attempts");
    // Negations and sentences that are not Cisco's awareness add nothing.
    expect(classifyCiscoNote("No exploitation attempts have been observed.").status).toBe("none");
    expect(classifyCiscoNote("Cisco has no evidence of attempted exploitation.").status).toBe("none");
    expect(classifyCiscoNote("The Cisco PSIRT has not observed attempted exploitation of this vulnerability.").status).toBe("none");
    expect(classifyCiscoNote("The Cisco PSIRT is aware of active exploitation of CVE-2026-1 and not aware of exploitation of CVE-2026-2.").status).toBe("none");
    expect(classifyCiscoNote("In July 2025, the Cisco PSIRT became aware of attempted exploitation of some of these vulnerabilities in the wild.").partial).toBe(true);
  });

  it("credits no CVE when Cisco says only some of an advisory's CVEs were hit without naming them", () => {
    const multi = (text: string): CiscoCsaf => ({
      document: { title: "Cisco ISE", notes: [{ title: "Exploitation and Public Announcements", text }], tracking: { initial_release_date: "2026-07-01T00:00:00Z", revision_history: [{ date: "2026-07-01T00:00:00Z" }] } },
      vulnerabilities: [{ cve: "CVE-2026-10001" }, { cve: "CVE-2026-10002" }, { cve: "CVE-2026-10003" }],
    });
    expect(parseCiscoCsaf(multi("The Cisco PSIRT became aware of attempted exploitation of some of these vulnerabilities."), "x")).toEqual([]);
    expect(parseCiscoCsaf(multi("The Cisco PSIRT is aware of exploitation attempts of one of these vulnerabilities."), "x")).toEqual([]);
    expect(parseCiscoCsaf(multi("The Cisco PSIRT is aware of active exploitation of CVE-2026-10002."), "x").map((o) => [o.cveIds[0], o.kind])).toEqual([["CVE-2026-10002", "exploited"]]);
    expect(parseCiscoCsaf(multi("The Cisco PSIRT is aware of active exploitation of these vulnerabilities."), "x")).toHaveLength(3);
  });

  it("asks again for a file that answered 404", async () => {
    const ff = fakeFetch([["psirtrss20", fixture("cisco-psirt/rss.xml")], ["esa-afw", { status: 404 }], ["/csaf/", (u) => fixture(`cisco-psirt/${u.split("/").pop()}`)]]);
    const r = await ciscoPsirtAdapter.run(ctx(ff.fetch));
    expect(r.stats).toMatchObject({ gone: 1, failed: 0 });
    expect(JSON.parse(r.cursor!)).not.toHaveProperty("cisco-sa-esa-afw-zqYJkjxp");
  });

  it("dates the statement no earlier than Cisco made it", () => {
    expect(ciscoStatedAt(doc("cisco-sa-esa-afw-zqYJkjxp"))).toBe("2026-10-14T16:00:00.000Z");
    // Several revisions, none about exploitation: the newest one.
    expect(ciscoStatedAt(doc("cisco-sa-sdwan-rpa-EHchtZk"))).toBe("2026-10-28T21:54:35.000Z");
    expect(
      ciscoStatedAt({ document: { tracking: { revision_history: [{ date: "2026-01-01T00:00:00Z", summary: "Initial public release." }, { date: "2026-02-01T00:00:00Z", summary: "Updated exploitation status." }, { date: "2026-03-01T00:00:00Z", summary: "Fixed releases." }] } } }),
    ).toBe("2026-02-01T00:00:00.000Z");
    // Summaries that deny exploitation, or mention proof-of-concept code or KEV, are not the statement.
    const revs = (summaries: string[]) => ({ document: { tracking: { revision_history: summaries.map((summary, i) => ({ date: `2026-0${i + 1}-01T00:00:00Z`, summary })) } } });
    expect(ciscoStatedAt(revs(["Initial public release.", "Cisco does not have direct evidence of active exploitation.", "Fixed releases."]))).toBe("2026-03-01T00:00:00.000Z");
    expect(ciscoStatedAt(revs(["Initial public release.", "Updated the Exploitation and Public Announcements section.", "Updated the Exploitation and Public Announcements section.", "Fixed releases."]))).toBe("2026-03-01T00:00:00.000Z");
    expect(ciscoStatedAt(revs(["Initial public release.", "Added proof-of-concept exploit information.", "Fixed releases."]))).toBe("2026-03-01T00:00:00.000Z");
  });
});
