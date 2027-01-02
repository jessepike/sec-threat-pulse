# Status

Updated Jan 1, 2027, 12:30 UTC. The database answers again: Neon came back about 01:50 UTC Jan 1 after a quota outage from about 19:30 UTC Dec 23. `/status.json` is `ok` with every source current. The owner declined a paid plan, so the Supabase move (#149) is still the lasting fix, in its own thread.

**Dec 29 outage answers (#187, #188, merged).** When the database fails, `/api/v1/changes`,
`/events/changes.xml` and `/api/v1/track-record` now answer 503 instead of 500. These three, the
corrections feed and the daily export send `no-store` and `Retry-After` on every 503. Successful
answers are unchanged. The published snapshot has no history, corrections or today's data, so these
endpoints stay unavailable until the database answers.

**Dec 29 shared brief reader (PR #184).** `/api/v1/brief`, MCP `get_brief` and the brief feed share one reader (`src/lib/api/brief.ts`). The database is authoritative. The nightly snapshot is served only when the database fails, labeled as a dated archive, and the database is not retried for 60 seconds. Answers carry `asOf` (last successful events sync, null when unknown). The cache is keyed by 30-minute bucket and a read 30 minutes old is never served. The brief API and RSS send `no-store` when unavailable. Snapshot-first serving is built and off (`preferPublication`), so this does not reduce Neon use yet. Admin hide, rename, merge and override now expire cached public reads. Known limit, already true of the fallback before this change: the published files cannot revoke themselves, so an outage can show what was hidden or corrected after the snapshot. Platform standard `14f3f46026a2b9b519abe51ba65d5b1052097a31` (commit as given in the task).

**Dec 29 no-op writes (#183, merged).** `upsertVulnerabilities` now updates a row only when the
merged values differ from the stored ones, so repeats leave the row and `updatedAt` alone. Nothing reads
that column as a heartbeat. Postgres may still lock a conflicting row, so this removes new row versions,
not the statement or all write cost; the saving on the database quota is not measured. OrbStack: 623 tests,
typecheck and lint passed; the runner tests also passed on a disposable Postgres 17.
Found, not fixed (older than this change): in `mergeVulnerabilityInputs`, a later duplicate with a
lowercase CVE ID replaces the uppercased ID, so the row is saved under the lowercase one.

**Dec 29 public health errors (pending PR review, not deployed).** `/status.json` and `/api/v1/health`
no longer publish error text. A failed check gives one of three fixed reasons (quota, unreachable,
unknown), and the stored "Last error" is dropped from source and events-sync reasons. The admin
console still shows it. The outside probe builds its alert issues from this report, so new ones no
longer carry error text either. Cron responses were not changed.

**Now.** Rules v3 is live. Waves 0 to 3 are built and Wave 4 prep is merged; the repo is public and indexing is on. One scheduled run every 30 minutes ingests and then rebuilds events. The outside probe owns every alert issue. A smoke test runs after each production deployment. Every source was current at 15:00 UTC on Dec 23; Cisco PSIRT was added Dec 4, Ivanti Dec 7, Fortinet and Chrome Releases Dec 11; Android Security Bulletins Dec 18; VulnCheck KEV has no key and is skipped. 214 events (146 Act now, 68 Watch, 0 Low).

**Waiting on the owner.** The first local backup (`npm run backup:local` needs `DATABASE_URL` in `.env.local`; the address has to come from the Vercel Storage page). Turning off Vercel Agent review. The CIRCL email, and the ransomware.live and Shadowserver forms.

**Next.** Watch Neon compute hours before they run out (the read-only snapshot fallback landed Dec 3). A scheduled backup once the owner picks a place for it. Routine-drafted write-ups and the blind scorer review from Wave 3. More keyless sources and the next rules version from Wave 2.

**Jan 1 daily routine.** Neon answers again since about 01:50 UTC (outage from about 19:30 UTC Dec 23, nine days). Alerts #165 (freshness) and #166 (agent tests) closed themselves; the nightly snapshot wrote to the `data` branch at 01:58 UTC. `/status.json` at 12:24 UTC: ok, 36 of 37 sources ok (VulnCheck unconfigured), 237 events (163 Act now, 74 Watch, 0 Low). A hand-run smoke test passed every check, but eight smoke alerts (#168, #174, #182, #185, #187, #189, #191, #195) stayed open. Cause: since #173 the smoke workflow found its own alerts with `gh issue list --author "github-actions[bot]"` and `.author.login == "github-actions[bot]"`, but that command reports the bot as `app/github-actions`, so it never matched. Every failing deploy opened a new issue and a pass closed none. Today's pull request reads the alerts over REST (`creator`, `user.login` and `user.type == "Bot"`, exact title) and on a pass closes every matching one; the deploy-failure alert gets the same fix. It also carries #180 (merge helper over REST), closed in favor of this one. The owner has to merge it: the helper on main still calls GraphQL, so no unattended merge can run. Five green Dependabot bumps (#175 to #179) wait for that. No feedback issues. Dec 28 to Dec 31 runs changed no code and made no pull request (kept to avoid a conflict with #180).

**Dec 27 daily routine.** Day four of the Neon quota outage: HTTP 402 "exceeded the quota" on every query. The fallback serves the 19:38 UTC Dec 23 snapshot (217 events: 150 Act now, 67 Watch, 0 Low) and `/status.json` reports `delayed`. New alert #174: the smoke test after the deploy of `dc4e40b` (#173) failed on the same five endpoints the fallback does not cover; explained on the issue. Alerts #165, #166 and #168 unchanged. Five green Dependabot patch and minor bumps are open: Next.js 16.5.3 (#175), ESLint 10.17.0 (#176), Playwright 1.66.1 (#177), eslint-config-next 16.5.3 (#178) and `@modelcontextprotocol/server` 2.6.0 (#179). They could not merge: the new merge helper from #173 calls GitHub GraphQL (`gh api graphql`, `gh pr checks`, `gh pr merge`), which cloud sessions refuse, so no unattended merge can run until it changes. Today's pull request moves the helper to the REST API with the same trust checks and the head SHA pinned, and keeps the newest run of each check (every Dependabot PR has a cancelled duplicate `check` job beside the green one). That PR has to be merged by the owner, since the routine may only merge with the helper already on main. No feedback issues. Improve loop: last row Dec 25, not stalled. Pull request #149 (Supabase move) belongs to the database thread.

**Dec 26 security repair (pending PR review).** Added per-author filtering for unattended issue
and comment intake, trusted same-repository merge checks pinned to the checked commit, alert-helper
author checks and stricter improve-panel identity checks. Verified the exact bot identities through
GitHub history. `docs/routine-trust.md` governs both scheduled sessions. GitHub still has no main
protection or active branch rules, no repository interaction limit, and secret scanning/push
protection disabled; `docs/security-settings-2026-12-26.md` records read-only results and proposed
commands for owner approval. No settings changed. OrbStack Node 24: `npm test` passed all 608 tests
in 73 files on its single run; `npm run lint` passed. Typecheck found a missing identity field in
the panel helper's JSDoc type; after correcting that annotation, `npm run typecheck` passed.
Read the provisional personal platform standard at commit
`122603304725722f555b1a5030a04b7db98d0b56`; this is T2 publishing with Public data and Internal
routine metadata. Existing runtime and hosting remain in place. No new upkeep service or spend.

**Jan 1 improve loop.** Stopped at step 1: smoke alerts #168 to #195 still open (database back; they close after #196). No change. The Android recheck runs next time.

**Dec 30 improve loop.** Stopped at step 1: alerts #165, #166, #168, #174, #182, #185, #187, #189 and #191 are open (database outage). No change. The Android recheck waits for the alerts to close.

**Dec 28 improve loop.** Stopped at step 1: alerts #165, #166, #168 and #174 are open (Neon quota). No change. The Android recheck waits for the alerts to close.

**Dec 29 duplicate CVE casing (PR open, not merged).** Fixes the problem noted under "Dec 29 no-op
writes": a later lowercase copy of a CVE ID in one batch no longer replaces the uppercased ID. Other merge
rules are unchanged. Existing production rows are unverified for lowercase IDs, and none were repaired.

**Dec 26 daily routine.** Day three of the Neon quota outage: every query still gets HTTP 402 "exceeded the quota". The fallback serves the 19:38 UTC Dec 23 snapshot (217 events: 150 Act now, 67 Watch, 0 Low) and `/status.json` reports `delayed`. Alerts #165 (freshness), #166 (agent tests: data age and the track record API) and #168 (smoke test on the five endpoints the fallback does not cover) are unchanged and close themselves when the database answers. The nightly snapshot refused to copy the fallback, by design, so `improve/live.json` is also from Dec 23. No feedback issues and no Dependabot pull requests. No open improve pull request; the loop ran Dec 25. Pull request #149 (Supabase move) belongs to the database thread. No code change today. Dec 19 entry moved to the archive.

**Dec 25 SonicWall source closed.** The owner chose one more review round for #164 (SonicWall PSIRT), merge only if every reviewer approved. Both Claude reviewers rejected again (line breaks written as `<br>` plus CRLF could split a denial; retraction wording), so it was closed unmerged. Lessons are in `docs/improve/ideas.md`. The next improve run is no longer blocked by an open improve pull request.

**Dec 25 improve loop.** Stopped at step 1: alerts #165, #166 and #168 are open (Neon quota) and improve pull request #164 is still open. No change. The Android recheck waits for the alerts to close.

**Dec 25 daily routine.** Neon still refuses every query with HTTP 402 "exceeded the quota"; the fallback serves the 19:38 UTC Dec 23 snapshot (217 events: 150 Act now, 67 Watch, 0 Low) and `/status.json` reports `delayed`. New alert #168: the smoke test after the docs-only deploy of `e3161c9` (#167) failed on the five endpoints the fallback does not cover (changes feed and API, corrections feed, track record API, dated CSV export); explained on the issue, no rollback needed. Alerts #165 and #166 unchanged and close themselves when the database answers. The nightly snapshot refused to copy the fallback, by design. No feedback issues and no Dependabot pull requests. Improve loop: #164 (SonicWall PSIRT) still open and belongs to the loop. Pull request #149 (Supabase move) belongs to the database thread. No code change today. Dec 18 entries moved to the archive.

**Dec 24 daily routine.** Neon refuses every query with HTTP 402 "exceeded the quota" since shortly after the last complete run at 19:30 UTC Dec 23, only seven days after it came back on Dec 16. No code change caused it. The fallback serves the 19:38 UTC Dec 23 snapshot (217 events: 150 Act now, 67 Watch, 0 Low). Alerts #165 (freshness) and #166 (agent tests: data age and the track record API, which the fallback does not cover) are explained on the issues and close themselves when the database answers. No feedback issues and no Dependabot pull requests. The smoke test passed on the deploy of `6dfc22d` (#163). The nightly snapshot last wrote to the `data` branch at 19:39 UTC Dec 23 and refuses to copy the fallback, by design. Improve loop: pull request #164 (SonicWall PSIRT, Dec 23) is open with a failing CI check and belongs to the loop; not stalled. Pull request #149 (Supabase move) belongs to the database thread and was left alone. No code change today. Dec 17 entry moved to the archive.

**Dec 23 daily routine.** No feedback or alert issues and no Dependabot pull requests. `/status.json` at 15:13 UTC: ok, 36 of 37 sources ok (VulnCheck unconfigured), 214 events (146 Act now, 68 Watch, 0 Low). The smoke test passed on the deploy of `3501891` (#162). The nightly snapshot wrote to the `data` branch at 19:57 UTC Dec 22 (the 01:29 and 12:29 UTC runs skipped as too recent, by design), the agent test set passed at 12:24 UTC and the freshness probe ran at 10:52 UTC. Improve loop: last row Dec 21 (no change), not stalled; `improve/live.json` written Dec 22 19:57 UTC. Pull request #149 (Supabase move) belongs to the database thread and was left alone. The run started late (about 15:13 UTC) after a usage limit stopped the 12:23 UTC start. No code change today. Dec 16 entries moved to the archive.

**Dec 22 daily routine.** No feedback or alert issues and no Dependabot pull requests. `/status.json` at 12:24 UTC: ok, 36 of 37 sources ok (VulnCheck unconfigured), 214 events (146 Act now, 68 Watch, 0 Low). The smoke test passed on the deploy of `2826a5a` (#161). The nightly snapshot wrote to the `data` branch at 21:44 UTC Dec 21 (the 02:45 UTC run skipped as too recent, by design), the agent test set passed at 02:39 UTC and the freshness probe ran at 11:25 UTC. Improve loop: last row Dec 21 (no change), not stalled; `improve/live.json` written Dec 21 21:44 UTC. Pull request #149 (Supabase move) belongs to the database thread and was left alone. No code change today. Dec 15 entry moved to the archive.

**Dec 21 improve loop.** No change: nothing in the coverage lane scored above 0.5 (GHSA about 0.4, Mozilla advisories about 0.3 because Mozilla has said nothing is attacked since Oct 2024). The Apple source recheck holds: 36 sources ok against 35 after it shipped. Android recheck on Dec 25.

**Dec 21 daily routine.** No feedback or alert issues. Merged six green Dependabot patch and minor bumps: CodeQL action 4.39.7 (#151), Next.js 16.5.2 (#155), eslint-config-next 16.5.2 (#156), `@types/react` 19.3.4 (#154), `@types/node` 24.19.5 (#153) and, after Dependabot rebased it, mcp-handler 2.6.0 (#152). Also merged yesterday's docs-only routine pull request (#158). Tests (601), lint and typecheck pass on the merged main, and the smoke test passed on the deploy of `1a133fb`. `/status.json` at 12:25 UTC: ok, 36 of 37 sources ok (VulnCheck unconfigured), 213 events (146 Act now, 67 Watch, 0 Low). The nightly snapshot wrote to the `data` branch at 17:51 UTC Dec 20, the agent test set passed at 00:22 UTC and the freshness probe last ran at 06:15 UTC (best-effort GitHub schedule). Improve loop: last row Dec 18 (Android), not stalled; `improve/live.json` written Dec 20 17:51 UTC; the Apple recheck due today belongs to the loop. Pull request #149 (Supabase move) belongs to the database thread and was left alone. Dec 14 entries moved to the archive.

**Dec 9 MCP registry.** The MCP server is listed in the official registry as `com.securitythreatpulse/security-threat-pulse` 1.0.1 (1.0.1 adds the pulse icons, which mcptry scores), proven by a root TXT record (`v=MCPv1; k=ed25519; p=...`) in Cloudflare. The signing key was not kept: to publish a new version, make a new ed25519 key, replace that TXT record, then run `mcp-publisher login dns` and `mcp-publisher publish`. The GitHub repo now has a description, topics and the securitythreatpulse.com homepage. Check Smithery, PulseMCP and Glama for pickup around Dec 16 before submitting by hand.

**Dec 3 outage fallback.** When the database does not answer, the home page, events index, event pages, vendor pages, the board brief, the API (list, detail, brief, check_stack), MCP and the events feed now serve the nightly snapshot from the public `data` branch on GitHub. A yellow SNAPSHOT FROM strip marks every page that uses it. `/status.json` answers 200 with state `delayed`, the database's own error and a `fallback` field, so the probe opens a stale alert that names the cause and never opens source alerts from it. The snapshot workflow refuses to copy the snapshot back. The bulk export answers 503 with a link to the snapshot, so a dated export is never old data. Not covered: corrections (shows "not available"; its feed answers 503), track record API and the changes feed and API (still fail). Written narratives are not in the snapshot, so event pages lose those sections during an outage.

Older entries are in [docs/status-archive.md](docs/status-archive.md).
