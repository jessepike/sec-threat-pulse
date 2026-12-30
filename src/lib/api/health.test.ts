import { describe, expect, it } from "vitest";
import { assessEventsSync, assessHealth, type SourceHealth } from "@/lib/ingest/health";
import { planAlerts } from "../../../scripts/ops/plan-alerts.mjs";
import { buildHealth, describeHealthError, downReport, HEALTH_ERROR_REASONS, type HealthInput } from "./health";

const now = new Date("2026-11-08T12:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
const src = (id: string, state: SourceHealth["state"], lastSuccessAt: string | null = ago(10)): SourceHealth => ({ id, name: id, state, reason: state === "ok" ? "" : "Broken.", lastSuccessAt });

function input(over: Partial<HealthInput> = {}): HealthInput {
  return {
    sources: [src("cisa-kev", "ok"), src("epss", "ok"), src("vulncheck-kev", "unconfigured", null)],
    eventsSync: { id: "events-sync", name: "Event builder", state: "ok", reason: "", lastSuccessAt: ago(8) },
    eventsSyncAttemptAt: ago(8),
    sourcesAttemptAt: ago(3),
    database: { id: "database-size", name: "Database storage", state: "ok", reason: "" },
    counts: { act_now: 75, watch: 37, low: 0, total: 112 },
    newestEvidenceAt: ago(40),
    ...over,
  };
}

describe("buildHealth", () => {
  it("is ok when the events cron completed within the hour", () => {
    const r = buildHealth(input(), now);
    expect(r.state).toBe("ok");
    expect(r.lastCompleteAt).toBe(ago(8));
    expect(r.lastAttemptAt).toBe(ago(3));
    expect(r.nextRunDueAt).toBe(ago(8 - 30));
    expect(r.summary).toBe("Fresh. The last complete run was 8 minutes ago and every source is current.");
    expect(r.sources).toMatchObject({ total: 3, ok: 2, failing: 0, stale: 0, unconfigured: 1 });
    expect(r.rulesVersion).toBe("v3");
    expect(r.counts.total).toBe(112);
  });
  it("keeps the last complete time apart from the last attempt and reports delay", () => {
    const r = buildHealth(input({ eventsSync: { id: "events-sync", name: "Event builder", state: "stale", reason: "No success.", lastSuccessAt: ago(95) }, eventsSyncAttemptAt: ago(2) }), now);
    expect(r.state).toBe("delayed");
    expect(r.lastCompleteAt).toBe(ago(95));
    expect(r.lastAttemptAt).toBe(ago(2));
    expect(r.summary).toContain("95 minutes ago");
    expect(r.summary).toContain("last good data");
  });
  it("counts unhealthy sources in the summary without changing a fresh state", () => {
    const r = buildHealth(input({ sources: [src("cisa-kev", "ok"), src("nvd", "failing"), src("circl", "stale", ago(400))] }), now);
    expect(r.state).toBe("ok");
    expect(r.summary).toContain("2 of 3 sources need attention");
    expect(r.sources.list.map((s) => s.id)).toEqual(["circl", "cisa-kev", "nvd"]);
  });
  it("is down with no data and no completed run", () => {
    const r = downReport(now);
    expect(r.state).toBe("down");
    expect(r.counts.total).toBe(0);
    expect(r.lastCompleteAt).toBeNull();
  });
  it("never writes an em dash", () => {
    expect(JSON.stringify(buildHealth(input(), now))).not.toMatch(/—/);
  });
});

describe("stored errors in the public report", () => {
  // Built with the real health checks, so a change to how they word the stored error fails here.
  it("never publishes it, in the report or in the probe's alerts", () => {
    const lastError = "Failed query: select SECRET_SQL\nparams: SECRET_PARAM\n Last error: SECRET_AGAIN";
    const sources = assessHealth([{ id: "nvd", name: "NVD", intervalMinutes: 60, lastSuccessAt: null, lastError, recent: ["error", "error", "error"] }], now);
    const eventsSync = assessEventsSync({ failures: 3, lastError }, now);
    expect(sources[0].reason).toContain("SECRET_SQL");
    expect(eventsSync.reason).toContain("SECRET_SQL");
    const r = buildHealth(input({ sources, eventsSync }), now);
    expect(r.sources.list[0].reason).toBe("The last 3 runs failed.");
    expect(r.eventsSync.reason).toBe("The last 3 runs failed.");
    expect(JSON.stringify(r)).not.toContain("SECRET");
    const alerts = JSON.stringify(planAlerts(r, [], now));
    expect(alerts).toContain("The last 3 runs failed.");
    expect(alerts).not.toContain("SECRET");
  });
});

describe("describeHealthError", () => {
  const wrapped = (cause: unknown) => new Error("Failed query: select SECRET_SQL\nparams: SECRET_PARAM", { cause });

  it("finds a spent quota under nested wrappers", () => {
    const driver = new Error('Server error (HTTP status 402): {"message":"exceeded the data transfer quota","detail":"SECRET_PAYLOAD"}');
    expect(describeHealthError(wrapped(new Error("SECRET_WRAP", { cause: driver })))).toBe(HEALTH_ERROR_REASONS.quota);
    expect(describeHealthError(wrapped(new Error("Your project has exceeded the compute time quota.")))).toBe(HEALTH_ERROR_REASONS.quota);
  });

  it("does not infer a cause from a bare HTTP status", () => {
    for (const status of [402, 500]) {
      expect(describeHealthError(wrapped(new Error(`Server error (HTTP status ${status})`)))).toBe(HEALTH_ERROR_REASONS.unknown);
    }
  });

  it("reads an allowlisted connection error code, and no other", () => {
    const coded = (code: string) => wrapped(Object.assign(new Error("SECRET"), { code }));
    for (const code of ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "ETIMEDOUT", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]) {
      expect(describeHealthError(coded(code))).toBe(HEALTH_ERROR_REASONS.unreachable);
    }
    expect(describeHealthError(coded("SECRET_CODE"))).toBe(HEALTH_ERROR_REASONS.unknown);
  });

  it("reports an unreachable database without its host", () => {
    const e = wrapped(new Error("getaddrinfo ENOTFOUND SECRET_HOST.neon.tech via postgresql://u:SECRET@x/db"));
    expect(describeHealthError(e)).toBe(HEALTH_ERROR_REASONS.unreachable);
  });

  it("does not read a cause out of the query, its parameters or other input", () => {
    const misleading = new Error("Failed query: select 'exceeded the compute time quota'\nparams: ECONNREFUSED");
    const loop = new Error("SECRET_LOOP");
    loop.cause = loop;
    for (const e of [misleading, loop, new Error("SECRET quota 402"), "SECRET", { message: "SECRET" }, null, undefined]) {
      expect(describeHealthError(e)).toBe(HEALTH_ERROR_REASONS.unknown);
    }
  });
});
