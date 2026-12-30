import { describe, expect, it, vi } from "vitest";

const shared = { week: "2026-11-30", generatedAt: "2026-12-02T11:00:00.000Z", asOf: "2026-12-02T10:50:00.000Z", publication: { reason: "fresh" }, top: [] };
vi.mock("@/lib/api/cached", () => ({ cachedBrief: async () => shared, cachedCheckStack: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f }));

const { GET } = await import("./route");
const mcp = await import("@/app/api/mcp/route");

describe("brief over the API and MCP", () => {
  it("gives the same data and timestamps", async () => {
    const api = await (await GET()).json();
    const res = await mcp.POST(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_brief", arguments: {} } }),
      }),
    );
    const text = await res.text();
    const message = JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data:"))!.slice(5));
    const tool = JSON.parse(message.result.content[0].text);
    expect(api).toMatchObject(shared);
    expect(tool).toMatchObject(shared);
  });
});
