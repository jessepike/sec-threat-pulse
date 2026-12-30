import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBriefReader } from "@/lib/api/brief";
import { loadSnapshot } from "@/lib/fallback/snapshot";
import { caveatLine } from "./custom";
import { fromReader } from "./load";

vi.mock("@/lib/api/cached", () => ({ cachedBrief: async () => null }));

const at = "2026-12-23T19:30:00.000Z";
const event = {
  id: "cve-1", url: "https://securitythreatpulse.com/events/cve-1", title: "Archived flaw", verdict: "act_now", tier: "today", rankScore: 1,
  ladder: { exploited: "confirmed" }, cves: [], vendor: null, product: null, summary: null,
  category: { id: "x", label: "X", why: "Why", doThis: "Patch" },
  firstSeenAt: at, updatedAt: at, newestEvidenceAt: at, lastSignalAt: at,
};
const list = JSON.stringify({ snapshotAt: "2026-12-23T19:38:00.000Z", events: [event] });
const status = JSON.stringify({ lastCompleteAt: at });
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

function serve(events: string) {
  const files: Record<string, string> = {
    "manifest.json": JSON.stringify({ files: { "events.json": { sha256: hash(list) }, "status.json": { sha256: hash(status) } } }),
    "events.json": events,
    "status.json": status,
  };
  vi.stubGlobal("fetch", async (url: string) => new Response(files[url.split("/").pop()!]));
}
const read = () => createBriefReader({ live: async () => { throw new Error("quota"); }, publication: loadSnapshot })();

describe("board brief source during a database outage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is a dated archive with the last complete run as its as-of", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serve(list);
    const source = fromReader((await read())!);
    expect(source).toMatchObject({ mode: "archive", asOf: at, archivedAt: "2026-12-23T19:38:00.000Z" });
    expect(source.priorities).toMatchObject([{ title: "Archived flaw", links: [{ url: event.url }] }]);
    expect(caveatLine(source)).toContain("NOT CURRENT");
  });

  it("gives nothing when the archive does not match its manifest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serve(list.replace("Archived flaw", "Altered flaw"));
    expect(await read()).toBeNull();
  });
});
