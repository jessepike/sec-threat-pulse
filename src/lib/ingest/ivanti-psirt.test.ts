import { describe, expect, it } from "vitest";
import type { AdapterContext } from "@/lib/ladder/types";
import { fakeFetch, fixture, noSleep } from "./testing";
import { IVANTI_LOOKBACK_DAYS, classifyIvantiPost, ivantiPsirtAdapter, parseIvantiRss } from "./adapters/ivanti-psirt";

// Fixture recorded Dec 7, 2026 from www.ivanti.com/blog/topics/security-advisory/rss: 5 of its
// 19 posts, unedited. Three say Ivanti knows of exploitation (Oct 2026, May 2026 EPMM, Jan 2026
// EPMM); two say it does not (Nov 2026, Jun 2026 ITSM). Jan 2026 names no CVE and links one
// advisory with two, so Ivanti did not say which was exploited: it is counted, not credited.
const now = new Date("2026-12-07T18:00:00Z");
const ctx = (f: typeof fetch, extra: Partial<AdapterContext> = {}): AdapterContext => ({ fetch: f, now, sleep: noSleep, ...extra });
const adv = (path: string, text = "Security Advisory") => `<a href="https://forums.ivanti.com/s/article/${path}">${text}</a>`;

describe("ivanti-psirt", () => {
  it("reads the RSS posts with their dates and bodies", () => {
    const items = parseIvantiRss(fixture("ivanti-psirt/rss.xml"));
    expect(items).toHaveLength(5);
    expect(items[0]).toMatchObject({ title: "November 2026 Security Update", url: "https://www.ivanti.com/blog/november-2026-security-update", publishedAt: "2026-11-10T15:33:07.000Z" });
    expect(items[0].html).toContain("<p>");
  });

  it("keeps only posts where Ivanti says it knows of attacks, credited to the right CVEs", async () => {
    const ff = fakeFetch([["security-advisory/rss", fixture("ivanti-psirt/rss.xml")]]);
    const r = await ivantiPsirtAdapter.run(ctx(ff.fetch));
    expect(ff.calls).toHaveLength(1);
    expect(ff.calls[0].headers["User-Agent"]).toMatch(/^SecurityThreatPulse\//);
    expect(r.observations.map((o) => o.cveIds[0])).toEqual(["CVE-2026-6973", "CVE-2026-104935"]);
    for (const o of r.observations) {
      expect(o).toMatchObject({ sourceId: "ivanti-psirt", kind: "exploited", strength: "confirmed", vendor: "Ivanti" });
      expect(o.dedupeKey).toBe(`ivanti-psirt:${o.cveIds[0]}:exploited`);
    }
    // The October post's patch day section says "not aware"; only the Connect Secure section counts.
    const ics = r.observations.find((o) => o.cveIds[0] === "CVE-2026-104935")!;
    expect(ics).toMatchObject({
      product: "Ivanti Connect Secure",
      url: "https://www.ivanti.com/blog/october-2026-security-update",
      publishedAt: "2026-10-13T14:33:02.000Z",
      title: "Ivanti confirms exploitation: Ivanti Connect Secure (October 2026 Security Update)",
    });
    // May names CVE-2026-6973 and says the others were not exploited.
    expect(r.observations.filter((o) => o.url.includes("may-2026"))).toHaveLength(1);
    expect(r.vulnerabilities).toEqual([]);
    expect(r.stats).toMatchObject({ posts: 5, read: 5, exploited: 2, attempts: 0, unattributed: 1 });
  });

  it("is idempotent: a second run yields the same dedupe keys", async () => {
    const run = async () => (await ivantiPsirtAdapter.run(ctx(fakeFetch([["rss", fixture("ivanti-psirt/rss.xml")]]).fetch))).observations.map((o) => o.dedupeKey);
    expect(await run()).toEqual(await run());
  });

  it("skips posts older than the lookback", async () => {
    const later = new Date(Date.parse("2026-05-07T14:23:06Z") + (IVANTI_LOOKBACK_DAYS + 1) * 86_400_000);
    const r = await ivantiPsirtAdapter.run(ctx(fakeFetch([["rss", fixture("ivanti-psirt/rss.xml")]]).fetch, { now: later }));
    expect(r.observations.map((o) => o.cveIds[0])).toEqual(["CVE-2026-104935"]);
  });

  it("fails the run when the feed has no posts", async () => {
    await expect(ivantiPsirtAdapter.run(ctx(fakeFetch([["rss", "<rss><channel></channel></rss>"]]).fetch))).rejects.toThrow(/no items/);
  });

  it("ignores negations and contractions", () => {
    for (const s of [
      "We have no evidence of these vulnerabilities being exploited in the wild.",
      "Ivanti is not aware of exploitation in the wild.",
      "Ivanti isn't aware of any customers being exploited.",
      "We are not aware of any customers being exploited through CVE-2026-1.",
    ]) {
      expect(classifyIvantiPost(`<p>${s}</p>${adv("Security-Advisory-X-CVE-2026-11111")}`).findings).toEqual([]);
    }
  });

  it("counts only Ivanti saying it knows of attacks, not talk about code or conditions", () => {
    for (const s of [
      "Ivanti was made aware of the issue by a researcher who showed it could be exploited.",
      "Customers should be aware that exploitation is likely once details are public.",
      "Please be aware that exploitation requires admin access.",
      "Ivanti is aware of a public proof-of-concept exploit.",
      "Ivanti is aware of a public proof of concept exploit for this vulnerability.",
      "We are aware that exploit code is publicly available.",
      "Ivanti is aware of a third party blog post describing how to exploit this issue.",
      "Customers should be aware that threat actors may attempt to exploit this issue.",
      "We are aware of limited exploitation of CVE-2026-11111 and have no evidence of exploitation of CVE-2026-22222.",
      "Ivanti is aware of exploitation techniques described by researchers.",
      "Ivanti is aware of exploitation details published for CVE-2026-11111.",
      "Ivanti is aware of exploitation tools targeting CVE-2026-11111.",
      "Ivanti is aware of exploitation of a similar flaw in another vendor's product.",
      "Ivanti is aware of publicly available proof-of-concept exploit code for CVE-2026-11111.",
    ]) {
      expect(classifyIvantiPost(`<p>${s}</p>${adv("Security-Advisory-X-CVE-2026-11111-CVE-2026-22222")}`).findings, s).toEqual([]);
    }
  });

  it("reads Ivanti's own phrasings as confirmed exploitation", () => {
    for (const s of [
      "At the time of disclosure, Ivanti is aware of limited exploitation in the wild.",
      "At the time of disclosure, we are aware of a very limited number of customers whose solution has been exploited.",
      "We are aware of active exploitation of this vulnerability.",
    ]) {
      expect(classifyIvantiPost(`<p>${s}</p>${adv("Security-Advisory-X-CVE-2026-11111")}`).findings, s).toEqual([{ status: "exploited", cves: ["CVE-2026-11111"], product: undefined }]);
    }
  });

  it("reads qualified attempt wording as attempts, never rung 4", () => {
    for (const s of [
      "Ivanti is aware of very limited exploitation attempts against CVE-2026-11111.",
      "Ivanti is aware of targeted exploitation attempts against CVE-2026-11111.",
    ]) {
      const f = classifyIvantiPost(`<p>${s}</p>${adv("Security-Advisory-X-CVE-2026-11111")}`).findings;
      expect(f.every((x) => x.status === "attempts"), s).toBe(true);
    }
    expect(classifyIvantiPost(`<p>Ivanti is aware of very limited exploitation attempts against CVE-2026-11111.</p>`).findings).toEqual([{ status: "attempts", cves: ["CVE-2026-11111"], product: undefined }]);
  });

  it("drops a mixed exploitation-and-attempts sentence instead of guessing", () => {
    expect(classifyIvantiPost(`<p>We are aware of limited exploitation and attempts against CVE-2026-11111.</p>`).findings).toEqual([]);
  });

  it("does not lend the advisory's CVEs to an unnamed statement when another statement names a CVE", () => {
    const html = `<p>Ivanti is aware of limited exploitation of CVE-2026-11111.</p><p>We are aware of active exploitation of this vulnerability.</p>${adv("Security-Advisory-X-CVE-2026-22222")}`;
    expect(classifyIvantiPost(html)).toEqual({ findings: [{ status: "exploited", cves: ["CVE-2026-11111"], product: undefined }], unattributed: 1 });
  });

  it("does not lend the advisory's CVEs when a negated or plain sentence names a CVE", () => {
    for (const other of ["We have no evidence of exploitation of CVE-2026-22222.", "CVE-2026-22222 is a lower severity issue.", "The other vulnerability has not been exploited.", "We have no evidence that the second issue is exploited."]) {
      const html = `<p>We are aware of limited exploitation of this vulnerability.</p><p>${other}</p>${adv("Security-Advisory-X-CVE-2026-11111-CVE-2026-22222")}`;
      expect(classifyIvantiPost(html), other).toEqual({ findings: [], unattributed: 1 });
    }
  });

  it("never lends an advisory link that carries several CVEs, whatever the other sentences say", () => {
    for (const other of ["", "<p>The other vulnerability is unexploited.</p>", "<p>We have seen no attacks against the other issue.</p>", "<p>Ivanti is unaware of attacks on the second issue.</p>"]) {
      const html = `<p>We are aware of limited exploitation of this vulnerability.</p>${other}${adv("Security-Advisory-X-CVE-2026-11111-CVE-2026-22222")}`;
      expect(classifyIvantiPost(html), other).toEqual({ findings: [], unattributed: 1 });
    }
  });

  it("never lends the advisory's CVE when any other link in the section carries another CVE", () => {
    for (const other of [`<a href="https://forums.ivanti.com/s/article/EPMM-CVE-2026-22222">other</a>`, `<a href="https://example.com/CVE-2026-22222">other</a>`]) {
      const html = `${adv("Security-Advisory-EPMM-CVE-2026-11111")}${other}<p>Ivanti is aware of limited exploitation.</p>`;
      expect(classifyIvantiPost(html), other).toEqual({ findings: [], unattributed: 1 });
    }
  });

  it("drops a named CVE whose clause is denied after a semicolon or with un- wording", () => {
    for (const s of [
      "We are aware of limited exploitation of CVE-2026-11111; CVE-2026-22222 remains unexploited.",
      "We are aware of limited exploitation of CVE-2026-11111 and are unaware of attacks on CVE-2026-22222.",
    ]) {
      const cves = classifyIvantiPost(`<p>${s}</p>`).findings.flatMap((f) => f.cves);
      expect(cves, s).not.toContain("CVE-2026-22222");
    }
  });

  it("credits no CVE from a statement that names several", () => {
    for (const s of [
      "Ivanti is aware of exploitation of one of these vulnerabilities (CVE-2026-11111, CVE-2026-22222).",
      "We are aware of limited exploitation of some of the vulnerabilities, CVE-2026-11111 and CVE-2026-22222.",
      "Ivanti is aware of exploitation of one of CVE-2026-11111 or CVE-2026-22222.",
      "Ivanti is aware of exploitation of CVE-2026-11111 and is investigating whether CVE-2026-22222 has also been exploited.",
    ]) {
      expect(classifyIvantiPost(`<p>${s}</p>`), s).toEqual({ findings: [], unattributed: 1 });
    }
  });

  it("keeps exploitation and attempts apart in one section", () => {
    const html = `<p>We are aware of limited exploitation of CVE-2026-11111.</p><p>We are aware of exploitation attempts against CVE-2026-22222.</p>${adv("Security-Advisory-X-CVE-2026-11111-CVE-2026-22222")}`;
    expect(classifyIvantiPost(html).findings).toEqual([
      { status: "exploited", cves: ["CVE-2026-11111"], product: undefined },
      { status: "attempts", cves: ["CVE-2026-22222"], product: undefined },
    ]);
  });

  it("reads attempts as attempts, never as confirmed exploitation", () => {
    const r = classifyIvantiPost(`<p>Ivanti is aware of attempted exploitation of this issue.</p><ul><li>${adv("Security-Advisory-EPM-CVE-2026-22222", "Ivanti EPM")}</li></ul>`);
    expect(r.findings).toEqual([{ status: "attempts", cves: ["CVE-2026-22222"], product: "Ivanti EPM" }]);
  });

  it("credits no CVE when Ivanti does not say which advisory or which CVEs", () => {
    const two = `<p>Ivanti is aware of limited exploitation in the wild.</p><ul><li>${adv("Security-Advisory-A-CVE-2026-33333", "Product A")}</li><li>${adv("Security-Advisory-B-CVE-2026-44444", "Product B")}</li></ul>`;
    expect(classifyIvantiPost(two)).toEqual({ findings: [], unattributed: 1 });
    const some = `<p>We are aware of exploitation of some of these vulnerabilities.</p>${adv("Security-Advisory-C-CVE-2026-55555-CVE-2026-66666")}`;
    expect(classifyIvantiPost(some)).toEqual({ findings: [], unattributed: 1 });
    const noCve = `<p>We are aware of limited exploitation.</p>${adv("Security-Advisory-D-Multiple-CVEs")}`;
    expect(classifyIvantiPost(noCve)).toEqual({ findings: [], unattributed: 1 });
  });

  it("keeps a statement inside its own section", () => {
    const html = `<p>Ivanti is aware of limited exploitation.</p>${adv("Security-Advisory-ICS-CVE-2026-77777", "Ivanti Connect Secure")}<h3>Patch Tuesday</h3><p>Ivanti is not aware of exploitation.</p>${adv("Security-Advisory-EPM-CVE-2026-88888", "Ivanti EPM")}`;
    expect(classifyIvantiPost(html).findings).toEqual([{ status: "exploited", cves: ["CVE-2026-77777"], product: "Ivanti Connect Secure" }]);
  });
});
