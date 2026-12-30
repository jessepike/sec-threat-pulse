"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { fmtStamp } from "@/lib/data/format";
import { compareVisit, parseStored, VISIT_KEY, type Change, type Clock, type ShownRecord, type VisitView } from "@/lib/visit/since";

async function readClock(): Promise<Clock | null> {
  try {
    const res = await fetch("/api/visit-clock", { cache: "no-store", signal: AbortSignal.timeout(8000) });
    const c = (await res.json()) as Clock;
    return res.ok && Number.isFinite(c.now) ? c : null;
  } catch {
    return null;
  }
}

async function load(records: ShownRecord[]): Promise<VisitView> {
  const clock = await readClock();
  try {
    const { view, save } = compareVisit(parseStored(window.localStorage.getItem(VISIT_KEY)), records, clock);
    if (save) window.localStorage.setItem(VISIT_KEY, JSON.stringify(save));
    return view;
  } catch {
    // Storage refused (some private windows): no comparison.
    return { kind: "hidden" };
  }
}

/** False when the browser would not clear it. */
function forgetVisit(): boolean {
  try {
    window.localStorage.removeItem(VISIT_KEY);
    return true;
  } catch {
    return false;
  }
}

const FORGOTTEN = "Saved visit forgotten. The next time you open the home page, it saves a new one.";
const NOT_CLEARED = "Could not clear it. Clear this site's data in your browser.";
const LINK_BUTTON = "min-h-11 cursor-pointer border-0 bg-transparent p-0 text-sm underline hover:text-fg";

/** The same control for the privacy page, which works before the home page has anything to show. */
export function ForgetVisit() {
  const [said, setSaid] = useState("");
  return (
    <p>
      <button type="button" onClick={() => setSaid(forgetVisit() ? FORGOTTEN : NOT_CLEARED)} className={`${LINK_BUTTON} text-fg`}>
        Forget my visit
      </button>{" "}
      <span role="status">{said}</span>
    </p>
  );
}

type Shown = VisitView | { kind: "forgotten"; ok: boolean };

const BOX = "rounded border border-line bg-surface px-4 py-3 text-[15px] leading-normal text-fg-2 sm:px-5";

/** What moved on this page's list since the previous visit. Saved in the browser only. */
export function SinceLastVisit({ records }: { records: ShownRecord[] }) {
  const [view, setView] = useState<Shown>({ kind: "hidden" });
  const done = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    let live = true;
    void load(records).then((v) => live && setView(v));
    return () => {
      live = false;
    };
  }, [records]);
  useEffect(() => {
    if (view.kind === "forgotten") done.current?.focus();
  }, [view.kind]);

  const forget = () => setView({ kind: "forgotten", ok: forgetVisit() });
  const button = (
    <button type="button" onClick={forget} className={`${LINK_BUTTON} text-muted`}>
      Forget my visit
    </button>
  );

  if (view.kind === "hidden") return null;
  if (view.kind === "forgotten")
    return (
      <p ref={done} tabIndex={-1} role="status" className={`m-0 ${BOX}`}>
        {view.ok ? FORGOTTEN : NOT_CLEARED}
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
        {headline(n, gone)} since your visit on <time dateTime={at}>{fmtStamp(at)}</time>
      </h2>
      {n > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 font-mono text-xs font-bold tracking-[0.06em] text-accent">SHOW CHANGES</summary>
          <Changes list={changes} />
        </details>
      )}
      <div className="flex flex-wrap items-center gap-x-4 text-sm text-muted">
        {gone > 0 && (
          <span>
            {n > 0 ? `${gone} no longer listed. ` : ""}Leaving this list does not mean a flaw is fixed.
          </span>
        )}
        <Link href="/events" className="inline-flex min-h-11 items-center underline">
          All events
        </Link>
        {button}
      </div>
    </section>
  );
}

function headline(changed: number, gone: number): string {
  if (changed) return `${changed} listed ${changed === 1 ? "flaw" : "flaws"} changed`;
  if (gone) return `${gone} ${gone === 1 ? "flaw" : "flaws"} no longer listed`;
  return "No changes to listed flaws";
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
