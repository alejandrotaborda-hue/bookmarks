# Module 03 — Subagents: code-reviewer → test-engineer

## Goal
Detect a controlled defect with a read-only reviewer subagent, then turn its finding
into a regression test with a second subagent. The main session coordinates the work.

## Roles and tools
| Agent | File | Model | Tools | Role |
|---|---|---|---|---|
| Main session | — | — | all | Delegates, filters findings, passes them on verbatim |
| code-reviewer | `.claude/agents/code-reviewer.md` | sonnet | Read, Grep, Glob, Bash (read-only git) | Analyzes the diff, reports findings F1..Fn |
| test-engineer | `.claude/agents/test-engineer.md` | sonnet | Read, Write, Edit, Bash, Grep, Glob | Writes regression tests, runs them |

## Constraints
- code-reviewer edits no files and runs no tests.
- test-engineer edits test files only. It never touches app code or `/contracts`, and
  never weakens existing tests. It respects test ownership (backend-dev, test-designer).
- Neither agent delegates. The main session decides every next step, and nobody commits.
- CLAUDE.md: never commit failing tests.

## Isolated context and the reused skill
- Each subagent starts with a fresh context and sees only its prompt and the repo.
  Neither sees the main conversation.
- code-reviewer preloads the existing `code-change-analysis` skill (`skills:` in its
  frontmatter) instead of re-describing the analysis procedure.
- Usage reported by the harness:
  - code-reviewer: 3 tool uses, ~13.8k tokens.
  - test-engineer: 4 tool uses, ~17.1k tokens.

## Controlled defect
`web/src/search.ts:20`:
```diff
- const url = foldAscii(bookmark.url);
+ const url = foldAscii(bookmark.url.split("#")[0]);
```
After this change, the client search ignores the URL fragment. That violates
`specs/search.md` D21 ("the full URL is searched exactly as stored"), and the contract
matches on the whole url.

## Real findings (code-reviewer, base `HEAD`)
| ID | Severity | Summary |
|---|---|---|
| F1 | blocker | The fragment is stripped before matching. This breaks D21 and parity with the server. |
| F2 | should-fix | No test covers fragment URLs. |
| F3 | nit | If the change were intended, it would need a PM/architect spec and contract change. |

Not verified by the reviewer:
- The exact AC IDs for D22/D26.
- How the UI behaves on a non-match.
- The author's intent.

## Severity normalization
test-engineer accepts `blocker` and `should-fix`. F1 was already `blocker`, so its
severity was passed unchanged. Only F1 was delegated; F2 and F3 were not handed off.

## Handoff of findings
The main session copied F1 verbatim from the reviewer report, with description,
severity and evidence intact. It added scoped instructions: the target file, test
files only, run `npm run test:web`, and no commit.

```mermaid
sequenceDiagram
    actor U as User
    participant M as Main session
    participant R as code-reviewer
    participant T as test-engineer
    U->>M: Analyze changes vs HEAD
    M->>R: Base ref HEAD (fresh context)
    R->>R: code-change-analysis skill (read-only git)
    R-->>M: Findings F1 (blocker), F2, F3
    M-->>U: Full findings report
    U->>M: Delegate F1 only
    M->>T: F1 verbatim + scope (search.test.ts, test:web)
    T->>T: Add describe("regression"), run test:web
    T-->>M: 3 fail (app-bug), 1 pass
    M-->>U: RED result
    U->>U: Restore search.ts, rerun test:web
```

## Generated test
`web/src/search.test.ts` gets a new `describe("regression")` block: +19 lines, and
no existing line removed (checked with `git diff`). It contains 4 tests:
1. `F1 / D21: matches a term that appears only in the url fragment`
2. `F1 / D21: matches a term that spans the \`#\` of the url`
3. `F1 / D21: matches a bare \`#\` against the full url as stored`
4. `F1 / D21: a url without \`#\` is matched unchanged` (guard)

## RED (real test-engineer result)
```
 Test Files  1 failed | 2 passed (3)
      Tests  3 failed | 178 passed (181)
```
- Tests 1–3 fail with `expected false to be true`; they are classified app-bug.
- Test 4 passes.
- A later rerun in the main session, after `npm install`, gave the same counts.

## GREEN (reported by the user)
`search.ts` is restored to `foldAscii(bookmark.url)` and `search.test.ts` is kept, so
the regression tests stay in place to guard D21. Reported result: **178 passed, 0
failed, 7.10 s**.

> Not verified in this session. The run happened outside the agents' view. Also,
> with the 4 regression tests kept, the suite has 181 tests, so all-passing should read
> 181 passed. Recheck the count before you cite it.

## Limitations
- The server (`npm run test:server`) and E2E (`npm run test:e2e`) suites were not run.
- `npm install` rewrote `package-lock.json` (42 `libc` lines removed). That change is
  unrelated to this case.
- Agent instructions and `tools:` lists are guidance and tool scoping, not a security
  sandbox. For example, Bash in code-reviewer is limited to read-only git only by its
  prompt, not technically. Real isolation needs permission rules, hooks or a sandbox.
