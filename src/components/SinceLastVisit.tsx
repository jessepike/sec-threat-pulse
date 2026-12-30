"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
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

type Shown = VisitView | { kind: "forgotten"; ok: boolean };

const BOX = "rounded border border-line bg-surface px-4 py-3 text-[15px] leading-normal text-fg-2 sm:px-5";

/** What moved on this page's list since the previous visit. Saved in the browser only. */
export function SinceLastVisit({ page }: { page: PageState }) {
  const [view, setView] = useState<Shown>({ kind: "hidden" });
  const done = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    queueMicrotask(() => setView(load(page)));
  }, [page]);
  useEffect(() => {
    if (view.kind === "forgotten") done.current?.focus();
  }, [view.kind]);

  const forget = () => {
    let ok = true;
    try {
      window.localStorage.removeItem(VISIT_KEY);
    } catch {
      ok = false;
    }
    setView({ kind: "forgotten", ok });
  };
  const button = (
    <button type="button" onClick={forget} className="min-h-11 cursor-pointer border-0 bg-transparent p-0 text-sm text-muted underline hover:text-fg">
      Forget my visit
    </button>
  );

  if (view.kind === "hidden") return null;
  if (view.kind === "forgotten")
    return (
      <p ref={done} tabIndex={-1} role="status" className={`m-0 ${BOX}`}>
        {view.ok ? "Saved visit forgotten." : "Could not clear it. Clear this site's data in your browser."}
      </p>
    );
  if (view.kind === "paused")
    return (
      <div className={`flex flex-wrap items-center gap-x-4 ${BOX}`}>
        <span>Visit comparison paused: this page is not current.</span>
        {button}
      </div>
    );

  const { since, gone, changes } = view;
  const n = changes.length;
  const at = new Date(since).toISOString();
  return (
    <section aria-labelledby="since-h" className={`flex flex-col gap-1 ${BOX}`}>
      <h2 id="since-h" className="m-0 text-[15px] font-semibold text-fg">
        {n === 0 ? "No changes to listed flaws" : `${n} listed ${n === 1 ? "flaw" : "flaws"} changed`} since your visit on <time dateTime={at}>{fmtStamp(at)}</time>
      </h2>
      {n > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 font-mono text-xs font-bold tracking-[0.06em] text-accent">SHOW CHANGES</summary>
          <Changes list={changes} />
        </details>
      )}
      <div className="flex flex-wrap items-center gap-x-4 text-sm text-muted">
        {gone > 0 && <span>{gone} no longer listed.</span>}
        <Link href="/events" className="inline-flex min-h-11 items-center underline">
          All events
        </Link>
        {button}
      </div>
    </section>
  );
}

/** Flaws that share a first step sit together, and the step is written once. */
function Changes({ list }: { list: Change[] }) {
  const groups = new Map<string, Change[]>();
  for (const c of list) groups.set(c.record.action, [...(groups.get(c.record.action) ?? []), c]);
  return (
    <div className="flex flex-col [overflow-wrap:anywhere]">
      {[...groups].map(([action, items]) => (
        <div key={action} className="border-t border-line-soft py-2">
          <ul className="m-0 flex list-none flex-col p-0">
            {items.map(({ record, what }) => (
              <li key={record.id} className="flex flex-col pb-1">
                <Link href={record.href} className="py-2 font-display font-semibold text-fg no-underline hover:text-accent" aria-label={`${record.title}: see the evidence`}>
                  {record.title} →
                </Link>
                <span className="font-mono text-xs tracking-[0.04em] text-muted">{what.join(" · ")}</span>
              </li>
            ))}
          </ul>
          {action && (
            <p className="m-0">
              <span className="font-mono text-xs font-bold tracking-[0.08em] text-accent">DO THIS </span>
              {action}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
