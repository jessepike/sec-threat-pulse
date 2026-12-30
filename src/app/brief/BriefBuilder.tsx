"use client";

import { useState } from "react";
import { PrintButton } from "@/components/PrintButton";
import { buildBrief, changeLabel, emptyChoices, FILTERED_NOTE, highestConfirmed, NOT_ASSESSED, NOTES_EXPLAIN, NOTES_HEADING, PULSE_LINK, safeUrl, toMarkdown, type BriefChoices, type BriefDocument, type BriefSource } from "@/lib/brief/custom";

const LAB = "font-mono text-xs font-bold tracking-[0.1em] text-[var(--b-muted)]";
const H2 = `m-0 ${LAB}`;
const FIELD = "w-full rounded-[3px] border border-[#6b7a89] bg-white px-2.5 py-2 text-base text-[#0a0e13] sm:text-sm";
const BUTTON = "cursor-pointer rounded-[3px] border border-[#0b5c94] bg-white px-4 py-2.5 font-mono text-[13px] font-bold tracking-[0.06em] text-[#0b5c94] hover:bg-[#eef5fb]";
const CHECK = "mt-0.5 h-4 w-4 flex-none accent-[#0b5c94]";
const GLYPH = { confirmed: "■", reported: "▨", none: "□" } as const;

// Only on this page. The default is sized for one sheet; detail or long notes flow onto a second, never clipped.
const PRINT_CSS = `@media print {
  @page { size: letter; margin: 0.4in 0.5in; }
  :root, :root[data-theme] { color-scheme: light; background: #fff !important; }
  .brief-wrap { min-height: 0 !important; }
  .brief-wrap .brief-sheet.brief-custom { width: auto !important; max-width: none !important; height: auto !important; overflow: visible !important; padding: 0 !important; break-inside: auto; gap: 11px !important; }
  .brief-custom article, .brief-custom .brief-keep { break-inside: avoid; }
  .brief-custom h2 { break-after: avoid; }
}`;

