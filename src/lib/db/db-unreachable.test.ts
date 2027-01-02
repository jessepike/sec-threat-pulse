import { describe, expect, it } from "vitest";
import { isUnreachable } from "../../../scripts/db-unreachable.mjs";

const wrap = (inner: unknown) => Object.assign(new Error('Failed query: CREATE SCHEMA IF NOT EXISTS "drizzle"\nparams: '), { cause: inner });

describe("isUnreachable", () => {
  it("sees a network failure through Drizzle's wrapper", () => {
    expect(isUnreachable(wrap(new Error("Error connecting to database: TypeError: fetch failed")))).toBe(true);
  });
  it("sees a spent Neon compute quota", () => {
    expect(isUnreachable(wrap(new Error("Your account or project has exceeded the compute time quota. Upgrade your plan to increase limits.")))).toBe(true);
  });
  it("sees Neon's plain quota message with HTTP 402 (Dec 15, 2026)", () => {
    expect(isUnreachable(wrap(new Error('Server error (HTTP status 402): {"message":"Your account or project has exceeded the quota. Upgrade your plan to increase limits."}')))).toBe(true);
  });
  it("sees a socket error code", () => {
    expect(isUnreachable(wrap(Object.assign(new Error("connect failed"), { code: "ECONNREFUSED" })))).toBe(true);
  });
  it("sees a postgres.js connect timeout", () => {
    expect(isUnreachable(Object.assign(new Error("write CONNECT_TIMEOUT aws-0-us-east-1.pooler.supabase.com:6543"), { code: "CONNECT_TIMEOUT" }))).toBe(true);
  });
  it("does not treat a failed migration as unreachable", () => {
    expect(isUnreachable(wrap(Object.assign(new Error('relation "events" does not exist'), { code: "42P01" })))).toBe(false);
    expect(isUnreachable(wrap(new Error('column "title_override" of relation "events" already exists')))).toBe(false);
  });
  it("does not treat an auth failure as unreachable", () => {
    expect(isUnreachable(wrap(new Error("password authentication failed for user 'stp'")))).toBe(false);
  });
});
