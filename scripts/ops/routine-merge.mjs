#!/usr/bin/env node
// The unattended routine's only merge entry point. Never run from a PR checkout:
// use the copy from freshly fetched origin/main. No auto-merge or queue entry.
import { execFileSync } from "node:child_process";
import { REPOSITORY, isTrustedPullRequest } from "./routine-trust.mjs";

const [number, lane] = process.argv.slice(2);
if (!/^[1-9]\d*$/.test(number ?? "") || !["routine", "improve", "dependabot"].includes(lane)) {
  throw new Error("Usage: routine-merge.mjs <PR number> <routine|improve|dependabot>");
}
const gh = (args) => execFileSync("gh", args, { encoding: "utf8" });
const query = `query($number:Int!){repository(owner:"jessepike",name:"sec-threat-pulse"){
  pullRequest(number:$number){author{login} authorAssociation headRepository{nameWithOwner}
    isCrossRepository headRefName baseRefName headRefOid state isDraft}}}`;
const pr = JSON.parse(gh(["api", "graphql", "-f", `query=${query}`, "-F", `number=${number}`]))
  .data.repository.pullRequest;
if (!isTrustedPullRequest(pr, lane) || pr.state !== "OPEN" || pr.isDraft || !/^[0-9a-f]{40}$/.test(pr.headRefOid)) {
  throw new Error("Refusing merge: untrusted author, association, head repository, branch or PR state.");
}
// gh exits nonzero on a pending or failed check. Also reject an empty check set.
const checks = JSON.parse(gh(["pr", "checks", number, "--repo", REPOSITORY, "--json", "bucket"]));
if (!checks.length || checks.some((c) => !["pass", "skipping"].includes(c.bucket))) {
  throw new Error("Refusing merge: checks are absent or not green.");
}
gh(["pr", "merge", number, "--repo", REPOSITORY, "--squash", "--match-head-commit", pr.headRefOid]);
