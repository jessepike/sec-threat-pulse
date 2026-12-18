import { describe, expect, it, vi } from "vitest";
import type { AdapterContext } from "@/lib/ladder/types";
import { fakeFetch, fixture, noSleep } from "./testing";
import {
  ANDROID_BULLETINS_PER_RUN,
  ANDROID_RUN_BUDGET_MS,
  androidBulletinAdapter,
  androidStatedAt,
  androidStatements,
  isAndroidStatement,
  parseAndroidBulletin,
  parseAndroidOverview,
} from "./adapters/android-bulletin";

// Fixtures recorded Dec 18, 2026 from source.android.com, trimmed to the page header, the
// mitigations section with its note box, and the versions table: 2025-12-01 (list form, two CVEs),
// 2026-03-01 and 2026-06-01 (inline form, one CVE each), 2026-12-01 (no note). The overview is
// trimmed to the 2025 and 2026 bulletin links.
const now = new Date("2026-12-18T18:00:00Z");
const ctx = (f: typeof fetch, extra: Partial<AdapterContext> = {}): AdapterContext => ({ fetch: f, now, sleep: noSleep, ...extra });
const page = (id: string) => fixture(`android-bulletin/${id}.html`);
const ref = (id: string) => ({ id, url: `https://source.android.com/docs/security/bulletin/2026/${id}` });
const aside = (inner: string) => `<em>Published June 1, 2026</em><aside class="note"><b>Note</b>: ${inner}</aside>`;

