# GitHub settings checked December 26, 2026

These are read-only observations for `jessepike/sec-threat-pulse`. This repair changes no GitHub
settings. The code and instructions narrow unattended work; repository enforcement still needs
Jesse's approval.

| Check | Current result |
| --- | --- |
| `gh api repos/jessepike/sec-threat-pulse/branches/main` | `protected: false`; protection enforcement is `off`. |
| `gh api repos/jessepike/sec-threat-pulse/branches/main/protection` | HTTP 404, `Branch not protected`. |
| `gh api repos/jessepike/sec-threat-pulse/rules/branches/main` | `[]`; no active rulesets apply to main. |
| `gh api repos/jessepike/sec-threat-pulse/interaction-limits` | `{}`; no repository interaction limit is configured. |
| `gh api repos/jessepike/sec-threat-pulse --jq .security_and_analysis` | Secret scanning and secret-scanning push protection are both `disabled`. Non-provider patterns, validity checks and Dependabot security updates also report `disabled`. |

## Proposed changes for approval, not executed

I recommend protecting `main` with checks and conversation resolution, and enabling secret scanning
and push protection. The proposed protection keeps the existing owner-authorized routine merges:
it does not require a second human approver. It applies to administrators, blocks force pushes and
deletions, and requires the exact current check names `check`, `audit`, `gitleaks`, `codeql` and
`improve-gate` (the last is skipped for other branches). Recheck those names against this PR's
checks before applying. The production `probe` and `smoke` jobs are currently failing during the
database outage; they are operational checks and are not proposed as pre-merge requirements.

After explicit approval, run from the repository root:

```sh
gh api --method PUT repos/jessepike/sec-threat-pulse/branches/main/protection \
  --input docs/security-main-protection.json
gh api --method PATCH repos/jessepike/sec-threat-pulse --input - <<'JSON'
{
  "security_and_analysis": {
    "secret_scanning": { "status": "enabled" },
    "secret_scanning_push_protection": { "status": "enabled" }
  }
}
JSON
```

The equivalent controls are in Settings > Branches > Branch protection rules and Settings >
Security > Code security > Secret protection.

For interaction limits, I would keep public feedback available once the identity checks are in
place. If Jesse wants a temporary lockdown while reviewing the fix, this separately approved
command limits issue/PR creation and comments to collaborators for one month:

```sh
gh api --method PUT repos/jessepike/sec-threat-pulse/interaction-limits \
  -f limit=collaborators_only -f expiry=one_month
```

The equivalent control is Settings > Moderation > Interaction limits. Repeat the read-only
checks above after any approved change and save their returned values as the completion receipt.
