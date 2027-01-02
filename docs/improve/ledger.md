# Improve loop ledger

One row per run, newest first, kept or not. `docs/improve/program.md` says how a row is written.
Reviewers: C = Codex, S = Claude on sonnet, O = Claude on opus (adversarial), G = Gemini; a = approve, r = reject.

| Date | Item | Target metric | Before | After | Result | Reviewers | PR |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2027-01-01 | None: stopped at step 1, alert issues #168, #174, #182, #185, #187, #189, #191 and #195 open (the database answers again since about 01:50 UTC Jan 1; these smoke alerts wait on #196 to close themselves) | none | | | stopped | not run (no change) | |
| 2026-12-30 | None: stopped at step 1, alert issues #165, #166, #168, #174, #182, #185, #187, #189 and #191 open (Neon free plan quota exceeded since Dec 23, site serving the snapshot) | none | | | stopped | not run (no change) | |
| 2026-12-28 | None: stopped at step 1, alert issues #165, #166, #168 and #174 open (Neon free plan quota exceeded since Dec 23, site serving the snapshot) | none | | | stopped | not run (no change) | |
| 2026-12-25 | None: stopped at step 1, alert issues #165, #166 and #168 open (Neon free plan quota exceeded since Dec 23, site serving the snapshot) and improve pull request #164 (SonicWall PSIRT) still open | none | | | stopped | not run (no change) | |
| 2026-12-23 | SonicWall PSIRT advisories (SonicWall's own "active exploitation" statements in its advisory list) as a keyless vendor exploitation source (`sonicwall-psirt`), tier 2. Adobe tried and out (its site refuses the STP User-Agent) | repo.keylessSources | 36 | 37 | discarded (owner chose one more panel round, merge only on full approval; round 3 rejected) | C a (65d9c7b, b02783f; usage limit after), S r x3, O r x3 | #164 (closed) |
| 2026-12-21 | None: nothing in the coverage lane scored above 0.5 (top: GHSA through OSV about 0.4; Mozilla advisories about 0.3, no in-the-wild statement since Oct 2024). Recheck of #137 (`apple-security`): gain holds | live.sourcesOk (recheck) | 35 | 36 | none | not run (no change) | |
| 2026-12-18 | Android Security Bulletins (Google's "indications ... limited, targeted exploitation" note box) as a keyless vendor exploitation source (`android-bulletin`), tier 2. Recheck of #127 (`chrome-releases`): gain holds | repo.keylessSources (live.sourcesOk and live.earlyActNowShare at the 7 day recheck, Dec 25) | 35 | 36 | kept | C a (after a P2 fix: a 45 s run budget, so a slow Google cannot overrun the shared cron), S a x3, O a x3 (edge cases from their approvals fixed along the way: a second list in a note box, hidden comments and scripts, an "Updated" date after another separator or unreadable, an undated page holding newer ones) | #148 |
| 2026-12-16 | None: stopped at step 1, alert issues #138, #139 and #144 open (Neon free plan quota exceeded since Dec 14, site serving the snapshot) | none | | | stopped | not run (no change) | |
| 2026-12-14 | Apple security releases (in-the-wild statements in Apple's CSAF files) as a keyless vendor exploitation source (`apple-security`), tier 2. Recheck of #114 (`ivanti-psirt`): gain holds | repo.keylessSources (live.sourcesOk and live.earlyActNowShare at the 7 day recheck, Dec 21) | 34 | 35 | kept | C a (after a P2 fix: a statement from a newer page is held while an older page is unread), S a x2, O a x2 | #137 |
| 2026-12-11 | Chrome Releases in-the-wild statements as a keyless vendor exploitation source (`chrome-releases`), tier 2. Recheck of #94 (`cisco-psirt`): gain holds | repo.keylessSources (live.sourcesOk and live.earlyActNowShare at the 7 day recheck, Dec 18) | 33 | 34 | kept | C a (after a P2 fix: a confirmation after a stored report kept its own key), S a x2, O a x2 (after a fix to its first-round finding that a bug line glued by spans could lend its CVE) | #127 |
| 2026-12-09 | None: nothing buildable in the coverage lane scored above 0.5; the top pick (Fortinet PSIRT) needs filestore.fortinet.com, which the build container cannot reach | none | | | none | not run (no change) | |
| 2026-12-07 | Ivanti security advisory posts as a keyless vendor exploitation source (`ivanti-psirt`), tier 2 | repo.keylessSources (live.sourcesOk and live.earlyActNowShare at the 7 day recheck, Dec 14) | 31 | 32 | kept | C a (after two P1 and three P2 fixes), S r x3 then a, O r x2 then a | #114 |
| 2026-12-04 | Cisco PSIRT exploitation notes as a keyless source (`cisco-psirt`), tier 2 | repo.keylessSources (live.sourcesOk and live.earlyActNowShare at the 7 day recheck, Dec 11) | 30 | 31 | kept | C a (after a P1 and a P2 fix), S r then a, O r then a | #94 |
| 2026-12-02 | None: nothing in the coverage lane scored above 0.5; the seven source hosts are still refused | none | | | none | not run (no change) | |
| 2026-11-30 | None: stopped at step 1, alert issues #77 and #78 open (site down since Nov 28) | none | | | stopped | not run (no change) | |
| 2026-11-27 | None: nothing in the coverage lane scored above 0.5. Recheck of #60 (`cisa-ics`): gain holds | live.sourcesOk (recheck) | 30 | 30 | none | not run (no change) | |
| 2026-11-25 | None: nothing in the coverage lane scored above 0.5 | none | | | none | not run (no change) | |
| 2026-11-23 | None: nothing in the coverage lane scored above 0.5 | none | | | none | not run (no change) | |
| 2026-11-20 | CISA ICS advisories as a keyless source (`cisa-ics`), tier 2 | repo.keylessSources (live.sourcesOk at the 7 day recheck, Nov 27) | 29 | 30 | kept | C a (after a P2 fix), S r then a, O a | #60 |
| 2026-11-18 | CISA ICS advisories, rechecked against main | repo.keylessSources | 29 | 30 | dry: would keep | not run (dry) | |
| 2026-11-16 | CISA ICS advisories as a keyless source (`cisa-ics`), tier 2 | repo.keylessSources (live.sourcesOk at the 7 day recheck) | 29 | 30 | dry: would keep | not run (dry) | |
| 2026-11-14 | Baseline scorecard (the loop's build, not a run) | none | | | baseline | | |

Baseline, rules v3, backtest tuning period 2025-04-01 to 2026-03-31 (3,094 CVEs), no live numbers yet:
early Act now right within 30 days 0.4634 · KEV additions called before listing 0.1934 · median lead
4 days · Watch confirmed within 90 days 0.1036 · Low hold, KEV stratum 0.2126 · Act now on KEV listing
day 0.9053 · verdict changes per CVE 1.185 · sources 30 (29 keyless) · untracked rungs 2.

Nov 16 dry run 1. Would ship: a `cisa-ics` adapter reading CISA's CSAF repository on GitHub (its
`changes.csv`, then each document changed in 30 days, at most 25 a run), one `advisory` observation
per advisory that names CVEs, linking to CISA's page; vendor roll-ups over 50 CVEs skipped; no
vulnerability facts written. 250 counted lines, tier 2 (new adapter, registry). Tests 465 of 465,
lint and typecheck clean, `keep.mjs` KEEP on `repo.keylessSources` (29 to 30, repo.sources 30 to 31)
and on `--target none`; no backtest metric moved. Why this over ENISA EUVD and vendor PSIRTs: it is
public domain, needs no terms check, and GitHub is reachable from both Vercel and the build
container, while cisa.gov and ENISA are refused by the container's proxy, so no fixture could be
recorded for them. The build is saved as a patch for the first real run.

Nov 18 dry run 2. Gates clear (no PAUSE, no alert issue, no open improve pull request); live
scorecard from the Nov 18 14:20 UTC snapshot, no kept rows to recheck. Pick: CISA ICS advisories
again. Nothing else in the coverage lane comes close: it is built, keyless and public domain, while
ENISA EUVD and the vendor PSIRT feeds still cannot be reached from the build container for a
fixture. Would ship: the Nov 16 build, unchanged. The saved patch applies cleanly to main at
`924c224`; tests 465 of 465, lint and typecheck clean; `keep.mjs` KEEP on `repo.keylessSources`
(29 to 30) and on `--target none`; tier 2 (`src/lib/ingest/registry.ts`, `docs/source-registry.md`).
CISA's `changes.csv` still has the same two-column format and listed 11 new advisories on Nov 17.
Real runs start next run with this item.

Nov 20, first real run. Gates clear; live scorecard from the Nov 20 14:10 UTC snapshot; no kept rows
to recheck. Shipped CISA ICS advisories (#60, squash `16ded3b`). The panel changed the build twice:
Codex (P2) found that a revised advisory reused its dedupe key, so CVEs it added were dropped, and the
sonnet reviewer rejected because one failing document failed the whole run and froze the cursor.
Fixed: one observation per CVE (`cisa-ics:<advisory>:<cve>`), and per-document failure handling
(a failed document is retried next run without the ETag, a 404 is marked read, the run fails only
when every document fails). Tests 468 of 468, lint and typecheck clean, `keep.mjs` KEEP on
`repo.keylessSources` (29 to 30) and `--target none`; no backtest or live metric moved. The opus
reviewer reran everything and read 87 live documents (248 observations, 0 failures, 304 on rerun).
Recheck `live.sourcesOk` (29 now, expect 30) on Nov 27.

Nov 23, run 2. Gates clear (no PAUSE, no alert issue, no open improve pull request); live scorecard
from the Nov 23 16:13 UTC snapshot. `live.sourcesOk` is already 30, so the Nov 20 gain holds ahead
of its Nov 27 recheck. No kept rows are 6 to 8 days old. Nothing shipped, because no candidate
scored above 0.5. ENISA EUVD and the Palo Alto Networks, Fortinet and Cisco advisory feeds are
still refused by the build container's network (rechecked today, along with cisa.gov), so no
fixture test can be written for them; this blocks every keyless source not hosted on GitHub. The
`cisa-ics` stuck document guard scores about 0.2: all 68 documents changed in the last 30 days
parse cleanly today, so the failure it guards against has not happened. Collapsing a repeated
advisory in the evidence list (31 of those 68 documents name more than one CVE) is UX lane work
and moves no coverage metric. Both stay in `ideas.md`.

Nov 25, run 3. Gates clear (no PAUSE, no alert issue, no open improve pull request); live scorecard
from the Nov 25 15:49 UTC snapshot, unchanged from Nov 23 (`live.sourcesOk` 30, `repo.keylessSources`
30, `live.earlyActNowShare` 0). No kept rows are 6 to 8 days old; the CISA ICS recheck is Nov 27.
Nothing shipped. The hosts parked for the owner (ENISA, Palo Alto Networks, Fortinet, Cisco,
cisa.gov) and two new ones tried today (MSRC's API, Ivanti) are still refused by the build
container. Google Project Zero's in-the-wild list (a Google Sheet) and inthewild.io are refused too.
New candidate found: GitHub security advisories through OSV's public bucket on Google Cloud Storage,
which the container can reach. Each ecosystem's `modified_id.csv` is sorted newest first and
answers a Range request, so one small read lists the latest records, and each record
(`<ecosystem>/<id>.json`) names its CVE aliases. It scores about 0.4: it would add one keyless source
(30 to 31) and an independent Talk source for open source CVEs, but no verdict rule reads Talk,
so it moves no accuracy or lead time metric. Parked in `ideas.md` as build ready.

Nov 27, run 4. Gates clear (no PAUSE, no alert issue, no open improve pull request); live scorecard
from the Nov 27 15:21 UTC snapshot, unchanged from Nov 25 (`live.sourcesOk` 30, `repo.keylessSources`
30, `live.earlyActNowShare` 0). Recheck of the Nov 20 kept row (#60): `cisa-ics` is `ok` in the live
snapshot and `live.sourcesOk` holds at 30, so the gain stands and nothing is reverted. Nothing
shipped. The seven parked hosts (ENISA, Palo Alto Networks, Fortinet, Cisco, cisa.gov, MSRC, Ivanti)
are still refused by the build container. GHSA through OSV still scores about 0.4. This is the third
`none` in a row: the coverage lane is blocked until the owner allows those hosts or changes the lane.

Nov 30, run 5. Stopped at step 1: alert issues #78 (site down since Nov 28, every database read
fails) and #77 (agent test set, 29 of 33 failing as a result) are open. No scorecard, no recheck, no
build. The daily routine owns the outage (PR #85). The next run proceeds once both alerts close.

Dec 2, run 6. Gates clear: no PAUSE, no open improve pull request, and the only alert issue of the
day (#89, a staged site-down drill) closed itself at 16:45 UTC. Live scorecard from the Dec 2 00:03
UTC snapshot: `live.sourcesOk` 30, `repo.keylessSources` 30, `live.earlyActNowShare` 0,
`live.agentTestsPassRate` 0.9697; backtest figures unchanged from the baseline. No kept row is due
a recheck (none from Nov 24 to Nov 26). Nothing shipped. The owner chose on Dec 1 to allow the seven
source hosts (ENISA, Palo Alto Networks, Fortinet, Cisco, cisa.gov, MSRC, Ivanti), but the build
container still cannot reach any of them at 17:48 UTC, so the project's cloud environment does not
list them yet. GHSA through OSV still scores about 0.4. Fourth `none` in the coverage lane.

Dec 4, run 7. Gates clear: no PAUSE, no alert issue, no open improve pull request. The seven vendor
and ENISA hosts answer from the new "external sources" cloud environment. Live scorecard from the Dec 4
06:09 UTC snapshot: `live.sourcesOk` 30, `live.earlyActNowShare` 0.0091, `live.agentTestsPassRate` 1.
No kept row is due a recheck. Pick: a vendor PSIRT feed (ideas list). Palo Alto Networks was checked
first and dropped: the JSON that carries its exploitation text is disallowed by its robots.txt, and its
CSAF files carry no exploitation status. Built `cisco-psirt`: Cisco's advisory RSS, then each revised
advisory's CSAF file, read through its "Exploitation and Public Announcements" note. KEEP,
`repo.keylessSources` 30 to 31, nothing regressed. A live run from the build container read all 50
advisories and found 4 vendor-confirmed exploitations (Secure Email Gateway twice, Catalyst SD-WAN,
ASA/FTD SSL VPN), matching a manual read of every note. Both Claude reviewers rejected the first cut
("aware of exploitation attempts" read as confirmed exploitation; a note about some of several CVEs
credited all of them; a date that could precede Cisco's statement) and approved after one fix round;
Codex's P1 (no time bound inside the shared cron) was fixed too. Merged as #94.

Dec 7, run 8. Gates clear: no PAUSE, no alert issue, no open improve pull request. Live scorecard from
the Dec 7 02:43 UTC snapshot: `live.sourcesOk` 31, `repo.keylessSources` 31, `live.earlyActNowShare` 0,
`live.agentTestsPassRate` 1. No kept row is due a recheck (Cisco PSIRT's is Dec 11). Candidates: ENISA
EUVD's exploited list scored about 0.3 (all 8 current entries are already in KEV, so it adds only a
source count); GHSA through OSV about 0.4; Ivanti about 0.6 (vendor-confirmed exploitation for one of
the most exploited vendors; its blog RSS answers and robots.txt allows /blog; forums.ivanti.com does
not answer). Built `ivanti-psirt`: each post's own words, split at headings. Only "Ivanti is aware of"
or "we are aware of" exploitation counts; attempts cap at rung 3; a statement credits a CVE only when
it names exactly one, or borrows the advisory link's CVE only when that is the only CVE its section
mentions and no sentence there names a CVE or denies exploitation. KEEP, `repo.keylessSources` 31 to 32,
nothing regressed. Live read: CVE-2026-104935 (Connect Secure, Oct 13) and CVE-2026-6973 (EPMM, May 7);
the Jan 29 EPMM post is unattributed because it names neither of its advisory's two CVEs. CISA listed
both credited CVEs the same day. The panel took nine rounds: every reject was a wording or attribution
path that could over-credit rung 4, and each fix made the rule stricter. Merged as #114.

Dec 9, run 9. Gates clear: no PAUSE, no alert or feedback issue, no open pull request. Live
scorecard from the Dec 9 00:10 UTC snapshot: `live.sourcesOk` 32, `repo.keylessSources` 32,
`live.earlyActNowShare` 0, `live.agentTestsPassRate` 1; backtest figures unchanged. No kept row is
due a recheck (Cisco's is Dec 11, Ivanti's Dec 14). `live.earlyActNowShare` stays 0 because both
vendor sources so far credit CVEs that CISA listed the same day. Scores: Fortinet PSIRT about 0.5
(edge vendor, its "exploited in the wild" notes can come before KEV) but its RSS redirects to
filestore.fortinet.com, still refused by the proxy; GHSA through OSV about 0.4; Ivanti wording
follow-ups and Cisco follow-ups about 0.1 each (each recovers a missed credit for a CVE already in
KEV, so no lead time); ENISA EUVD exploited list about 0.3. Chrome Releases, Apple security
releases and the Android bulletin would be the next vendor sources (Google, Apple and Android
state "exploited in the wild" themselves) but none of their hosts is allowed either. Nothing
shipped. Asked the owner once about allowing filestore.fortinet.com.

Dec 11, run 10. Gates clear: no PAUSE, no alert or feedback issue, no open pull request. Live
scorecard from the Dec 11 06:40 UTC snapshot: `live.sourcesOk` 33, `repo.keylessSources` 33,
`live.earlyActNowShare` 0.0082 (off 0 for the first time), `live.agentTestsPassRate` 1; backtest
figures unchanged. Recheck of #94 (Cisco, kept Dec 4): `cisco-psirt` is ok live and
`live.sourcesOk` is 33, above its after value of 31, so the gain holds. Pick: Chrome Releases, about
0.6. Google writes one fixed sentence when a fixed flaw is attacked, and CISA often lists the CVE a
day or more later (CVE-2026-125350: Google Nov 9, KEV Nov 10), so it can move
`live.earlyActNowShare`. Apple and Android are next, one per run. Credit rule from the start:
one named CVE per statement, else unattributed (the Ivanti lesson). A live read credits
CVE-2026-125350 from 30 posts.

Dec 14, run 11. Gates clear: no PAUSE, no alert or feedback issue, no open pull request. Live
scorecard from the Dec 14 04:28 UTC snapshot: `live.sourcesOk` 34, `repo.keylessSources` 34,
`live.earlyActNowShare` 0 (back from 0.0082 on Dec 11 as the window moved), `live.agentTestsPassRate`
1; backtest figures unchanged. Recheck of #114 (Ivanti, kept Dec 7): `ivanti-psirt` is ok live and
`live.sourcesOk` is 34, above its after value of 32, so the gain holds. Pick: Apple security
releases, about 0.6. Apple publishes a CSAF file per release since about September 2026, one entry
per CVE, so attribution is structural rather than free text. Apple's sentence is hedged ("may have
been exploited"), so it is stored as a report, like Chrome's "aware of reports"; a backtest could
justify more (parked in ideas, rules tier). A live read credits CVE-2026-86950 (iOS 26.7.1, Sep 28).
Android is next.

Dec 16, run 12. Stopped at step 1: alert issues #138 (agent test set), #139 (site freshness) and
#144 (smoke test after a deploy) are open. Neon answers HTTP 402 (free plan compute hours used up)
and the site serves the Dec 14 snapshot. No scorecard, no recheck, no build. The daily routine owns
the outage. The Chrome recheck (due Dec 18) and the Apple recheck (due Dec 21) wait for the alerts to
close. Android is still the next pick.

Dec 18, run 13. Gates clear: no PAUSE, no alert or feedback issue, no open pull request (the Neon
alerts closed Dec 16 and 17). Live scorecard from the Dec 17 18:31 UTC snapshot: `live.sourcesOk`
35, `repo.keylessSources` 35, `live.earlyActNowShare` 0.0071, `live.kevCalledBeforeShare` 0.0215,
`live.agentTestsPassRate` 1; backtest figures unchanged. Recheck of #127 (Chrome, kept Dec 11):
`chrome-releases` is ok live and `live.sourcesOk` is 35, above its after value of 34, so the gain
holds. Pick: Android Security Bulletins, about 0.5, the last of the four vendor hosts the owner
allowed Dec 9. Google's note is structural (a note box, a list of CVE ids or one inline CVE), so
attribution needs no free-text rules. It is quiet: about six CVEs in 21 months, none since June
2026. Google sometimes serves a machine-translated page; every request asks for English and a page
in another language counts as failed. The Apple recheck is due Dec 21.

Dec 21, run 14. Gates clear: no PAUSE, no alert or feedback issue, no open improve pull request
(#149 belongs to the database thread). Live scorecard from the Dec 20 17:51 UTC snapshot:
`live.sourcesOk` 36, `repo.keylessSources` 36, `live.earlyActNowShare` 0, `live.kevCalledBeforeShare`
0.0187, `live.agentTestsPassRate` 1; backtest figures unchanged. Recheck of #137 (Apple, kept Dec 14):
`apple-security` is ok live and `live.sourcesOk` is 36, above its after value of 35, so the gain
holds. All four vendor hosts the owner allowed Dec 9 are built. Scores: GHSA through OSV about 0.4;
Mozilla security advisories about 0.3 (its YAML on raw.githubusercontent.com is per CVE and needs
no new host, but across all 240 advisories of 2025 and 2026 Mozilla never says a flaw is attacked;
the last such note is CVE-2024-9680, Oct 2024); Android Pixel bulletins, ENISA EUVD and the
`cisa-ics` guard about 0.3 or less. Nothing shipped. Adobe and SonicWall would be the next vendor
statements with lead time, but neither host has been checked yet (parked in ideas). The Android
recheck is due Dec 25.

Jan 1, run 19. Stopped at step 1: alert issues #168, #174, #182, #185, #187, #189, #191 and #195
(smoke test after a deploy) are open. The database answers again since about 01:50 UTC Jan 1 and a
hand-run smoke test passed, but the alerts stay open until #196 lets the smoke workflow close them.
No improve pull request is open. No scorecard, no recheck, no build. The Android recheck runs on
the first run with no open alert.

Dec 30, run 18. Stopped at step 1: alert issues #165 (site freshness), #166 (agent test set) and
#168, #174, #182, #185, #187, #189 and #191 (smoke test after a deploy) are open. The database
outage from Dec 23 continues and the site serves the snapshot. No improve pull request is open.
No scorecard, no recheck, no build. The Android recheck still waits for the alerts to close.

Dec 28, run 17. Stopped at step 1: alert issues #165 (site freshness), #166 (agent test set),
#168 and #174 (smoke test after a deploy) are open. Neon still answers HTTP 402 (free plan quota,
since about 19:30 UTC Dec 23) and the site serves the Dec 23 snapshot. No improve pull request is
open. No scorecard, no recheck, no build. The Android recheck still waits for the alerts to close.

Dec 25, run 16. Stopped at step 1: alert issues #165 (site freshness), #166 (agent test set) and
#168 (smoke test after a deploy) are open, and improve pull request #164 (SonicWall PSIRT, Dec 23)
is still open after its review panel rejected twice. Neon answers HTTP 402 again (free plan compute
hours used up since about 19:30 UTC Dec 23) and the site serves the Dec 23 snapshot. No scorecard,
no recheck, no build. The daily routine and the database thread own the outage. The Android recheck
(due today) waits for the alerts to close.

Dec 23 to 25, run 15 (SonicWall PSIRT, #164). Adobe and SonicWall, parked unscored on Dec 21, were
tried. Both hosts were added to the environment; helpx.adobe.com then answers 403 to the STP
User-Agent, so Adobe is out. SonicWall's site loads one JSON list from psirtapi.global.sonicwall.com
with every advisory's CVE list and summary. Scored about 0.6: four 2026 advisories carry SonicWall's
own statement, and SNWLID-2026-0016 came a day before CISA KEV (Sep 1 against Sep 2). The build kept
(keyless sources 36 to 37) and Codex approved, but both Claude reviewers rejected three rounds on
free-text edge cases. The owner chose one more round with merge only on full approval; it rejected,
so the pull request was closed. Lessons are in ideas.md.