describe("android-bulletin", () => {
  it("reads the monthly bulletins from the overview, newest first, with both URL shapes", () => {
    const rows = parseAndroidOverview(page("overview"));
    expect(rows).toHaveLength(24);
    expect(rows[0]).toEqual({ id: "2026-12-01", url: "https://source.android.com/docs/security/bulletin/2026/2026-12-01" });
    expect(rows.find((r) => r.id === "2025-12-01")?.url).toBe("https://source.android.com/docs/security/bulletin/2025-12-01");
  });

  it("credits each CVE of the list form and the inline form", () => {
    expect(androidStatements(page("2025-12-01")).map((s) => s.cve)).toEqual(["CVE-2025-48633", "CVE-2025-48572"]);
    expect(androidStatements(page("2026-03-01")).map((s) => s.cve)).toEqual(["CVE-2026-21385"]);
    expect(androidStatements(page("2026-06-01")).map((s) => s.cve)).toEqual(["CVE-2025-48595"]);
    expect(androidStatements(page("2026-12-01"))).toEqual([]);
    expect(androidStatements(aside("There are indications that CVE-2026-1111 and CVE-2026-2222 may be under limited, targeted exploitation.")).map((s) => s.cve)).toEqual([
      "CVE-2026-1111",
      "CVE-2026-2222",
    ]);
  });

  it("credits nothing it cannot tie to one CVE, and reads no negation", () => {
    const loose = androidStatements(aside("There are indications that a flaw related to CVE-2026-1111 may be under limited, targeted exploitation."));
    expect(loose).toHaveLength(1);
    expect(loose[0].cve).toBeUndefined();
    const items = androidStatements(aside("There are indications that the following may be under limited, targeted exploitation.<ul><li>CVE-2026-1111</li><li>CVE-2026-2222 (fixed in Pixel)</li></ul>"));
    expect(items.map((s) => s.cve)).toEqual(["CVE-2026-1111", undefined]);
    // A second list in the box credits nothing; a hidden comment or script credits nothing.
    const two = androidStatements(aside("There are indications that the following may be under limited, targeted exploitation.<ul><li>CVE-2026-1111</li></ul>Fixed elsewhere:<ul><li>CVE-2026-9999</li></ul>"));
    expect(two.map((s) => s.cve)).toEqual([undefined]);
    expect(androidStatements(`<!-- ${aside("There are indications that CVE-2026-1111 may be under limited, targeted exploitation.")} -->`)).toEqual([]);
    expect(androidStatements(`<script>var x = '${aside("There are indications that CVE-2026-1111 may be under limited, targeted exploitation.")}';</script>`)).toEqual([]);
    // A negation in the box is counted, never credited.
    const negated = androidStatements(aside("There are indications that CVE-2026-1111 may be under limited, targeted exploitation. No action is needed."));
    expect(negated.map((s) => s.cve)).toEqual([undefined]);
    expect(isAndroidStatement("There are no indications that CVE-2026-1111 may be under limited, targeted exploitation.")).toBe(false);
    expect(isAndroidStatement("Exploitation for many issues on Android is made more difficult by enhancements.")).toBe(false);
    // The sentence outside a note box is counted, never credited.
    const outside = androidStatements("<p>There are indications that CVE-2026-1111 may be under limited, targeted exploitation.</p>");
    expect(outside).toHaveLength(1);
    expect(outside[0].cve).toBeUndefined();
  });

  it("dates by the latest update, else the publication", () => {
    expect(androidStatedAt(page("2026-03-01"))).toBe("2026-10-12T00:00:00.000Z");
    expect(androidStatedAt("<em>Published  July 6, 2026 </em>")).toBe("2026-07-06T00:00:00.000Z");
    expect(androidStatedAt("<em>Published April 6, 2026 - Updated April 8, 2026</em>")).toBe("2026-04-08T00:00:00.000Z");
    expect(androidStatedAt("<em>Published June 1, 2026 \u2022 Updated June 20, 2026</em>")).toBe("2026-06-20T00:00:00.000Z");
    expect(androidStatedAt("<em>Published June 1, 2026 | Updated May 20, 2026</em>")).toBe("2026-06-01T00:00:00.000Z");
    expect(androidStatedAt("<em>Published June 1, 2026 | Last updated: 20 June 2026</em>")).toBeUndefined();
    const undated = parseAndroidBulletin(page("2026-03-01").replace(/Published/g, "Posted"), ref("2026-03-01"));
    expect(undated).toMatchObject({ observations: [], statements: 1, undated: true });
  });

  it("stores one report per CVE with Google's wording and the bulletin link", () => {
    const p = parseAndroidBulletin(page("2025-12-01"), { id: "2025-12-01", url: "https://source.android.com/docs/security/bulletin/2025-12-01" });
    expect(p.observations).toHaveLength(2);
    expect(p.observations[0]).toMatchObject({
      sourceId: "android-bulletin",
      dedupeKey: "android-bulletin:CVE-2025-48633:exploited:reported",
      kind: "exploited",
      strength: "reported",
      cveIds: ["CVE-2025-48633"],
      vendor: "Google",
      product: "Android",
      title: "Google reports possible exploitation: Android Security Bulletin, December 2025",
      url: "https://source.android.com/docs/security/bulletin/2025-12-01",
      publishedAt: "2026-03-06T00:00:00.000Z",
      metadata: { bulletin: "2025-12-01" },
    });
    expect(String(p.observations[0].metadata?.sentence)).toMatch(/^Note : There are indications that the following may be under limited, targeted exploitation\.$/);
  });

  it("reads the newest bulletins oldest first, sends the User-Agent and keeps the earliest page", async () => {
    // As if on Jun 20, 2026: the newest three are June, May and April. May repeats June's CVE.
    const ff = fakeFetch([
      ["asb-overview", page("overview")],
      ["2026-06-01", page("2026-06-01")],
      ["2026-05-01", aside("There are indications that CVE-2025-48595 may be under limited, targeted exploitation.").replace("June 1", "May 4")],
      ["2026-04-01", page("2026-12-01")],
    ]);
    const r = await androidBulletinAdapter.run(ctx(ff.fetch, { now: new Date("2026-06-20T00:00:00Z") }));
    expect(ff.calls[0].headers["User-Agent"]).toMatch(/^SecurityThreatPulse\//);
    expect(ff.calls.map((c) => c.url.split("/").pop())).toEqual(["asb-overview?hl=en", "2026-04-01?hl=en", "2026-05-01?hl=en", "2026-06-01?hl=en"]);
    expect(ff.calls).toHaveLength(1 + ANDROID_BULLETINS_PER_RUN);
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0]).toMatchObject({ cveIds: ["CVE-2025-48595"], publishedAt: "2026-05-04T00:00:00.000Z", metadata: { bulletin: "2026-05-01" } });
    expect(r.stats).toMatchObject({ read: 3, failed: 0, statements: 2, unattributed: 0, held: 0 });
  });

  it("holds statements from newer pages while an older one failed, and fails only when every page does", async () => {
    const ff = fakeFetch([
      ["asb-overview", page("overview")],
      ["2026-04-01", { status: 500, body: "oops" }],
      ["2026-05-01", page("2026-12-01")],
      ["2026-06-01", page("2026-06-01")],
    ]);
    const r = await androidBulletinAdapter.run(ctx(ff.fetch, { now: new Date("2026-06-20T00:00:00Z") }));
    expect(r.observations).toEqual([]);
    expect(r.stats).toMatchObject({ read: 2, failed: 1, held: 1 });
    // A machine-translated page counts as failed, never as a page without a note.
    const translated = fakeFetch([
      ["asb-overview", page("overview")],
      ["2026-04-01", `<html lang="pt-BR-x-mtfrom-en">${page("2026-12-01")}`],
      ["2026-05-01", page("2026-12-01")],
      ["2026-06-01", `<html lang="en">${page("2026-06-01")}`],
    ]);
    const t = await androidBulletinAdapter.run(ctx(translated.fetch, { now: new Date("2026-06-20T00:00:00Z") }));
    expect(translated.calls.slice(1).every((c) => c.url.endsWith("?hl=en") && c.headers["Accept-Language"] === "en")).toBe(true);
    expect(t.observations).toEqual([]);
    expect(t.stats).toMatchObject({ read: 2, failed: 1, held: 1 });
    // An undated older page holds newer statements too.
    const undated = fakeFetch([
      ["asb-overview", page("overview")],
      ["2026-04-01", page("2026-12-01").replace(/Published/g, "Posted")],
      ["2026-05-01", page("2026-12-01")],
      ["2026-06-01", page("2026-06-01")],
    ]);
    const u = await androidBulletinAdapter.run(ctx(undated.fetch, { now: new Date("2026-06-20T00:00:00Z") }));
    expect(u.observations).toEqual([]);
    expect(u.stats).toMatchObject({ read: 3, undated: 1, held: 1 });
    const down = fakeFetch([["asb-overview", page("overview")]]);
    await expect(androidBulletinAdapter.run(ctx(down.fetch))).rejects.toThrow(/every page failed/);
    const empty = fakeFetch([["asb-overview", "<html></html>"]]);
    await expect(androidBulletinAdapter.run(ctx(empty.fetch))).rejects.toThrow(/no monthly bulletins/);
  });

  it("starts no new page after the run budget, and holds what comes after", async () => {
    let clock = 0;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => clock);
    try {
      const ff = fakeFetch([
        ["asb-overview", page("overview")],
        [
          "2026-04-01",
          () => {
            clock += ANDROID_RUN_BUDGET_MS + 1;
            return page("2026-12-01");
          },
        ],
        ["2026-06-01", page("2026-06-01")],
      ]);
      const r = await androidBulletinAdapter.run(ctx(ff.fetch, { now: new Date("2026-06-20T00:00:00Z") }));
      expect(ff.calls).toHaveLength(2);
      expect(r.observations).toEqual([]);
      expect(r.stats).toMatchObject({ read: 1, waiting: 2, failed: 0 });
    } finally {
      spy.mockRestore();
    }
  });
});
