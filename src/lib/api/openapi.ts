import { SITE_URL } from "@/lib/site";
import { API_VERSION, DEPRECATION_POLICY_URL, RATE_LIMIT } from "./v1";
import { API_ERROR_CODES, API_DOCS_URL } from "./errors";

/**
 * OpenAPI 3.1 for the public API. One Event schema is shared by the list, the detail and the MCP
 * tools, so an agent can validate every response against it. Kept by hand: when a field changes in
 * lib/api/v1.ts, change it here in the same pull request (v1.test.ts checks the two agree).
 */

const rungState = { type: "string", enum: ["confirmed", "reported", "none"] } as const;
const dateOnly = { type: "string", format: "date", description: "YYYY-MM-DD" } as const;
const nullable = <T extends object>(schema: T) => ({ oneOf: [schema, { type: "null" }] });

export const SCHEMAS = {
  Verdict: { type: "string", enum: ["act_now", "watch", "low"], description: "From the published rules. Never a model's opinion." },
  Ladder: {
    type: "object",
    description: "The evidence ladder. Each rung is confirmed, reported or none.",
    properties: { talk: rungState, exposure: rungState, attempts: rungState, exploited: rungState, damage: rungState },
    required: ["talk", "exposure", "attempts", "exploited", "damage"],
  },
  AffectedProduct: {
    type: "object",
    properties: {
      vendorKey: { type: "string" },
      productKey: { type: "string" },
      vendor: { type: "string", description: "Display name, for example Fortinet." },
      product: { type: "string", description: "Display name, for example FortiOS. Empty when only the vendor is known." },
      slug: { type: "string", description: "Filter key, for example fortinet/fortios." },
      kind: { type: "string", enum: ["direct", "embedded"], description: "direct: the vulnerable software. embedded: a product that ships the component, from a sourced table." },
      via: { type: "string", description: "For embedded products, the component they ship." },
      ref: { type: "string", format: "uri", description: "For embedded products, the page that names them." },
      evidence: { type: "array", items: { type: "string", enum: ["cpe", "kev", "cna", "table"] } },
    },
    required: ["vendorKey", "productKey", "vendor", "product", "slug", "kind", "evidence"],
  },
  Category: {
    type: "object",
    properties: { id: { type: "string" }, label: { type: "string" }, why: { type: "string" }, doThis: { type: "string" } },
    required: ["id", "label", "why", "doThis"],
  },
  ClockPoint: {
    type: "object",
    properties: { date: dateOnly, label: { type: "string", description: "What set the date." }, url: { type: "string", format: "uri" } },
    required: ["date", "label"],
  },
  Clock: {
    type: "object",
    description: "Dates practitioners rank by. A missing key means the date is not known.",
    properties: {
      disclosed: { $ref: "#/components/schemas/ClockPoint" },
      exploitCode: { $ref: "#/components/schemas/ClockPoint" },
      firstReport: { $ref: "#/components/schemas/ClockPoint" },
      kevListed: { $ref: "#/components/schemas/ClockPoint" },
      kevDue: { $ref: "#/components/schemas/ClockPoint" },
      daysToFirstReport: { type: "integer" },
      daysToKev: { type: "integer" },
    },
  },
  Evidence: {
    type: "object",
    properties: {
      rung: { type: "string" },
      strength: { type: "string", enum: ["confirmed", "reported", "claimed", "quoted"] },
      title: { type: "string" },
      url: { type: "string", format: "uri" },
      publishedAt: nullable({ type: "string", format: "date-time" }),
      source: { type: "object", properties: { id: { type: "string" }, name: nullable({ type: "string" }), attribution: nullable({ type: "string" }) }, required: ["id"] },
    },
    required: ["rung", "strength", "title", "url", "publishedAt", "source"],
  },
  Event: {
    type: "object",
    properties: {
      id: { type: "string", description: "Stable slug. Early (pre-listing) events start with early-." },
      url: { type: "string", format: "uri" },
      title: { type: "string" },
      verdict: { $ref: "#/components/schemas/Verdict" },
      verdictReason: nullable({ type: "string" }),
      tier: nullable({ type: "string", enum: ["today", "now"], description: "Tier inside Act now. \"today\" is the short list: exploitation confirmed in the last 14 days on an internet-facing product, or with ransomware use or public attack tools. Null below Act now and before rules v3." }),
      rankScore: nullable({ type: "integer", minimum: 0, maximum: 11, description: "Ranking score inside the verdict, higher first. Null before rules v3." }),
      rankWhy: nullable({ type: "array", items: { type: "string" }, description: "One plain line per ranking factor." }),
      rulesVersion: { type: "string" },
      ladder: { $ref: "#/components/schemas/Ladder" },
      untrackedRungs: { type: "array", items: { type: "string", enum: ["talk", "exposure", "attempts", "exploited", "damage"] }, description: "Rungs with no evidence that no source we use can fill yet. Read none there as unknown, not as nothing." },
      cves: { type: "array", items: { type: "string" } },
      vendor: nullable({ type: "string" }),
      product: nullable({ type: "string" }),
      affectedProducts: { type: "array", items: { $ref: "#/components/schemas/AffectedProduct" } },
      category: { $ref: "#/components/schemas/Category" },
      summary: nullable({ type: "string" }),
      cvss: nullable({ type: "number" }),
      epss: nullable({ type: "number", minimum: 0, maximum: 1 }),
      exploitMaturity: { type: "string", enum: ["none", "poc", "weaponized"] },
      kevListed: { type: "boolean" },
      kevDateAdded: nullable(dateOnly),
      kevDueDate: nullable(dateOnly),
      firstSeenAt: { type: "string", format: "date-time" },
      updatedAt: { type: "string", format: "date-time" },
      newestEvidenceAt: { type: "string", format: "date-time" },
      lastSignalAt: { type: ["string", "null"], format: "date-time", description: "Newest dated report of attacks, exploitation or damage, or null." },
    },
    required: ["id", "url", "title", "verdict", "verdictReason", "tier", "rankScore", "rankWhy", "rulesVersion", "ladder", "untrackedRungs", "cves", "vendor", "product", "affectedProducts", "category", "summary", "cvss", "epss", "exploitMaturity", "kevListed", "kevDateAdded", "kevDueDate", "firstSeenAt", "updatedAt", "newestEvidenceAt", "lastSignalAt"],
  },
  EventDetail: {
    allOf: [
      { $ref: "#/components/schemas/Event" },
      {
        type: "object",
        properties: {
          fix: nullable({ type: "string" }),
          clock: { $ref: "#/components/schemas/Clock" },
          ladderSources: { type: "object", additionalProperties: { type: "integer" }, description: "Distinct sources behind each rung." },
          evidence: { type: "array", items: { $ref: "#/components/schemas/Evidence" } },
          evidenceWithheld: { type: "integer", description: "Evidence items left out because their source's terms do not allow re-serving." },
        },
        required: ["fix", "clock", "ladderSources", "evidence", "evidenceWithheld"],
      },
    ],
  },
  Change: {
    type: "object",
    description: "One verdict or ladder change on a tracked event, with the state it replaced.",
    properties: {
      id: { type: "integer", description: "Stable, increasing." },
      eventId: { type: "string" },
      url: { type: "string", format: "uri" },
      title: { type: "string" },
      at: { type: "string", format: "date-time" },
      kind: { type: "string", enum: ["new", "verdict", "ladder", "admin"], description: "new: first seen. verdict: the verdict moved. ladder: a rung moved, verdict unchanged. admin: an STP override." },
      verdict: { $ref: "#/components/schemas/Verdict" },
      previousVerdict: nullable({ $ref: "#/components/schemas/Verdict" }),
      ladder: { $ref: "#/components/schemas/Ladder" },
      previousLadder: nullable({ $ref: "#/components/schemas/Ladder" }),
      rulesVersion: { type: "string" },
      reason: nullable({ type: "string" }),
    },
    required: ["id", "eventId", "url", "title", "at", "kind", "verdict", "previousVerdict", "ladder", "previousLadder", "rulesVersion", "reason"],
  },
  RecordCell: {
    type: "object",
    description: "Early calls (made before a KEV listing) and how they settled.",
    properties: {
      calls: { type: "integer" },
      right: { type: "integer", description: "Listed in KEV within the horizon." },
      wrong: { type: "integer", description: "The horizon passed with no listing." },
      pending: { type: "integer", description: "Not settled yet." },
      rate: { type: "number", description: "right / (right + wrong). Absent while nothing is settled." },
      ci: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "95% Wilson interval on rate." },
      medianLeadDays: { type: "number", description: "Median days from call to listing, right calls only." },
    },
    required: ["calls", "right", "wrong", "pending"],
  },
  ScoredCall: {
    type: "object",
    properties: {
      cveId: { type: "string" },
      eventId: { type: "string", description: "The event whose verdict made the call. May be hidden after a KEV event adopted it." },
      title: { type: "string" },
      url: nullable({ type: "string", format: "uri" }),
      rulesVersion: { type: "string" },
      calledOn: dateOnly,
      kevDate: nullable(dateOnly),
      outcome: { type: "string", enum: ["right", "wrong", "pending"] },
      leadDays: nullable({ type: "integer" }),
      settlesOn: nullable(dateOnly),
    },
    required: ["cveId", "eventId", "title", "url", "rulesVersion", "calledOn", "kevDate", "outcome", "leadDays", "settlesOn"],
  },
} as const;

