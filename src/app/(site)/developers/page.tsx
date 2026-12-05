import type { Metadata } from "next";
import { DocPage } from "@/components/DocPage";
import { DOC_PAGES } from "@/lib/content/agent-docs";
import { pageMeta } from "@/lib/site";

export const metadata: Metadata = pageMeta({ title: "Developers: API, MCP server and CLI", description: DOC_PAGES["/developers"].description, path: "/developers" });

export default function Developers() {
  return <DocPage path="/developers" />;
}
