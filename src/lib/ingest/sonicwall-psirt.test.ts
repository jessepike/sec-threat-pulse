import { describe, expect, it } from "vitest";
import type { AdapterContext } from "@/lib/ladder/types";
import { fakeFetch, fixture, noSleep } from "./testing";
import {
  SONICWALL_LOOKBACK_DAYS,
  classifySonicwall,
  sonicwallPsirtAdapter,
  sonicwallStatedAt,
  sonicwallToObservations,
  type SonicwallAdvisory,
} from "./adapters/sonicwall-psirt";

// Fixture recorded Dec 23, 2026 from SonicWall's advisory list (psirtapi.global.sonicwall.com),
// unedited, cut to the 25 advisories updated since Nov 1, 2025 plus SNWLID-2025-0002 (Jan 2025).
const now = new Date("2026-12-23T18:00:00Z");
const ctx = (f: typeof fetch, extra: Partial<AdapterContext> = {}): AdapterContext => ({ fetch: f, now, sleep: noSleep, ...extra });
const routes = () => fakeFetch([["vulnsummary", fixture("sonicwall-psirt/vulnsummary.json")]]);
const adv = (summary: string, extra: Partial<SonicwallAdvisory> = {}): SonicwallAdvisory => ({
  advisory_id: "SNWLID-2026-0099",
  title: "Test advisory",
  published_when: "2026-12-01T10:00:00Z",
  last_updated_when: "2026-12-01T10:00:00Z",
  cve: "CVE-2026-11111",
  summary: `<p>${summary}</p>`,
  vulnerable_products: [{ name: "SMA 1000" }],
  ...extra,
});
const credited = (a: SonicwallAdvisory) => sonicwallToObservations(a).observations.map((o) => [o.cveIds[0], o.kind, o.strength]);

