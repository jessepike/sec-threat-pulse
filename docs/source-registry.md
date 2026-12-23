# Source registry

Verified Oct 24, 2026. The owner's planning doc holds the full table (34 sources). This file lists
what adapters need. Rungs: 1 Talk, 2 Exposure, 3 Attempts, 4 Exploited, 5 Damage.

## P1 (Phase 1 data spine)

| id | Source | Endpoint | Auth | Gives | Terms | Interval |
|---|---|---|---|---|---|---|
| `cisa-kev` | CISA KEV | `https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json` (mirror `https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json`) | none | 4 confirmed; ransomware flag (`knownRansomwareCampaignUse`), `forensicTriage`, `cwes` | CC0 | 60 min; diff on `catalogVersion` |
| `vulncheck-kev` | VulnCheck KEV | `GET https://api.vulncheck.com/v3/index/vulncheck-kev` (Bearer token) | `VULNCHECK_API_TOKEN` | 4 confirmed; exploit links | Free, prominent attribution "VulnCheck KEV" | 180 min; skip cleanly if no token |
| `msrc` | Microsoft Security Response Center | `https://api.msrc.microsoft.com/cvrf/v3.0/updates`, then each recent CVRF document (`Accept: application/json`) | none | 4 confirmed when the Exploit Status threat says `Exploited:Yes` (vendor confirmed); Chromium CVEs republished for Edge are credited to Google | Public; link to the update guide | 180 min; documents released or revised in the last 70 days, cursor per document revision. Fixture hand-built from the documented CVRF shape (the build container cannot reach the host); first live run checked in production |
| `cisco-psirt` | Cisco PSIRT security advisories | `https://sec.cloudapps.cisco.com/security/center/psirtrss20/CiscoSecurityAdvisory.xml` (50 newest advisories, `pubDate` = last revision), then each advisory's CSAF file `.../contentjson/CiscoSecurityAdvisory/<id>/csaf/<id>.json` | none | From the "Exploitation and Public Announcements" note: only sentences where Cisco says it is aware, with no negation: "aware of active, limited or malicious exploitation" = 4 confirmed (vendor confirmed); "aware of attempted exploitation" or "exploitation attempts" = 3 confirmed (read first, so attempts never become 4); "not aware", proof-of-concept notes and notes that only repeat a KEV listing = nothing. A note that names CVEs applies to those only; one that says "some of these vulnerabilities" without naming them credits none. Dated by the last revision whose summary states exploitation, else the newest revision | Public; link to Cisco's advisory page; no robots.txt on the host | 180 min; advisories revised in the last 90 days, at most 15 CSAF files a run, cursor per advisory revision. Fixture recorded Dec 4, 2026 |
| `ivanti-psirt` | Ivanti security advisories | `https://www.ivanti.com/blog/topics/security-advisory/rss` (Ivanti's security advisory blog posts: one per patch day and one per out-of-band update) | none | From each post's own words, part by part (split at headings): only sentences where Ivanti itself says it is aware of attacks ("Ivanti is aware of", "we are aware of"), with no negation and no proof-of-concept, exploit code or hedged wording (could, may, likely, if); "made aware by" and "be aware that" never count. "Aware of limited exploitation" or "customers whose solution has been exploited" = 4 confirmed (vendor confirmed); "attempted exploitation" = 3 confirmed; "no evidence" and "not aware" = nothing. A statement credits the CVE it names when it names exactly one (naming several, it credits none, since it may confirm one and only mention another), else the CVE in the link of the one security advisory in its part, only when that CVE is the only one the part mentions anywhere (text or links) and no sentence there names a CVE or denies exploitation (else it is counted as unattributed, since Ivanti did not say which CVE). A part with several advisories, a statement about "some of" them or an advisory link without CVE ids credits none. Dated by the post | Public; link to Ivanti's post; robots.txt allows /blog. The advisories on forums.ivanti.com do not answer plain requests, so they are not read | 180 min; posts from the last 365 days, one request a run. Fixture recorded Dec 7, 2026 |
| `fortinet-psirt` | Fortinet PSIRT advisories (FortiGuard Labs) | `https://www.fortiguard.com/rss/ir.xml` (redirects to `filestore.fortinet.com`; 50 newest advisories, `pubDate` = first publication, "Revised on" in the summary), then the CSAF file linked by `csaf:link` for flagged advisories only | none | From each advisory summary: only sentences where Fortinet says it saw attacks ("Fortinet has observed this to be exploited in the wild", "Fortinet is aware of", "was found being exploited"), with no negation, hedge, proof-of-concept, exploit-code or technique wording. 4 confirmed (`exploited`), or 3 confirmed (`attempts`) when the sentence speaks of attempts. A sentence naming one CVE credits it; several, none; none named, the CSAF file's CVE only when it has exactly one and the summary mentions no other and denies nothing. Indicators of compromise in summaries are never stored | Public; robots.txt allows `/rss`, Crawl-delay 2 (2 s between CSAF files); link to Fortinet's page | 180 min; advisories published in the last 365 days, at most 10 CSAF files per run, cursor = advisory id to last revision |
| `chrome-releases` | Chrome Releases (Google) | `https://chromereleases.googleblog.com/feeds/posts/default/-/Desktop%20Update?redirect=false&max-results=50` (Atom; the newest desktop Stable, Extended Stable and Early Stable posts; `?redirect=false` because the plain feed redirects to FeedBurner) | none | From each post, only Google's own sentence "Google is aware that an exploit for CVE-X exists in the wild" = 4 confirmed (`exploited`); "Google is aware of reports that ..." = 4 reported. Negations and hedged wording (could, may, if) add nothing. A sentence credits the CVE only when it names exactly one; several or none credit nothing and count as unattributed. One observation per CVE and strength, from the earliest post (a later confirmation is stored next to an earlier report). Dated by the post | Public; robots.txt allows the feeds; link to Google's post | 180 min; one request a run, posts from the last 365 days. Fixture recorded Dec 11, 2026 |
| `apple-security` | Apple security releases | `https://support.apple.com/en-us/100100` (the security releases table: name, link and release date per release), then each linked release's CSAF 2.1 file `https://support.apple.com/content/dam/edam/applecare/images/en_US/otherassets/security/<id>.json` (published since about September 2026; older pages have none) | none | From each CVE entry's notes, only Apple's own sentence "Apple is aware (of a report) that this issue may have been exploited ..." = 4 reported (`exploited`): Apple frames it as a report and hedges it, so it is stored as one report, the Chrome "aware of reports" rule. Negations, conditionals (could, if, when) and proof-of-concept wording add nothing. A statement credits the CVE of the entry it sits in, only when the note names no other CVE; one outside a CVE entry or naming another CVE is counted as unattributed. One observation per CVE, from the earliest file: while an older release in the window is unread (failed or not reached), statements from newer releases wait and those releases are read again next run. Dated by the release, or by the latest revision when the file was revised (late, never early) | Public; robots.txt allows both paths; link to Apple's page | 180 min; releases dated in the last 90 days, at most 10 CSAF files a run (never-read first, oldest first, then the longest unchecked), 1 s between files. Fixture recorded Dec 14, 2026 |
| `android-bulletin` | Android Security Bulletins (Google) | `https://source.android.com/docs/security/bulletin/asb-overview?hl=en` (links to every monthly bulletin), then the newest 3 monthly bulletin pages (`/docs/security/bulletin/<year>/<YYYY-MM-01>` since 2026, `/docs/security/bulletin/<YYYY-MM-01>` before), each with `?hl=en` and `Accept-Language: en` because Google sometimes serves a machine translation | none | Only Google's note box (`<aside>`): "There are indications that the following may be under limited, targeted exploitation" with one CVE per list item, or "There are indications that CVE-X may be under limited, targeted exploitation" = 4 reported (`exploited`): Google hedges it, so it is stored as one report, the Apple and Chrome "aware of reports" rule. A list item credits its CVE only when it is exactly one CVE id; the inline form credits only when the subject is nothing but CVE ids. Negations add nothing; the same sentence outside a note box is counted as unattributed. A page served in another language counts as failed, and statements from newer pages wait while an older one is unread. Dated by the page's "Updated" date, else "Published" (late, never early) | Public; robots.txt allows the pages; link to Google's bulletin | 360 min; 4 requests a run, 1 s apart, no new page after 45 s (it waits, and holds newer ones, until the next run). Fixture recorded Dec 18, 2026 |
| `sonicwall-psirt` | SonicWall PSIRT advisories | `https://psirtapi.global.sonicwall.com/api/v1/vulnsummary/?srch=` (the JSON list behind psirt.global.sonicwall.com: every advisory with id, title, `published_when`, `last_updated_when`, the CVE list and the summary) | none | From each summary, only sentences where SonicWall says it saw attacks ("SonicWall PSIRT has investigated multiple cases indicating the active exploitation of ...", "has been notified of", "has been made aware of") or "is being exploited in the wild": 4 confirmed (`exploited`), 4 reported when hedged ("possible", "potential", "suspected"), 3 (`attempts`) when the sentence speaks of attempts. Conditionals (could, may, if, likely), proof-of-concept and exploit code wording add nothing; a negation about attacks stops statements of the same kind in that advisory. Credits, in order: the one CVE the sentence names (several: none); every CVE of the advisory for "the vulnerabilities described in this advisory"; the CVE of the numbered section ("4) CVE-X - ...") the sentence sits in; the advisory's CVE when it has exactly one. Anything else is counted as unattributed. Dated by first publication, or the last update when there was one (late, never early). Summaries and indicators of compromise are never stored | Public, no robots.txt on either host; link to SonicWall's advisory page | 180 min; one request a run (about 1.4 MB), advisories updated in the last 365 days. Fixture recorded Dec 23, 2026 |
| `epss` | FIRST EPSS | `https://api.first.org/data/v1/epss?cve=CVE-a,CVE-b` (batch up to ~100), bulk `https://epss.cyentia.com/epss_scores-YYYY-MM-DD.csv.gz` | none | forecast (not evidence) | Attribution requested | daily; score only CVEs we track |
| `cvelist` | CVE List V5 + CISA Vulnrichment | `https://github.com/CVEProject/cvelistV5` hourly delta release zips; per-CVE raw `https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/{year}/{nnnn}xxx/CVE-....json` | none | identity, CNA data; ADP SSVC `Exploitation: active` = 4 confirmed, `poc` = exploit_available | Royalty-free; Vulnrichment CC0 | 60 min; for tracked CVEs fetch per-CVE JSON |
| `nvd` | NVD API 2.0 | `https://services.nvd.nist.gov/rest/json/cves/2.0?lastModStartDate=&lastModEndDate=` | optional `NVD_API_KEY` | vendor/product (CPE) for KEV CVEs | Notice: "This product uses the NVD API but is not endorsed or certified by the NVD." | 120 min |
| `circl-sightings` | CIRCL Vulnerability-Lookup | `https://vulnerability.circl.lu/api/sighting/?type=seen|published-proof-of-concept|exploited|confirmed` | none (20 req/min) | seen = talk; PoC = exploit_available poc; exploited from Shadowserver honeypots = 3 confirmed, from KEV catalog mirrors = dropped (bulk imports of the catalogs, no independent evidence), from other sources = 4 reported; confirmed = exploit_available poc (see adapter note) | Data license unclear (confirm) | 60 min; do not enumerate |
| `metasploit` | Metasploit metadata | `https://raw.githubusercontent.com/rapid7/metasploit-framework/master/db/modules_metadata_base.json` (11 MB) | none | exploit_available weaponized | BSD-3 | 360 min; ETag |
| `nuclei` | nuclei-templates | `https://raw.githubusercontent.com/projectdiscovery/nuclei-templates/main/cves.json` | none | exploit_available weaponized (scan-ready) | MIT | 360 min |
| `poc-github` | PoC-in-GitHub | `https://raw.githubusercontent.com/nomi-sec/PoC-in-GitHub/master/{year}/CVE-....json` | none | exploit_available poc (claimed) | CC0 | 180 min; per tracked CVE |
| `exploitdb` | Exploit-DB | `https://gitlab.com/exploit-database/exploitdb/-/raw/main/files_exploits.csv` (10 MB) | none | exploit_available poc | GPLv2, metadata and links only | daily |
| `sec-8k` | SEC EDGAR | `https://efts.sec.gov/LATEST/search-index?q=%22Item%201.05%22&forms=8-K&startdt=YYYY-MM-DD&enddt=YYYY-MM-DD` | none; max 10 req/s; User-Agent with contact | 5 confirmed (public company cyber incident) | Public data | 60 min |
| `hibp` | Have I Been Pwned | `https://haveibeenpwned.com/api/v3/breaches` | none for catalog; real User-Agent | 5 confirmed (breach with counts) | CC BY 4.0, visible attribution with link | 60 min |
| `wa-ag` | Washington AG breaches | `https://data.wa.gov/resource/sb4j-ca4h.json?$order=datesubmitted DESC&$limit=200` | none | 5 confirmed (notice, counts, attack type) | Credit WA AGO | daily |
| `ca-ag` | California AG breaches | `https://oag.ca.gov/privacy/databreach/list-export` (CSV) | none | 5 confirmed (notice) | Public record | daily |

## P2 news and advisories (active)

One generic RSS 2.0 / Atom / RDF adapter (`src/lib/ingest/adapters/feeds.ts`), one source id per feed
so Talk can reach `confirmed` with 2+ independent sources. All 15 URLs verified Oct 24, 2026.
Each item that names a CVE (strict `CVE-\d{4}-\d{4,}`, case-insensitive, deduped) becomes one
observation: kind `talk` (news) or `advisory` (government), strength `reported`. We store only the
headline, the canonical link, the publish time and the CVE ids; no article text, no raw archive.
Items with no CVE are counted and skipped. `metadata.exploitPhrase` records "actively exploited",
"exploited in the wild" or "under active exploitation"; no rule uses it yet. ETag and
If-Modified-Since are sent. Terms: headlines and links with credit by linking to the source.

| id | Feed | URL | Interval |
|---|---|---|---|
| `news-thehackernews` | The Hacker News | `https://feeds.feedburner.com/TheHackersNews` | 30 min |
| `news-bleepingcomputer` | BleepingComputer | `https://www.bleepingcomputer.com/feed/` | 30 min |
| `news-securityweek` | SecurityWeek | `https://www.securityweek.com/feed/` | 30 min |
| `news-therecord` | The Record | `https://therecord.media/feed` | 30 min |
| `news-darkreading` | Dark Reading | `https://www.darkreading.com/rss.xml` | 30 min |
| `news-krebs` | Krebs on Security | `https://krebsonsecurity.com/feed/` | 30 min |
| `news-helpnetsecurity` | Help Net Security | `https://www.helpnetsecurity.com/feed/` | 30 min |
| `news-cyberscoop` | CyberScoop | `https://cyberscoop.com/feed/` | 30 min |
| `news-theregister` | The Register (security) | `https://www.theregister.com/security/headlines.atom` (serves RSS 2.0) | 30 min |
| `news-securityaffairs` | Security Affairs | `https://securityaffairs.com/feed` | 30 min |
| `news-cybersecuritydive` | Cybersecurity Dive | `https://www.cybersecuritydive.com/feeds/news/` | 30 min |
| `news-sansisc` | SANS ISC | `https://isc.sans.edu/rssfeed_full.xml` | 30 min |
| `advisory-ncsc-uk` | UK NCSC | `https://www.ncsc.gov.uk/api/1/services/v1/all-rss-feed.xml` | 60 min |
| `advisory-cert-eu` | CERT-EU | `https://cert.europa.eu/publications/security-advisories-rss` | 60 min |
| `advisory-cccs` | Canadian Centre for Cyber Security | `https://www.cyber.gc.ca/api/cccs/rss/v1/get?feed=alerts_advisories&lang=en` (Atom) | 60 min |
| `cisa-ics` | CISA ICS advisories (industrial and medical) | `https://raw.githubusercontent.com/cisagov/CSAF/develop/csaf_files/OT/white/changes.csv`, then each changed CSAF file | 180 min |

`cisa-ics` (added Nov 20, 2026) reads CISA's own CSAF repository, not a feed: `changes.csv` lists
every document with its last change. Documents changed in the last 30 days are read, at most 25 a
run, and each one that names CVEs becomes one `advisory` observation per CVE linking to CISA's
page, so a revision that adds a CVE adds its evidence. Documents with more than 50 CVEs (vendor
roll-ups) are counted and skipped. A document that fails to load is retried next run without
holding up the others. No vulnerability facts are written, since
CISA republishes vendor advisories that cover other vendors' code. Terms: US government work, public
domain; credited as "CISA ICS advisories".

Notes: the NCSC feed mixes blogs and guidance with advisories; only CVE-bearing items pass. Feeds
list only the latest 5 to 50 items, so the interval matters.

## P1 if capacity

`euvd`, `ghsa`. (`msrc`, `cisa-ics`, `cisco-psirt`, `ivanti-psirt`, `fortinet-psirt`, `chrome-releases`, `apple-security`, `android-bulletin` and `sonicwall-psirt` are live.) Palo Alto Networks: its advisory JSON (which carries the exploitation text) is disallowed by robots.txt and its CSAF files carry no exploitation status, so it is not used.

## Not used yet

ransomware.live (blocked until written approval), Shadowserver, GreyNoise, CrowdSec (partnerships),
Reddit (terms). Social sources arrive in Phase 3.

## Notes

- NVD has enriched mainly KEV, federal and critical-software CVEs since Apr 15, 2026. Use CVE List
  V5 as the core record.
- Damage observations from breach notices often have no CVE. They attach to events by
  organization name in Phase 3; in Phase 1 they appear in a "Confirmed breaches" feed.
- Every adapter sends the STP User-Agent and has a recorded fixture under
  `src/lib/ingest/__fixtures__/`.