/** RFC 9457 problem details, the body of every 4xx and 5xx answer from /api/v1. */
export const PROBLEM_SCHEMA = {
  type: "object",
  description: `RFC 9457 problem details, served as application/problem+json. Branch on code. Each code has a section at ${API_DOCS_URL}#errors.`,
  properties: {
    type: { type: "string", format: "uri", description: "The problem type: the code's section of the API docs." },
    title: { type: "string", description: "Short summary of the problem type." },
    status: { type: "integer", description: "The HTTP status code." },
    detail: { type: "string", description: "What went wrong with this request." },
    instance: { type: "string", description: "The path that was requested." },
    code: { type: "string", enum: Object.keys(API_ERROR_CODES), description: "Stable machine-readable error code." },
    hint: { type: "string", description: "How to fix the request or when to retry." },
    docs: { type: "string", format: "uri" },
    error: { type: "string", description: "Same text as detail. Kept for clients written against the first error shape." },
  },
  required: ["type", "title", "status", "detail", "code", "hint", "error"],
} as const;

const problemResponse = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } },
});

/** Fields the Event schema requires. v1.test.ts checks every one is produced by the API. */
export const EVENT_REQUIRED_FIELDS: readonly string[] = SCHEMAS.Event.required;

const envelope = (extra: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties: {
    apiVersion: { type: "string" },
    notice: { type: "string" },
    generatedAt: { type: "string", format: "date-time" },
    ...extra,
  },
  required: ["apiVersion", "notice", "generatedAt", ...required],
});

