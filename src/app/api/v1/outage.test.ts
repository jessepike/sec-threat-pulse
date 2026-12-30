import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { v1Error } from "@/lib/api/v1";
import { utcDate } from "@/lib/api/export";

const read = vi.hoisted(() => ({ db: vi.fn(), changes: vi.fn(), trackRecord: vi.fn(), events: vi.fn(), corrections: vi.fn() }));

vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn }));
vi.mock("@/lib/db/client", () => ({ getDb: read.db }));
vi.mock("@/lib/api/changes", async (real) => ({ ...(await real<object>()), apiChanges: read.changes }));
vi.mock("@/lib/track-record/cached", () => ({ cachedTrackRecord: read.trackRecord }));
vi.mock("@/lib/api/v1", async (real) => ({ ...(await real<object>()), apiAllEvents: read.events }));
vi.mock("@/lib/data", () => ({ getCorrections: read.corrections }));

const { GET: changes } = await import("./changes/route");
const { GET: trackRecord } = await import("./track-record/route");
const { GET: exportFile } = await import("./export/[file]/route");
const { GET: changesRss } = await import("@/app/(site)/events/changes.xml/route");
const { GET: correctionsRss } = await import("@/app/(site)/corrections/feed.xml/route");

const SECRET = "HTTP 402 secret-connection-detail";
const fail = async () => {
  throw new Error(SECRET);
};
const LOG_METHODS = ["error", "warn", "log", "info", "debug"] as const;
const request = (query = "") => new Request(`http://test/api/v1/changes${query}`);
const exportToday = () => {
  const file = `events-${utcDate()}.json`;
  return exportFile(new Request(`http://test/api/v1/export/${file}`), { params: Promise.resolve({ file }) });
};

beforeEach(() => {
  read.db.mockReturnValue({});
  for (const method of LOG_METHODS) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.values(read).forEach((f) => f.mockReset());
});

/** The route logs its own fixed line and nothing from the error, in any argument. */
function expectLogged(line: string) {
  const calls = LOG_METHODS.flatMap((method) => vi.mocked(console[method]).mock.calls);
  expect(calls).toContainEqual([line]);
  expect(inspect(calls, { depth: null, showHidden: true })).not.toContain(SECRET);
}

/** The API's usual problem response, changed only to forbid caching. */
async function expectProblem(res: Response, instance: string) {
  const usual = v1Error("data_unavailable", "Data is not available right now.", { instance });
  usual.headers.set("cache-control", "no-store");
  expect(res.status).toBe(503);
  expect([...res.headers]).toEqual([...usual.headers]);
  expect(res.headers.get("retry-after")).toBe("300");
  expect(await res.json()).toEqual(await usual.json());
}

async function expectPlain(res: Response, retryAfter: string) {
  expect(res.status).toBe(503);
  expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("retry-after")).toBe(retryAfter);
  expect(await res.text()).not.toContain(SECRET);
}

describe("database outage", () => {
  it("answers /api/v1/changes with an uncached problem", async () => {
    read.changes.mockImplementation(fail);
    await expectProblem(await changes(request()), "/api/v1/changes");
    expectLogged("[stp] changes: the database read failed.");
  });

  it("still rejects a bad parameter", async () => {
    read.changes.mockImplementation(fail);
    expect((await changes(request("?since=nonsense"))).status).toBe(400);
    expect(read.changes).not.toHaveBeenCalled();
  });

  it("answers /api/v1/track-record with an uncached problem", async () => {
    read.trackRecord.mockImplementation(fail);
    await expectProblem(await trackRecord(), "/api/v1/track-record");
    expectLogged("[stp] track record: the database read failed.");
    read.trackRecord.mockResolvedValue(null);
    await expectProblem(await trackRecord(), "/api/v1/track-record");
  });

  it("does not publish an empty changes feed", async () => {
    read.changes.mockImplementation(fail);
    await expectPlain(await changesRss(), "300");
    expectLogged("[stp] changes feed: the database read failed.");
  });

  it("answers the changes feed with 503 when there is no database client", async () => {
    read.db.mockReturnValue(null);
    await expectPlain(await changesRss(), "300");
    expect(read.changes).not.toHaveBeenCalled();
  });

  it("still serves a genuinely empty changes feed", async () => {
    read.changes.mockResolvedValue({ changes: [] });
    const res = await changesRss();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=300, stale-while-revalidate=3600");
    const xml = await res.text();
    expect(xml).toContain("<rss");
    expect(xml).not.toContain("<item>");
  });

  it("is never cached as the corrections feed", async () => {
    read.corrections.mockResolvedValue({ rows: [], unavailable: true });
    await expectPlain(await correctionsRss(), "1800");
  });

  it("is never cached as the daily export", async () => {
    for (const events of [fail, async () => null]) {
      read.events.mockImplementation(events);
      const res = await exportToday();
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("retry-after")).toBeTruthy();
      expect(await res.text()).not.toContain(SECRET);
    }
    expectLogged("[stp] export: the database read failed.");
  });
});
