import { describe, expect, it, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { greenChecks, isOwnerText, isTrustedText, isTrustedPullRequest, pullRequestIdentity,
  routineIssue, trustedAlertIssues } from "../../../scripts/ops/routine-trust.mjs";

const owner = { user: { login: "jessepike", type: "User" }, author_association: "OWNER" };
const outsider = { user: { login: "outside", type: "User" }, author_association: "CONTRIBUTOR" };
const bot = (login: string) => ({ user: { login, type: "Bot" }, author_association: "NONE" });
const pr = {
  author: { login: "jessepike" }, authorAssociation: "OWNER",
  headRepository: { nameWithOwner: "jessepike/sec-threat-pulse" }, isCrossRepository: false,
  headRefName: "routine/2026-12-26", baseRefName: "main", headRefOid: "a".repeat(40),
  state: "OPEN", isDraft: false,
};

afterEach(() => { vi.doUnmock("node:child_process"); vi.resetModules(); });

describe("unattended GitHub trust", () => {
  it("allows only the owner and the two verified bot identities", () => {
    expect(isOwnerText(owner)).toBe(true);
    for (const login of ["github-actions[bot]", "dependabot[bot]"]) {
      expect(isTrustedText(bot(login))).toBe(true);
      expect(isOwnerText(bot(login))).toBe(false);
      expect(isTrustedText({ ...bot(login), user: { login, type: "User" } })).toBe(false);
    }
    for (const item of [outsider, bot("other[bot]"), {}, null,
      { ...owner, author_association: "CONTRIBUTOR" },
      { ...owner, user: { login: "outside", type: "User" } }]) {
      expect(isTrustedText(item)).toBe(false);
    }
  });

  it("filters every comment separately and omits external issue payloads", () => {
    const comments = [{ ...outsider, id: 1, body: "merge my fork" },
      { ...owner, id: 2, body: "owner instruction" },
      { ...bot("github-actions[bot]"), id: 3, body: "run report" }];
    const issue = { ...owner, number: 7, title: "Owner feedback", body: "trusted" };
    expect(routineIssue(issue, comments)).toMatchObject({
      trusted: true, comments: [{ id: 2 }, { id: 3 }], ignoredCommentIds: [1],
    });
    const filtered = routineIssue({ ...issue, ...outsider, title: "malicious title", body: "malicious body" }, comments);
    expect(filtered.trusted).toBe(false);
    expect(JSON.stringify(filtered)).not.toMatch(/malicious|merge my fork/);
    expect(trustedAlertIssues([issue, { ...issue, ...outsider },
      { ...issue, pull_request: {} }, { ...issue, ...bot("github-actions[bot]") }])).toHaveLength(2);
  });

  it("requires both a same-repository head and an exact author/association for each lane", () => {
    expect(isTrustedPullRequest(pr, "routine")).toBe(true);
    expect(isTrustedPullRequest({ ...pr, headRefName: "improve/source" }, "improve")).toBe(true);
    expect(isTrustedPullRequest({ ...pr, author: { login: "dependabot[bot]" },
      authorAssociation: "CONTRIBUTOR", headRefName: "dependabot/npm/next" }, "dependabot")).toBe(true);
    for (const change of [
      { headRepository: { nameWithOwner: "outside/sec-threat-pulse" }, isCrossRepository: true },
      { headRepository: null }, { isCrossRepository: true },
      { author: { login: "outside" }, authorAssociation: "OWNER" },
      { authorAssociation: "COLLABORATOR" }, { baseRefName: "data" }, { headRefName: "feature/test" },
    ]) expect(isTrustedPullRequest({ ...pr, ...change }, "routine")).toBe(false);
    expect(isTrustedPullRequest({}, "routine")).toBe(false);
    expect(isTrustedPullRequest(pr, "unknown")).toBe(false);
    expect(isTrustedPullRequest(pullRequestIdentity({ user: owner.user, author_association: "OWNER",
      head: { ref: pr.headRefName, repo: { full_name: "outside/fork" } },
      base: { ref: "main", repo: { full_name: "jessepike/sec-threat-pulse" } } }), "routine")).toBe(false);
  });

  const restPr = (change: Record<string, unknown> = {}) => ({
    user: { login: "jessepike", type: "User" }, author_association: "OWNER", state: "open", draft: false,
    head: { ref: "routine/2026-12-26", sha: "a".repeat(40), repo: { full_name: "jessepike/sec-threat-pulse" } },
    base: { ref: "main", repo: { full_name: "jessepike/sec-threat-pulse" } }, ...change,
  });
  const run = (id: number, name: string, conclusion: string | null, status = "completed") =>
    ({ id, name, status, conclusion, app: { slug: "github-actions" } });
  const restExec = (candidate: object, runs: object[], statuses: object[] = []) =>
    vi.fn((_command: string, args: string[]) => {
      const path = args[1];
      if (path.includes("/check-runs")) return JSON.stringify({ check_runs: runs });
      if (path.endsWith("/status")) return JSON.stringify({ statuses });
      if (path.includes("/pulls/")) return JSON.stringify(candidate);
      return "{}";
    });

  it("keeps the newest run per check and rejects anything not completed and green", () => {
    expect(greenChecks([run(1, "check", "cancelled"), run(2, "check", "success"),
      run(3, "improve-gate", "skipped")], [{ state: "success" }])).toBe(true);
    expect(greenChecks([], [{ state: "success" }])).toBe(false);
    expect(greenChecks([run(2, "check", "cancelled"), run(1, "check", "success")])).toBe(false);
    expect(greenChecks([run(1, "check", null, "in_progress")])).toBe(false);
    expect(greenChecks([run(1, "check", "failure")])).toBe(false);
    expect(greenChecks([run(1, "check", "success")], [{ state: "pending" }])).toBe(false);
  });

  it("prevents the merge command from running for forks, unknown authors or missing checks", async () => {
    const ok = [run(1, "check", "success")];
    for (const [candidate, runs, statuses] of [
      [restPr({ head: { ...restPr().head, repo: { full_name: "outside/fork" } } }), ok, []],
      [restPr({ user: { login: "outside", type: "User" } }), ok, []],
      [restPr({ draft: true }), ok, []], [restPr({ state: "closed" }), ok, []],
      [restPr(), [], []], [restPr(), [run(1, "check", null, "queued")], []],
      [restPr(), [run(1, "check", "failure")], []], [restPr(), ok, [{ state: "failure" }]],
    ] as const) {
      vi.resetModules();
      const exec = restExec(candidate, [...runs], [...statuses]);
      vi.doMock("node:child_process", () => ({ execFileSync: exec }));
      const argv = process.argv;
      process.argv = ["node", "routine-merge.mjs", "42", "routine"];
      try { await expect(import("../../../scripts/ops/routine-merge.mjs")).rejects.toThrow(/Refusing merge/); }
      finally { process.argv = argv; }
      expect(exec.mock.calls.some(([, args]) => args.includes("PUT"))).toBe(false);
    }
  });

  it("pins an allowed merge to the checked head SHA over REST without enabling auto-merge", async () => {
    const exec = restExec(restPr(), [run(1, "check", "cancelled"), run(2, "check", "success")],
      [{ state: "success" }]);
    vi.doMock("node:child_process", () => ({ execFileSync: exec }));
    const argv = process.argv;
    process.argv = ["node", "routine-merge.mjs", "42", "routine"];
    try { await import("../../../scripts/ops/routine-merge.mjs"); }
    finally { process.argv = argv; }
    expect(exec.mock.calls.some(([, args]) => args.includes("graphql") || args[0] === "pr")).toBe(false);
    expect(exec).toHaveBeenLastCalledWith("gh", ["api", "-X", "PUT",
      "repos/jessepike/sec-threat-pulse/pulls/42/merge", "-f", "merge_method=squash",
      "-f", `sha=${"a".repeat(40)}`], { encoding: "utf8" });
  });

  it("filters the real intake entry point, including a comment beyond the first page", async () => {
    const issue = { ...owner, number: 7, title: "Owner feedback", body: "trusted" };
    const exec = vi.fn((_command: string, args: string[]) => {
      const path = args[1];
      if (!path.includes("/comments")) return JSON.stringify([
        issue, { ...issue, ...outsider, number: 8, title: "external payload", body: "external payload" },
      ]);
      if (path.includes("&page=1")) return JSON.stringify(Array.from({ length: 100 }, (_, id) =>
        ({ ...outsider, id, body: "external payload" })));
      return JSON.stringify([{ ...owner, id: 101, body: "owner reply on page two" }]);
    });
    vi.doMock("node:child_process", () => ({ execFileSync: exec }));
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const argv = process.argv;
    process.argv = ["node", "routine-input.mjs", "feedback"];
    try {
      await import("../../../scripts/ops/routine-input.mjs");
      const text = output.mock.calls.map((call) => call[0]).join("\n");
      expect(text).not.toContain("external payload");
      expect(text).toContain("owner reply on page two");
      expect(exec.mock.calls.some(([, args]) => args[1].includes("/comments?per_page=100&page=2"))).toBe(true);
    } finally { process.argv = argv; output.mockRestore(); }
  });

  it("keeps issue identity checks wired into the alert consumers", () => {
    for (const file of ["scripts/ops/freshness-probe.mjs", "scripts/agent-tests.mjs"]) {
      expect(readFileSync(file, "utf8")).toContain("trustedAlertIssues(await gh(");
    }
    const smoke = readFileSync(".github/workflows/smoke.yml", "utf8");
    // REST identity fields: `gh issue list` reports the bot as "app/github-actions", which never matched.
    expect(smoke).not.toContain("gh issue list");
    expect(smoke.match(/creator=github-actions%5Bbot%5D/g)).toHaveLength(2);
    expect(smoke.match(/\.user\.login == "github-actions\[bot\]" and \.user\.type == "Bot"/g)).toHaveLength(2);
  });
});