describe("sonicwall-psirt", () => {
  it("credits the advisories where SonicWall says it saw attacks, from one request", async () => {
    const ff = routes();
    const r = await sonicwallPsirtAdapter.run(ctx(ff.fetch));
    expect(ff.calls.map((c) => c.url)).toEqual(["https://psirtapi.global.sonicwall.com/api/v1/vulnsummary/?srch="]);
    expect(ff.calls[0].headers["User-Agent"]).toMatch(/^SecurityThreatPulse\//);
    expect(r.observations.map((o) => [o.cveIds[0], o.kind, o.strength, o.publishedAt, o.metadata?.advisory])).toEqual([
      ["CVE-2026-152654", "attempts", "reported", "2026-12-17T13:50:50.000Z", "SNWLID-2026-0024"],
      ["CVE-2026-19868", "exploited", "reported", "2026-11-09T10:40:08.000Z", "SNWLID-2026-0014"],
      ["CVE-2026-83548", "exploited", "confirmed", "2026-09-01T05:43:57.000Z", "SNWLID-2026-0016"],
      ["CVE-2026-83549", "exploited", "confirmed", "2026-09-01T05:43:57.000Z", "SNWLID-2026-0016"],
      ["CVE-2026-15409", "exploited", "confirmed", "2026-07-14T14:43:22.000Z", "SNWLID-2026-0008"],
      ["CVE-2026-15410", "exploited", "confirmed", "2026-07-14T14:43:22.000Z", "SNWLID-2026-0008"],
    ]);
    const first = r.observations[2];
    expect(first).toMatchObject({
      sourceId: "sonicwall-psirt",
      dedupeKey: "sonicwall-psirt:CVE-2026-83548:exploited:confirmed",
      cveIds: ["CVE-2026-83548"],
      vendor: "SonicWall",
      url: "https://psirt.global.sonicwall.com/vuln-detail/SNWLID-2026-0016",
    });
    expect(first.title).toMatch(/^SonicWall confirms exploitation: /);
    // Never stores the summary text.
    expect(r.observations.every((o) => o.summary === undefined)).toBe(true);
    expect(r.vulnerabilities).toEqual([]);
    // The four advisories last updated before Dec 23, 2025 are outside the lookback.
    expect(r.stats).toMatchObject({ advisories: 26, recent: 22, exploited: 5, attempts: 1, unattributed: 0 });
  });

  it("is idempotent: a second run yields the same dedupe keys", async () => {
    const run = async () => (await sonicwallPsirtAdapter.run(ctx(routes().fetch))).observations.map((o) => o.dedupeKey);
    const keys = await run();
    expect(new Set(keys).size).toBe(keys.length);
    expect(await run()).toEqual(keys);
  });

  it("skips advisories older than the lookback", async () => {
    const later = new Date(Date.parse("2026-12-17T13:50:50Z") + (SONICWALL_LOOKBACK_DAYS + 1) * 86_400_000);
    const r = await sonicwallPsirtAdapter.run(ctx(routes().fetch, { now: later }));
    expect(r.observations).toEqual([]);
  });

  it("fails the run on an empty or broken list", async () => {
    await expect(sonicwallPsirtAdapter.run(ctx(fakeFetch([["vulnsummary", "[]"]]).fetch))).rejects.toThrow(/empty/);
    await expect(sonicwallPsirtAdapter.run(ctx(fakeFetch([["vulnsummary", "<html>"]]).fetch))).rejects.toThrow();
  });

  it("reads SonicWall's own statement shapes, confirmed only for its own cases", () => {
    for (const [s, kind, strength] of [
      ["IMPORTANT: SonicWall PSIRT has investigated multiple cases indicating the active exploitation of this vulnerability.", "exploited", "confirmed"],
      ["SonicWall PSIRT has investigated a case indicating the active exploitation of CVE-2026-11111.", "exploited", "confirmed"],
      ["This vulnerability is being exploited in the wild.", "exploited", "confirmed"],
      ["SonicWall PSIRT has investigated a report indicating potential exploitation of this vulnerability.", "exploited", "reported"],
      ["SonicWall PSIRT has investigated reports indicating the active exploitation of this vulnerability.", "exploited", "reported"],
      ["SonicWall PSIRT has been notified of possible active exploitation of the referenced vulnerability by threat actors.", "exploited", "reported"],
      ["SonicWall is aware of active exploitation of this vulnerability.", "exploited", "reported"],
      ["This vulnerability is potentially being exploited in the wild.", "exploited", "reported"],
      ["SonicWall has been made aware of suspected exploitation attempts targeting this vulnerability.", "attempts", "reported"],
      ["Overflow in the parser.SonicWall PSIRT has investigated a case indicating the active exploitation of this vulnerability.", "exploited", "confirmed"],
    ]) {
      expect(credited(adv(s)), s).toEqual([["CVE-2026-11111", kind, strength]]);
    }
  });

  it("ignores negations, open questions, conditionals, code, research and history", () => {
    for (const s of [
      "SonicWall PSIRT is not aware of active exploitation in the wild.",
      "There is no evidence that these vulnerabilities are being exploited in the wild.",
      "There is no evidence that<br/>this vulnerability is being exploited in the wild.",
      "There is no substantiated evidence to suggest that these vulnerabilities are currently being actively exploited in real-world scenarios.",
      "A remote unauthenticated attacker could potentially exploit this vulnerability.",
      "Successful exploitation may also bypass multi-factor authentication.",
      "These older versions may potentially be exploited if not patched immediately.",
      "SonicWall PSIRT has observed threat actors targeting EOL devices, and active exploitation of this vulnerability is likely.",
      "SonicWall is aware of a public proof of concept for this vulnerability.",
      "SonicWall is aware of exploit code published by a researcher.",
      "This significantly increases the risk of exploitation.",
      "SonicWall PSIRT has confirmed that exploitation requires administrator privileges.",
      "SonicWall has been made aware of a vulnerability that allows remote exploitation.",
      "SonicWall has been notified of a vulnerability, and successful exploitation allows remote code execution.",
      "SonicWall is aware of research describing exploitation of this vulnerability.",
      "SonicWall has received a report from a researcher demonstrating exploitation of this vulnerability.",
      "SonicWall PSIRT has confirmed there have been zero reports of exploitation.",
      "SonicWall has been notified of the vulnerability and believes exploitation is improbable.",
      "SonicWall is investigating whether this vulnerability is being exploited in the wild.",
      "It is unknown whether this vulnerability has been exploited in the wild.",
      "SonicWall PSIRT has investigated reports of active exploitation and determined they were unrelated to this vulnerability.",
      "SonicWall has investigated claims of exploitation in the wild and found them to be false.",
      "SonicWall has investigated whether exploitation occurred and found none.",
      "SonicWall PSIRT has investigated and found zero cases of active exploitation.",
      "SonicWall PSIRT has received reports and is investigating whether this vulnerability was exploited in the wild.",
      "A third-party researcher claims this vulnerability is being exploited in the wild.",
      "Similar vulnerabilities have been exploited in the wild by ransomware groups.",
      "SSLVPN vulnerabilities in edge devices have been exploited in the wild in the past.",
      "This issue is related to an earlier flaw that was exploited in the wild in 2024.",
      "SonicWall has observed active exploitation of end-of-life devices running older firmware.",
      "SonicWall has not observed any exploitation.",
      "SonicWall PSIRT has investigated a report indicating potential exploitation of this vulnerability and ruled it out.",
      "SonicWall PSIRT has investigated a report indicating potential exploitation of this vulnerability and dismissed it.",
      "SonicWall PSIRT has investigated a report indicating potential exploitation of this vulnerability, which proved to be a misconfiguration.",
      "SonicWall PSIRT has investigated a case indicating the active exploitation of this vulnerability in a lab environment.",
      "SonicWall PSIRT has investigated a case indicating the active exploitation of this vulnerability on GitHub.",
      "SonicWall PSIRT has investigated a case indicating the active exploitation of this vulnerability as alleged by a ransomware group.",
      "There is currently no evidence that<br>CVE-2026-11111 is being exploited in the wild.",
      "SonicWall PSIRT is not aware of any evidence that<br>This vulnerability is being exploited in the wild.",
      "Some researchers state:<br>CVE-2026-11111 is being exploited in the wild.",
      "The following statements circulating online are inaccurate:</p><ul><li>CVE-2026-11111 is being exploited in the wild.</li></ul><p>",
    ]) {
      expect(classifySonicwall(adv(s)).statements, s).toEqual([]);
    }
  });

  it("counts later retractions and other negation forms as denials", () => {
    const claim = "SonicWall PSIRT has investigated a case indicating the active exploitation of this vulnerability.</p><p>";
    for (const d of [
      "SonicWall doesn't have evidence that CVE-2026-11111 was exploited.",
      "SonicWall didn't observe any exploitation of this vulnerability.",
      "SonicWall couldn't confirm exploitation of this vulnerability.",
      "SonicWall has yet to see this vulnerability exploited.",
      "SonicWall can't confirm any exploitation.",
      "UPDATE: After further investigation, SonicWall PSIRT has determined the reported activity is not related to this vulnerability.",
      "No in-the-wild exploits have been confirmed.",
    ]) {
      expect(credited(adv(claim + d)), d).toEqual([]);
    }
  });

  it("lets a negation of one kind stop that kind only", () => {
    const both = "SonicWall has been made aware of suspected exploitation attempts targeting this vulnerability. However, exploitation affecting customer systems remains unconfirmed.";
    expect(credited(adv(both))).toEqual([["CVE-2026-11111", "attempts", "reported"]]);
    const contradicted = adv("This vulnerability is being exploited in the wild.</p><p>SonicWall PSIRT is not aware of active exploitation in the wild.");
    expect(credited(contradicted)).toEqual([]);
    expect(classifySonicwall(contradicted)).toMatchObject({ denials: 1, unattributed: 1 });
    // A negation about a condition is not a denial.
    expect(credited(adv("An attacker without credentials could exploit it.</p><p>This vulnerability is being exploited in the wild."))).toEqual([["CVE-2026-11111", "exploited", "confirmed"]]);
  });

  it("attributes by named CVE, whole advisory, numbered section or the single CVE, and never guesses", () => {
    const two = { cve: "CVE-2026-11111, CVE-2026-22222" };
    // Names one: that one, even in a two-CVE advisory.
    expect(credited(adv("CVE-2026-22222 is being exploited in the wild.", two))).toEqual([["CVE-2026-22222", "exploited", "confirmed"]]);
    // Names several or says "some of these": none.
    expect(credited(adv("CVE-2026-11111 and CVE-2026-22222 are being exploited in the wild.", two))).toEqual([]);
    expect(credited(adv("SonicWall has observed active exploitation of some of these vulnerabilities.", two))).toEqual([]);
    // "the vulnerabilities described in this advisory": every CVE of the advisory.
    expect(credited(adv("SonicWall PSIRT has investigated a case indicating the active exploitation of the vulnerabilities described in this advisory.", two)).map((c) => c[0])).toEqual(["CVE-2026-11111", "CVE-2026-22222"]);
    // "this vulnerability" in a two-CVE advisory with no sections: none.
    const loose = adv("This vulnerability is being exploited in the wild.", two);
    expect(credited(loose)).toEqual([]);
    expect(classifySonicwall(loose).unattributed).toBe(1);
    // Numbered sections: the section the statement sits in.
    const sections = adv(
      "1) CVE-2026-11111 - Heap overflow</p><p>A remote attacker could potentially cause a crash.</p><p>2) CVE-2026-22222 - Auth bypass</p><p>IMPORTANT: SonicWall PSIRT has investigated a report indicating potential exploitation of this vulnerability.</p><p>3) CVE-2026-33333 - Info leak</p><p>Low impact.",
      { cve: "CVE-2026-11111, CVE-2026-22222, CVE-2026-33333" },
    );
    expect(credited(sections)).toEqual([["CVE-2026-22222", "exploited", "reported"]]);
    // "one or more of" or "either of" the advisory's vulnerabilities: nothing.
    const three = { cve: "CVE-2026-11111, CVE-2026-22222, CVE-2026-33333" };
    expect(credited(adv("IMPORTANT: SonicWall PSIRT has investigated a case indicating the active exploitation of one or more of the vulnerabilities described in this advisory.", three))).toEqual([]);
    expect(credited(adv("SonicWall PSIRT has investigated a case indicating the active exploitation of either of the vulnerabilities described in this advisory.", two))).toEqual([]);
    // A named CVE next to another one, or "this vulnerability" next to a named CVE: nothing.
    expect(credited(adv("SonicWall PSIRT has investigated a case indicating the active exploitation of this vulnerability in combination with CVE-2025-23006.", two))).toEqual([]);
    // A closing paragraph after the last section's CWE line is outside every section.
    const trailing = adv(
      "1) CVE-2026-11111 - Heap overflow</p><p>Crash.</p><p>CVSS Score: 7.5<br>CWE-122: Heap-based Buffer Overflow</p><p>2) CVE-2026-33333 - Info leak</p><p>Leak.</p><p>CVSS Score: 5.3<br>CWE-200: Exposure</p><p>IMPORTANT: SonicWall PSIRT has investigated a case indicating the active exploitation of this vulnerability.",
      { cve: "CVE-2026-11111, CVE-2026-33333" },
    );
    expect(credited(trailing)).toEqual([]);
    expect(classifySonicwall(trailing).unattributed).toBe(1);
    // A heading we cannot read, or one naming two CVEs, ends the previous section.
    const claim = "SonicWall PSIRT has investigated a case indicating the active exploitation of this vulnerability.";
    expect(credited(adv(`1) CVE-2026-11111 - a</p><p>x</p><p>2) </p><p>CVE-2026-22222 - b</p><p>${claim}`, two))).toEqual([]);
    expect(credited(adv(`1) CVE-2026-11111 - a</p><p>x</p><p>2. CVE-2026-22222 - b</p><p>${claim}`, two))).toEqual([]);
    expect(credited(adv(`1) CVE-2026-11111 - a</p><p>x</p><p>2) SSL-VPN flaw (CVE-2026-22222)</p><p>${claim}`, two))).toEqual([]);
    expect(credited(adv(`1) CVE-2026-11111, CVE-2026-22222 - a</p><p>${claim}`, two))).toEqual([]);
    // A section heading for a CVE the advisory does not list credits nothing.
    expect(credited(adv("1) CVE-2026-99999 - Other</p><p>This vulnerability is being exploited in the wild.", two))).toEqual([]);
  });

  it("dates a statement by the first publication, or the last update when there was one", () => {
    expect(sonicwallStatedAt(adv(""))).toBe("2026-12-01T10:00:00.000Z");
    expect(sonicwallStatedAt(adv("", { last_updated_when: "2026-12-05T08:00:00Z" }))).toBe("2026-12-05T08:00:00.000Z");
    expect(sonicwallStatedAt(adv("", { last_updated_when: "bad" }))).toBe("2026-12-01T10:00:00.000Z");
  });

  it("skips a malformed advisory without failing the run", async () => {
    const list = JSON.parse(fixture("sonicwall-psirt/vulnsummary.json")) as unknown[];
    const bad = [{ advisory_id: 7, title: 1, cve: 12, summary: 5, published_when: "2026-12-20T00:00:00Z", vulnerable_products: [null] }, ...list];
    const r = await sonicwallPsirtAdapter.run(ctx(fakeFetch([["vulnsummary", JSON.stringify(bad)]]).fetch));
    expect(r.observations).toHaveLength(6);
    const odd = sonicwallToObservations({ advisory_id: "SNWLID-2026-0099", published_when: "2026-12-20T00:00:00Z", cve: "CVE-2026-11111", summary: "<p>This vulnerability is being exploited in the wild.</p>", vulnerable_products: [null as never] });
    expect(odd.observations.map((o) => o.cveIds[0])).toEqual(["CVE-2026-11111"]);
  });

  it("stores nothing for an advisory without a SonicWall id", () => {
    const r = sonicwallToObservations(adv("This vulnerability is being exploited in the wild.", { advisory_id: "../evil" }));
    expect(r.observations).toEqual([]);
    expect(r.unattributed).toBe(1);
  });
});
