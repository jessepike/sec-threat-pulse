# Lessons

Hot buffer. One line per insight, newest first. Keep the last 15 or so; promote lasting patterns
into AGENTS.md or docs and drop them from here. Read at session start.

## 2026-12-02

- A Next build with an unreachable database still passes here because the public pages render on demand; only the pre-build migrate step needed the database. Test the build against a dead host before assuming an outage blocks deploys for a deep reason.

## 2026-12-01

- CISA can list a flaw on KEV before its CVE record is published (GeoServer: KEV Nov 27, CVE record Nov 30). A check that assumes disclosure comes first fails on true data; check the clock's arithmetic, not the order, and say the gap in words on the page.

## 2026-11-26

- Input filters copied from one regex (`[\w .&/+-]`) quietly refuse real vendor names from KEV such as "Hewlett Packard Enterprise (HPE)". When a filter takes names the site itself prints, test it against the names in the data.

## 2026-11-22

- A green routine pull request can be left open when the session ends before the merge (#62, Nov 21). Check for an open `routine/*` pull request at the start of each run and carry it forward.

## 2026-11-30

- Drizzle wraps every driver error as "Failed query: <sql>" and keeps the real reason in `error.cause`. Report the cause chain in any public error summary, or an outage reads as "select 1 failed" and says nothing.
- The production build runs migrations first, so a database outage also blocks every deploy, including the fix meant to diagnose it. Check the commit's `Vercel` status after a merge, not only the smoke test, which never runs on a failed build.

## 2026-11-20

- An adapter that loops over many documents must catch per document: one bad file otherwise fails every run and freezes the cursor. And `onConflictDoNothing` on the dedupe key drops revisions, so key multi-CVE documents per CVE. Both were caught by the improve panel, not by tests.
- A guard step that only reports `failure` stays silent when setup breaks first: the smoke step was `skipped` after the runner's apt mirrors timed out, so a deploy went unchecked with no alert. Treat "skipped after a failed setup" as a failure.

## 2026-11-16

- The cloud container's proxy refuses cisa.gov and ENISA, but raw.githubusercontent.com and partial git clones of public repos work. Prefer sources that publish to GitHub (CISA's CSAF repo) when the fixture has to be recorded from the container.

## 2026-12-04

- A vendor's machine-readable feed can be off limits while its HTML is not: Palo Alto Networks' robots.txt disallows `/json`, the only place its exploitation text lives. Read robots.txt before building on an endpoint, and in a vendor's note, check "attempts" before "exploitation": "aware of exploitation attempts" also matches "aware of exploitation".

## 2026-11-14

- A loop that grades its own work needs an instrument it cannot change in the same run. The improve loop's scorecard, keep rule and tier check are tier 2 files, and model reviewers are only independent when they see different inputs: nine same-style judges are worth about two votes.

## 2026-11-09

- Two crons seven minutes apart never let Neon sleep: its free plan suspends after 5 idle minutes and counts awake time against 100 compute hours a month. Count scheduled database touches per hour, not query cost.
- An issue opened with the owner's own token notifies nobody, because GitHub does not email you about your own actions. Alerts must come from a bot identity.
- Making the repo public did not speed up GitHub's scheduler: the 30-minute freshness probe still ran about every 7 hours (Nov 10: 02:01, 09:40 UTC). Plan around a best-effort schedule.
- A daily schedule on this private repo can be skipped outright, not only delayed (05:23 snapshot and 05:17 agent tests had not fired 7 hours later). Give each daily workflow fallback slots with a skip guard instead of one slot.

## 2026-11-08

