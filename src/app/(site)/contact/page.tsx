import type { Metadata } from "next";
import { DocPage } from "@/components/DocPage";
import { DOC_PAGES } from "@/lib/content/agent-docs";
import { pageMeta } from "@/lib/site";

export const metadata: Metadata = pageMeta({ title: "Contact", description: DOC_PAGES["/contact"].description, path: "/contact" });

export default function Contact() {
  return <DocPage path="/contact" />;
}
