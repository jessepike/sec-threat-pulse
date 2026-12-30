"use client";

import { useState } from "react";
import { PrintButton } from "@/components/PrintButton";
import { buildBrief, emptyChoices, NOTES_EXPLAIN, NOTES_HEADING, safeUrl, toMarkdown, type BriefChoices, type BriefDocument, type BriefSource } from "@/lib/brief/custom";

const LAB = "font-mono text-xs font-bold tracking-[0.1em] text-[var(--b-muted)]";
const FIELD = "w-full rounded-[3px] border border-[#6b7a89] bg-white px-2.5 py-2 text-base text-[#0a0e13] sm:text-sm";
const BUTTON = "cursor-pointer rounded-[3px] border border-[#0b5c94] bg-white px-4 py-2.5 font-mono text-[13px] font-bold tracking-[0.06em] text-[#0b5c94] hover:bg-[#eef5fb]";
const GLYPH = { confirmed: "■", reported: "▨", none: "□" } as const;

// Only on this page. A customized brief can run past one sheet, so it must not be clipped to one.
const PRINT_CSS = `@media print {
  @page { size: letter; margin: 0.5in 0.6in; }
  :root, :root[data-theme] { color-scheme: light; background: #fff !important; }
  .brief-wrap { min-height: 0 !important; }
  .brief-wrap .brief-sheet.brief-custom { width: auto !important; max-width: none !important; height: auto !important; overflow: visible !important; padding: 0 !important; break-inside: auto; }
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
                    <input type="checkbox" className="mt-0.5 h-4 w-4 flex-none accent-[#0b5c94]" checked={choices.selected.includes(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                    <span>{p.title}</span>
                  </label>
                ))}
              </fieldset>
            )}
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

export function BriefSheet({ doc }: { doc: BriefDocument }) {
  return (
    <main id="main" className="brief-sheet brief-custom mx-auto box-border flex w-full max-w-[816px] flex-col gap-[22px] break-words px-5 py-8 shadow-[0_2px_16px_rgba(10,14,19,0.18)] sm:min-h-[1056px] sm:px-[60px] sm:py-[52px]">
      <header className="flex flex-col gap-2 border-b-2 border-[var(--b-ink)] pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="m-0 font-mono text-[13px] font-bold tracking-[0.12em]">SECURITY_THREAT_PULSE · BOARD BRIEF</h1>
          <div className="font-mono text-xs tracking-[0.06em] text-[var(--b-muted)]">WEEK OF {doc.weekOf.toUpperCase()}</div>
        </div>
        <p className="m-0 text-[13px] font-semibold">{doc.asOfText}</p>
        {doc.organization && <p className="m-0 text-[13px] text-[var(--b-ink-2)]">Prepared for (entered by the reader): {doc.organization}</p>}
      </header>

      {doc.caveat && (
        <p role="note" className="brief-keep m-0 border-2 border-[#7a5300] bg-[#fff6e0] px-3.5 py-3 text-sm font-bold leading-snug text-[#5c3e00]">
          {doc.caveat}
        </p>
      )}

      <section aria-labelledby="bl" className="brief-keep flex flex-col gap-2 border-l-[6px] border-[#c2352a] pl-[18px]">
        <h2 id="bl" className={`m-0 ${LAB}`}>BOTTOM LINE</h2>
        <p className="m-0 font-display text-xl font-bold leading-[1.25] tracking-[-0.02em] sm:text-[22px]">{doc.summary}</p>
      </section>

      <section aria-labelledby="pr" className="flex flex-col gap-3">
        <h2 id="pr" className={`m-0 ${LAB}`}>PRIORITIES</h2>
        {doc.selection && <p className="m-0 text-xs text-[var(--b-muted)]">{doc.selection}</p>}
        <ol className="m-0 flex list-none flex-col gap-4 p-0">
          {doc.priorities.map((p, i) => (
            <li key={p.id}>
              <article className="flex gap-3 text-[13px] leading-normal text-[var(--b-ink-2)]">
                <span className="font-mono font-bold text-[var(--b-accent)]">{String(i + 1).padStart(2, "0")}</span>
                <div className="flex min-w-0 flex-col gap-1">
                  <h3 className="m-0 text-[13.5px] font-bold text-[var(--b-ink)]">{p.title}</h3>
                  <p className="m-0">{[p.status, p.why].filter(Boolean).join(". ")}</p>
                  {p.doThis && <p className="m-0">First step: {p.doThis}</p>}
                  <p className="m-0 flex flex-wrap gap-x-2.5 font-mono text-[10.5px]">
                    {p.steps.map((s) => (
                      <span key={s.label} className={s.state === "none" ? "text-[var(--b-muted)]" : "font-bold"}>
                        <span aria-hidden="true">{GLYPH[s.state]} </span>
                        {s.label} {s.state.toUpperCase()}
                      </span>
                    ))}
                  </p>
                  {p.links.map((l) => {
                    const url = safeUrl(l.url);
                    return url && (
                      <p key={l.url} className="m-0 text-[11px]">
                        Source: {l.label}{" "}
                        <a href={url} className="break-all text-[#0b5c94] underline">{url}</a>
                      </p>
                    );
                  })}
                </div>
              </article>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="op" className="brief-keep flex flex-col gap-2.5">
        <h2 id="op" className={`m-0 ${LAB}`}>OUR POSITION</h2>
        <div className="overflow-x-auto border border-[var(--b-line)]" tabIndex={0} role="region" aria-label="Our position table">
          <table className="w-full min-w-[460px] border-collapse text-[13px] print:min-w-0">
            <thead>
              <tr className="bg-[var(--b-head)] font-mono text-xs tracking-[0.08em] text-[var(--b-ink-2)]">
                <th scope="col" className="w-[40%] px-3.5 py-2 text-left font-bold">ITEM</th>
                <th scope="col" className="w-[20%] px-3.5 py-2 text-left font-bold">STATUS</th>
                <th scope="col" className="w-[40%] px-3.5 py-2 text-left font-bold">NOTE</th>
              </tr>
            </thead>
            <tbody>
              {doc.position.map((p) => (
                <tr key={p.item} className="border-t border-[var(--b-line-soft)]">
                  <th scope="row" className="px-3.5 py-2 text-left font-normal">{p.item}</th>
                  <td className="px-3.5 py-2 font-mono text-[var(--b-muted)]">{p.status}</td>
                  <td className="px-3.5 py-2 font-mono text-[var(--b-muted)]">{p.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="no-print m-0 font-mono text-xs text-[var(--b-muted)]">Bracketed fields are for management to fill in before the meeting.</p>
      </section>

      <div className="brief-keep flex flex-wrap gap-6">
        <section aria-labelledby="nc" className="flex min-w-[220px] flex-[1_1_0] flex-col gap-2">
          <h2 id="nc" className={`m-0 ${LAB}`}>✕ NOT A CONCERN</h2>
          <p className="m-0 text-[13px] leading-[1.55] text-[var(--b-ink-2)]">{doc.notConcern}</p>
        </section>
        <section aria-labelledby="qm" className="flex min-w-[220px] flex-[1_1_0] flex-col gap-2">
          <h2 id="qm" className={`m-0 ${LAB}`}>→ QUESTIONS FOR MANAGEMENT</h2>
          <ol className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px] leading-normal text-[var(--b-ink-2)]">
            {doc.questions.map((q, i) => (
              <li key={q} className="flex gap-2.5"><span className="font-mono font-bold text-[var(--b-accent)]">Q{i + 1}</span><span>{q}</span></li>
            ))}
          </ol>
        </section>
      </div>

      {doc.notes && (
        <section aria-labelledby="rn" className="brief-keep flex flex-col gap-2 border-2 border-dashed border-[#6b7a89] bg-[#f6f8fa] p-3.5 text-[13px]">
          <h2 id="rn" className={`m-0 ${LAB}`}>{NOTES_HEADING.toUpperCase()}</h2>
          <p className="m-0 text-xs text-[var(--b-muted)]">{NOTES_EXPLAIN}</p>
          {doc.notes.decision && <p className="m-0 whitespace-pre-wrap">Decision: {doc.notes.decision}</p>}
          {doc.notes.owner && <p className="m-0">Owner: {doc.notes.owner}</p>}
        </section>
      )}

      <footer className="mt-auto flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-[var(--b-line)] pt-2.5 font-mono text-[10.5px] tracking-[0.04em] text-[var(--b-muted)]">
        <div>{doc.sourcesLine}</div>
        <div>SECURITYTHREATPULSE.COM · NOT ADVICE · PRE-LAUNCH PREVIEW</div>
      </footer>
    </main>
  );
}
