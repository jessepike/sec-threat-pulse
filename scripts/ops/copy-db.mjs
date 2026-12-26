#!/usr/bin/env node
// Copies the whole database into a new, empty Postgres database: used to move hosts (Neon to Supabase,
// Dec 2026) and to restore a local backup. The source is either a live database or a backup folder
// written by `npm run backup:local`.
//
// What it does, in order:
//   1. Refuses unless every public table in the target is empty, so it can never overwrite live data.
//   2. Applies the Drizzle migrations to the target (same code as the build).
//   3. Reads the source (one REPEATABLE READ, READ ONLY snapshot for a live database) and writes every
//      public table to the target in one transaction, parents before children, so a failure leaves the
//      target empty.
//   4. Moves each serial id sequence past the highest copied id and checks every table's row count.
//
// Usage:
//   node scripts/ops/copy-db.mjs --from <postgres-url | backup-folder> --to <postgres-url>
// Pass the target's session or direct address for --to (Supabase: the session pooler on port 5432),
// so the long write transaction is not cut by a transaction-mode pooler.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const from = arg("--from");
const to = arg("--to");
if (!from || !to) {
  console.error("Usage: node scripts/ops/copy-db.mjs --from <postgres-url | backup-folder> --to <postgres-url>");
  process.exit(2);
}
const isUrl = (s) => /^postgres(?:ql)?:\/\//i.test(s);
if (!isUrl(to)) {
  console.error("copy-db: --to must be a postgres:// address");
  process.exit(2);
}
if (!isUrl(from) && !existsSync(path.join(from, "manifest.json"))) {
  console.error("copy-db: --from is neither a postgres:// address nor a backup folder with manifest.json");
  process.exit(2);
}
const hide = (s) => String(s).replace(/postgres(?:ql)?:\/\/\S+/gi, "[connection string]");
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const CHUNK = 500;
const opts = { prepare: false, max: 1, connect_timeout: 20, onnotice: () => {} };
// Read dates and times as Postgres prints them: a JavaScript Date would drop the microseconds.
const RAW_TIME = Object.fromEntries(
  [["date", 1082], ["timestamp", 1114], ["timestamptz", 1184], ["time", 1083], ["timetz", 1266]].map(([name, oid]) => [
    name,
    { to: oid, from: [oid], serialize: (x) => x, parse: (x) => x },
  ]),
);

/** Public tables in the target, parents before children (by foreign keys). */
async function tableOrder(db) {
  const tables = (await db`select tablename as name from pg_tables where schemaname = 'public' order by 1`).map((r) => r.name);
  const deps = await db`
    select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    where c.contype = 'f' and n.nspname = 'public'`;
  const strip = (s) => s.replace(/^public\./, "").replace(/^"|"$/g, "");
  const parents = new Map(tables.map((t) => [t, new Set()]));
  for (const d of deps) if (strip(d.child) !== strip(d.parent)) parents.get(strip(d.child))?.add(strip(d.parent));
  const out = [];
  const seen = new Set();
  const visit = (t, stack = new Set()) => {
    if (seen.has(t)) return;
    if (stack.has(t)) throw new Error(`foreign key cycle at ${t}`);
    stack.add(t);
    for (const p of parents.get(t) ?? []) visit(p, stack);
    seen.add(t);
    out.push(t);
  };
  for (const t of tables) visit(t);
  return out;
}

/** Yields [table, rows] pages from a live database inside one read-only snapshot. */
async function readLive(url, tables, onPage) {
  const src = postgres(url, { ...opts, types: RAW_TIME });
  try {
    await src.begin("isolation level repeatable read read only", async (db) => {
      for (const t of tables) {
        const [{ exists }] = await db`select to_regclass(${`public.${ident(t)}`}) is not null as exists`;
        if (!exists) {
          await onPage(t, [], true);
          continue;
        }
        await db.unsafe(`declare stp_copy no scroll cursor for select * from public.${ident(t)}`);
        for (;;) {
          const rows = await db.unsafe(`fetch ${CHUNK} from stp_copy`);
          await onPage(t, rows, rows.length < CHUNK);
          if (rows.length < CHUNK) break;
        }
        await db.unsafe("close stp_copy");
      }
    });
  } finally {
    await src.end({ timeout: 5 });
  }
}

/** Same, from a backup folder. */
async function readBackup(dir, tables, onPage) {
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
  for (const t of tables) {
    const entry = manifest.tables[`public.${t}`];
    const text = entry ? gunzipSync(readFileSync(path.join(dir, entry.file))).toString("utf8") : "";
    const rows = text ? text.trimEnd().split("\n").map((l) => JSON.parse(l)) : [];
    if (rows.length === 0) await onPage(t, [], true);
    for (let i = 0; i < rows.length; i += CHUNK) await onPage(t, rows.slice(i, i + CHUNK), i + CHUNK >= rows.length);
  }
}

const target = postgres(to, opts);
let failed = false;
try {
  await migrate(drizzle(target), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  console.log("copy-db: migrations applied to the target");
  const tables = await tableOrder(target);
  for (const t of tables) {
    const [{ n }] = await target.unsafe(`select count(*)::int as n from public.${ident(t)}`);
    if (n > 0) throw new Error(`the target is not empty: ${t} has ${n} rows. Nothing copied.`);
  }
  const copied = new Map();
  await target.begin(async (db) => {
    const onPage = async (t, rows) => {
      copied.set(t, (copied.get(t) ?? 0) + rows.length);
      if (rows.length === 0) return;
      // json_populate_recordset types every value by the target table's own columns.
      await db.unsafe(
        `insert into public.${ident(t)} overriding system value select * from json_populate_recordset(null::public.${ident(t)}, $1::text::json)`,
        [JSON.stringify(rows)],
      );
    };
    if (isUrl(from)) await readLive(from, tables, onPage);
    else await readBackup(from, tables, onPage);
    const seqs = await db`
      select c.relname as t, a.attname as col, pg_get_serial_sequence(format('public.%I', c.relname), a.attname) as seq
      from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
      where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
        and pg_get_serial_sequence(format('public.%I', c.relname), a.attname) is not null`;
    for (const s of seqs) {
      await db.unsafe(`select setval('${s.seq}', coalesce((select max(${ident(s.col)}) from public.${ident(s.t)}), 0) + 1, false)`);
    }
  });
  let mismatch = 0;
  for (const t of tables) {
    const [{ n }] = await target.unsafe(`select count(*)::int as n from public.${ident(t)}`);
    const want = copied.get(t) ?? 0;
    if (n !== want) mismatch++;
    console.log(`${String(n).padStart(8)} rows  ${t}${n !== want ? `  MISMATCH: read ${want}` : ""}`);
  }
  if (mismatch) throw new Error(`${mismatch} tables do not match`);
  console.log("copy-db: done, every table matches");
} catch (e) {
  failed = true;
  console.error(`copy-db: failed: ${hide(e instanceof Error ? e.message : e)}`);
} finally {
  await target.end({ timeout: 5 });
}
process.exit(failed ? 1 : 0);
