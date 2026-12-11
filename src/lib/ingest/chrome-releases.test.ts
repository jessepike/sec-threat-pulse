import { describe, expect, it } from "vitest";
import type { AdapterContext } from "@/lib/ladder/types";
import { fakeFetch, fixture, noSleep } from "./testing";
import { CHROME_LOOKBACK_DAYS, chromeReleasesAdapter, chromeToObservations, classifyChromePost, parseChromeFeed, type ChromePost } from "./adapters/chrome-releases";

// Fixture recorded Dec 11, 2026 from the "Desktop Update" label feed, unedited, cut to three posts:
// the newest (Dec 9, no statement), the Nov 9 Stable Channel Update that says "Google is aware that
// an exploit for CVE-2026-125350 exists in the wild" and the Extended Stable post of the same day,
// which lists that CVE without the statement. CISA added CVE-2026-125350 to KEV on Nov 10.
const now = new Date("2026-12-11T05:00:00Z");
const ctx = (f: typeof fetch, extra: Partial<AdapterContext> = {}): AdapterContext => ({ fetch: f, now, sleep: noSleep, ...extra });
const routes = () => fakeFetch([["chromereleases.googleblog.com/feeds/posts/default/-/Desktop%20Update", fixture("chrome-releases/desktop-update.xml")]]);
const p = (s: string) => `<p dir="ltr"><span>${s}</span></p>`;
const post = (html: string, extra: Partial<ChromePost> = {}): ChromePost => ({ id: "1", title: "Stable Channel Update for Desktop", url: "https://chromereleases.googleblog.com/2026/12/test.html", publishedAt: "2026-12-01T20:00:00.000Z", html, ...extra });

