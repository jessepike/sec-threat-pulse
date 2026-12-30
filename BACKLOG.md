# Backlog

Mirror of the owner's planning doc. Gates decide when a phase is done.

## Phase 0: Foundations · Gate: live site deployed on securitythreatpulse.com (met Oct 24, 2026)

- [x] Repo, data model, agent docs
- [x] Vercel project, Neon database, DNS
- [x] Public site: port of the three prototypes (home, event page, board brief); dark default, grey setting
- [x] Admin console: login, audit log, Overview, Roadmap, Settings
- [x] Security baseline: headers, secret scanning, dependency audit, locked-down admin routes
- [x] Methodology v0, disclosure, terms of use, "not advice" disclaimer, privacy policy, attribution block

## Phase 1: Data spine · Gate: 7 days of unattended fresh updates (clock started Oct 24, 2026)

- [x] Adapters: CISA KEV, VulnCheck KEV, CVE List V5 + Vulnrichment, EPSS, NVD, CIRCL sightings,
      Metasploit, nuclei-templates, PoC-in-GitHub, Exploit-DB, SEC EDGAR 8-K, HIBP, WA AG, CA AG
- [x] Ingest runner, cron route, run bookkeeping
- [ ] Raw archive in R2 (code ready; bucket not created)
- [x] Event grouping, ladder computation, verdict rules v0
- [x] Admin: Sources, Pipeline runs, Events (merge, override with reason)
- [ ] Admin: split an event
- [x] Feed health checks and alerts (GitHub issues labeled `alert`; DELAYED marker on the site)
- [x] Cost alerts: database storage alert at 80% of the Neon free plan (Vercel usage not yet watched)
- [ ] Survive a database outage (site was down from Nov 28): watch Neon compute hours before they run out. Done Dec 2: a production build goes on when only the database is unreachable. Done Dec 3: pages, API and MCP serve the nightly `data` branch snapshot read-only when Neon does not answer. Dec 15: compute ran out again (402 quota, mid-month); quiet scheduled runs no longer expire the page cache and data caches keep 6 hours, so visits stop waking the database between runs. Still open: track record API and changes feed in the fallback; an outside trigger for the freshness probe (GitHub ran the 30 minute schedule about twice a day)
- [x] Claim-labeling and takedown policy (`docs/policy-claims-and-takedown.md`, approved Oct 25, 2026; public on /methodology)

## Phase 2: Verdict rules · Gate: accuracy measured and near target

- [x] Verdict rules v1, versioned (v0 kept for replay)
- [x] Backtest harness and 18 months of history (`npm run backtest`, `docs/methodology-rules.md`)
- [x] Independent review of the backtest, corrected measurement, rules v2 (active; v0 and v1 kept for replay)
- [ ] Collect vendor confirmed exploitation and VulnCheck KEV for ground truth; rerun
- [x] Admin: Rules, Scorecard; public methodology and changelog (the page renders `docs/methodology-rules.md`)
- [x] Pre listing calls need events before a KEV listing (early events `early-<cve>`; a later KEV listing adopts them)
- [ ] Second exploitation report source so "two independent reports" can confirm without KEV

## Permissions and partnerships (owner sends; agents draft)

- [ ] ransomware.live written approval · VulnCheck agent re-serving · CIRCL data license
- [ ] Shadowserver, GreyNoise, CrowdSec partnership talks (rungs 2 and 3)

## Research and plan (Nov 7, 2026)

- [x] Orientation, gap analysis and five-wave plan (`docs/plan/world-class-plan-2026-11-07.md`)
- [x] SMP as the model (`docs/research/smp-model.md`)
- [x] Leader needs research (`docs/research/leader-needs.md`)
- [x] Comparables and primitives research (`docs/research/comparables-and-primitives.md`)
- [x] Live site review (`docs/research/site-review-2026-11-07.md`)
- [x] Value brief and development approach (`docs/plan/value-brief.md`)
- [x] Owner review: the value brief's five proposed decisions and the revised wave order (accepted Nov 8, 2026)

## Wave 0: Durable floor and autonomy (started Nov 8, 2026) · Gate: 7 days fresh with no session; a staged outage caught within 24 hours

- [x] Public `/status.json` and `/api/v1/health`: last complete sync, last attempt, per-source health, rules version
- [x] Outside-host freshness probe (GitHub Action) that opens and closes `alert` issues (scheduled runs confirmed Nov 8)
- [x] Nightly snapshot of the public API to a `data` branch, CC BY 4.0 for STP's own fields (first commit Nov 8, 12:00 UTC)
- [x] Daily Claude Code routine: feedback issues, alerts, Dependabot, status.md; merges its own PRs on green (`docs/routine.md`, scheduled 4:23 AM Pacific)
- [ ] Hygiene: merge safe Dependabot bumps and hold ESLint 10 (done Nov 8; TypeScript majors ignored in Dependabot since Nov 17); delete the 9 merged `feat/*` branches (owner); gitleaks-action 3 waits for the owner
- [ ] Probe drill: a staged outage caught within 24 hours (workflow dispatch worked from the routine on Dec 15; owner can also run Freshness probe with `simulate: down` from the Actions tab)
- [x] Small fixes from the site review: share-image font error, empty "why it matters" texts, duplicate CIRCL evidence rows, verdict reason template, first-seen date shift, Low count card, feed guids, sample data

## Wave 1: Evidence and product spine (started Nov 8, 2026) · Gate: the top 5 is computable and published with its rule; a 30-question agent test set passes nightly

