import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { loadBriefSource } from "@/lib/brief/load";
import { pageMeta } from "@/lib/site";
import { BriefBuilder } from "./BriefBuilder";

export const metadata: Metadata = pageMeta({ title: "Board brief", description: "A printable weekly summary for boards and executives.", path: "/brief" });

export default async function BriefPage() {
  // Rendered for each request, so no stored page can outlive the data. The reads behind it are cached and shared.
  await connection();
  const source = await loadBriefSource();
  return (
    <div className="brief-wrap min-h-screen bg-[#e6eaee] px-3 py-6 sm:px-6">
      <a href="#main" className="skip-link no-print">
        Skip to content
      </a>
      <nav aria-label="Board brief" className="no-print mx-auto mb-4 flex max-w-[816px]">
        <Link href="/" className="font-mono text-[13px] tracking-[0.06em] text-[#0b5c94]">← BACK TO THIS WEEK</Link>
      </nav>
      {source ? (
        <BriefBuilder source={source} />
      ) : (
        <main id="main" className="brief-sheet mx-auto box-border w-full max-w-[816px] px-5 py-8">
          <h1 className="m-0 text-xl font-bold">The board brief is unavailable</h1>
          <p>The database is not answering and no archive copy could be checked. Please try again later.</p>
        </main>
      )}
    </div>
  );
}
