#!/usr/bin/env node
// Merges the old database's history into the live one, keeping everything the live one wrote since
// it took over. Written for the Dec 2026 move from Neon to Supabase: Supabase started from a fresh
// rebuild while Neon was locked (quota), and this brings Neon's records across once Neon answers.
//
// Rules, per table (source = old database, target = live database):
//   events            Source events missing from the target are added. For events in both, the
//                     editorial fields (hidden, override_verdict, override_reason, title_override) come
//                     from the source, unless an editor changed that event in the target after the
//                     cutover (an admin row in the target's audit_log): then the target is kept.
//                     The rebuild hides automatic events (kev-, early-) it absorbs and writes no
//                     audit row, so the source never unhides an automatic event, and an added
//                     automatic event whose CVEs another automatic event now holds comes hidden.
//   verdict_history   Target rows before the cutover (rebuilt from snapshots) are replaced by every
//                     source row. Target rows from the cutover on are kept.
//   observations      Source rows are added unless the target has the same dedupe_key. run_id is
//                     cleared, since run ids differ between the databases. Where both have the row
//                     and the source links it to an editor's event (an id that is not kev- or
//                     early-), the target row moves to that event if the rebuild left it on an
//                     automatic event or none that no editor changed after the cutover. Events an
//                     editor merged in the target after the cutover pass their evidence and CVE
//                     links to the merge destination, for added rows too.
//   event_cves        As below, except a CVE the target already gives to another automatic event
//                     is not linked to a source automatic event again.
//   event_cves, vulnerabilities, settings, event_narratives
//                     Source rows are added where the target has none (the target's own row wins).
//   corrections, audit_log
//                     Every source row is added; the target's rows stay.
//   sources, source_runs
//                     Not copied: the target keeps its own run state.
// One transaction on the target; the source is read from one read-only snapshot. Refuses to run twice
// (it records itself in audit_log). --dry-run rolls back at the end and only reports.
//
// Usage:
//   node scripts/ops/merge-history.mjs --from <old-url> --to <live-url> --cutover <ISO time> [--dry-run]
// --cutover: when the live database's first rebuild began. Use the session or direct address for --to.
import postgres from "postgres";

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const from = arg("--from");
const to = arg("--to");
const cutover = arg("--cutover");
const dryRun = process.argv.includes("--dry-run");
if (!from || !to || !cutover || Number.isNaN(Date.parse(cutover))) {
  console.error("Usage: node scripts/ops/merge-history.mjs --from <old-url> --to <live-url> --cutover <ISO time> [--dry-run]");
  process.exit(2);
}
const hide = (s) => String(s).replace(/postgres(?:ql)?:\/\/\S+/gi, "[connection string]");
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const RAW_TIME = Object.fromEntries(
  [["date", 1082], ["timestamp", 1114], ["timestamptz", 1184], ["time", 1083], ["timetz", 1266]].map(([name, oid]) => [
    name,
    { to: oid, from: [oid], serialize: (x) => x, parse: (x) => x },
  ]),
);
const opts = { prepare: false, max: 1, connect_timeout: 20, onnotice: () => {} };
const CHUNK = 500;
const MARK = "migration.merge-history";

class DryRun extends Error {}

