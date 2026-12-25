# Improve loop ideas

Candidates the loop scores at step 4 of `docs/improve/program.md`. Add ideas freely; the loop adds
its own and parks what needs the owner. Lane, then the metric it should move.

## Coverage (active lane)

- ENISA EUVD as a keyless source: EU vulnerability records and its exploited list. `repo.keylessSources`, then `live.sourcesOk`; check its reuse terms first. The build container reaches euvdservices.enisa.europa.eu since Dec 3 (`/api/exploitedvulnerabilities` answers).
- `cisa-ics` follow-ups (shipped Nov 20, #60): a document that keeps failing with nothing else new fails the run every 3 hours until it leaves the 30 day window (consider skipping a document after N failures); an event that groups several CVEs from one advisory lists the advisory once per CVE (collapse by URL in the evidence list). Nov 23: all 68 documents changed in 30 days parse, so the guard scores about 0.2; 31 of the 68 name more than one CVE.
- GitHub security advisories (GHSA) as a keyless Talk source, read through OSV's bucket (`https://osv-vulnerabilities.storage.googleapis.com/<ecosystem>/modified_id.csv` with a Range request for the newest rows, then `<ecosystem>/<id>.json` for GHSA ids, CVE ids from `aliases`). CC BY 4.0, credit GitHub. Reachable from the build container and Vercel, no key. `repo.keylessSources` 30 to 31; no verdict metric moves because rules read no Talk. Scored about 0.4 on Nov 25.
- `cisco-psirt` follow-ups from the #94 panel (tier 1, each a case Cisco does not write today): read contractions ("isn't aware"), "cannot" and "unable" as negations; store "aware of public reports of exploitation attempts" as `reported`, not vendor-confirmed; widen the partial check past "some of these" ("some vulnerabilities"); let a permanent 404 stop taking one of the 15 slots; dates fall back to the newest revision, so they run late (SD-WAN dated Oct 28 for a February statement).
- Vendor PSIRT feeds for the most bought vendors (Cisco shipped Dec 4, #94; Ivanti Dec 7, #114; Fortinet Dec 11, `fortinet-psirt`; Chrome Dec 11, `chrome-releases`; Apple Dec 14, `apple-security`; Android Dec 18, `android-bulletin`; Palo Alto Networks is out because robots.txt disallows its JSON and its CSAF has no exploitation status), the MSRC pattern: vendor confirmed exploitation as a second exploitation report. `live.earlyActNowShare`, later `bt.kevCalledBeforeShare` once the dataset is rebuilt with them.
- A second exploitation report source so two independent reports can confirm without KEV (BACKLOG Phase 2). `live.earlyActNowShare`.

- `ivanti-psirt` follow-ups from the #114 panel (each misses, never over-credits): Ivanti's 2025 wording "a limited number of customers' appliances being exploited", "customers being exploited", "in-the-wild exploitation" and "has observed" give nothing; a statement naming several CVEs credits none, so a chained pair ("CVE-A chained with CVE-B") is lost; the Jan 2026 EPMM post (two CVEs, neither named) is unattributed by design.
- `apple-security` follow-ups from the #137 panel (each delays, never over-credits): a never-read release that keeps failing (403, bad JSON) holds newer statements until it leaves the 90 day window, and only `stats.held` shows it (cap the hold or alert on it); a statement Apple adds later to an already-read older page can be stored from a newer page first (dated late); `product` is the file's first product, not the CVE's.
- `android-bulletin` follow-ups: the Pixel, Wear OS and Automotive bulletins carry the same note box (for example Pixel June 2024, CVE-2024-32896); one more page each a run would read them. Google has flagged about six CVEs in 21 months, nearly all KEV-listed within days, so expect little lead time. Scores about 0.3.
- Mozilla security advisories (`mozilla/foundation-security-advisories` YAML on raw.githubusercontent.com, one entry per CVE, numbered `mfsa<year>-<n>` with no index, so discovery means probing numbers). Checked Dec 21: no affirmative in-the-wild statement in 2025 or 2026 (the last is CVE-2024-9680, Oct 2024); seven 2026 entries say exploit code is public but no attacks are known. Scores about 0.3.
- Adobe security bulletins: helpx.adobe.com answers 403 to the STP User-Agent (Dec 23, the site's own bot block, after the host was allowed), so it is out.
- SonicWall PSIRT (`psirtapi.global.sonicwall.com/api/v1/vulnsummary/?srch=`, one JSON list, hosts allowed Dec 23): tried in #164, closed Dec 25 after three panel rejections. A retry should start from that branch's adapter and tests and also: collapse CR, LF and tabs to spaces before handling tags (SonicWall writes `<br>\r\n`, which split a denial into a confirmation); decode `&rsquo;` and numeric entities; count a negation about "cases", "instances" or "reports" as a denial; let a negated sentence about attempts deny `exploited` too; consider crediting only CVEs in the advisory's own list. Scores about 0.5 now that the cost is known.
- CISA KEV's "known ransomware campaign use" as damage evidence would fill the damage rung (`repo.untrackedRungs` 2 to 1), but whether ransomware use counts as confirmed damage is a methodology call. Parked for the owner.
- ENISA EUVD's exploited list (`/api/exploitedvulnerabilities`): checked Dec 7, all 8 current entries are already in CISA KEV, so it would add a source count and no lead time. Scores about 0.3.

## Accuracy (next lane)

- Apple's in-the-wild sentence is stored as a report (`apple-security`, Dec 14), because Apple hedges it ("may have been exploited"). CISA lists nearly every one in KEV. A backtest of Apple statements against KEV could justify reading it as vendor confirmation in a later rules version. Rules tier.

- Rebuild the backtest dataset with MSRC and any new vendor source, then study single signals again (`scripts/backtest/signal-study.ts`). Tier 2, then the rules tier.

## UX (later)

- Lighthouse at 390px and 1440px in the scorecard (accessibility, performance, SEO), free npm package. Tier 2: it changes the scorecard.
- Blind clarity score: a fresh session scores the home page against the 15-point rubric weekly.

## Growth (later, needs the owner)

- Traffic numbers would need Vercel Web Analytics, which may cost money. Parked for the owner.

## Parked for the owner

- Done Dec 3: the owner's "external sources" cloud environment lets the build container reach the
  seven vendor and ENISA hosts. filestore.fortinet.com was added Dec 9 and `fortinet-psirt` shipped
  Dec 11; www.cisa.gov and www.ivanti.com answer 403 to a plain request.

- Vendor zero-day statements from Chrome Releases (chromereleases.googleblog.com), Apple security releases (support.apple.com) and the Android bulletin (source.android.com): each vendor says in its own words when a flaw is exploited in the wild. The owner allowed all three hosts on Dec 9; build one per run. Chrome shipped Dec 11 (`chrome-releases`), Apple Dec 14 (`apple-security`, from its CSAF files), Android Dec 18 (`android-bulletin`). All three done. `live.earlyActNowShare`.

- Install Gemini Code Assist on the repo as a fourth reviewer (owner's click, check the free tier first).
