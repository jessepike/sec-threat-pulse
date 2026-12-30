import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as string[]);
vi.mock("next/server", () => ({ connection: async () => void calls.push("connection") }));
vi.mock("@/lib/brief/load", () => ({ loadBriefSource: async () => (calls.push("load"), null) }));

describe("board brief page", () => {
  it("renders for each request, so a stored page cannot hide old data or an outage", async () => {
    const page = await import("./page");
    await page.default();
    expect(calls).toEqual(["connection", "load"]);
    expect("revalidate" in page).toBe(false);
  });
});
