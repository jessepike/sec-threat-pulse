import { v1Error } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

/**
 * Any /api address that matches no endpoint answers with a JSON problem (RFC 9457), so an agent
 * never has to parse an HTML 404. Real endpoints are more specific routes and always win.
 */
function unknown(req: Request): Response {
  const path = new URL(req.url).pathname;
  return v1Error("unknown_endpoint", `There is no API endpoint at ${path}.`, { instance: path, headers: { "Cache-Control": "public, s-maxage=3600" } });
}

export const GET = unknown;
export const HEAD = unknown;
export const POST = unknown;
export const PUT = unknown;
export const PATCH = unknown;
export const DELETE = unknown;
