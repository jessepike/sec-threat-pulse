import { describe, expect, it, vi } from "vitest";
import { v1Error } from "@/lib/api/v1";

vi.mock("@/lib/api/cached", () => ({ cachedBrief: async () => null }));
vi.mock("@/lib/data", () => ({ getMode: () => "db", getHomeData: vi.fn() }));

const { GET: api } = await import("./route");
const { GET: rss } = await import("@/app/brief/feed.xml/route");

describe("brief unavailable", () => {
  it("keeps the API problem details and headers, and is never cached", async () => {
    const res = await api();
    const usual = v1Error("data_unavailable", "Data is not available right now.", { instance: "/api/v1/brief" });
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(await usual.json());
    usual.headers.set("cache-control", "no-store");
    expect([...res.headers]).toEqual([...usual.headers]);
  });

  it("is never cached as RSS", async () => {
    const res = await rss();
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
