import { describe, expect, it } from "vitest";
import { API_ERROR_CODES, apiError, problem, problemType } from "./errors";
import { API_HEADERS, v1Error } from "./v1";
import { openApiDocument } from "./openapi";

describe("API errors", () => {
  it("builds RFC 9457 problem details with a code, a hint and the legacy error string", () => {
    const p = problem("invalid_parameter", "verdict must be act_now, watch or low", { instance: "/api/v1/events" });
    expect(p).toMatchObject({
      type: "https://securitythreatpulse.com/docs/api#invalid-parameter",
      title: API_ERROR_CODES.invalid_parameter.title,
      status: 400,
      detail: "verdict must be act_now, watch or low",
      instance: "/api/v1/events",
      code: "invalid_parameter",
      docs: "https://securitythreatpulse.com/docs/api",
      error: "verdict must be act_now, watch or low",
    });
    expect(p.hint.length).toBeGreaterThan(10);
  });
  it("answers application/problem+json with the status of its code", async () => {
    const r = v1Error("not_found", "Unknown event id: x.");
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type")).toBe("application/problem+json");
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const body = await r.json();
    expect(body.code).toBe("not_found");
    expect(typeof body.error).toBe("string");
  });
  it("tells a client when to retry a 503", () => {
    const r = apiError("data_unavailable", "Data is not available right now.");
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("300");
    expect(apiError("data_unavailable", "x", { headers: { "Retry-After": "1800" } }).headers.get("retry-after")).toBe("1800");
  });
  it("every code has a section in the API docs and an entry in the OpenAPI document", async () => {
    const { API_DOCS_MD } = await import("@/lib/content/agent-docs");
    const doc = openApiDocument();
    const enumCodes = (doc.components.schemas.Problem.properties.code as { enum: string[] }).enum;
    for (const code of Object.keys(API_ERROR_CODES)) {
      expect(API_DOCS_MD).toContain(`### ${code}`);
      expect(enumCodes).toContain(code);
      expect(problemType(code as keyof typeof API_ERROR_CODES)).toMatch(/#[a-z-]+$/);
    }
  });
});

describe("API headers", () => {
  it("publish the rate-limit policy, the version and the deprecation policy", () => {
    expect(API_HEADERS["RateLimit-Policy"]).toBe('"fair-use";q=60;w=60');
    expect(API_HEADERS["API-Version"]).toBe("1");
    expect(API_HEADERS.Link).toContain('rel="deprecation"');
    expect(API_HEADERS.Link).toContain('rel="service-desc"');
  });
});