const src = postgres(from, { ...opts, types: RAW_TIME });
const dst = postgres(to, opts);
const report = {};
// Automatic event id prefixes (src/lib/ladder/events-sync.ts). Anything else is an editor's event.
const AUTO_PREFIXES = ["kev-", "early-"];
const isAuto = (id) => AUTO_PREFIXES.some((p) => id.startsWith(p));
let failed = false;
try {
  const srcData = {};
  await src.begin("isolation level repeatable read read only", async (db) => {
    for (const t of ["events", "event_cves", "observations", "vulnerabilities", "verdict_history", "corrections", "audit_log", "event_narratives", "settings"]) {
      srcData[t] = await db.unsafe(`select * from public.${ident(t)}`);
    }
  });
  console.log(`merge-history: read ${Object.entries(srcData).map(([t, r]) => `${t} ${r.length}`).join(", ")}`);

  await dst.begin(async (db) => {
    const [{ done }] = await db`select exists (select 1 from audit_log where action = ${MARK}) as done`;
    if (done) throw new Error("this merge already ran on the target (audit_log has its row). Nothing changed.");

    const columns = async (t, { withoutId = false } = {}) =>
      (await db`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${t} order by ordinal_position`)
        .map((r) => r.column_name)
        .filter((c) => !(withoutId && c === "id"));
    // Inserts rows through json_populate_recordset so each value takes the target column's type.
    const insert = async (t, rows, { withoutId = false, conflict = "", transform = (r) => r } = {}) => {
      if (rows.length === 0) return 0;
      const cols = (await columns(t, { withoutId })).map(ident).join(", ");
      let n = 0;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const part = rows.slice(i, i + CHUNK).map(transform);
        const res = await db.unsafe(
          `insert into public.${ident(t)} (${cols}) select ${cols} from json_populate_recordset(null::public.${ident(t)}, $1::text::json) ${conflict}`,
          [JSON.stringify(part)],
        );
        n += res.count;
      }
      return n;
    };

    // events
    const have = new Set((await db`select id from events`).map((r) => r.id));
    const touched = new Set((await db`select distinct target from audit_log where actor not in ('migration') and at >= ${cutover}::timestamptz and target is not null`).map((r) => r.target));
    // A CVE the rebuild already gave to another automatic event stays there: putting it back on the
    // source's automatic event would revive an event the rebuild absorbed.
    const autoOwner = new Map(
      (await db`select cve_id, event_id from event_cves where ${db.unsafe(AUTO_PREFIXES.map((p) => `event_id like '${p}%'`).join(" or "))}`).map((r) => [r.cve_id, r.event_id]),
    );
    // An automatic event the target lacks whose CVEs the rebuild gave to another automatic event was
    // absorbed after the source's last write: it comes across hidden.
    const srcCves = new Map();
    for (const r of srcData.event_cves) srcCves.set(r.event_id, [...(srcCves.get(r.event_id) ?? []), r.cve_id]);
    const absorbed = (e) => isAuto(e.id) && (srcCves.get(e.id) ?? []).some((c) => autoOwner.has(c) && autoOwner.get(c) !== e.id);
    report.eventsAdded = await insert("events", srcData.events.filter((e) => !have.has(e.id)), {
      transform: (e) => (absorbed(e) ? { ...e, hidden: true } : e),
    });
    let editorial = 0;
    for (const e of srcData.events) {
      if (!have.has(e.id) || touched.has(e.id)) continue;
      // The rebuild hides automatic events it absorbs into another and writes no audit row, so
      // the source never makes an automatic event visible again; it can only hide one.
      const auto = isAuto(e.id);
      const res = await db`
        update events set hidden = case when ${auto} then (hidden or ${e.hidden}) else ${e.hidden} end, override_verdict = ${e.override_verdict}, override_reason = ${e.override_reason},
          title_override = ${e.title_override}, updated_at = now()
        where id = ${e.id} and (hidden is distinct from (case when ${auto} then (hidden or ${e.hidden}) else ${e.hidden} end) or override_verdict is distinct from ${e.override_verdict}
          or override_reason is distinct from ${e.override_reason} or title_override is distinct from ${e.title_override})`;
      editorial += res.count;
    }
    report.eventsEditorialRestored = editorial;
    report.eventsKeptForLaterEdits = [...touched].filter((id) => srcData.events.some((e) => e.id === id)).length;

    // Events an editor merged away in the target after the cutover: evidence and CVE links the source still
    // has on them follow the merge to its destination (chains followed, loops stopped).
    const mergedInto = new Map(
      (await db`select target, details->>'into' as into from audit_log
                 where action = 'event.merge' and actor not in ('migration') and at >= ${cutover}::timestamptz
                   and target is not null and details->>'into' is not null order by at`).map((r) => [r.target, r.into]),
    );
    const follow = (id) => {
      const seen = new Set();
      while (id && mergedInto.has(id) && !seen.has(id)) { seen.add(id); id = mergedInto.get(id); }
      return id;
    };
    const cveLinks = srcData.event_cves.filter((r) => !(isAuto(r.event_id) && autoOwner.has(r.cve_id) && autoOwner.get(r.cve_id) !== r.event_id));
    report.eventCvesSkippedRebuildOwns = srcData.event_cves.length - cveLinks.length;
    report.eventCvesAdded = await insert("event_cves", cveLinks, {
      conflict: "on conflict do nothing",
      transform: (r) => ({ ...r, event_id: follow(r.event_id) }),
    });
    report.vulnerabilitiesAdded = await insert("vulnerabilities", srcData.vulnerabilities, { conflict: "on conflict do nothing" });
    report.observationsAdded = await insert("observations", srcData.observations, {
      withoutId: true,
      conflict: "on conflict (dedupe_key) do nothing",
      transform: (r) => ({ ...r, run_id: null, event_id: follow(r.event_id) }),
    });

    // Evidence an editor moved onto an admin event (event.merge) before the cutover. The rebuild
    // puts it back on the automatic event; restore the editor's choice (after any later merge),
    // unless the row now sits on an event an editor changed in the target after the cutover.
    const moves = srcData.observations
      .map((o) => ({ dedupe_key: o.dedupe_key, event_id: follow(o.event_id) }))
      .filter((o) => o.event_id && !isAuto(o.event_id));
    let reassigned = 0;
    for (let i = 0; i < moves.length; i += CHUNK) {
      const res = await db.unsafe(
        `update observations o set event_id = m.event_id
           from json_to_recordset($1::text::json) as m(dedupe_key text, event_id text)
          where o.dedupe_key = m.dedupe_key
            and o.event_id is distinct from m.event_id
            and (o.event_id is null or (${AUTO_PREFIXES.map((p) => `o.event_id like '${p}%'`).join(" or ")}))
            and (o.event_id is null or o.event_id <> all($2::text[]))
            and exists (select 1 from events e where e.id = m.event_id)`,
        [JSON.stringify(moves.slice(i, i + CHUNK)), [...touched]],
      );
      reassigned += res.count;
    }
    report.observationsMovedToEditorEvents = reassigned;

    const del = await db`delete from verdict_history where changed_at < ${cutover}::timestamptz`;
    report.verdictHistoryRebuiltRemoved = del.count;
    report.verdictHistoryAdded = await insert("verdict_history", srcData.verdict_history, { withoutId: true });
    report.correctionsAdded = await insert("corrections", srcData.corrections, { withoutId: true });
    report.auditLogAdded = await insert("audit_log", srcData.audit_log, { withoutId: true });
    report.narrativesAdded = await insert("event_narratives", srcData.event_narratives, { conflict: "on conflict (event_id) do nothing" });
    report.settingsAdded = await insert("settings", srcData.settings, { conflict: "on conflict (key) do nothing" });

    await db`insert into audit_log (actor, action, details) values ('migration', ${MARK}, ${db.json({ cutover, ...report })})`;
    if (dryRun) throw new DryRun();
  });
  console.log(`merge-history: done.`);
} catch (e) {
  if (e instanceof DryRun) console.log("merge-history: dry run, rolled back. Nothing changed.");
  else {
    failed = true;
    console.error(`merge-history: failed, nothing changed: ${hide(e instanceof Error ? e.message : e)}`);
  }
} finally {
  for (const [k, v] of Object.entries(report)) console.log(`${String(v).padStart(8)}  ${k}`);
  await src.end({ timeout: 5 });
  await dst.end({ timeout: 5 });
}
process.exit(failed ? 1 : 0);
