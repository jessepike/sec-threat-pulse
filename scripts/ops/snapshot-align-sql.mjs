#!/usr/bin/env node
// Prints SQL that rebuilds a fresh database's public record from the nightly snapshots on the `data`
// branch. Written for the Dec 2026 move from Neon to Supabase: Neon was locked (quota), so Supabase
// started empty and the scheduled run rebuilt events from the sources. Two parts:
//
//   --part seed   Run after the empty database is migrated and BEFORE the first scheduled run. Inserts
//                 every event of the newest snapshot with its CVEs, so the rebuild keeps their ids (an
//                 early-* event a later KEV listing adopted keeps its id) and their first-seen times,
//                 and writes history only for real changes since the snapshot. Events only older
//                 snapshots listed go in hidden, without CVE links, so their history has a home.
//                 Refuses unless the events table is empty.
//   --part align  Run after the first complete run:
//                 1. Hides events the newest snapshot did not list and that have no evidence newer
//                    than it (an editor or a merge had hidden them). Each one gets an audit row.
//                 2. Adds the verdict history read from every daily snapshot. Each row is dated by the
//                    first snapshot that showed that state, never earlier, so no call is backdated.
//                 Refuses if the database already holds history older than the newest snapshot.
//
// Overrides and editor renames cannot be told apart from rule output in a snapshot (an automatic
// title can change with new evidence), so they are left alone here; none were visible on Dec 23, 2026. The later merge from
// Neon (scripts/ops/merge-history.mjs) replaces this history with the true one and restores hidden
// flags, overrides and titles.
//
// Usage: node scripts/ops/snapshot-align-sql.mjs --part seed|align [--ref origin/data] > part.sql
import { execFileSync } from "node:child_process";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const ref = arg("--ref", "origin/data");
const part = arg("--part");
if (part !== "seed" && part !== "align") {
  console.error("Usage: node scripts/ops/snapshot-align-sql.mjs --part seed|align [--ref origin/data]");
  process.exit(2);
}
const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const commits = git("log", "--format=%H", "--reverse", ref, "--", "events.json").trim().split("\n").filter(Boolean);
const snaps = [];
for (const c of commits) {
  try {
    const d = JSON.parse(git("show", `${c}:events.json`));
    if (Array.isArray(d.events) && d.snapshotAt) snaps.push(d);
  } catch {
    // a commit without a readable events.json is skipped
  }
}
if (snaps.length === 0) throw new Error(`no snapshots found on ${ref}`);
snaps.sort((a, b) => a.snapshotAt.localeCompare(b.snapshotAt));
const latest = snaps[snaps.length - 1];

const stable = (o) => JSON.stringify(Object.keys(o ?? {}).sort().reduce((m, k) => ((m[k] = o[k]), m), {}));
const rows = [];
const last = new Map();
for (const s of snaps) {
  for (const e of s.events) {
    const before = last.get(e.id);
    const state = { verdict: e.verdict, ladder: stable(e.ladder) };
    if (before && before.verdict === state.verdict && before.ladder === state.ladder) continue;
    // Dated by the snapshot that first showed this state: the site published it no later than that.
    rows.push({ id: e.id, verdict: e.verdict, ladder: state.ladder, rules: e.rulesVersion ?? "v0", reason: e.verdictReason ?? null, at: s.snapshotAt });
    last.set(e.id, state);
  }
}

const q = (v) => (v === null || v === undefined ? "null" : `'${String(v).replace(/'/g, "''")}'`);
const cut = q(latest.snapshotAt);
const listed = latest.events.map((e) => q(e.id)).join(", ");
const hist = rows.map((r) => `(${q(r.id)}, ${q(r.verdict)}, ${q(r.ladder)}::jsonb, ${q(r.rules)}, ${q(r.reason)}, ${q(r.at)}::timestamptz)`).join(",\n  ");

// Every stored field the snapshot carries, so events the rebuild window no longer covers keep their
// exploit maturity, affected products and ranking.
const json = (v) => (v === null || v === undefined ? "null" : `${q(JSON.stringify(v))}::jsonb`);
const eventRow = (e) =>
  `(${q(e.id)}, ${q(e.title)}, ${q(e.summary ?? null)}, ${q(e.vendor ?? null)}, ${q(e.product ?? null)}, ${q(stable(e.ladder))}::jsonb, ${q(e.verdict)}, ${q(e.verdictReason ?? null)}, ${q(e.rulesVersion ?? "v0")}, ${q(e.firstSeenAt ?? latest.snapshotAt)}::timestamptz, ${q(e.exploitMaturity ?? "none")}, ${json(e.affectedProducts)}, ${q(e.tier ?? null)}, ${Number.isFinite(e.rankScore) ? Math.trunc(e.rankScore) : "null"}::int, ${json(e.rankWhy)})`;