describe("chrome-releases", () => {
  it("reads the feed's posts with ids, titles, links and dates", () => {
    const posts = parseChromeFeed(fixture("chrome-releases/desktop-update.xml"));
    expect(posts).toHaveLength(3);
    const stable = posts.find((x) => x.url.includes("stable-channel-update-for-desktop_018223192"))!;
    expect(stable).toMatchObject({ title: "Stable Channel Update for Desktop", url: "https://chromereleases.googleblog.com/2026/11/stable-channel-update-for-desktop_018223192.html", publishedAt: "2026-11-09T20:52:57.820Z" });
    expect(stable.id).toMatch(/^\d+$/);
  });

  it("credits the one CVE Google says has an exploit in the wild", async () => {
    const ff = routes();
    const r = await chromeReleasesAdapter.run(ctx(ff.fetch));
    expect(ff.calls).toHaveLength(1);
    expect(ff.calls[0].headers["User-Agent"]).toMatch(/^SecurityThreatPulse\//);
    expect(r.observations).toEqual([
      {
        sourceId: "chrome-releases",
        dedupeKey: "chrome-releases:CVE-2026-125350:exploited",
        kind: "exploited",
        strength: "confirmed",
        cveIds: ["CVE-2026-125350"],
        vendor: "Google",
        product: "Chrome",
        title: "Google confirms an exploit in the wild: Chrome (Stable Channel Update for Desktop)",
        url: "https://chromereleases.googleblog.com/2026/11/stable-channel-update-for-desktop_018223192.html",
        publishedAt: "2026-11-09T20:52:57.820Z",
        metadata: { post: expect.stringMatching(/^\d+$/) },
      },
    ]);
    expect(r.vulnerabilities).toEqual([]);
    expect(r.stats).toMatchObject({ posts: 3, recent: 3, statements: 1, exploited: 1, reported: 0, unattributed: 0 });
  });

  it("is idempotent: a second run yields the same dedupe keys", async () => {
    const run = async () => (await chromeReleasesAdapter.run(ctx(routes().fetch))).observations.map((o) => o.dedupeKey);
    expect(await run()).toEqual(await run());
  });

  it("skips posts older than the lookback", async () => {
    const later = new Date(Date.parse("2026-11-09T21:00:00Z") + (CHROME_LOOKBACK_DAYS + 1) * 86_400_000);
    const r = await chromeReleasesAdapter.run(ctx(routes().fetch, { now: later }));
    expect(r.observations).toEqual([]);
  });

  it("fails the run when the feed has no posts", async () => {
    await expect(chromeReleasesAdapter.run(ctx(fakeFetch([["googleblog", "<feed></feed>"]]).fetch))).rejects.toThrow(/no posts/);
  });

  it("fails the run when the feed does not answer", async () => {
    await expect(chromeReleasesAdapter.run(ctx(fakeFetch([["googleblog", { status: 503, body: "busy" }]]).fetch))).rejects.toThrow();
  });

  it("reads Google's phrasings, split across spans, as statements", () => {
    expect(classifyChromePost('<p><span>Google is aware that an exploit for </span><span>CVE-2026-1111</span><span> exists in the wild.</span></p>')).toEqual([
      { strength: "confirmed", cve: "CVE-2026-1111", sentence: "Google is aware that an exploit for CVE-2026-1111 exists in the wild." },
    ]);
    expect(classifyChromePost(p("Google is aware that exploits for CVE-2026-1111 exist in the wild."))[0]).toMatchObject({ strength: "confirmed", cve: "CVE-2026-1111" });
    expect(classifyChromePost(p("Google is aware of reports that an exploit for CVE-2026-1111 exists in the wild."))[0]).toMatchObject({ strength: "reported", cve: "CVE-2026-1111" });
  });

  it("ignores negations, hedges and other wording", () => {
    for (const s of [
      "Google is not aware that an exploit for CVE-2026-1111 exists in the wild.",
      "Google is aware that an exploit for CVE-2026-1111 may exist in the wild.",
      "Google is aware that an exploit for CVE-2026-1111 could exist in the wild if unpatched.",
      "An exploit for CVE-2026-1111 exists in the wild.",
      "Exploits for CVE-2026-1111 have been reported in the wild by researchers.",
      "Google is aware of a proof of concept for CVE-2026-1111.",
      "[TBD][1234] High CVE-2026-1111: Use after free in V8. Reported by someone on 2026-11-01",
    ]) {
      expect(classifyChromePost(p(s)), s).toEqual([]);
    }
  });

  it("credits no CVE when a statement names several or none", () => {
    const r = chromeToObservations([
      post(p("Google is aware that exploits for CVE-2026-1111 and CVE-2026-2222 exist in the wild.")),
      post(p("High CVE-2026-3333: Type confusion in V8.") + p("Google is aware that an exploit for this issue exists in the wild.")),
    ]);
    expect(r.observations).toEqual([]);
    expect(r).toMatchObject({ statements: 2, unattributed: 2 });
    // A bug line glued to the statement in one paragraph never lends its CVE.
    const glued = chromeToObservations([post("<p><span>[TBD][1] High CVE-2026-3333: Type confusion in V8.</span><span>Google is aware that an exploit for this issue exists in the wild.</span></p>")]);
    expect(glued.observations).toEqual([]);
    expect(glued.unattributed).toBe(1);
    expect(classifyChromePost("<p><span>Google is aware that an exploit for this issue exists in the wild, see CVE-2026-4444</span></p>")[0]).toMatchObject({ cve: undefined });
    // Nested tags are stripped all the way.
    expect(classifyChromePost("<p><<b>i>Google is aware that an exploit for CVE-2026-5555 exists in the wild.</p>")[0]).toMatchObject({ cve: "CVE-2026-5555" });
  });

  it("keeps one observation per CVE and strength, from the earliest post", () => {
    const r = chromeToObservations([
      post(p("Google is aware of reports that an exploit for CVE-2026-1111 exists in the wild."), { id: "a", publishedAt: "2026-11-01T00:00:00.000Z" }),
      post(p("Google is aware that an exploit for CVE-2026-1111 exists in the wild."), { id: "b", publishedAt: "2026-11-05T00:00:00.000Z" }),
      post(p("Google is aware that an exploit for CVE-2026-1111 exists in the wild."), { id: "c", publishedAt: "2026-11-03T00:00:00.000Z" }),
    ]);
    expect(r.observations.map((o) => [o.dedupeKey, o.strength, o.publishedAt, o.metadata?.post])).toEqual([
      ["chrome-releases:CVE-2026-1111:exploited:reported", "reported", "2026-11-01T00:00:00.000Z", "a"],
      ["chrome-releases:CVE-2026-1111:exploited", "confirmed", "2026-11-03T00:00:00.000Z", "c"],
    ]);
    // A later confirmation has its own key, so the runner's insert-or-skip never drops it behind a stored report.
    const first = chromeToObservations([post(p("Google is aware of reports that an exploit for CVE-2026-1111 exists in the wild."))]).observations.map((o) => o.dedupeKey);
    const second = chromeToObservations([post(p("Google is aware that an exploit for CVE-2026-1111 exists in the wild."))]).observations.map((o) => o.dedupeKey);
    expect(second.filter((k) => first.includes(k))).toEqual([]);
  });
});
