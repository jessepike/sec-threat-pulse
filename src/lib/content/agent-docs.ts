import { API_ERROR_CODES } from "@/lib/api/errors";
import { RATE_LIMIT } from "@/lib/api/v1";
import { SITE_NAME, SITE_URL } from "@/lib/site";

/**
 * The developer pages: /developers, /docs/api, /mcp and /contact. Each is one Markdown document.
 * The HTML page renders it with lib/content/markdown.tsx and an agent that sends
 * Accept: text/markdown gets the same text, so the two cannot drift apart.
 */

export const GITHUB_URL = "https://github.com/jessepike/sec-threat-pulse";
export const CONTACT_EMAIL = "jp@jessepike.dev";

const ERROR_HELP: Record<keyof typeof API_ERROR_CODES, string> = {
  invalid_parameter: "A filter such as verdict, cve, since or products is malformed. detail names the parameter and the format it expects. Fix it and send the request again.",
  not_found: "The event id or export file name does not exist. List current ids with GET /api/v1/events, or search with the MCP tool search_events.",
  unknown_endpoint: "No endpoint lives at this /api address. Check the path against the endpoint table above or the OpenAPI document.",
  export_not_today: "Only today's dated export is built on request. The body carries today's date and a link to the data branch, whose git history has every earlier day.",
  data_unavailable: "The database did not answer and no snapshot could stand in. Wait for the seconds in Retry-After, then retry. Check /status.json for the site's state.",
};

const errorSections = (Object.keys(API_ERROR_CODES) as (keyof typeof API_ERROR_CODES)[])
  .map((code) => `### ${code}\n\nHTTP ${API_ERROR_CODES[code].status}. ${API_ERROR_CODES[code].title}. ${ERROR_HELP[code]}`)
  .join("\n\n");

export const API_DOCS_MD = `# ${SITE_NAME} API

The ${SITE_NAME} API lists security flaws and incidents on a five-rung evidence ladder, each with a verdict from published rules and a linked source for every fact. It is free, read only and needs no key.

## Quickstart

Get the week's short list:

\`\`\`
curl -s ${SITE_URL}/api/v1/brief
\`\`\`

List the events rated Act now, in rank order:

\`\`\`
curl -s "${SITE_URL}/api/v1/events?verdict=act_now"
\`\`\`

Check the products an organization runs:

\`\`\`
curl -s "${SITE_URL}/api/v1/check-stack?products=Fortinet,PAN-OS,Ivanti"
\`\`\`

## Authentication

None. Every endpoint is public and read only. There are no API keys, accounts or tokens. Responses allow cross-origin reads (Access-Control-Allow-Origin: *).

## Base URL and format

- Base URL: \`${SITE_URL}/api/v1\`
- Responses are JSON (UTF-8). Every success carries apiVersion, notice and generatedAt.
- Machine-readable description: [OpenAPI 3.1](${SITE_URL}/api/v1/openapi.json). One Event schema is shared by every response.
- Responses are cached for five minutes. The data is rebuilt every 30 minutes.

## Endpoints

| Method and path | What it returns |
|---|---|
| \`GET /api/v1/events\` | Events in rank order. Filters: verdict (act_now, watch, low), product, cve, since, page (50 a page). |
| \`GET /api/v1/events/{id}\` | One event: ladder, clock, sources per rung, verdict reason, fix and dated evidence. |
| \`GET /api/v1/brief\` | The week's short list: up to five Act now events with the first step for each. |
| \`GET /api/v1/check-stack?products=A,B\` | For up to 25 vendors or products, the Act now and Watch events that name each one. |
| \`GET /api/v1/changes?since=ISO\` | Every verdict or ladder change, newest first, with the state it replaced. |
| \`GET /api/v1/track-record\` | How early Act now calls held up, live and per rules version. |
| \`GET /api/v1/export/events-latest.csv\` | Today's events as CSV or JSON at a dated URL, with a license line. |
| \`GET /api/v1/health\` | Last complete run, per-source health and counts. Same as /status.json. |
| \`GET /api/v1/openapi.json\` | The OpenAPI document. |

## Example response

\`\`\`
curl -s "${SITE_URL}/api/v1/events?verdict=act_now&page=1"
{
  "apiVersion": "1",
  "notice": "Security Threat Pulse API v1. Free, no key. ...",
  "generatedAt": "2026-12-05T06:00:00.000Z",
  "total": 110, "page": 1, "pages": 3,
  "events": [ { "id": "...", "url": "${SITE_URL}/events/...", "verdict": "act_now", "tier": "today", "ladder": { "talk": "confirmed", "exposure": "none", "attempts": "confirmed", "exploited": "confirmed", "damage": "none" }, ... } ]
}
\`\`\`

## Errors

Every 4xx and 5xx answer from /api is an RFC 9457 problem details object, served as \`application/problem+json\`. Branch on \`code\`. \`hint\` says how to fix the request. \`error\` repeats \`detail\` for older clients.

\`\`\`
HTTP/1.1 400 Bad Request
Content-Type: application/problem+json

{
  "type": "${SITE_URL}/docs/api#invalid-parameter",
  "title": "A query parameter is missing or malformed",
  "status": 400,
  "detail": "verdict must be act_now, watch or low",
  "instance": "/api/v1/events",
  "code": "invalid_parameter",
  "hint": "Fix the parameter named in detail and retry.",
  "docs": "${SITE_URL}/docs/api",
  "error": "verdict must be act_now, watch or low"
}
\`\`\`

${errorSections}

## Rate limits

Fair use is about ${RATE_LIMIT.quota} requests per ${RATE_LIMIT.windowSeconds} seconds per client. Every response publishes it in the IETF RateLimit header fields:

\`\`\`
RateLimit-Policy: "${RATE_LIMIT.policy}";q=${RATE_LIMIT.quota};w=${RATE_LIMIT.windowSeconds}
RateLimit-Limit: ${RATE_LIMIT.quota}
\`\`\`

Responses are cached for five minutes, so polling faster than that returns the same data. To keep a copy in sync, poll /api/v1/changes with since set to your last read. If we ever have to throttle, the answer is HTTP 429 with a Retry-After header in seconds. A 503 also carries Retry-After.

## Versioning and deprecation

- The major version is in the path: \`/api/v1\`. The API-Version response header and the apiVersion field say which version answered.
- Within v1 we only add. New fields and new endpoints can appear at any time. A field is never removed, renamed or given a new meaning within v1. Ignore fields you do not know.
- A breaking change gets a new path, \`/api/v2\`, and v1 keeps answering alongside it.
- Before an endpoint or version is removed, its responses carry a \`Deprecation\` header (RFC 9745) and a \`Sunset\` header (RFC 8594) with the date it stops answering, at least 90 days ahead. The change is also announced in the [changelog on GitHub](${GITHUB_URL}/commits/main) and in this section.
- Every response links this policy with \`Link: <${SITE_URL}/docs/api#versioning-and-deprecation>; rel="deprecation"\`.
- Nothing is deprecated today.

## Other ways in

- [MCP server](${SITE_URL}/mcp): the same data as tools for AI agents, at ${SITE_URL}/api/mcp.
- [llms.txt](${SITE_URL}/llms.txt): an index for agents, with when to use this site.
- [Feeds](${SITE_URL}/events/feed.xml): RSS of Act now events, changes and corrections.
- [Bulk download](${GITHUB_URL}/tree/data): the nightly snapshot of every event as JSON.
- [Developer portal](${SITE_URL}/developers): quickstart and every tool in one place.

## License and terms

${SITE_NAME}'s own fields are CC BY 4.0. Attribute as "${SITE_NAME}, ${SITE_URL}". Evidence keeps each source's terms. Sources whose terms do not allow re-serving are withheld from the API and counted in evidenceWithheld. The data is information, not advice. See the [terms](${SITE_URL}/terms).
`;