- [x] `affectedProducts` on every event: every vulnerable vendor/product pair from NVD CPE and the CVE record, canonical names from a hand-kept table (`src/lib/products/`), embedded products from a sourced component table
- [x] The clock per event: disclosure, exploit code, first attack report, KEV listing, federal deadline, each linked to its source
- [x] Independent-source counts per rung
- [x] Richer API fields (`affectedProducts`, `cvss`, `epss`, `exploitMaturity`, `kevListed`, `kevDateAdded`, `kevDueDate`, `clock`, `ladderSources`) and filters (`product`, `cve`, `since`); OpenAPI 3.1 at `/api/v1/openapi.json`; MCP tools take `product` and `since`
- [x] `/events?product=` filter and product chips on event pages
- [x] Ranking rule for the top 3 to 5 (versioned, backtested) and a tier inside Act now: drafted as rules v3 (`src/lib/ladder/rules/v3.ts`, tier study in `reports/backtest/studies/`); wired through sync, lists, API and pages, inactive until the owner approves
- [x] Owner approved v3 (Nov 8, 2026): `CURRENT_RULES_VERSION` is v3, changelog entry added, methodology section live
- [x] 30-question agent test set run nightly (`scripts/agent-tests.mjs`, `.github/workflows/agent-tests.yml`, 05:17 UTC, opens an `alert` issue on failure)
- [x] Changes RSS and dated CSV export: `/api/v1/changes` and `/events/changes.xml` (verdict and ladder changes with the state they replaced), `/api/v1/export/events-YYYY-MM-DD.csv|json` with a license link, `events-latest.*` redirecting to today

## Wave 2: Verdicts worth trusting (started Nov 8, 2026) · Gate: a public live track record exists; a later rules version beats v2 on held-out data

- [x] Live track record at `/track-record` and `/api/v1/track-record` (MCP `get_track_record`): every early Act now scored against KEV at 30 days, per rules version, with 95% intervals, pending calls, KEV listings called first and lead time; backtest per version beside it
- [x] Keyless second exploitation source: Microsoft (MSRC CVRF, "Exploited:Yes" is vendor confirmed exploitation)
- [ ] More keyless sources: ENISA EUVD, vendor PSIRT feeds (Cisco done Dec 4, #94), CISA ICS advisories (done Nov 20, #60)
- [x] Exposure and Damage shown as "not tracked yet" where no source covers them (`src/lib/ladder/coverage.ts`; event page, `untrackedRungs` in the API and CSV)
- [ ] Next rules version: backtest, one held-out reveal, owner approves

## Wave 3: Reader product (started Nov 8, 2026) · Gate: a leader gets the week's top items in one screen on a phone

- [x] Home page leads with the top 5 Act now in rank order and one sentence for the week from fixed templates (`src/lib/data/top.ts`)
- [x] Weekly short list as RSS at `/brief/feed.xml` (one item per week, id'd by the Monday) and JSON at `/api/v1/brief`
- [x] Vendor pages at `/vendors/{key}` and `/vendors?stack=` (your vendors in the address, bookmarkable)
- [x] `get_brief` and `check_stack` as MCP tools and API (`/api/v1/brief`, `/api/v1/check-stack?products=`); agent questions 32 and 33
- [x] One live chart: CISA KEV additions per week, last 12 weeks, on the home page (hover and focus tooltips, table view)
- [x] NEW and CHANGED markers from `verdict_history` (first or latest verdict or ladder change in 7 days)
- [x] Phone fold and tap targets: shorter mission block, one-row nav on phones (TRENDS hidden there), 24px targets on breadcrumbs

## Wave 4: Launch (started Nov 8, 2026) · Jesse decides each outward step · Steps and drafts in `docs/launch/launch-steps.md`

- [x] `/llms-full.txt`: the llms.txt index plus the whole methodology in one plain text file
- [x] `server.json` for the official MCP registry (not published)
- [x] Drafted permission asks (CIRCL, ransomware.live) and partnership asks (Shadowserver, GreyNoise, CrowdSec)
- [ ] Owner: turn indexing on (`STP_ALLOW_INDEXING=true` in Vercel production)
- [ ] Owner: publish the MCP registry listing
- [ ] Owner: send the permission and partnership asks

## Public repo (owner asked Nov 8, 2026) · Gate: owner flips visibility

- [x] Pre-flight: full-history secret scan, fixture review, MIT LICENSE, README
- [ ] Owner makes the repo public in GitHub settings; CodeQL then runs on its own

## Improve loop (Nov 14, 2026) · Gate: four weeks of runs, each kept change holding at its 7 day recheck

- [x] Design doc with research and the risk-tiered model review panel (Claude Doc "STP self-improvement loop: design")
- [x] Scorecard (`npm run scorecard`), live scorecard on the `data` branch, keep rule, tier check, CI gate, PAUSE switch (`docs/improve/`)
- [ ] Scheduled routine: Monday, Wednesday, Friday 9:47 AM Pacific
- [ ] Two dry runs read by the owner
- [ ] Owner: install Gemini Code Assist as a fourth reviewer (check the free tier first)
- [ ] Four week review: ledger, kept against discarded, how often each reviewer blocked

## Later phases

- [ ] Cache fill race (predates the visit comparison): a database read that began before a tag expiry, on any instance, can store old data afterwards

- [ ] Since your last visit: compare every tracked event, not only the flaws listed on the home page (deferred Dec 30; needs a compact per-event record served without a database read per visitor)

3 News and claims · 4 Machine layer (API v1, Act now RSS, llms.txt and MCP server live Oct 25; agent test set to do) · 5 Audience views · 6 Launch