export function openApiDocument() {
  return {
    openapi: "3.1.0",
    info: {
      title: "Security Threat Pulse API",
      version: API_VERSION,
      summary: "Facts with sources; verdicts from published rules. Free, no key. Not advice.",
      description:
        "Every event sits on a five-rung evidence ladder. Verdicts (act_now, watch, low) come from versioned rules at " +
        `${SITE_URL}/methodology. Security Threat Pulse's own fields are CC BY 4.0 (attribute as "Security Threat Pulse, ${SITE_URL}"); ` +
        "evidence keeps each source's terms, and sources whose terms do not allow re-serving are withheld and counted. " +
        `Check ${SITE_URL}/status.json before trusting a reading. Responses are cached for five minutes. ` +
        `Errors are RFC 9457 problem details (application/problem+json) with a stable code; see the Problem schema. ` +
        `Fair use: about ${RATE_LIMIT.quota} requests per ${RATE_LIMIT.windowSeconds} seconds per client, published in the RateLimit-Policy header; a 503 carries Retry-After. ` +
        `Versioning: the major version is in the path (/api/v1). Fields may be added within v1; a field is never removed or renamed within v1. ` +
        `A deprecated endpoint answers with Deprecation and Sunset headers (RFC 9745, RFC 8594) at least 90 days before it is removed. Policy: ${DEPRECATION_POLICY_URL}.`,
      contact: { name: "Security Threat Pulse", url: `${SITE_URL}/about` },
      license: { name: "CC BY 4.0 (STP fields)", url: "https://creativecommons.org/licenses/by/4.0/" },
    },
    servers: [{ url: SITE_URL }],
    externalDocs: { description: "Security Threat Pulse API docs", url: API_DOCS_URL },
    paths: {
      "/api/v1/events": {
        get: {
          operationId: "listEvents",
          summary: "Events in display order: Act now first, newest evidence first within a verdict.",
          parameters: [
            { name: "verdict", in: "query", schema: { $ref: "#/components/schemas/Verdict" } },
            { name: "product", in: "query", schema: { type: "string", maxLength: 80 }, description: "Vendor, product, label or slug, for example fortinet/fortios or PAN-OS. Matches affectedProducts." },
            { name: "cve", in: "query", schema: { type: "string", pattern: "^CVE-\\d{4}-\\d{4,}$" } },
            { name: "since", in: "query", schema: { type: "string", format: "date-time" }, description: "Only events updated, or with new evidence, at or after this time. A changes feed." },
            { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 }, description: "50 events a page." },
          ],
          responses: {
            "200": {
              description: "One page of events.",
              content: {
                "application/json": {
                  schema: envelope(
                    {
                      filters: { type: "object" },
                      total: { type: "integer" },
                      page: { type: "integer" },
                      pages: { type: "integer" },
                      events: { type: "array", items: { $ref: "#/components/schemas/Event" } },
                    },
                    ["total", "page", "pages", "events"],
                  ),
                },
              },
            },
            "400": problemResponse("A filter value is malformed. The body says which."),
            "503": problemResponse("Data is not available right now."),
          },
        },
      },
      "/api/v1/events/{id}": {
        get: {
          operationId: "getEvent",
          summary: "One event with its clock, source counts, CISA's fix and dated, linked evidence.",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", pattern: "^[a-z0-9-]{3,120}$" } }],
          responses: {
            "200": { description: "The event.", content: { "application/json": { schema: envelope({ event: { $ref: "#/components/schemas/EventDetail" } }, ["event"]) } } },
            "404": problemResponse("Unknown event id."),
            "503": problemResponse("Data is not available right now."),
          },
        },
      },
      "/api/v1/changes": {
        get: {
          operationId: "listChanges",
          summary: "Verdict and ladder changes, newest first, each with the state it replaced. Default the last 7 days, at most 90. Same items as RSS at /events/changes.xml.",
          parameters: [
            { name: "since", in: "query", schema: { type: "string", format: "date-time" }, description: "Changes at or after this time. Default 7 days ago; values older than 90 days are raised to 90 days." },
            { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 }, description: "100 changes a page." },
          ],
          responses: {
            "200": {
              description: "One page of changes.",
              content: {
                "application/json": {
                  schema: envelope(
                    {
                      since: { type: "string", format: "date-time" },
                      total: { type: "integer" },
                      page: { type: "integer" },
                      pages: { type: "integer" },
                      changes: { type: "array", items: { $ref: "#/components/schemas/Change" } },
                    },
                    ["since", "total", "page", "pages", "changes"],
                  ),
                },
              },
            },
            "400": problemResponse("since is malformed."),
            "503": problemResponse("Data is not available right now."),
          },
        },
      },
      "/api/v1/export/events-{date}.{format}": {
        get: {
          operationId: "exportEvents",
          summary: "Dated bulk export of every event, CSV or JSON, with a license line. Only today (UTC) is generated here; earlier days are on the data branch. events-latest.csv redirects to today's file.",
          parameters: [
            { name: "date", in: "path", required: true, schema: { type: "string", pattern: "^(\\d{4}-\\d{2}-\\d{2}|latest)$" } },
            { name: "format", in: "path", required: true, schema: { type: "string", enum: ["csv", "json"] } },
          ],
          responses: {
            "200": {
              description: "The export. CSV columns are listed in the header row; arrays are joined with '; '. JSON carries license, rulesVersion and events.",
              content: {
                "text/csv": { schema: { type: "string" } },
                "application/json": { schema: envelope({ date: { type: "string", format: "date" }, rulesVersion: { type: "string" }, license: { type: "object" }, total: { type: "integer" }, events: { type: "array", items: { $ref: "#/components/schemas/Event" } } }, ["date", "rulesVersion", "license", "total", "events"]) },
              },
            },
            "302": { description: "events-latest.* redirects to today's dated file." },
            "404": problemResponse("Not today's date, or a name that is not events-YYYY-MM-DD.csv|json. The body points at the data branch."),
            "503": problemResponse("Data is not available right now."),
          },
        },
      },
      "/api/v1/brief": {
        get: {
          operationId: "getBrief",
          summary: "The week's short list: up to five Act now events in rank order (verdict, Act today tier, ranking score, newest evidence) with the first step for each, and one sentence for the week from fixed templates. The same list the home page leads with, unless `publication` is present: then it comes from the nightly snapshot and may be behind.",
          responses: {
            "200": {
              description: "The brief. `week` (the Monday, Pacific time) is its permanent id.",
              content: {
                "application/json": {
                  schema: envelope(
                    {
                      page: { type: "string", format: "uri" },
                      feed: { type: "string", format: "uri" },
                      snapshotAt: { type: "string", format: "date-time", description: "Set when the brief comes from the nightly snapshot." },
                      publication: {
                        type: "object",
                        description: "Set when the brief comes from the nightly snapshot.",
                        properties: {
                          snapshotAt: { type: "string", format: "date-time" },
                          dataAsOf: { type: ["string", "null"], format: "date-time", description: "Last complete source run inside the snapshot." },
                          ageSeconds: { type: "integer", minimum: 0 },
                          reason: { type: "string", enum: ["fresh", "database_unavailable"] },
                          coverage: { type: "object", properties: { events: { type: "integer" }, sourcesTotal: { type: ["integer", "null"] }, sourcesOk: { type: ["integer", "null"] } } },
                        },
                      },
                      asOf: { type: ["string", "null"], format: "date-time", description: "The last successful sync behind the data, null when unknown. `week` follows the data, so during an outage it can be an earlier week." },
                      stale: { type: "object", description: "Set on a cached database answer older than 30 minutes. It does not say the database is down.", properties: { reason: { type: "string", enum: ["cached_read"] }, ageSeconds: { type: "integer", minimum: 0 } } },
                      week: dateOnly,
                      weekOf: { type: "string" },
                      weekLine: { type: "string" },
                      rulesVersion: { type: "string" },
                      actNowRecent: { type: "integer", description: "Act now events with an attack, exploitation or damage report in the last 30 days." },
                      top: {
                        type: "array",
                        maxItems: 5,
                        items: { allOf: [{ $ref: "#/components/schemas/Event" }, { type: "object", properties: { rank: { type: "integer", minimum: 1, maximum: 5 }, doThis: { type: "string" } }, required: ["rank", "doThis"] }] },
                      },
                    },
                    ["asOf", "week", "weekOf", "weekLine", "rulesVersion", "actNowRecent", "top"],
                  ),
                },
              },
            },
            "503": problemResponse("Data is not available right now."),
          },
        },
      },
      "/api/v1/check-stack": {
        get: {
          operationId: "checkStack",
          summary: "Vendors or products in, the Act now and Watch events naming each one out, in rank order, up to 10 each.",
          parameters: [{ name: "products", in: "query", required: true, description: "Comma-separated, 1 to 25 names of 2 to 80 characters, for example Fortinet,PAN-OS,Ivanti.", schema: { type: "string" } }],
          responses: {
            "200": {
              description: "One result per product, in the order given.",
              content: {
                "application/json": {
                  schema: envelope(
                    {
                      products: { type: "array", items: { type: "string" } },
                      actNowTotal: { type: "integer", description: "Distinct Act now events across the whole stack." },
                      results: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: { query: { type: "string" }, matched: { type: "integer" }, actNow: { type: "integer" }, events: { type: "array", maxItems: 10, items: { $ref: "#/components/schemas/Event" } } },
                          required: ["query", "matched", "actNow", "events"],
                        },
                      },
                    },
                    ["products", "actNowTotal", "results"],
                  ),
                },
              },
            },
            "400": problemResponse("Missing or malformed products list."),
            "503": problemResponse("Data is not available right now."),
          },
        },
      },
      "/api/v1/track-record": {
        get: {
          operationId: "getTrackRecord",
          summary: "How early Act now calls held up: the live record (overall and per rules version, every scored call, KEV listings called first) and the backtest for every rules version.",
          responses: {
            "200": {
              description: "The track record.",
              content: {
                "application/json": {
                  schema: envelope(
                    {
                      method: { type: "object" },
                      rulesVersion: { type: "string" },
                      live: {
                        type: "object",
                        properties: {
                          since: dateOnly,
                          asOf: { type: "string", format: "date-time" },
                          actNow: {
                            type: "object",
                            properties: {
                              overall: { $ref: "#/components/schemas/RecordCell" },
                              byVersion: { type: "object", additionalProperties: { $ref: "#/components/schemas/RecordCell" } },
                              postConfirmation: { type: "integer", description: "Act now calls on or after the listing day. Not scored." },
                              calls: { type: "array", items: { $ref: "#/components/schemas/ScoredCall" } },
                            },
                            required: ["overall", "byVersion", "postConfirmation", "calls"],
                          },
                          watch: { type: "object", description: "Watch or higher calls, 90 day horizon." },
                          kevCoverage: { type: "object", description: "KEV listings since history began and how many had an Act now first." },
                        },
                        required: ["since", "asOf", "actNow", "watch", "kevCoverage"],
                      },
                      versions: { type: "array", items: { type: "object", description: "One rules version: release date, active flag, verdictsFrom, and its backtest (whole window, held-out, KEV listings called first, median lead)." } },
                    },
                    ["method", "rulesVersion", "live", "versions"],
                  ),
                },
              },
            },
            "503": problemResponse("Data is not available right now."),
          },
        },
      },
      "/api/v1/health": {
        get: {
          operationId: "getHealth",
          summary: "Last complete run, last attempt, per-source health, rules version and counts. Same document at /status.json.",
          responses: { "200": { description: "The site is ok or delayed." }, "503": { description: "The site is down: no complete run on record." } },
        },
      },
    },
    components: {
      schemas: { ...SCHEMAS, Problem: PROBLEM_SCHEMA },
      headers: {
        "RateLimit-Policy": { description: "The fair-use request budget (IETF draft-ietf-httpapi-ratelimit-headers).", schema: { type: "string", example: `"${RATE_LIMIT.policy}";q=${RATE_LIMIT.quota};w=${RATE_LIMIT.windowSeconds}` } },
        "Retry-After": { description: "Seconds to wait before retrying a 503.", schema: { type: "integer" } },
        Deprecation: { description: "Present only on a deprecated endpoint (RFC 9745): when it was deprecated.", schema: { type: "string" } },
        Sunset: { description: "Present only on a deprecated endpoint (RFC 8594): when it will stop answering.", schema: { type: "string" } },
      },
    },
  };
}
