import type { Metadata } from "next";
import { DocPage } from "@/components/DocPage";
import { DOC_PAGES } from "@/lib/content/agent-docs";
import { pageMeta } from "@/lib/site";

export const metadata: Metadata = pageMeta({ title: "API docs", description: DOC_PAGES["/docs/api"].description, path: "/docs/api" });

export default function ApiDocs() {
  return <DocPage path="/docs/api" />;
}