const EVENT_COLS = "id, title, summary, vendor, product, ladder, verdict, verdict_reason, rules_version, first_seen_at, exploit_maturity, affected_products, tier, rank_score, rank_why";
const seedEvents = latest.events
  .map(eventRow)
  .join(",\n  ");
// Events an older snapshot listed but the newest did not (absorbed into a KEV event, or hidden).
// They go in hidden, with their last listed state and no CVE links (an absorbed early event had lost
// its links, and the track record reads its CVE from its id), so their published calls keep a home.
const latestIds = new Set(latest.events.map((e) => e.id));
const gone = new Map();
for (const s of snaps) for (const e of s.events) if (!latestIds.has(e.id)) gone.set(e.id, e);
const goneEvents = [...gone.values()]
  .map(eventRow)
  .join(",\n  ");
const seedCves = latest.events.flatMap((e) => (e.cves ?? []).map((c) => `(${q(e.id)}, ${q(String(c).toUpperCase())})`)).join(",\n  ");

const seedSql = `-- Generated by scripts/ops/snapshot-align-sql.mjs --part seed from the snapshot of ${latest.snapshotAt}:
-- ${latest.events.length} listed events, ${gone.size} older ones as hidden. Run after migrating the empty database and before the first scheduled run.
begin;

do $$ begin
  if exists (select 1 from events) then
    raise exception 'events is not empty: seed only runs on a freshly migrated database. Nothing changed.';
  end if;
end $$;

insert into events (${EVENT_COLS})
values
  ${seedEvents};

${gone.size ? `insert into events (${EVENT_COLS}, hidden)
select v.*, true from (values
  ${goneEvents}
) as v;

` : ""}insert into event_cves (event_id, cve_id) values
  ${seedCves}
on conflict do nothing;

insert into audit_log (actor, action, details)
values ('migration', 'events.seed', jsonb_build_object('snapshot', ${cut}, 'events', ${latest.events.length}, 'hiddenFromOlderSnapshots', ${gone.size}));

commit;
`;

const alignSql = `-- Generated by scripts/ops/snapshot-align-sql.mjs --part align from ${snaps.length} snapshots on ${ref}
-- (${snaps[0].snapshotAt} to ${latest.snapshotAt}): ${latest.events.length} listed events, ${rows.length} history rows.
begin;

do $$ begin
  if exists (select 1 from verdict_history where changed_at < ${cut}::timestamptz) then
    raise exception 'verdict_history already holds rows older than the newest snapshot: alignment already ran or this is not a fresh rebuild. Nothing changed.';
  end if;
end $$;

-- 1) Hide events the public record no longer listed, unless evidence arrived after the snapshot.
with hid as (
  update events e set hidden = true, updated_at = now()
  where e.hidden = false and e.id not in (${listed})
    and not exists (
      select 1 from observations o
      where o.event_id = e.id and coalesce(o.published_at, o.observed_at) > ${cut}::timestamptz
    )
  returning e.id
)
insert into audit_log (actor, action, target, details)
select 'migration', 'event.hide', id, jsonb_build_object('why', 'Not listed in the snapshot of ' || ${cut} || '; restored after the database move') from hid;

-- 2) Verdict history from the daily snapshots, each row dated by the first snapshot that showed it.
insert into verdict_history (event_id, verdict, ladder, rules_version, reason, actor, changed_at)
select h.event_id, h.verdict, h.ladder, h.rules_version, h.reason, 'rules', h.changed_at
from (values
  ${hist}
) as h(event_id, verdict, ladder, rules_version, reason, changed_at)
join events e on e.id = h.event_id;

commit;
`;
const out = part === "seed" ? seedSql : alignSql;
process.stdout.write(out);
console.error(`snapshot-align-sql ${part}: ${snaps.length} snapshots, ${latest.events.length} listed events, ${rows.length} history rows, cutoff ${latest.snapshotAt}`);