export const MCP_MD = `# ${SITE_NAME} MCP server

The ${SITE_NAME} MCP server gives AI agents this week's exploited security flaws as tools. Each event comes with its evidence ladder, a verdict from published rules and a linked source for every fact. It is free, read only and needs no key.

## Connect

- Endpoint: \`${SITE_URL}/api/mcp\`
- Transport: Streamable HTTP (MCP protocol version 2025-06-18 or later)
- Authentication: none
- Registry name: \`com.securitythreatpulse/security-threat-pulse\` ([server.json](${GITHUB_URL}/blob/main/server.json))

Add it to a client that takes a JSON config:

\`\`\`
{
  "mcpServers": {
    "security-threat-pulse": { "type": "http", "url": "${SITE_URL}/api/mcp" }
  }
}
\`\`\`

With Claude Code:

\`\`\`
claude mcp add --transport http security-threat-pulse ${SITE_URL}/api/mcp
\`\`\`

## Tools

| Tool | Use it to |
|---|---|
| \`get_brief\` | Get the week's short list: up to five Act now events in rank order, with why each ranks there and the first step. |
| \`check_stack\` | Give the vendors or products an organization uses (up to 25) and get the Act now and Watch events that name each one. |
| \`list_events\` | List events by verdict, product, CVE or time, in rank order. |
| \`get_event\` | Get one event with its ladder, clock, sources per rung, verdict reason, fix and evidence. |
| \`search_events\` | Find events by CVE id, vendor or product name. |
| \`get_track_record\` | See how often early Act now calls were right, live and per rules version. |

## Try it

\`\`\`
curl -s ${SITE_URL}/api/mcp -H "content-type: application/json" -H "accept: application/json, text/event-stream" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
\`\`\`

## Good to know

- Results match the [REST API](${SITE_URL}/docs/api) field for field. The OpenAPI Event schema describes both.
- Cite the event page URL in each result and the date you read it.
- Verdicts come from published rules at [methodology](${SITE_URL}/methodology). No model picks a verdict.
- When the database is down, the tools answer from the nightly snapshot and say so.
`;

