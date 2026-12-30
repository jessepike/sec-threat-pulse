import { beforeEach, describe, expect, it, vi } from "vitest";

const updateTag = vi.fn();
vi.mock("next/cache", () => ({ updateTag, revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/admin/session", () => ({ requireAdmin: async () => ({ login: "owner" }) }));
vi.mock("@/lib/admin/audit", () => ({ writeAudit: vi.fn(), auditInsert: vi.fn() }));
vi.mock("@/lib/admin/override", () => ({ applyOverride: vi.fn(), clearOverride: vi.fn(), validateOverride: (v: object) => ({ ok: true, value: v }), validateReason: (v: string) => ({ ok: true, value: v }) }));

/** Every query resolves to one event that has an override. */
const event = { id: "e1", title: "T", titleOverride: null, ladder: {}, rulesVersion: "v3", verdict: "watch", overrideVerdict: "low" };
const query: unknown = new Proxy(function () {}, {
  get: (_t, k) => (k === "then" ? (done: (rows: unknown[]) => void) => done([event]) : query),
  apply: () => query,
});
vi.mock("@/lib/db/client", async () => ({ getDb: () => query, schema: await import("@/lib/db/schema") }));

const actions = await import("./actions");
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

beforeEach(() => updateTag.mockClear());

describe("admin changes expire cached public reads", () => {
  it.each([
    ["hide", () => actions.setHiddenAction(form({ id: "e1", hidden: "true" }))],
    ["unhide", () => actions.setHiddenAction(form({ id: "e1", hidden: "false" }))],
    ["rename", () => actions.renameEventAction(form({ id: "e1", title: "New title" }))],
    ["merge", () => actions.mergeEventsAction(form({ id: "e1", into: "e2" }))],
    ["override", () => actions.overrideVerdictAction(form({ id: "e1", verdict: "low", reason: "why" }))],
    ["clear override", () => actions.clearOverrideAction(form({ id: "e1", reason: "why" }))],
  ])("after %s", async (_what, act) => {
    await expect(act()).rejects.toThrow(/redirect .*ok=/);
    expect(updateTag.mock.calls.map((c) => c[0])).toEqual(["stp", "stp-snapshot"]);
  });
});
