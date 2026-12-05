import { ProsePage } from "./prose";
import { parseMarkdown, renderBlocks, splitTitle } from "@/lib/content/markdown";
import { DOC_PAGES } from "@/lib/content/agent-docs";

/**
 * A developer page rendered from its Markdown source in lib/content/agent-docs.ts. The first
 * paragraph is the intro. Agents that ask for text/markdown get the same source.
 */
export function DocPage({ path, badge = null }: { path: keyof typeof DOC_PAGES; badge?: string | null }) {
  const { title, rest } = splitTitle(parseMarkdown(DOC_PAGES[path].md));
  const [first, ...body] = rest;
  const intro = first?.type === "paragraph" ? first.text : "";
  return (
    <ProsePage title={title ?? ""} intro={intro} badge={badge} footer="LAST UPDATED DEC 5, 2026 · PRE-LAUNCH PREVIEW">
      <div className="md">{renderBlocks(first?.type === "paragraph" ? body : rest)}</div>
    </ProsePage>
  );
}