export const DEVELOPERS_MD = `# ${SITE_NAME} for developers

Everything ${SITE_NAME} publishes is open to code and agents: a REST API, an MCP server, feeds and a nightly bulk download. All of it is free and read only, with no key, account or sandbox needed. Production is safe to call directly because nothing can be written.

## Start here

1. Read the [API docs](${SITE_URL}/docs/api): endpoints, examples, errors, rate limits and versioning.
2. Load the [OpenAPI 3.1 document](${SITE_URL}/api/v1/openapi.json) into your client or agent.
3. Connect the [MCP server](${SITE_URL}/mcp) if you work with an AI agent.
4. Check [/status.json](${SITE_URL}/status.json) before trusting a reading.

## Quickstart

\`\`\`
curl -s ${SITE_URL}/api/v1/brief
curl -s "${SITE_URL}/api/v1/check-stack?products=Fortinet,Microsoft"
\`\`\`

## Tools

| Tool | Where |
|---|---|
| REST API | [${SITE_URL}/api/v1](${SITE_URL}/docs/api) |
| OpenAPI | [${SITE_URL}/api/v1/openapi.json](${SITE_URL}/api/v1/openapi.json) |
| MCP server | [${SITE_URL}/api/mcp](${SITE_URL}/mcp) |
| Command line | [security-threat-pulse on npm](https://www.npmjs.com/package/security-threat-pulse): \`npx security-threat-pulse brief\`, or install it and run \`stp\`. Node 20 or later. Source in [cli/](${GITHUB_URL}/tree/main/cli) |
| llms.txt | [${SITE_URL}/llms.txt](${SITE_URL}/llms.txt) and [llms-full.txt](${SITE_URL}/llms-full.txt) |
| RSS | [Act now](${SITE_URL}/events/feed.xml), [changes](${SITE_URL}/events/changes.xml), [weekly brief](${SITE_URL}/brief/feed.xml), [corrections](${SITE_URL}/corrections/feed.xml) |
| Bulk data | [data branch on GitHub](${GITHUB_URL}/tree/data), nightly JSON |
| Health | [/status.json](${SITE_URL}/status.json) |
| Source code | [GitHub](${GITHUB_URL}) |

## Keys, accounts and sandbox

There are none. Every endpoint is public. The API only reads, so you can build and test against production. The [OpenAPI document](${SITE_URL}/api/v1/openapi.json) lists every field, and the nightly snapshot gives you a fixed copy to test against offline.

## Every page as Markdown

Send \`Accept: text/markdown\` to the home page, this page, the API docs, the MCP page or any event page to get Markdown instead of HTML:

\`\`\`
curl -s -H "Accept: text/markdown" ${SITE_URL}/
\`\`\`

## Help

Write to [${CONTACT_EMAIL}](mailto:${CONTACT_EMAIL}) or open an issue on [GitHub](${GITHUB_URL}/issues). See [contact](${SITE_URL}/contact).
`;

export const CONTACT_MD = `# Contact

${SITE_NAME} is an independent project run by Jesse Pike. One person reads every message. We reply within 2 business days.

## Email

[${CONTACT_EMAIL}](mailto:${CONTACT_EMAIL}) is the one address for everything: questions, corrections, takedown requests, source owners, press and developers.

## Corrections

If something on the site is wrong, write with the page address and what is wrong. We fix factual errors, such as a wrong name, date or link, and log a dated entry on the public [corrections log](${SITE_URL}/corrections). The log never names the person who asked.

## Named organizations and takedown requests

We name an organization only when an official source names it, such as a regulatory filing, a breach notice or a government advisory. Public filings stay public, but we will add your organization's own statement or a link to it. Requests about a criminal leak-site claim are handled within 2 business days. Legal demands go to the owner. The full rules are on the [methodology page](${SITE_URL}/methodology#named-organizations-and-claims).

## Source owners

If we use your data and you want it credited differently, rate-limited or removed, write to us. Every source, its terms and how we use it are listed in the [source registry](${GITHUB_URL}/blob/main/docs/source-registry.md).

## Developers and agents

For the API, the MCP server and feeds, start at the [developer portal](${SITE_URL}/developers). Bugs and feature requests can also go to [GitHub issues](${GITHUB_URL}/issues).

## What we cannot help with

We cannot answer questions about an incident at your organization, give security, legal or insurance advice, or share indicators of compromise or exploit code. For an active incident, contact your incident response provider or your national CERT, such as [CISA](https://www.cisa.gov/report) in the United States.
`;

/** Markdown documents by public path. */
export const DOC_PAGES: Record<"/developers" | "/docs/api" | "/mcp" | "/contact", { md: string; description: string }> = {
  "/developers": { md: DEVELOPERS_MD, description: `The ${SITE_NAME} developer portal: REST API, MCP server, CLI, feeds and bulk data. Free, read only, no key.` },
  "/docs/api": { md: API_DOCS_MD, description: `${SITE_NAME} API docs: endpoints, examples, errors, rate limits and versioning. Free, read only, no key.` },
  "/mcp": { md: MCP_MD, description: `The ${SITE_NAME} MCP server: exploited security flaws and sourced verdicts as tools for AI agents. Free, no key.` },
  "/contact": { md: CONTACT_MD, description: `How to reach ${SITE_NAME}: corrections, takedown requests, source owners, press and developers.` },
};
