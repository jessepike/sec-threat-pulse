#!/usr/bin/env node
// The unattended routine's only merge entry point. Never run from a PR checkout:
// use the copy from freshly fetched origin/main. No auto-merge or queue entry.
// REST only: cloud Claude Code sessions refuse GraphQL, so `gh pr ...` cannot run there.
import { execFileSync } from "node:child_process";
import { REPOSITORY, greenChecks, isTrustedPullRequest, pullRequestIdentity } from "./routine-trust.mjs";

const [number, lane] = process.argv.slice(2);
if (!/^[1-9]\d*$/.test(number ?? "") || !["routine", "improve", "dependabot"].includes(lane)) {
  throw new Error("Usage: routine-merge.mjs <PR number> <routine|improve|dependabot>");
}
const gh = (args) => execFileSync("gh", args, { encoding: "utf8" });
const get = (path) => JSON.parse(gh(["api", `repos/${REPOSITORY}${path}`]));

const pr = get(`/pulls/${number}`);
const sha = pr?.head?.sha;
if (!isTrustedPullRequest(pullRequestIdentity(pr), lane) || pr.state !== "open" || pr.draft !== false ||
    !/^[0-9a-f]{40}$/.test(sha ?? "")) {
  throw new Error("Refusing merge: untrusted author, association, head repository, branch or PR state.");
}
const runs = [];
for (let page = 1; ; page++) {
  const batch = get(`/commits/${sha}/check-runs?per_page=100&page=${page}`).check_runs ?? [];
  runs.push(...batch);
  if (batch.length < 100) break;
}
const statuses = get(`/commits/${sha}/status`).statuses ?? [];
if (!greenChecks(runs, statuses)) {
  throw new Error("Refusing merge: checks are absent or not green.");
}
// `sha` makes GitHub refuse the merge if the head moved after the checks above.
gh(["api", "-X", "PUT", `repos/${REPOSITORY}/pulls/${number}/merge`,
  "-f", "merge_method=squash", "-f", `sha=${sha}`]);
