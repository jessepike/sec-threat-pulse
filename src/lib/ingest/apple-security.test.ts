import { describe, expect, it, vi } from "vitest";
import type { AdapterContext } from "@/lib/ladder/types";
import { fakeFetch, fixture, noSleep } from "./testing";
import {
  APPLE_MAX_DOCS,
  APPLE_RUN_BUDGET_MS,
  appleSecurityAdapter,
  appleStatedAt,
  appleStatements,
  isAppleStatement,
  parseAppleCsaf,
  parseAppleIndex,
  type AppleCsaf,
} from "./adapters/apple-security";

// Fixtures recorded Dec 14, 2026 from support.apple.com, trimmed: the security releases table
// (6 rows) and four CSAF files (149226 and 149228 carry Apple's statement for CVE-2026-86950;
// 149715 and 149589 carry none). 148282 (Aug 2026) has no CSAF file.
const now = new Date("2026-12-14T18:00:00Z");
const ctx = (f: typeof fetch, extra: Partial<AdapterContext> = {}): AdapterContext => ({ fetch: f, now, sleep: noSleep, ...extra });
const doc = (id: string) => JSON.parse(fixture(`apple-security/${id}.json`)) as AppleCsaf;
const STATEMENT =
  "Processing a maliciously crafted file may lead to arbitrary code execution. Apple is aware of a report that this issue may have been exploited in an extremely sophisticated attack against specific targeted individuals on versions of iOS before iOS 27.";
const routes = () =>
  fakeFetch([
    ["/en-us/100100", fixture("apple-security/index.html")],
    ...["149715", "149589", "149226", "149228"].map((id) => [`/security/${id}.json`, fixture(`apple-security/${id}.json`)] as [string, string]),
  ]);

