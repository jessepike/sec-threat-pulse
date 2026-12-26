#!/usr/bin/env node
// Read-only, paginated issue intake. Only trusted text reaches stdout.
import { execFileSync } from "node:child_process";
import { REPOSITORY, routineIssue } from "./routine-trust.mjs";

const label = process.argv[2];
if (!["feedback", "alert"].includes(label)) throw new Error("Expected feedback or alert.");
const get = (path) => JSON.parse(execFileSync("gh", ["api", `repos/${REPOSITORY}${path}`], { encoding: "utf8" }));
const all = (path) => {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
};
for (const issue of all(`/issues?labels=${label}&state=open`)) {
  if (issue.pull_request) continue;
  const comments = all(`/issues/${issue.number}/comments`);
  console.log(JSON.stringify(routineIssue(issue, comments)));
}
