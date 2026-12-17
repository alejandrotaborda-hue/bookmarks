# Module 07 – Automated Validation & Quality Gates

## Objective

Turn the Module 06 CI pipeline into an enforceable **quality gate**: every pull request into
`main` must produce machine-readable test reports, a human-readable execution summary and two
passing status checks (`checks` and `e2e`) before GitHub allows the merge.

This module:

- adds JUnit XML reports for the backend and frontend Vitest suites;
- keeps the Playwright HTML/JSON reports and uploads both kinds of report as artifacts;
- writes an execution summary to `GITHUB_STEP_SUMMARY` from step outcomes and report files;
- protects `main` with a branch protection rule that requires `checks` and `e2e`;
- proves the gate works with a **controlled fault injection** and a **recovery** via `git revert`.

All workflow fragments below are copied from `.github/workflows/ci.yml` (commit `d421cb5`,
`feat: implement automated validation reporting and quality gates`).

## Two pull requests: why

| | PR #7 – official implementation | PR #8 – controlled experiment |
|---|---|---|
| Link | [miguelmuuklabs/bookmarks#7](https://github.com/miguelmuuklabs/bookmarks/pull/7) | [miguelmuuklabs/bookmarks#8](https://github.com/miguelmuuklabs/bookmarks/pull/8) |
| Source | `bootcamp/module-07-quality-gates` | `bootcamp/m07-fault-injection` |
| Target | `bootcamp/module-06-github-actions` | `main` |
| Purpose | Permanent Module 07 workflow changes | Show merge blocking and recovery |
| Base branch protected? | No | Yes (`main`) |
| Contains the fault? | Never | Yes, then reverted |

- The bootcamp branches are **stacked**: each module's PR targets the previous module's branch,
  so PR #7 only shows the Module 07 diff. That base branch has no protection rule, so PR #7 can
  prove the reports work but **cannot** prove that a failing check blocks a merge.
- Branch protection is configured on `main`. PR #8 targets `main` so the rule actually applies.
- Keeping the experiment in a separate branch means the intentional failure never touches the
  official implementation branch. PR #8 is an experiment, not a delivery vehicle.

## Automated validation fundamentals

Automated validation means every change is checked by the same commands, in the same clean
environment, without relying on someone remembering to run them. A useful validation pipeline
has three outputs:

| Output | Audience | Here |
|---|---|---|
| **Status** (pass/fail) | GitHub (merge rules) | Job conclusions of `checks` and `e2e` |
| **Machine-readable report** | Tools, dashboards, later analysis | JUnit XML (Vitest), JSON (Playwright) |
| **Human-readable summary** | Reviewers | `GITHUB_STEP_SUMMARY` Markdown per job |

Module 06 already produced the status. Module 07 adds the other two and makes the status
mandatory.

## Quality Gates: definition and purpose

A **quality gate** is a condition a change must meet before it can move to the next stage. In
this project the stage is "merge into `main`", and the condition is:

> Both required status checks, `checks` and `e2e`, reported **success** on the PR's latest commit,
> and the branch is up to date with `main`.

Purpose:

- **Prevention, not detection.** A failing pipeline is only advice until branch protection makes
  it a rule.
- **Uniformity.** The same rule applies to everyone, administrators included (bypassing is
  disabled).
- **Traceability.** Each gate decision links to a run, a commit SHA and stored reports.

## Execution statuses

GitHub reports a result for every step, job and check run. The four that matter here:

| Status | Meaning | Typical cause in this workflow | Blocks a required check? |
|---|---|---|---|
| `success` | Ran and exited 0 | All commands passed | No |
| `failure` | Ran and exited non-zero (or timed out as a step) | Test failure, type error, injected `exit 1` | **Yes** |
| `skipped` | Did not run because its condition was false | `e2e` when `checks` failed; a step whose `if` was false | **No** – see below |
| `cancelled` | Stopped before finishing | Newer push to the same PR (`concurrency`), manual cancel, job timeout | Yes (not success) |

The summary scripts map these to icons:

```js
const ICON = { success: "✅", failure: "❌", skipped: "⏭️", cancelled: "🚫" };
```

### Why a skipped `e2e` does not, on its own, block a merge

GitHub documents that a job skipped because of a condition reports its status as **success** for
the purposes of required status checks. `e2e` is skipped whenever `checks` fails
(`needs: checks`), so a skipped `e2e` is **not** what stops the merge.

In PR #8 the merge was blocked because **`checks` itself** is a required check and its
conclusion was `failure`. If only `e2e` were required, a broken `checks` job would skip `e2e`,
and that skip could let the PR through. That is why **both** jobs are listed as required.

```mermaid
flowchart TD
    A[checks job] -->|failure| B[e2e skipped]
    A -->|success| C[e2e runs]
    B --> D{Which checks are required?}
    D -->|only e2e| E[Skipped counts as passing<br/>Merge NOT blocked]
    D -->|checks + e2e| F[checks = failure<br/>Merge blocked]
    C --> G{e2e result}
    G -->|success| H[Both green<br/>Merge allowed]
    G -->|failure| F
```

## Status Checks vs Required Status Checks

| | Status check | Required status check |
|---|---|---|
| What it is | Any result reported on a commit (here: one per job) | A status check named in a branch protection rule |
| Where configured | Created automatically by the workflow | Settings → Branches → rule for `main` |
| Effect | Informational: shown in the PR's Checks tab | Merge button disabled until it reports success |
| Name used | Job ID: `checks`, `e2e` (the jobs have no `name:` key) | Must match that check name exactly |
| Applies to | Every PR, any base branch (no `branches` filter) | Only PRs whose base is the protected branch |

Renaming a job changes its check name. If the job ID changed, the rule would keep waiting for a
check called `checks` that never arrives, and every PR into `main` would stay blocked.

## Branch Protection Rules

A branch protection rule attaches merge requirements to a branch. GitHub evaluates them when
someone tries to merge a PR into that branch, not when the workflow runs.

| Setting | Value | Effect |
|---|---|---|
| Protected branch | `main` | Rule applies to PRs whose base is `main` |
| Require a pull request before merging | Enabled | No direct pushes to `main` |
| Require approvals | Disabled | No human review needed (bootcamp, single developer) |
| Require status checks to pass | Enabled | Enables the gate |
| Required checks | `checks`, `e2e` | Both must report success |
| Require branches to be up to date | Enabled | PR must include the latest `main`, so checks ran on the combined code |
| Do not allow bypassing the above settings | Enabled | Administrators are bound by the rule too |
| Allow force pushes | Disabled | History of `main` cannot be rewritten |
| Allow deletions | Disabled | `main` cannot be deleted |

## Pipeline architecture and job dependencies

```mermaid
flowchart LR
    T[PR opened / synchronize / reopened] --> CG{Concurrency<br/>ci-pr-N}
    CG -- newer push --> X[Older run cancelled]
    CG --> C

    subgraph C[Job: checks – 15 min]
      direction TB
      C1[npm ci<br/>id=install] --> C2[tsc server<br/>id=typecheck_server]
      C1 --> C3[build web<br/>id=build_web]
      C1 --> C4[Vitest server + JUnit<br/>id=test_server]
      C1 --> C5[Vitest web + JUnit<br/>id=test_web]
      C2 & C3 & C4 & C5 --> C6[Upload JUnit artifact<br/>if !cancelled]
      C6 --> C7[Execution summary<br/>if !cancelled]
    end

    C -- needs: checks<br/>success --> E
    C -- failure --> S[e2e skipped]

    subgraph E[Job: e2e – 20 min]
      direction TB
      E1[npm ci<br/>id=install] --> E2[Install Chromium<br/>id=install_browser]
      E2 --> E3[Playwright<br/>id=e2e_tests]
      E3 --> E4[Upload Playwright artifact<br/>if !cancelled]
      E4 --> E5[Execution summary<br/>if !cancelled]
    end

    C --> R[(Required check: checks)]
    E --> R2[(Required check: e2e)]
    S --> R2
    R & R2 --> M{Branch protection on main}
    M -->|both success| OK[Merge enabled]
    M -->|any not success| BL[Merge blocked]
```

| Job | Needs | Steps | Artifact | Summary section |
|---|---|---|---|---|
| `checks` | – | 9 | `junit-pr-<N>-attempt-<M>` | `## checks: execution summary` |
| `e2e` | `checks` | 7 | `playwright-pr-<N>-attempt-<M>` | `## e2e: execution summary` |

The four validation steps in `checks` run sequentially, but each one depends only on `install`
succeeding, so one run reports every failure instead of stopping at the first:

```yaml
      - name: Type check server
        id: typecheck_server
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npx --no -- tsc -p server/tsconfig.json
```

The `e2e` validation steps have no `if`, so they use the default (`success()`): each runs only
if everything before it passed. Reporting steps in both jobs use `if: ${{ !cancelled() }}` so
they also run after a failure.

## Step identifiers and outcomes

A step's `id` lets later steps read its result through `steps.<id>.outcome`.

| Job | `id` | Command |
|---|---|---|
| `checks` | `install` | `npm ci` |
| `checks` | `typecheck_server` | `npx --no -- tsc -p server/tsconfig.json` |
| `checks` | `build_web` | `npm run build -w web` |
| `checks` | `test_server` | `npm test -w server -- …junit…` |
| `checks` | `test_web` | `npm test -w web -- …junit…` |
| `e2e` | `install` | `npm ci` |
| `e2e` | `install_browser` | `npm run e2e:install -- --with-deps` |
| `e2e` | `e2e_tests` | `npm run test:e2e` |

IDs are scoped per job, so both jobs can use `install`.

`outcome` is the result **before** `continue-on-error` is applied; `conclusion` is the result
after. No step uses `continue-on-error`, so both are equal here. The outcomes are passed to the
summary script as environment variables:

```yaml
        env:
          OUTCOME_INSTALL: ${{ steps.install.outcome }}
          OUTCOME_TYPECHECK_SERVER: ${{ steps.typecheck_server.outcome }}
          OUTCOME_BUILD_WEB: ${{ steps.build_web.outcome }}
          OUTCOME_TEST_SERVER: ${{ steps.test_server.outcome }}
          OUTCOME_TEST_WEB: ${{ steps.test_web.outcome }}
```

A step that never ran has an empty outcome; the script shows it as `❔ not available`.

## npm argument forwarding and reporters

Vitest is reached through npm scripts, so the reporter flags must cross npm's argument parser.

```yaml
      # `npm test -w <ws>` is what the root test:server/test:web scripts run. Arguments after `--`
      # reach `vitest run` directly (through the root scripts they would need `-- --`).
      # The output path is absolute because Vitest resolves it from the workspace folder.
      - name: Test server
        id: test_server
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: >-
          npm test -w server --
          --reporter=default --reporter=junit
          --outputFile.junit="$GITHUB_WORKSPACE/reports/results/junit-server.xml"
```

| Invocation | What `vitest run` receives |
|---|---|
| `npm test -w server -- --reporter=junit` | `--reporter=junit` ✅ (one `--`) |
| `npm run test:server -- --reporter=junit` | nothing: the args go to the inner `npm test -w server`, which treats them as npm options |
| `npm run test:server -- -- --reporter=junit` | `--reporter=junit` ✅ (two `--`, one per npm layer) |

- `--reporter=default --reporter=junit` keeps the normal console output **and** writes JUnit.
- `--outputFile.junit=...` sets the file for the JUnit reporter only.
- `$GITHUB_WORKSPACE` makes the path absolute, because `npm test -w server` runs Vitest with the
  `server/` folder as working directory.

Playwright needs no CLI flags: its reporters are already in `tests/e2e/playwright.config.ts`:

```ts
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: join(repoRoot, "playwright-report") }],
    ["json", { outputFile: join(repoRoot, "reports/results/playwright.json") }],
  ],
```

## JUnit XML reporting

JUnit XML is the de facto interchange format for test results. Vitest writes:

- a root `<testsuites>` element with `tests`, `failures`, `errors`;
- one `<testsuite>` per test file, each with its own counters including `skipped`.

The `checks` summary reads totals from the root element and sums `skipped` from the per-file
elements, so nothing is counted twice:

```js
          // Totals come from the root <testsuites> element only. Vitest 2 writes no `skipped` there,
          // so skipped is the sum of the per-file <testsuite> elements. Nothing is counted twice.
          function readJunit(file) {
            let xml;
            try { xml = fs.readFileSync(file, "utf8"); } catch { return { error: "report not found" }; }
            const root = xml.match(/<testsuites\b[^>]*>/);
            if (!root) return { error: "report could not be parsed" };
            ...
```

- A missing or unparsable report shows `_not available_` instead of zeros, and the total row is
  hidden. A missing report is never presented as "0 failures".
- Vitest's JUnit reporter always writes `errors="0"`; failed tests appear under `failures`. The
  summary states this in a footnote.
- The parsing uses regular expressions on attributes, not a full XML parser. That is enough for
  Vitest's output but is not a general JUnit parser.

## Playwright reporting

| Reporter | Output | Used by |
|---|---|---|
| `list` | Console log | Job log |
| `html` | `playwright-report/` | Artifact (open `index.html` after download) |
| `json` | `reports/results/playwright.json` | `e2e` execution summary, artifact |
| (traces, screenshots) | `test-results/` (`retain-on-failure`, `only-on-failure`) | Artifact, only when tests fail |

The `e2e` summary reads `stats.expected`, `stats.unexpected`, `stats.flaky`, `stats.skipped`
and `stats.duration`, and reports `errors[]` outside tests (for example a web server that failed
to start):

```js
            const report = JSON.parse(fs.readFileSync(FILE, "utf8"));
            if (report.stats && KEYS.every((k) => Number.isFinite(report.stats[k]))) stats = report.stats;
            else problem = "report has no valid stats";
            if (Array.isArray(report.errors)) globalErrors = report.errors.length;
```

| Playwright stat | Meaning |
|---|---|
| `expected` | Tests whose result matched expectation (normally: passed) |
| `unexpected` | Tests that failed |
| `flaky` | Failed, then passed on retry (always 0 here: `retries: 0`) |
| `skipped` | Tests skipped (`test.skip`, `fixme`) |

## Artifacts and retention policies

```yaml
      - name: Upload JUnit reports
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: junit-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            reports/results/junit-server.xml
            reports/results/junit-web.xml
          if-no-files-found: warn
          retention-days: 14
```

| | JUnit artifact | Playwright artifact |
|---|---|---|
| Job | `checks` | `e2e` |
| Name | `junit-pr-<N>-attempt-<M>` | `playwright-pr-<N>-attempt-<M>` |
| Contents | `junit-server.xml`, `junit-web.xml` | `playwright-report/`, `playwright.json`, `test-results/` |
| Condition | `!cancelled()` (also after failures) | `!cancelled()` (also after failures) |
| No files found | `warn` (missing JUnit is suspicious) | `ignore` (e.g. Playwright never started) |
| Retention | 14 days | 14 days |

- The attempt number in the name avoids a name clash when a job is re-run (artifact names must
  be unique within a run in `upload-artifact@v4`).
- `retention-days: 14` overrides the repository default for these artifacts; after 14 days they
  are deleted and links to them stop working.
- Artifact count per run is a quick health signal: **2** = both jobs reported, **1** = `e2e` did
  not run.

## Execution Summary and `GITHUB_STEP_SUMMARY`

`GITHUB_STEP_SUMMARY` is an environment variable holding the path of a file. Markdown appended to
it is rendered on the run's summary page. Each job writes one section:

```js
          if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, md);
          else process.stdout.write(md);
```

Each section contains:

1. PR number, PR head commit SHA, execution ID (link to the run) and attempt.
2. An outcome table for every validation step (from `steps.<id>.outcome`).
3. A results table from the report files (JUnit or Playwright JSON).
4. Warnings when a report is missing or unparsable.

Design rules:

- **The summary never decides pass/fail.** It always exits 0 unless the script itself breaks;
  the job status comes from the validation steps.
- **Inline Node.js** (`node - <<'EOF'`) keeps it in the workflow without adding a script or
  dependency to the repo. The quoted `'EOF'` stops the shell from expanding `$…` inside the
  script.
- **Data enters through `env:`**, not by interpolating `${{ }}` into the script body.

## Exit codes and error annotations

| Mechanism | Effect |
|---|---|
| Command exits `0` | Step `success` |
| Command exits non-zero | Step `failure` → job `failure` (even if later steps pass) |
| `echo "::error::message"` | Workflow command: creates an **error annotation** on the run and PR; does **not** fail the step by itself |
| `exit 1` after the annotation | Fails the step; the annotation explains why |

The annotation and the exit code are independent: an annotation without a non-zero exit is only
a message, and a non-zero exit without an annotation fails with no explanation in the PR.

## Controlled Fault Injection

**Goal:** prove that a failing required check blocks a merge into `main`, without breaking the
application or its tests.

The fault was injected **in the workflow, not in application code or tests**. This step was
appended to the end of the `checks` job (diff from the local fault-injection commit):

```diff
@@ -164,6 +164,11 @@ jobs:
           else process.stdout.write(md);
           EOF

+      - name: Controlled quality gate failure
+        run: |
+          echo "::error::Intentional quality gate failure"
+          exit 1
+
   e2e:
     needs: checks
     runs-on: ubuntu-latest
```

Why in the workflow:

- Breaking a real test would mix two questions (is the test wrong? is the gate working?).
- The fault is deterministic and isolated to one step, and reverting it restores the exact
  previous file.
- It leaves `/server`, `/web`, `/tests` and `/contracts` untouched (as required by `CLAUDE.md`).

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant GH as GitHub PR #8 (→ main)
    participant C as Job checks
    participant E as Job e2e
    participant BP as Branch protection

    Dev->>GH: push fault commit
    GH->>C: run 50081451695
    C->>C: install, tsc, build, tests: success
    C->>C: upload JUnit, summary: success
    C->>C: injected step: ::error:: + exit 1
    C-->>GH: checks = failure
    GH->>E: needs: checks not met
    E-->>GH: e2e = skipped
    GH->>BP: evaluate required checks
    BP-->>Dev: "Merging is blocked due to failing merge requirements."
    Dev->>GH: push git revert
    GH->>C: run 50082067689
    C-->>GH: checks = success
    GH->>E: run e2e
    E-->>GH: e2e = success (136 expected)
    GH->>BP: evaluate required checks
    BP-->>Dev: merge button enabled
```

### Why the JUnit reports show passing tests although the run failed

The injected step runs **after** both test steps, the JUnit upload and the execution summary.
By then:

- Vitest had already written `junit-server.xml` and `junit-web.xml` with 215 and 178 passing
  tests – because the tests really passed;
- the summary had already rendered every listed validation as `✅ success`;
- the summary's outcome table lists only the steps it knows about; the injected step is not one
  of them.

So the reports are correct: they describe the tests, and the tests passed. The job failure
comes from a different step, visible in the job status (`checks: failure`) and in the error
annotation. **A green test report is not the same as a green gate.**

## Recovery using `git revert`

The fault was removed with a new commit instead of rewriting history:

```bash
git revert --no-edit 88290eb
git push
```

- `git revert` creates a commit that applies the inverse diff, so the PR history shows the
  fault and its removal.
- No force push is needed (force pushes to `main` are disabled anyway; the PR branch keeps a
  linear, auditable history).
- The push is a `synchronize` event on PR #8, so CI runs again automatically.
- After the revert, `ci.yml` on the experiment branch is identical to the official version.

## Real execution evidence

### Execution links

| Run | Execution ID | PR | Link |
|---|---|---|---|
| Official implementation | 50078919767 | #7 | [actions/runs/50078919767](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50078919767) |
| Fault injection | 50081451695 | #8 | [actions/runs/50081451695](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50081451695) |
| Recovery | 50082067689 | #8 | [actions/runs/50082067689](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50082067689) |

### Results

| | Run 50078919767 (PR #7) | Run 50081451695 (PR #8, fault) | Run 50082067689 (PR #8, recovery) |
|---|---|---|---|
| Base branch | `bootcamp/module-06-github-actions` | `main` | `main` |
| Commit | – | `88290eb` (fault) | revert of `88290eb` |
| `checks` | success, 36 s | **failure** | success |
| `e2e` | success, 2 min 6 s | **skipped** | success |
| Backend (Vitest, JUnit) | 215 passed | 215 passed | not recorded |
| Frontend (Vitest, JUnit) | 178 passed | 178 passed | not recorded |
| Playwright | 136 passed | not run | 136 expected, 0 unexpected, 0 flaky, 0 skipped |
| Total tests | **529 passed** | 393 passed (e2e not run) | – |
| Artifacts | 2 | 1 | 2 |
| Total duration | – | 27 s | 2 min 12 s |
| Merge | not evaluated (base not protected) | **blocked** | **enabled** |

GitHub's message on PR #8 during the fault:

> Merging is blocked due to failing merge requirements.

The 529 total is `215 + 178 + 136`. The fault-run total of 393 is `215 + 178` and is derived,
not a value displayed by GitHub.

### Node.js runtime deprecation warnings

Two different Node.js versions are involved, and they must not be confused:

| | Project Node.js | Actions runtime Node.js |
|---|---|---|
| Set by | `actions/setup-node@v4` with `node-version: 20` | Each JavaScript action's own `action.yml` (`runs.using`) |
| Runs | `npm ci`, `tsc`, Vite, Vitest, Playwright, summary scripts | The code of `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4` |
| Changed by | Editing `node-version` in `ci.yml` | Upgrading the action to a version built for a newer runtime |

Deprecation annotations about the Node.js runtime refer to the **Actions runtime** column: GitHub
warning that the runtime those actions were built for is being phased out on hosted runners.
They do **not** mean the project's tests ran on an unsupported Node.js, and changing
`node-version` would not remove them. Separately, the project's own Node 20 reached end-of-life
in April 2026 (noted in Module 06).

The exact annotation text and the list of affected actions were not captured in the evidence
collected for this module, so they are not quoted here.

### Verified evidence vs. limitations

| Claim | Source | Status |
|---|---|---|
| Workflow content, step IDs, reporters, artifact config | `.github/workflows/ci.yml` in the local repository | Inspected |
| Fault step content and placement | Local commit `fc60981` (`test: inject controlled quality gate failure`) | Inspected |
| Revert restores the original `ci.yml` | `git diff d421cb5 981a200` in the local repository is empty | Inspected |
| Run IDs, statuses, test counts, durations, artifact counts | GitHub Actions UI (supplied evidence) | Reported, not re-checked here |
| Merge blocked / enabled, GitHub message | GitHub PR #8 UI (supplied evidence) | Reported, not re-checked here |
| Branch protection settings | GitHub repository settings (supplied evidence) | Reported, not re-checked here |
| Contents of downloaded artifacts | – | **Not inspected** |
| Exact Node.js runtime deprecation text | – | **Not captured** |
| Skipped required check counts as passing | GitHub documentation | Not tested in this repository |

## Security considerations and limitations

### Security

- **Least privilege:** `permissions: contents: read`, no secrets, no PAT.
- **Safe trigger:** `pull_request` (not `pull_request_target`), so fork PRs get a read-only
  token and no secrets.
- **No script injection:** the summary scripts receive data through `env:`, and the values used
  (PR number, SHA, run ID, step outcomes) are not free text controlled by the PR author.
- **Bypass disabled:** administrators cannot merge past a red gate.
- **Workflow changes are self-tested.** A PR runs the **PR's own** version of `ci.yml`. The fault
  injection itself proves it: the PR changed the workflow and that change ran. The same
  mechanism means a PR could delete validations while keeping the job names `checks` and `e2e`,
  and the required checks would still pass. With approvals disabled, nothing stops that.
  Mitigations (not configured here): required reviews, a `CODEOWNERS` entry for `.github/`, or
  repository rulesets that require a workflow from a protected branch.
- **Artifacts and summaries** are readable by anyone with read access to the repository for the
  retention period.
- Actions are pinned to major tags (`@v4`), not commit SHAs.

### Limitations

- Required approvals are disabled: the gate is automated only, with no human review.
- "Require branches to be up to date" forces a re-run after every change to `main`, which costs
  CI time (~2 minutes per run in the evidence above).
- A skipped required check counts as passing. Safety depends on `checks` being required too.
- The JUnit parser is regex-based and tailored to Vitest's output.
- `retries: 0`: a single flaky E2E test fails the gate (the recovery run reported 0 flaky).
- Artifacts expire after 14 days; the run summary page stays, but the reports do not.
- PR #7's base branch is not protected, so the official run shows reporting, not blocking.
- Module 06 recorded 181 frontend tests in a local run; the CI JUnit evidence here records 178.
  This document does not investigate that difference.
- The local clone's fault commit is `fc60981` and its revert is `981a200`; the supplied evidence
  for PR #8 names commit `88290eb`. The local `origin` remote also points to a different GitHub
  account than `miguelmuuklabs/bookmarks`. The fault and revert content was inspected locally;
  the hash `88290eb` itself could not be matched in this clone.

## Step-by-step reproduction guide

### 1. Official implementation

1. On `bootcamp/module-07-quality-gates`, use `.github/workflows/ci.yml` as shown above.
2. Optionally run the same commands locally (Node 20, npm 10):

   ```bash
   npm ci
   npm test -w server -- --reporter=default --reporter=junit \
     --outputFile.junit="$PWD/reports/results/junit-server.xml"
   npm test -w web -- --reporter=default --reporter=junit \
     --outputFile.junit="$PWD/reports/results/junit-web.xml"
   npm run e2e:install && npm run test:e2e   # writes reports/results/playwright.json
   ```

   Without `GITHUB_STEP_SUMMARY`, the summary scripts print the Markdown to stdout.
3. Push and open a PR into `bootcamp/module-06-github-actions`:

   ```bash
   git push -u origin bootcamp/module-07-quality-gates
   gh pr create --base bootcamp/module-06-github-actions --head bootcamp/module-07-quality-gates
   ```

4. In the run page: confirm both jobs succeed, read the two summary sections, and confirm two
   artifacts (`junit-pr-<N>-attempt-1`, `playwright-pr-<N>-attempt-1`).

### 2. Branch protection on `main`

1. **Settings → Branches → Add branch protection rule**, pattern `main`.
2. Enable **Require a pull request before merging**; leave **Require approvals** off.
3. Enable **Require status checks to pass before merging** and
   **Require branches to be up to date before merging**.
4. Search for and add `checks` and `e2e` (they appear once the workflow has run in the
   repository).
5. Enable **Do not allow bypassing the above settings**. Leave **Allow force pushes** and
   **Allow deletions** off. Save.

### 3. Controlled fault injection

```bash
git switch -c bootcamp/m07-fault-injection bootcamp/module-07-quality-gates
# Append the "Controlled quality gate failure" step at the end of the checks job (see diff above)
git add .github/workflows/ci.yml
git commit -m "test: inject controlled quality gate failure"
git push -u origin bootcamp/m07-fault-injection
gh pr create --base main --head bootcamp/m07-fault-injection
```

Expected: `checks` = failure with the annotation *Intentional quality gate failure*, `e2e` =
skipped, one artifact (JUnit), and the merge box shows
*"Merging is blocked due to failing merge requirements."*

### 4. Recovery

```bash
git log --oneline -1          # note the fault commit SHA
git revert --no-edit <fault-sha>
git push
```

Expected: `checks` and `e2e` = success, two artifacts, merge button enabled. Do not merge the
experiment PR; it exists only to demonstrate the gate.

## Final deliverables

| Deliverable | Location |
|---|---|
| Workflow with JUnit reports, artifacts and execution summaries | `.github/workflows/ci.yml` (PR #7) |
| Successful official run | [50078919767](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50078919767) |
| Branch protection rule on `main` (`checks` + `e2e` required) | GitHub repository settings |
| Merge blocked by a failing required check | [PR #8](https://github.com/miguelmuuklabs/bookmarks/pull/8), run [50081451695](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50081451695) |
| Recovery by `git revert`, merge re-enabled | [PR #8](https://github.com/miguelmuuklabs/bookmarks/pull/8), run [50082067689](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50082067689) |
| This document | `docs/bootcamp/module-07-quality-gates.md` |

## Conclusions

- A CI pipeline becomes a quality gate only when branch protection makes its checks
  **required**. PR #8 showed GitHub refusing the merge while `checks` was red and allowing it
  once both checks were green.
- Reports and status answer different questions. The JUnit reports in the fault run correctly
  showed 393 passing unit/integration tests while the gate correctly failed.
- Job dependencies interact with required checks: because a skipped job counts as passing,
  every job in the `needs` chain that guards the merge must itself be required.
- Fault injection in the workflow, plus `git revert`, tests the gate without touching
  application code, tests or contracts, and leaves an auditable history.
- The main remaining gap is governance, not tooling: with approvals disabled, a PR can weaken
  its own workflow and still pass. Required reviews for `.github/` would close it.
