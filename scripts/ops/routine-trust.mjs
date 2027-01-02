// Shared trust policy for unattended work. GitHub supplies these identity fields;
// labels, titles, display names and text claiming to be Jesse never confer trust.
export const REPOSITORY = "jessepike/sec-threat-pulse";

export function isOwnerText(item) {
  return item?.user?.login === "jessepike" && item.user.type === "User" &&
    item.author_association === "OWNER";
}

export function isTrustedText(item) {
  return isOwnerText(item) || (item?.user?.type === "Bot" &&
    ["github-actions[bot]", "dependabot[bot]"].includes(item.user.login));
}

export function trustedAlertIssues(items) {
  return items.filter((item) => !item.pull_request && isTrustedText(item));
}

// Never print an outsider's title or body into the agent's working instructions.
// Check each comment separately even when the parent issue belongs to Jesse.
export function routineIssue(issue, comments) {
  const trusted = !issue.pull_request && isTrustedText(issue);
  return {
    number: issue.number,
    trusted,
    ...(trusted ? { title: issue.title, body: issue.body, author: issue.user.login } : {}),
    comments: comments.filter(isTrustedText).map((c) => ({
      id: c.id, author: c.user.login, body: c.body,
    })),
    ignoredCommentIds: comments.filter((c) => !isTrustedText(c)).map((c) => c.id),
  };
}

// REST adapter for callers that already use /pulls/<number>.
export function pullRequestIdentity(pr) {
  return {
    author: pr.user,
    authorAssociation: pr.author_association,
    headRepository: { nameWithOwner: pr.head?.repo?.full_name },
    isCrossRepository: pr.head?.repo?.full_name !== pr.base?.repo?.full_name,
    headRefName: pr.head?.ref,
    baseRefName: pr.base?.ref,
  };
}

// Accepts GraphQL-shaped metadata (use pullRequestIdentity for REST). A trusted author on a fork still fails.
export function isTrustedPullRequest(pr, lane) {
  if (pr?.headRepository?.nameWithOwner !== REPOSITORY || pr.isCrossRepository !== false ||
      pr.baseRefName !== "main") return false;
  const owner = pr.author?.login === "jessepike" && pr.authorAssociation === "OWNER";
  if (lane === "routine" || lane === "improve") {
    return owner && pr.headRefName?.startsWith(`${lane}/`) === true;
  }
  return lane === "dependabot" && pr.author?.login === "dependabot[bot]" &&
    ["CONTRIBUTOR", "MEMBER", "COLLABORATOR"].includes(pr.authorAssociation) &&
    pr.headRefName?.startsWith("dependabot/") === true;
}

// REST check runs and commit statuses for one head commit. A workflow that ran twice leaves
// an older cancelled job beside the newer one, so keep the newest run per app and name.
// Every remaining run must be completed and green; an empty set is never green.
export function greenChecks(checkRuns, statuses = []) {
  const newest = new Map();
  for (const run of checkRuns ?? []) {
    const key = `${run?.app?.slug ?? ""}\u0000${run?.name ?? ""}`;
    if (!newest.has(key) || run.id > newest.get(key).id) newest.set(key, run);
  }
  if (newest.size === 0) return false;
  const runsGreen = [...newest.values()].every((run) => run.status === "completed" &&
    ["success", "skipped", "neutral"].includes(run.conclusion));
  return runsGreen && (statuses ?? []).every((s) => s?.state === "success");
}
