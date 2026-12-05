import type { Metadata } from "next";
import { DocPage } from "@/components/DocPage";
import { DOC_PAGES } from "@/lib/content/agent-docs";
import { pageMeta } from "@/lib/site";

export const metadata: Metadata = pageMeta({ title: "MCP server", description: DOC_PAGES["/mcp"].description, path: "/mcp" });

export default function McpPage() {
  return <DocPage path="/mcp" />;
}
