import { describe, expect, it } from "vitest";
import type { AdapterContext } from "@/lib/ladder/types";
import { fakeFetch, fixture, noSleep } from "./testing";
import {
  FORTINET_LOOKBACK_DAYS,
  classifyFortinetSummary,
  fortinetPsirtAdapter,
  fortinetStatedAt,
  fortinetToObservations,
  parseFortinetRss,
  type FortinetItem,
} from "./adapters/fortinet-psirt";

// Fixtures recorded Dec 11, 2026: Fortinet's IR advisory RSS (50 advisories, unedited apart from
// the indicator IPs, replaced with "[removed]") and the CSAF file of FG-IR-26-290, the one advisory
// in it that says Fortinet saw attacks ("This vulnerability was found being exploited in the wild").
const now = new Date("2026-12-11T05:00:00Z");
const ctx = (f: typeof fetch, extra: Partial<AdapterContext> = {}): AdapterContext => ({ fetch: f, now, sleep: noSleep, ...extra });
const routes = () => fakeFetch([["rss/ir.xml", fixture("fortinet-psirt/ir.xml")], ["fg-ir-26-290.json", fixture("fortinet-psirt/fg-ir-26-290.json")]]);
const p = (s: string) => `<p>${s}</p>`;
const item = (html: string, extra: Partial<FortinetItem> = {}): FortinetItem => ({ id: "FG-IR-26-1", title: "Test advisory", url: "https://fortiguard.fortinet.com/psirt/FG-IR-26-1", publishedAt: "2026-12-01T00:00:00.000Z", revisedAt: "2026-12-01T00:00:00.000Z", html, ...extra });
const csaf = (cves: string[], products = ["FortiOS"]) => ({
  document: { tracking: { initial_release_date: "2026-12-01T00:00:00", current_release_date: "2026-12-01T00:00:00", revision_history: [{ date: "2026-12-01T00:00:00", summary: "Initial Publication" }] } },
  product_tree: { branches: [{ category: "vendor", name: "Fortinet PSIRT", branches: products.map((name) => ({ category: "product", name })) }] },
  vulnerabilities: cves.map((cve) => ({ cve })),
});

