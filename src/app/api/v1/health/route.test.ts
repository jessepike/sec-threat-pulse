import { beforeEach, describe, expect, it, vi } from "vitest";
import { HEALTH_ERROR_REASONS } from "@/lib/api/health";
import { GET as statusGet } from "@/app/status.json/route";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ loadHealth: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("@/lib/api/health-db", () => ({ loadHealth: mocks.loadHealth }));
vi.mock("@/lib/fallback/snapshot", () => ({ loadSnapshot: mocks.loadSnapshot }));

const failure = new Error("Failed query: select SECRET_SQL\nparams: SECRET_PARAM", {
  cause: new Error('Server error (HTTP status 402): {"message":"exceeded the compute time quota","host":"SECRET.neon.tech"}'),
});

beforeEach(() => {
  mocks.loadHealth.mockReset().mockRejectedValue(failure);
  mocks.loadSnapshot.mockReset();
});

describe.each([
  ["/api/v1/health", GET],
  ["/status.json", statusGet],
])("%s when the database fails", (_path, get) => {
  it("is delayed on the snapshot, with its real times and a fixed reason", async () => {
    mocks.loadSnapshot.mockResolvedValue({ snapshotAt: "2026-12-29T03:00:00Z", events: [], status: { lastCompleteAt: "2026-12-23T19:00:00Z" } });
    const res = await get();
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).not.toContain("SECRET");
    expect(JSON.parse(body)).toMatchObject({
      state: "delayed",
      lastCompleteAt: "2026-12-23T19:00:00Z",
      lastAttemptAt: null,
      fallback: { snapshotAt: "2026-12-29T03:00:00Z", reason: HEALTH_ERROR_REASONS.quota },
      eventsSync: { state: "failing", reason: HEALTH_ERROR_REASONS.quota },
    });
  });

  it("is down without a snapshot, with a fixed reason", async () => {
    mocks.loadSnapshot.mockRejectedValue(new Error("SECRET_SNAPSHOT"));
    const res = await get();
    const body = await res.text();
    expect(res.status).toBe(503);
    expect(body).not.toContain("SECRET");
    expect(JSON.parse(body)).toMatchObject({ state: "down", summary: `The health check failed: ${HEALTH_ERROR_REASONS.quota}.` });
  });
});