- A pull request that adds columns took the live site down for 15 minutes twice (#16, #17): the new build selected the columns before the next cron tick applied the migration. Migrations now run in the Vercel build (`scripts/db-migrate.mjs`, production only) before `next build`, and must stay additive because the old deployment serves until the new one is live.
- The routine's GitHub access cannot dispatch a workflow (403 "Resource not accessible by integration"), so a drill or a manual rerun needs the owner. Squash merges also leave old branches that git cannot prove are merged; check the PR list, not `git branch --merged`.
- GitHub ran none of the new scheduled workflows in the first four hours after they landed on main, and this repo's weekly schedule has fired up to nine hours late. Private repos get low scheduler priority and capped minutes. Do not treat a missing first scheduled run as a workflow bug; use "Run workflow" for a drill.
- A symbol glyph (▲ ◆ ●) in a `next/og` image makes Satori fetch a font for it from Google at request time; on Vercel that call fails with 400 on every share. Keep share images to letters and draw shapes with divs.
- The auto-mode classifier refuses `git push --force-with-lease` and edits that remove a security job, even on a branch only this session uses. Merge the stale remote branch instead of forcing, and gate a job instead of deleting it.
- The freshness probe judged any non-200 as "no report" and threw away the 503 body, which carries the site's own error text. Keep the summary on every failed answer, or a down alert says nothing about why.

## 2026-11-07

- The live site cannot be reached from the cloud container or the device VM (proxy refuses the host). Fetch it with the Vercel MCP `web_fetch_vercel_url` tool, or build locally with sample data for screenshots.
- A health check that runs inside the cron it watches goes quiet exactly when the cron dies. The probe has to run from another host (GitHub Actions).
- Nothing was committed for 11 days because sessions only start when someone opens one. Autonomy needs a scheduled routine, not a standing rule in AGENTS.md.
- Security Market Pulse's own blind score found stale and mislabeled figures that reviewers had passed. Freshness and label checks belong in the build, not in review.
- [withheld:2026-11-07] gitleaks-action on a pull_request event needs `pull-requests: read` on its job; with only `contents: read` it dies with a 403 before scanning, which looks like a leak finding but is not.
- [withheld:2026-11-07] db.test.ts fixtures are dated October 2026 and the home page filters on the last 30 days from Date.now(), so the suite expired on Nov 2 with no code change. Pin the clock with vi.useFakeTimers({ toFake: ['Date'] }) in any test that mixes fixed dates with a rolling window.
- Vercel sent no GitHub `deployment_status` event for this repo (the deployments list is empty), so a workflow on that trigger never ran. `repository_dispatch` with type `vercel.deployment.success` did not arrive either. The commit status named `Vercel` does, so trigger on `status`. Check that a new workflow actually ran once before calling it done.
- A source that needs a key and has none must cost nothing per run and must not be credited on the site. Check `requiresEnv` before any database write, and show its credit only when `isConfigured` says it is read.
- A vendor exploitation parser built on a word denylist kept leaking false rung 4 credits through nine review rounds. Rules that can only under-credit (a statement names exactly one CVE, or its section mentions only one) ended it. Start there for the next free-text vendor source.
- Dec 11 (improve loop): Blogger posts join spans with no space, so "in V8.Google is aware" is one sentence after stripping tags. Split at a full stop before a capital, and take a CVE only from inside the statement. With insert-or-skip storage, put strength in the dedupe key so a later confirmation is not dropped behind a report.
- Dec 14 (improve loop): Apple publishes a CSAF file for each security release (linked as "Download JSON" on the page), one entry per CVE. Structured per-CVE notes make attribution safe without free-text rules; look for a CSAF link before parsing a vendor's HTML.
- Dec 15 (routine): expiring the whole page cache on every 30 minute run meant each crawler visit afterwards woke the database, so it rarely slept and the Neon free plan ran out mid-month. Expire only on a real change. Also, GitHub ran the 30 minute freshness probe about twice a day; dispatch it by hand when `/status.json` is delayed.
- Dec 16 (routine): Neon words a spent quota several ways ("compute time quota", plain "exceeded the quota" with HTTP 402). Match the status code too, and check that the deploy after a fix actually went live, not just that it merged.
- Dec 17 (routine): Neon came back on its own about 48 hours after the 402 started, well before Jan 1, so its quota window is not simply the calendar month. Note the recovery time each outage to learn the pattern. Also check the top of `status.md` after an edit: a header had been glued onto the line above `# Status`.
- Dec 18 (improve loop): source.android.com sometimes answers with a machine translation (`<html lang="pt-BR-x-mtfrom-en">`) for the same URL, so a parser silently finds nothing. Ask for English (`?hl=en`, `Accept-Language: en`) and treat a page in another language as a failed fetch.
- Dec 24 (routine): Neon's quota ran out again on Dec 23, seven days after it recovered on Dec 16 at no code change, so recovery does not mean a fresh monthly allowance. Treat the free plan as able to fail any week until the database moves.
- Dec 27 (routine): the Dec 26 merge helper used `gh api graphql` and `gh pr`, which cloud Claude sessions refuse, and its tests mocked `gh` so they could not notice. Run a new ops helper once for real in the environment that will use it before calling it done.
- Jan 1 (routine): `gh issue list --json author` reports a GitHub App bot as `app/github-actions`, not `github-actions[bot]`, so an identity filter on that login never matches. Use REST (`user.login`, `user.type`) for bot identity, and test that a dedupe filter finds a real issue before trusting it.
