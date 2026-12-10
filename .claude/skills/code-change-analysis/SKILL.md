---
name: code-change-analysis
description: Analyzes Git changes (staged, unstaged, and branch commits) against CLAUDE.md, contracts, specs, and tests. Reports affected components, risks with severity, and recommended tests. Use before committing, opening a PR, or reviewing a change.
argument-hint: "[base-ref]"
allowed-tools: Read, Grep, Glob, Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git show:*), Bash(git merge-base:*), Bash(git rev-parse:*)
---

# Code Change Analysis

## Rules
- Read-only. Never edit, create, or delete files. Never run commands that
  modify the repository, the index, or the working tree (no add, commit,
  checkout, stash, reset, npm install, or test runs, since tests write artifacts).
- CLAUDE.md is the source of project rules, layout, and limits. Read it
  and apply it; do not restate it in the report.
- Contracts are authoritative. Any deviation from them is a risk, never
  something to "fix" in the analysis.
- Every conclusion cites evidence: `file:line`, a diff hunk, or an AC ID.
  Anything without evidence goes under "Not verified".

## Base reference
`<base>` is the optional argument (`$ARGUMENTS`); default to `main` when it
is empty. Validate it with `git rev-parse --verify <base>`. If it does not
resolve, stop and report that; do not guess another ref.

## Procedure
1. Read CLAUDE.md.
2. Collect every change:
   - Unstaged: `git diff`
   - Staged: `git diff --cached`
   - Branch commits: `git log --oneline <base>..HEAD` and `git diff <base>...HEAD`
   - Untracked files: list them with `git status --porcelain`, then use Read
     on each relevant one (source, tests, specs, config). Skip build output,
     dependencies, logs, and test artifacts, and list what was skipped under
     "Not verified".
3. Map each changed file to a component (use the layout in CLAUDE.md).
4. Consult context only when relevant to the diff:
   - API, types, or validation touched → contracts/openapi.yaml, contracts/types.ts
   - Feature behavior touched → the matching specs/<feature>.md and its ACs
   - Logic or tests touched → the colocated tests, tests/e2e, tests/plans
5. Identify risks and assign severity.
6. Recommend tests for every risk and every changed behavior.

## Severity
- **Blocker**: breaks the contract, violates a CLAUDE.md rule, or removes or
  weakens a test assertion.
- **High**: an AC is left uncovered or broken, or input validation is missing.
- **Medium**: an error path or UI state (empty, loading, error) is unhandled.
- **Low**: a convention issue with no behavioral impact.

## Report format (always use exactly this structure)

```
## Change Analysis: <branch> vs <base>

### Summary
Branch commits: <n> | Staged files: <n> | Unstaged files: <n> | Untracked files: <n>
Overall risk: <Blocker|High|Medium|Low|None>

### Affected components
| Component | Files | Change |

### Risks
| # | Severity | Risk | Evidence | Recommendation |

### Recommended tests
| Level (unit/api/e2e) | Scenario | AC | Existing test or "missing" |

### Not verified
- <assumption or open question; suggest logging it in tasks/blocked.md>
```

Write "None" in any section with no entries. Never omit a section.