describe("fortinet-psirt", () => {
  it("reads the RSS advisories with ids, dates and CSAF links", () => {
    const items = parseFortinetRss(fixture("fortinet-psirt/ir.xml"));
    expect(items).toHaveLength(50);
    const a = items.find((i) => i.id === "FG-IR-26-290")!;
    expect(a).toMatchObject({
      title: "Authentication bypass in administrative interface",
      url: "https://fortiguard.fortinet.com/psirt/FG-IR-26-290",
      csafUrl: "https://filestore.fortinet.com/fortiguard/psirt/csaf_authentication-bypass-in-administrative-interface_fg-ir-26-290.json",
      publishedAt: "2026-12-09T00:00:00.000Z",
      revisedAt: "2026-12-09T00:00:00.000Z",
    });
  });

  it("reads only the advisory that says it was exploited, and credits its CVE", async () => {
    const ff = routes();
    const r = await fortinetPsirtAdapter.run(ctx(ff.fetch));
    // One RSS fetch, then one CSAF file: only the flagged advisory's.
    expect(ff.calls.map((c) => c.url)).toEqual([
      "https://www.fortiguard.com/rss/ir.xml",
      "https://filestore.fortinet.com/fortiguard/psirt/csaf_authentication-bypass-in-administrative-interface_fg-ir-26-290.json",
    ]);
    for (const c of ff.calls) expect(c.headers["User-Agent"]).toMatch(/^SecurityThreatPulse\//);
    expect(r.observations).toEqual([
      {
        sourceId: "fortinet-psirt",
        dedupeKey: "fortinet-psirt:CVE-2026-147577:exploited",
        kind: "exploited",
        strength: "confirmed",
        cveIds: ["CVE-2026-147577"],
        vendor: "Fortinet",
        product: "FortiManager",
        title: "Fortinet confirms exploitation: FortiManager (Authentication bypass in administrative interface)",
        url: "https://fortiguard.fortinet.com/psirt/FG-IR-26-290",
        publishedAt: "2026-12-09T00:00:00.000Z",
        metadata: { advisory: "FG-IR-26-290", revisedAt: "2026-12-09T00:00:00.000Z", advisoryCves: 1 },
      },
    ]);
    // Never stores the indicators of compromise.
    expect(JSON.stringify(r.observations)).not.toMatch(/a_auth_keys|removed/);
    expect(r.vulnerabilities).toEqual([]);
    expect(r.stats).toMatchObject({ advisories: 50, flagged: 1, documents: 1, exploited: 1, attempts: 0, unattributed: 0, failed: 0 });
    expect(JSON.parse(r.cursor!)).toEqual({ "FG-IR-26-290": "2026-12-09T00:00:00.000Z" });
  });

  it("does not fetch an unchanged advisory again, and re-reads it once revised", async () => {
    const ff = routes();
    const r = await fortinetPsirtAdapter.run(ctx(ff.fetch, { cursor: JSON.stringify({ "FG-IR-26-290": "2026-12-09T00:00:00.000Z" }) }));
    expect(ff.calls).toHaveLength(1);
    expect(r.observations).toEqual([]);
    expect(JSON.parse(r.cursor!)).toEqual({ "FG-IR-26-290": "2026-12-09T00:00:00.000Z" });
    const ff2 = routes();
    await fortinetPsirtAdapter.run(ctx(ff2.fetch, { cursor: JSON.stringify({ "FG-IR-26-290": "2026-12-01T00:00:00.000Z" }) }));
    expect(ff2.calls).toHaveLength(2);
  });

  it("is idempotent: a second run yields the same dedupe keys", async () => {
    const run = async () => (await fortinetPsirtAdapter.run(ctx(routes().fetch))).observations.map((o) => o.dedupeKey);
    expect(await run()).toEqual(await run());
  });

  it("skips advisories older than the lookback", async () => {
    const later = new Date(Date.parse("2026-12-09T00:00:00Z") + (FORTINET_LOOKBACK_DAYS + 1) * 86_400_000);
    const r = await fortinetPsirtAdapter.run(ctx(routes().fetch, { now: later }));
    expect(r.observations).toEqual([]);
  });

  it("keeps a failed CSAF file out of the cursor and fails the run when every file failed", async () => {
    const ff = fakeFetch([["rss/ir.xml", fixture("fortinet-psirt/ir.xml")], ["fg-ir-26-290.json", { status: 500, body: "boom" }]]);
    await expect(fortinetPsirtAdapter.run(ctx(ff.fetch))).rejects.toThrow(/every CSAF fetch failed/);
  });

  it("fails the run when the feed has no advisories", async () => {
    await expect(fortinetPsirtAdapter.run(ctx(fakeFetch([["rss", "<rss><channel></channel></rss>"]]).fetch))).rejects.toThrow(/no items/);
  });

  it("reads Fortinet's own phrasings as confirmed exploitation", () => {
    for (const s of [
      "Fortinet has observed this to be exploited in the wild.",
      "Fortinet is aware of an instance where this vulnerability was exploited in the wild.",
      "Fortinet has observed this vulnerability being exploited in the wild.",
      "This vulnerability was found being exploited in the wild on FortiOS.",
      "Fortinet is aware of a report of this vulnerability being exploited in the wild.",
      "An improper authentication vulnerability may allow an attacker to run code via crafted requests.This vulnerability was found being exploited in the wild.",
    ]) {
      const r = fortinetToObservations(item(p(s)), csaf(["CVE-2026-11111"]));
      expect(r.observations.map((o) => [o.kind, o.cveIds[0]]), s).toEqual([["exploited", "CVE-2026-11111"]]);
    }
  });

  it("ignores negations, hedges, code and technique talk", () => {
    for (const s of [
      "Fortinet is not aware of any exploitation in the wild.",
      "Fortinet has not observed this vulnerability being exploited.",
      "Fortinet is unaware of exploitation of this issue.",
      "A remote attacker could exploit this vulnerability via crafted requests.",
      "This vulnerability may be exploited by an authenticated attacker.",
      "Fortinet is aware of a public proof of concept exploit.",
      "Fortinet is aware of exploit code published by a researcher.",
      "Fortinet is aware of exploitation techniques described in a blog post.",
      "Difficult to exploit vulnerability allows unauthenticated attacker with network access to compromise Oracle Java SE.",
      "Note: This vulnerability can only be exploited by supplying data to APIs in the specified Component.",
      "Fortinet has observed exploitation of a similar flaw in another vendor's product.",
      "Fortinet has observed that this vulnerability can be exploited by an authenticated attacker.",
      "Fortinet is aware that this issue is exploitable without authentication.",
      "Fortinet has observed that exploitation requires administrator access.",
      "Fortinet has observed that an attacker is able to exploit this issue remotely.",
      "Fortinet is aware of how this vulnerability is exploited once a session is open.",
      "This vulnerability was found to be exploited only when the debug feature is enabled.",
    ]) {
      expect(classifyFortinetSummary(p(s)).statements, s).toEqual([]);
    }
  });

  it("reads attempt wording as attempts, never rung 4", () => {
    const r = fortinetToObservations(item(p("Fortinet has observed exploitation attempts against this vulnerability.")), csaf(["CVE-2026-11111"]));
    expect(r.observations.map((o) => [o.kind, o.title])).toEqual([["attempts", "Fortinet reports attempted exploitation: FortiOS (Test advisory)"]]);
    for (const t of [
      "Fortinet has observed attempts to exploit this vulnerability.",
      "Fortinet is aware of attempts to exploit CVE-2026-11111.",
      "Fortinet is aware of attempted exploitation of this issue.",
      "Fortinet has observed exploit attempts in the wild.",
    ]) {
      const x = fortinetToObservations(item(p(t)), csaf(["CVE-2026-11111"]));
      expect(x.observations.map((o) => [o.kind, o.cveIds[0]]), t).toEqual([["attempts", "CVE-2026-11111"]]);
    }
    for (const t of ["Threat actors may attempt to exploit this vulnerability.", "Fortinet has not observed attempts to exploit this issue."]) {
      expect(classifyFortinetSummary(p(t)).statements, t).toEqual([]);
    }
  });

  it("credits a named CVE, and none when a statement names several", () => {
    const one = fortinetToObservations(item(p("Fortinet has observed CVE-2026-22222 being exploited in the wild.")), csaf(["CVE-2026-11111", "CVE-2026-22222"]));
    expect(one.observations.map((o) => o.cveIds[0])).toEqual(["CVE-2026-22222"]);
    const two = fortinetToObservations(item(p("Fortinet has observed CVE-2026-11111 and CVE-2026-22222 being exploited in the wild.")), csaf(["CVE-2026-11111", "CVE-2026-22222"]));
    expect(two).toEqual({ observations: [], unattributed: 1 });
  });

  it("never lends the advisory's CVEs to an unnamed statement when it has several, or the summary denies another", () => {
    const several = fortinetToObservations(item(p("Fortinet has observed this to be exploited in the wild.")), csaf(["CVE-2026-11111", "CVE-2026-22222"]));
    expect(several).toEqual({ observations: [], unattributed: 1 });
    const some = fortinetToObservations(item(p("Fortinet has observed one of these vulnerabilities being exploited in the wild.")), csaf(["CVE-2026-11111"]));
    expect(some).toEqual({ observations: [], unattributed: 1 });
    const denied = fortinetToObservations(item(p("Fortinet has observed this to be exploited in the wild.") + p("The second issue has not been exploited.")), csaf(["CVE-2026-11111"]));
    expect(denied).toEqual({ observations: [], unattributed: 1 });
    const other = fortinetToObservations(item(p("Fortinet has observed this to be exploited in the wild.") + p("This is related to CVE-2026-33333.")), csaf(["CVE-2026-11111"]));
    expect(other).toEqual({ observations: [], unattributed: 1 });
  });

  it("names the product from the statement, or the only product, else none", () => {
    const named = fortinetToObservations(item(p("This vulnerability was found being exploited in the wild on FortiProxy.")), csaf(["CVE-2026-11111"], ["FortiOS", "FortiProxy"]));
    expect(named.observations[0].product).toBe("FortiProxy");
    const none = fortinetToObservations(item(p("Fortinet has observed this to be exploited in the wild.")), csaf(["CVE-2026-11111"], ["FortiOS", "FortiProxy"]));
    expect(none.observations[0].product).toBeUndefined();
    expect(none.observations[0].title).toBe("Fortinet confirms exploitation: Test advisory");
  });

  it("dates the statement no earlier than Fortinet made it", () => {
    const doc = csaf(["CVE-2026-11111"]);
    // Never revised: the first publication.
    expect(fortinetStatedAt(item(""), doc)).toBe("2026-12-01T00:00:00.000Z");
    // Revised later with no revision note about exploitation: the latest revision.
    expect(fortinetStatedAt(item("", { revisedAt: "2026-12-05T00:00:00.000Z" }), doc)).toBe("2026-12-05T00:00:00.000Z");
    // A revision that says it added exploitation: that revision.
    const revised = {
      ...doc,
      document: {
        tracking: {
          initial_release_date: "2026-11-01T00:00:00",
          current_release_date: "2026-12-07T00:00:00",
          revision_history: [
            { date: "2026-11-01T00:00:00", summary: "Initial Publication" },
            { date: "2026-11-20T00:00:00", summary: "Added exploitation in the wild information" },
            { date: "2026-12-07T00:00:00", summary: "Updated workaround" },
          ],
        },
      },
    };
    expect(fortinetStatedAt(item("", { publishedAt: "2026-11-01T00:00:00.000Z", revisedAt: "2026-12-07T00:00:00.000Z" }), revised)).toBe("2026-11-20T00:00:00.000Z");
  });
});
