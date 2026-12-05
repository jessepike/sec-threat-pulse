import { SITE_URL } from "@/lib/site";

/**
 * One error shape for the public API: RFC 9457 problem details (application/problem+json) with
 * three extension members. `code` is a stable machine-readable name, `hint` says how to fix the
 * request, and `error` repeats `detail` for clients written against the first error shape, which
 * was `{ "error": "<message>" }`. The OpenAPI document describes this as the Problem schema.
 */
export const API_ERROR_CODES = {
  invalid_parameter: { status: 400, title: "A query parameter is missing or malformed" },
  not_found: { status: 404, title: "No resource at this address" },
  unknown_endpoint: { status: 404, title: "No API endpoint at this address" },
  export_not_today: { status: 404, title: "Only today's export is generated here" },
  data_unavailable: { status: 503, title: "Data is not available right now" },
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_CODES;

export const API_DOCS_URL = `${SITE_URL}/docs/api`;

/** The problem type URI: the code's own section of the API docs. */
export const problemType = (code: ApiErrorCode) => `${API_DOCS_URL}#${code.replace(/_/g, "-")}`;

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  code: ApiErrorCode;
  hint: string;
  docs: string;
  error: string;
  [extra: string]: unknown;
}

const DEFAULT_HINTS: Record<ApiErrorCode, string> = {
  invalid_parameter: `Fix the parameter named in detail and retry. Parameters for every endpoint are in ${SITE_URL}/api/v1/openapi.json.`,
  not_found: "Check the id. List current ids with GET /api/v1/events, or search with the MCP tool search_events.",
  unknown_endpoint: `See the endpoint list at ${API_DOCS_URL} or ${SITE_URL}/api/v1/openapi.json.`,
  export_not_today: "Use events-latest.csv or .json for today, or the data branch for earlier days.",
  data_unavailable: `Retry after the number of seconds in Retry-After. ${SITE_URL}/status.json says whether the site is ok, delayed or down.`,
};

export function problem(code: ApiErrorCode, detail: string, opts: { hint?: string; instance?: string; extra?: Record<string, unknown> } = {}): Problem {
  const { status, title } = API_ERROR_CODES[code];
  return {
    type: problemType(code),
    title,
    status,
    detail,
    ...(opts.instance ? { instance: opts.instance } : {}),
    code,
    hint: opts.hint ?? DEFAULT_HINTS[code],
    docs: API_DOCS_URL,
    error: detail,
    ...opts.extra,
  };
}

/** Seconds a client should wait after a 503. The site rebuilds data every 30 minutes. */
export const RETRY_AFTER_SECONDS = 300;

/** A problem details response. `headers` adds to (and can override) the API's usual headers. */
export function apiError(
  code: ApiErrorCode,
  detail: string,
  opts: { hint?: string; instance?: string; extra?: Record<string, unknown>; headers?: Record<string, string>; base?: Record<string, string> } = {},
): Response {
  const body = problem(code, detail, opts);
  const headers: Record<string, string> = {
    ...(opts.base ?? {}),
    "Content-Type": "application/problem+json",
    ...(code === "data_unavailable" ? { "Retry-After": String(RETRY_AFTER_SECONDS) } : {}),
    ...opts.headers,
  };
  return new Response(JSON.stringify(body), { status: body.status, headers });
}
