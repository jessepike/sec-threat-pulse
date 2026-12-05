import { API_HEADERS, v1Error, API_NOTICE, API_VERSION, STACK_MAX_PRODUCTS, parseStack } from "@/lib/api/v1";
import { cachedCheckStack } from "@/lib/api/cached";

export const dynamic = "force-dynamic";

/** Vendors or products in, the Act now and Watch events naming each one out. */
export async function GET(req: Request) {
  const products = parseStack(new URL(req.url).searchParams.get("products"));
  if (!products)
    return v1Error(
      "invalid_parameter",
      `Give products as a comma-separated list of 1 to ${STACK_MAX_PRODUCTS} vendor or product names, 2 to 80 characters each, for example ?products=Fortinet,PAN-OS,Ivanti.`,
      { instance: "/api/v1/check-stack" },
    );
  const data = await cachedCheckStack(products);
  if (!data) return v1Error("data_unavailable", "Data is not available right now.", { instance: "/api/v1/check-stack" });
  return Response.json({ apiVersion: API_VERSION, notice: API_NOTICE, generatedAt: new Date().toISOString(), products, ...data }, { headers: API_HEADERS });
}