describe("apple-security", () => {
  it("reads linked releases with their dates from the index", () => {
    const rows = parseAppleIndex(fixture("apple-security/index.html"));
    // The HomeView row has no link ("Details coming soon"), so it is not a release we can read.
    expect(rows.map((r) => r.id)).toEqual(["149715", "149589", "149226", "149228", "148282"]);
    expect(rows[0]).toEqual({ id: "149715", name: "iOS 27.2.1 and iPadOS 27.2.1", releasedAt: "2026-11-09T00:00:00.000Z" });
  });

  it("stores Apple's statement as one report per CVE, from the earliest file", async () => {
    const ff = routes();
    const r = await appleSecurityAdapter.run(ctx(ff.fetch));
    expect(ff.calls[0].headers["User-Agent"]).toMatch(/^SecurityThreatPulse\//);
    // Index, then the four CSAF files in the lookback window (148282 is older than 90 days).
    expect(ff.calls).toHaveLength(5);
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0]).toMatchObject({
      sourceId: "apple-security",
      dedupeKey: "apple-security:CVE-2026-86950:exploited:reported",
      kind: "exploited",
      strength: "reported",
      cveIds: ["CVE-2026-86950"],
      vendor: "Apple",
      url: "https://support.apple.com/en-us/149226",
      publishedAt: "2026-09-29T20:48:58.000Z",
      title: "Apple reports possible exploitation: iOS 26.7.1 and iPadOS 26.7.1",
    });
    expect(r.vulnerabilities).toEqual([]);
    expect(r.stats).toMatchObject({ documents: 4, statements: 2, unattributed: 0, failed: 0 });
    expect(Object.keys(JSON.parse(r.cursor!)).sort()).toEqual(["149226", "149228", "149589", "149715"]);
  });

  it("reads never-read releases first, then the one checked longest ago", async () => {
    const cursor = JSON.stringify({ "149715": "2026-12-14T09:00:00.000Z", "149589": "2026-12-14T06:00:00.000Z", "149226": "2026-12-14T12:00:00.000Z" });
    const ff = routes();
    const many = Array.from({ length: APPLE_MAX_DOCS + 2 }, (_, i) => `<tr><td><a href="https://support.apple.com/en-us/${150000 + i}">R${i}</a></td><td>x</td><td>01 Dec 2026</td></tr>`).join("");
    const big = fakeFetch([["/en-us/100100", `<table>${many}</table>`], ["/security/", JSON.stringify({ document: {} })]]);
    const r = await appleSecurityAdapter.run(ctx(big.fetch));
    expect(big.calls).toHaveLength(1 + APPLE_MAX_DOCS);
    expect(r.stats).toMatchObject({ waiting: 2 });
    const order = await appleSecurityAdapter.run(ctx(ff.fetch, { cursor }));
    expect(ff.calls.slice(1).map((c) => c.url.split("/").pop())).toEqual(["149228.json", "149589.json", "149715.json", "149226.json"]);
    expect(JSON.parse(order.cursor!)["149589"]).toBe(now.toISOString());
  });

  it("checks off a release with no CSAF file and keeps a failed one for the next run", async () => {
    const ff = fakeFetch([
      ["/en-us/100100", fixture("apple-security/index.html")],
      ["149715", { status: 404, body: "<html>not found</html>" }],
      ["149589", "not json"],
      ["/security/", (u) => fixture(`apple-security/${u.split("/").pop()}`)],
    ]);
    const r = await appleSecurityAdapter.run(ctx(ff.fetch));
    const cur = JSON.parse(r.cursor!);
    expect(cur).toHaveProperty("149715");
    expect(cur).not.toHaveProperty("149589");
    expect(r.stats).toMatchObject({ missing: 1, failed: 1 });
    expect(r.observations).toHaveLength(1);
    const bad = fakeFetch([["/en-us/100100", fixture("apple-security/index.html")], ["/security/", "not json"]]);
    await expect(appleSecurityAdapter.run(ctx(bad.fetch))).rejects.toThrow(/every CSAF fetch failed/);
    await expect(appleSecurityAdapter.run(ctx(fakeFetch([["/en-us/100100", "<html>blocked</html>"]]).fetch))).rejects.toThrow(/no releases/);
  });

  it("holds back a statement while an older release is still unread", async () => {
    // 149226 (Sep 28) fails, so the same CVE from 149228 (also Sep 28) is fine, but a newer page
    // naming it must wait. Make 149715 (Nov 9) carry the statement too.
    const newer = doc("149715");
    newer.vulnerabilities![0] = { cve: "CVE-2026-86950", notes: [{ text: STATEMENT }] };
    const failing = () =>
      fakeFetch([
        ["/en-us/100100", fixture("apple-security/index.html")],
        ["149226", "not json"],
        ["149228", "not json"],
        ["149715", JSON.stringify(newer)],
        ["/security/", (u) => fixture(`apple-security/${u.split("/").pop()}`)],
      ]);
    const r = await appleSecurityAdapter.run(ctx(failing().fetch));
    expect(r.observations).toEqual([]);
    expect(r.stats).toMatchObject({ held: 1, failed: 2 });
    // The held release is not checked off, so it is read again next run.
    expect(JSON.parse(r.cursor!)).not.toHaveProperty("149715");
    const ff = fakeFetch([
      ["/en-us/100100", fixture("apple-security/index.html")],
      ["149715", JSON.stringify(newer)],
      ["/security/", (u) => fixture(`apple-security/${u.split("/").pop()}`)],
    ]);
    const again = await appleSecurityAdapter.run(ctx(ff.fetch, { cursor: r.cursor }));
    expect(again.observations.map((o) => o.url)).toEqual(["https://support.apple.com/en-us/149226"]);
    expect(again.stats).toMatchObject({ held: 0 });
  });

  it("starts no new file once the run's time budget is spent", async () => {
    let t = 0;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => t);
    try {
      const ff = fakeFetch([
        ["/en-us/100100", fixture("apple-security/index.html")],
        ["/security/", (u) => {
          t += APPLE_RUN_BUDGET_MS;
          return fixture(`apple-security/${u.split("/").pop()}`);
        }],
      ]);
      const r = await appleSecurityAdapter.run(ctx(ff.fetch));
      expect(ff.calls).toHaveLength(3);
      expect(r.stats).toMatchObject({ documents: 2, waiting: 2 });
    } finally {
      spy.mockRestore();
    }
  });

  it("credits only the CVE of the entry the statement sits in", () => {
    const one = doc("149226");
    expect(appleStatements(one)).toEqual([{ cve: "CVE-2026-86950", sentence: expect.stringMatching(/^Apple is aware of a report/) }]);
    // A note that also names another CVE, or a statement outside any CVE entry, credits nothing.
    const mixed: AppleCsaf = {
      document: { notes: [{ text: "Apple is aware of a report that this issue may have been exploited." }] },
      vulnerabilities: [
        { cve: "CVE-2026-1111", notes: [{ text: "Apple is aware of a report that this issue may have been exploited. This is a supplementary fix for CVE-2026-2222." }] },
        { cve: "not-a-cve", notes: [{ text: STATEMENT }] },
      ],
    };
    const p = parseAppleCsaf(mixed, { id: "1", name: "x", releasedAt: now.toISOString() });
    expect(p).toMatchObject({ observations: [], statements: 3, unattributed: 3 });
    expect(parseAppleCsaf(doc("149715"), { id: "149715", name: "x", releasedAt: now.toISOString() }).statements).toBe(0);
    expect(parseAppleCsaf(doc("149589"), { id: "149589", name: "x", releasedAt: now.toISOString() }).statements).toBe(0);
  });

  it("reads the statement conservatively", () => {
    expect(isAppleStatement("Apple is aware of a report that this issue may have been exploited in an extremely sophisticated attack against specific targeted individuals on versions of iOS before iOS 27.")).toBe(true);
    expect(isAppleStatement("Apple is aware that this issue may have been actively exploited.")).toBe(true);
    expect(isAppleStatement("Apple is aware of reports that these issues were exploited.")).toBe(true);
    expect(isAppleStatement("Apple is not aware of a report that this issue has been exploited.")).toBe(false);
    expect(isAppleStatement("Apple is aware that this issue could be exploited if a user opens a file.")).toBe(false);
    expect(isAppleStatement("Apple is aware that a proof of concept shows this issue may have been exploited.")).toBe(false);
    expect(isAppleStatement("Processing a maliciously crafted file may lead to arbitrary code execution.")).toBe(false);
    expect(isAppleStatement("This is a supplementary fix for an attack that was blocked in iOS 26.3.")).toBe(false);
  });

  it("dates a revised file by its latest revision, never earlier", () => {
    expect(appleStatedAt(doc("149226"))).toBe("2026-09-29T20:48:58.000Z");
    expect(appleStatedAt({ document: { tracking: { version: "1", initial_release_date: "2026-09-28T00:00:00Z", current_release_date: "2026-09-28T00:00:00Z" } } })).toBe("2026-09-28T00:00:00.000Z");
    expect(appleStatedAt({ document: {} })).toBeUndefined();
  });
});
