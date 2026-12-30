"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fmtStamp } from "@/lib/data/format";
import { compareVisit, parseStored, VISIT_KEY, type Change, type PageState, type VisitView } from "@/lib/visit/since";

function load(page: PageState): VisitView {
  try {
    const { view, save } = compareVisit(parseStored(window.localStorage.getItem(VISIT_KEY)), page, Date.now());
    if (save) window.localStorage.setItem(VISIT_KEY, JSON.stringify(save));
    return view;
  } catch {
    // Storage refused (some private windows): no comparison.
    return { kind: "hidden" };
  }
}

/** What moved, among the flaws this page showed this browser last time. Stored in the browser only. */
export function SinceLastVisit({ page }: { page: PageState }) {
  const [view, setView] = useState<VisitView>({ kind: "hidden" });
  useEffect(() => {
    queueMicrotask(() => setView(load(page)));
  }, [page]);

  if (view.kind === "hidden") return null;
  const box = "rounded border border-line bg-surface px-5 py-3 text-[15px] leading-normal text-fg-2";
  if (view.kind === "paused")
    return (
      <p className={`m-0 ${box}`}>
        <strong className="text-fg">Visit comparison paused.</strong> This copy of the page is not current, so we cannot say what changed. Your saved visit is kept.
      </p>
    );

  const { since, compared, gone, changes } = view;
  const n = changes.length;
  return (
    <section aria-labelledby="since-h" className={`flex flex-col gap-2 ${box}`}>
      <h2 id="since-h" className="m-0 text-[15px] font-semibold text-fg">
        {n === 0 ? "No change" : `${n} ${n === 1 ? "change" : "changes"}`} in the {compared} {compared === 1 ? "flaw" : "flaws"} on this page since your visit on{" "}
        <time dateTime={new Date(since).toISOString()}>{fmtStamp(new Date(since).toISOString())}</time>
      </h2>
      {n > 0 && (
        <details>
          <summary className="cursor-pointer py-2 font-mono text-xs font-bold tracking-[0.06em] text-accent">SHOW WHAT CHANGED AND WHAT TO DO</summary>
          <Changes list={changes} />
        </details>
      )}
      <p className="m-0 text-sm text-muted">
        {gone > 0 ? `${gone} shown then ${gone === 1 ? "is" : "are"} not on this page now. ` : ""}
        This covers only the flaws on this page, and is saved in this browser.{" "}
        <Link href="/events" className="underline">
          All events
        </Link>
      </p>
    </section>
  );
}

function Changes({ list }: { list: Change[] }) {
  return (
    <ul className="m-0 flex list-none flex-col p-0 [overflow-wrap:anywhere]">
      {list.map(({ record, what }) => (
        <li key={record.id} className="flex flex-col gap-0.5 border-t border-line-soft py-2">
          <Link href={record.href} className="py-1 font-display font-semibold text-fg no-underline hover:text-accent" aria-label={`${record.title}: see the evidence`}>
            {record.title} →
          </Link>
          <span className="font-mono text-xs tracking-[0.04em] text-muted">{what.join(" · ")}</span>
          {record.action && (
            <span>
              <span className="font-mono text-xs font-bold tracking-[0.08em] text-accent">DO THIS </span>
              {record.action}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
