#!/usr/bin/env node
// stp: the Security Threat Pulse command line. Zero dependencies, Node 20 or later.
// Reads the free public API (no key). Run `stp help` for commands.
import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_BASE = "https://securitythreatpulse.com";
export const VERSION = "0.1.1";
// The project identifier from AGENTS.md (product token and site URL), plus the CLI version. The contact address stays out: the CLI runs on other people's machines.
export const USER_AGENT = `SecurityThreatPulse/0.1 (+https://securitythreatpulse.com) stp-cli/${VERSION}`;

const USAGE = `stp ${VERSION}: Security Threat Pulse from the command line. Free, read only, no key.

Usage:
  stp brief                         This week's short list: up to five Act now events
  stp events [--verdict act_now|watch|low] [--product P] [--cve CVE] [--since ISO] [--page N]
  stp event <id>                    One event with its ladder, clock and evidence
  stp check <product> [product...]  Act now and Watch events naming each vendor or product
  stp changes [--since ISO]         Verdict and ladder changes, newest first
  stp health                        Site health: last complete run and per-source state
  stp help

Options:
  --json        Print the API's JSON instead of text
  --base URL    Use another server (default ${DEFAULT_BASE}, or STP_BASE_URL)

Docs: ${DEFAULT_BASE}/docs/api`;

/** Splits argv into positional words and --flags. */
export function parseArgs(argv) {
  const args = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, inline] = a.slice(2).split("=", 2);
      if (inline !== undefined) flags[k] = inline;
      else if (k === "json") flags.json = true;
      else flags[k] = argv[++i];
    } else args.push(a);
  }
  return { cmd: args[0] ?? "help", args: args.slice(1), flags };
}

/** The API path for a command, or null for help. Throws on a usage error. */
export function requestPath(cmd, args, flags) {
  const q = (o) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
    const s = sp.toString();
    return s ? `?${s}` : "";
  };
  switch (cmd) {
    case "brief":
      return "/api/v1/brief";
    case "events":
      return `/api/v1/events${q({ verdict: flags.verdict, product: flags.product, cve: flags.cve, since: flags.since, page: flags.page })}`;
    case "event":
      if (!args[0]) throw new Error("Give an event id, for example: stp event kev-cve-2026-12345");
      return `/api/v1/events/${encodeURIComponent(args[0])}`;
    case "check":
      if (!args.length) throw new Error("Give one or more vendors or products, for example: stp check Fortinet PAN-OS");
      return `/api/v1/check-stack${q({ products: args.join(",") })}`;
    case "changes":
      return `/api/v1/changes${q({ since: flags.since })}`;
    case "health":
      return "/api/v1/health";
    case "help":
    case "--help":
    case "-h":
      return null;
    default:
      throw new Error(`Unknown command: ${cmd}. Run stp help.`);
  }
}

const VERDICT = { act_now: "ACT NOW", watch: "WATCH", low: "LOW" };
const line = (e) => `${(VERDICT[e.verdict] ?? e.verdict).padEnd(8)} ${e.title}\n         ${e.url}`;

/** Plain text for a successful response, with a stale-data warning when the API served the snapshot. */
export function format(cmd, data) {
  const snapshotAt = data?.snapshotAt ?? data?.event?.snapshotAt;
  const body = formatBody(cmd, data);
  return snapshotAt ? `WARNING: the live database did not answer. This is the nightly snapshot from ${snapshotAt} and may be out of date.\n\n${body}` : body;
}

function formatBody(cmd, data) {
  switch (cmd) {
    case "brief":
      return [`Week of ${data.weekOf ?? data.week}. ${data.weekLine ?? ""}`.trim(), "", ...(data.top ?? []).map((t) => `${t.rank}. ${line(t)}\n         First step: ${t.doThis}`)].join("\n");
    case "events":
      return [`${data.total} event(s), page ${data.page} of ${data.pages}`, "", ...(data.events ?? []).map(line)].join("\n");
    case "event": {
      const e = data.event;
      // A rung no source can fill reads "not tracked yet": its none means unknown, not absent.
      const untracked = new Set(e.untrackedRungs ?? []);
      const ladder = Object.entries(e.ladder).map(([k, v]) => `  ${k.padEnd(10)} ${untracked.has(k) ? "not tracked yet" : v}`).join("\n");
      return [line(e), "", e.verdictReason ? `Why: ${e.verdictReason}` : "", e.fix ? `Fix: ${e.fix}` : "", "Ladder:", ladder].filter(Boolean).join("\n");
    }
    case "check":
      return (data.results ?? []).map((r) => [`${r.query}: ${r.matched} match(es), ${r.actNow} Act now`, ...r.events.map((e) => `  ${line(e)}`)].join("\n")).join("\n\n");
    case "changes":
      return [`${data.total} change(s) since ${data.since}`, "", ...(data.changes ?? []).map((c) => `${c.at}  ${c.kind.padEnd(7)} ${VERDICT[c.verdict] ?? c.verdict}  ${c.title}\n  ${c.url}`)].join("\n");
    case "health":
      return `State: ${data.state}. ${data.summary ?? ""}\nLast complete run: ${data.lastCompleteAt ?? "unknown"}`;
    default:
      return JSON.stringify(data, null, 2);
  }
}

/** Runs one command. Returns the exit code. */
export async function run(argv, { fetchImpl = globalThis.fetch, out = console.log, err = console.error, env = process.env } = {}) {
  const { cmd, args, flags } = parseArgs(argv);
  let path;
  try {
    path = requestPath(cmd, args, flags);
  } catch (e) {
    err(e.message);
    return 2;
  }
  if (path === null) {
    out(USAGE);
    return 0;
  }
  const base = String(flags.base ?? env.STP_BASE_URL ?? DEFAULT_BASE).replace(/\/$/, "");
  let res;
  try {
    res = await fetchImpl(base + path, { headers: { accept: "application/json", "user-agent": USER_AGENT } });
  } catch (e) {
    err(`Could not reach ${base}: ${e.message}`);
    return 1;
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    err(`HTTP ${res.status}: the answer was not JSON.`);
    return 1;
  }
  if (!res.ok && !(cmd === "health" && data.state)) {
    // Problem details (RFC 9457): code, detail and hint.
    err(`HTTP ${res.status} ${data.code ?? ""}: ${data.detail ?? data.error ?? "request failed"}${data.hint ? `\n${data.hint}` : ""}`);
    return 1;
  }
  out(flags.json ? JSON.stringify(data, null, 2) : format(cmd, data));
  return 0;
}

/** True when Node was started on this file, also through a link such as node_modules/.bin/stp (npx, global installs). */
export function isMain(argv1 = process.argv[1], selfUrl = import.meta.url) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(selfUrl)) === realpathSync(argv1);
  } catch {
    return selfUrl === pathToFileURL(argv1).href;
  }
}

if (isMain()) {
  run(process.argv.slice(2)).then((code) => process.exit(code));
}