function download(doc: BriefDocument) {
  const url = URL.createObjectURL(new Blob([toMarkdown(doc)], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `board-brief-${doc.mode === "live" ? "" : `${doc.mode}-`}${doc.asOf?.slice(0, 10) ?? "undated"}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Choices and notes live in this component's state only: nothing is sent or stored. */
export function BriefBuilder({ source }: { source: BriefSource }) {
  const [choices, setChoices] = useState<BriefChoices>(() => emptyChoices(source));
  const set = (patch: Partial<BriefChoices>) => setChoices((c) => ({ ...c, ...patch }));
  const doc = buildBrief(source, choices);
  const toggle = (id: string, on: boolean) => setChoices((c) => ({ ...c, selected: on ? [...c.selected, id] : c.selected.filter((x) => x !== id) }));

  return (
    <>
      <style>{PRINT_CSS}</style>
      <div className="no-print mx-auto mb-4 flex max-w-[816px] flex-col gap-3 text-[#0a0e13]">
        <div className="flex flex-wrap gap-2">
          <PrintButton />
          <button type="button" className={BUTTON} onClick={() => download(doc)}>
            DOWNLOAD MARKDOWN
          </button>
        </div>
        <details className="border border-[#c9d2dc] bg-white">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Customize this brief</summary>
          <form autoComplete="off" onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-4 border-t border-[#e1e6ec] px-4 py-4">
            {source.priorities.length > 0 && (
              <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
                <legend className="mb-1 text-sm font-semibold">Priorities to include</legend>
                {source.priorities.map((p) => (
                  <label key={p.id} className="flex cursor-pointer items-start gap-2.5 py-1 text-sm">
                    <input type="checkbox" className={CHECK} checked={choices.selected.includes(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                    <span>{p.title}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <label className="flex cursor-pointer items-start gap-2.5 text-sm">
              <input type="checkbox" className={CHECK} checked={choices.detail} onChange={(e) => set({ detail: e.target.checked })} />
              <span>Include detail for each priority (the printout may run longer than one page)</span>
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold">
              Organization (optional)
              <input className={`${FIELD} font-normal`} maxLength={120} value={choices.organization} onChange={(e) => set({ organization: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold">
              Decision note (optional)
              <textarea className={`${FIELD} font-normal`} rows={3} maxLength={1000} value={choices.decision} onChange={(e) => set({ decision: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold">
              Owner note (optional)
              <input className={`${FIELD} font-normal`} maxLength={200} value={choices.owner} onChange={(e) => set({ owner: e.target.value })} />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="m-0 text-xs text-[#3a4a5c]">Your entries are not sent or saved. Reloading or leaving the page clears them.</p>
              <button type="button" className={BUTTON} onClick={() => setChoices(emptyChoices(source))}>
                RESET
              </button>
            </div>
          </form>
        </details>
      </div>
      <BriefSheet doc={doc} />
    </>
  );
}

function SourceLink({ label, url }: { label: string; url: string }) {
  const href = safeUrl(url);
  if (!href) return null;
  return (
    <span>
      {label}:{" "}
      <a href={href} className="break-all text-[#0b5c94] underline">
        {label === PULSE_LINK ? href.replace(/^https:\/\//, "") : href}
      </a>
    </span>
  );
}

export function BriefSheet({ doc }: { doc: BriefDocument }) {
  return (
    <main id="main" className="brief-sheet brief-custom mx-auto box-border flex w-full max-w-[816px] flex-col gap-4 break-words px-5 py-7 shadow-[0_2px_16px_rgba(10,14,19,0.18)] sm:min-h-[1056px] sm:px-[52px] sm:py-10">
      <header className="flex flex-col gap-1 border-b-2 border-[var(--b-ink)] pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="m-0 font-mono text-[13px] font-bold tracking-[0.12em]">SECURITY_THREAT_PULSE · BOARD BRIEF</h1>
          <div className="font-mono text-xs tracking-[0.06em] text-[var(--b-muted)]">WEEK OF {doc.weekOf.toUpperCase()}</div>
        </div>
        <p className="m-0 text-[13px] font-semibold">{doc.asOfText}</p>
        {doc.organization && <p className="m-0 text-xs text-[var(--b-ink-2)]">Prepared for (entered by the reader): {doc.organization}</p>}
      </header>

      {doc.caveat && (
        <p role="note" className="brief-keep m-0 border-2 border-[#7a5300] bg-[#fff6e0] px-3 py-2 text-[12.5px] font-bold leading-snug text-[#5c3e00]">
          {doc.caveat}
        </p>
      )}

      <section aria-labelledby="bl" className="brief-keep flex flex-wrap items-stretch gap-4">
        <div className="flex min-w-[220px] flex-[1_1_320px] flex-col gap-1 border-l-[6px] border-[#c2352a] pl-3.5">
          <h2 id="bl" className={H2}>BOTTOM LINE</h2>
          <p className="m-0 font-display text-[17px] font-bold leading-[1.25] tracking-[-0.01em]">{doc.summary}</p>
        </div>
        <dl className="m-0 flex flex-[0_0_150px] flex-col justify-center gap-0.5 border border-[var(--b-line)] px-3 py-2 font-mono text-xs font-bold">
          <dt className="sr-only">Tracked events</dt>
          <dd className="m-0 flex justify-between text-[#9b2a21]"><span>▲ ACT NOW</span><span>{doc.counts.act_now}</span></dd>
          <dd className="m-0 flex justify-between text-[#7a5300]"><span>◆ WATCH</span><span>{doc.counts.watch}</span></dd>
          {doc.counts.low > 0 && <dd className="m-0 flex justify-between text-[#2e6b4c]"><span>● LOW</span><span>{doc.counts.low}</span></dd>}
        </dl>
      </section>

      <section aria-labelledby="wc" className="brief-keep flex flex-col gap-1.5 text-xs leading-snug text-[var(--b-ink-2)]">
        <h2 id="wc" className={H2}>WHAT CHANGED THIS WEEK</h2>
        {doc.changesNote && <p className="m-0">{doc.changesNote}</p>}
        {doc.changes.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {doc.changes.map((c) => (
              <li key={c.id}>
                <strong className="text-[var(--b-ink)]">{changeLabel(c.kind)}: {c.title}.</strong>{" "}
                <span className="text-[11px]"><SourceLink label={PULSE_LINK} url={c.url} /></span>
              </li>
            ))}
          </ul>
        )}
        {doc.changesFiltered && <p className="m-0 text-[11px] text-[var(--b-muted)]">{FILTERED_NOTE}</p>}
      </section>

      <section aria-labelledby="pr" className="flex flex-col gap-2">
        <h2 id="pr" className={H2}>PRIORITIES</h2>
        {doc.selection && <p className="m-0 text-[11px] text-[var(--b-muted)]">{doc.selection}</p>}
        <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
          {doc.priorities.map((p, i) => (
            <li key={p.id}>
              <article className="flex gap-2.5 text-xs leading-snug text-[var(--b-ink-2)]">
                <span className="font-mono font-bold text-[var(--b-accent)]">{String(i + 1).padStart(2, "0")}</span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <h3 className="m-0 text-[13px] font-bold text-[var(--b-ink)]">{p.title}</h3>
                  {p.doThis && <p className="m-0">First step: {p.doThis}</p>}
                  <p className="m-0 text-[11px]">{p.status}. {highestConfirmed(p.steps)}.</p>
                  {doc.detail && (
                    <>
                      {p.why && <p className="m-0">{p.why}</p>}
                      <p className="m-0 flex flex-wrap gap-x-2.5 font-mono text-[10.5px]">
                        {p.steps.map((s) => (
                          <span key={s.label} className={s.state === "none" ? "text-[var(--b-muted)]" : "font-bold"}>
                            <span aria-hidden="true">{GLYPH[s.state]} </span>
                            {s.label} {s.state.toUpperCase()}
                          </span>
                        ))}
                      </p>
                    </>
                  )}
                  {p.links.map((l) => (
                    <p key={l.url} className="m-0 text-[11px]"><SourceLink {...l} /></p>
                  ))}
                </div>
              </article>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="op" className="brief-keep flex flex-col gap-1.5">
        <h2 id="op" className={H2}>OUR POSITION</h2>
        <table className="w-full table-fixed border-collapse border border-[var(--b-line)] text-xs">
          <thead>
            <tr className="bg-[var(--b-head)] font-mono text-[11px] text-[var(--b-ink-2)]">
              <th scope="col" className="w-[46%] px-2 py-1 text-left font-bold">ITEM</th>
              <th scope="col" className="w-[30%] px-2 py-1 text-left font-bold">ASSESSMENT</th>
              <th scope="col" className="w-[24%] px-2 py-1 text-left font-bold">NOTE</th>
            </tr>
          </thead>
          <tbody>
            {doc.position.map((item) => (
              <tr key={item} className="border-t border-[var(--b-line-soft)]">
                <th scope="row" className="px-2 py-1 text-left font-normal">{item}</th>
                <td className="px-2 py-1 text-[var(--b-muted)]">{NOT_ASSESSED}</td>
                <td className="px-2 py-1" />
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="brief-keep flex flex-wrap gap-4 text-xs leading-snug text-[var(--b-ink-2)]">
        <section aria-labelledby="nc" className="flex min-w-[220px] flex-[1_1_0] flex-col gap-1">
          <h2 id="nc" className={H2}>✕ NOT A CONCERN</h2>
          <p className="m-0">{doc.notConcern}</p>
        </section>
        <section aria-labelledby="qm" className="flex min-w-[220px] flex-[1_1_0] flex-col gap-1">
          <h2 id="qm" className={H2}>→ QUESTIONS FOR MANAGEMENT</h2>
          <ol className="m-0 flex list-none flex-col gap-1 p-0">
            {doc.questions.map((q, i) => (
              <li key={q} className="flex gap-2"><span className="font-mono font-bold text-[var(--b-accent)]">Q{i + 1}</span><span>{q}</span></li>
            ))}
          </ol>
        </section>
      </div>

      {doc.notes && (
        <section aria-labelledby="rn" className="brief-keep flex flex-col gap-1 border-2 border-dashed border-[#6b7a89] bg-[#f6f8fa] p-2.5 text-xs">
          <h2 id="rn" className={H2}>{NOTES_HEADING.toUpperCase()}</h2>
          <p className="m-0 text-[11px] text-[var(--b-muted)]">{NOTES_EXPLAIN}</p>
          {doc.notes.decision && <p className="m-0 whitespace-pre-wrap">Decision: {doc.notes.decision}</p>}
          {doc.notes.owner && <p className="m-0">Owner: {doc.notes.owner}</p>}
        </section>
      )}

      <footer className="mt-auto flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-[var(--b-line)] pt-2 font-mono text-[10.5px] text-[var(--b-muted)]">
        <div>{doc.sourcesLine}</div>
        <div>SECURITYTHREATPULSE.COM · NOT ADVICE · PRE-LAUNCH PREVIEW</div>
      </footer>
    </main>
  );
}
