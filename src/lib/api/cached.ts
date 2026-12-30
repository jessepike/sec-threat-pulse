import { unstable_cache } from "next/cache";
import { createBriefReader, LIVE_MAX_AGE_MS } from "./brief";
import { apiBrief, apiCheckStack } from "./v1";

/** The week's short list, shared by the API route, the MCP tool and the brief feed. */
export const cachedBrief = createBriefReader({
  live: apiBrief,
  cache: (read) => unstable_cache(read, ["api-v1-brief-live"], { revalidate: LIVE_MAX_AGE_MS / 1000, tags: ["stp"] }),
});

/** Stack checks, keyed by the sorted product list. */
const stackCached = unstable_cache((key: string) => apiCheckStack(key.split("\n")), ["api-v1-check-stack"], { revalidate: 1800, tags: ["stp"] });
export const cachedCheckStack = (products: string[]) => stackCached([...products].sort().join("\n")).then((r) => r && { ...r, results: products.map((q) => r.results.find((x) => x.query === q)!) });
