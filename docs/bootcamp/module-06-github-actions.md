# Module 06 – GitHub Actions: Continuous Integration for pull requests

## Objective

Run the project's static checks, unit/integration tests and end-to-end tests automatically on
every pull request, on a clean GitHub-hosted machine, so a PR shows a pass/fail status before
review. The workflow lives in `.github/workflows/ci.yml` and only calls scripts that already
exist in the repository (plus one direct `tsc` call, explained below).

## Continuous Integration in this project

CI means every change is built and tested in a reproducible environment before it is merged.
Here it complements the rule in `CLAUDE.md` ("Run the relevant tests before saying a task is
done"): local runs prove the change works on one machine; CI proves it works from a fresh
checkout, with the exact lockfile, on Linux.

Before this module the repository had no `.github/` folder and no workflow.

## Architecture

```mermaid
flowchart LR
    A[Pull request: opened / synchronize / reopened] --> B{Concurrency group ci-pr-N}
    B -- newer push cancels older run --> X[Cancelled run]
    B --> C[Job: checks<br/>ubuntu-latest, Node 20]
    C --> C1[npm ci id=install]
    C1 --> C2[tsc server]
    C1 --> C3[build web]
    C1 --> C4[test:server]
    C1 --> C5[test:web]
    C -- needs: checks succeeded --> D[Job: e2e<br/>ubuntu-latest, Node 20]
    D --> D1[npm ci]
    D1 --> D2[Install Chromium + system deps]
    D2 --> D3[test:e2e Playwright]
    D3 --> D4[Upload artifact if not cancelled]
    C -- failed --> S[e2e skipped]
```

The four `checks` steps run one after another; the diagram shows that each one depends only on
`install` succeeding, not on the previous check.

## YAML structure

A workflow file has a `name`, a trigger (`on`), optional workflow-level settings
(`permissions`, `concurrency`) and `jobs`. Each job has a runner (`runs-on`) and a list of
`steps`. The top of the real file:

```yaml
name: Continuous Integration

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read

concurrency:
  group: ci-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true
```

## Triggers

- `pull_request` with `opened`, `synchronize` (new commits pushed) and `reopened`.
- No `branches` filter: PRs into any base branch run CI.
- `pull_request` (not `pull_request_target`) runs the PR's code with a read-only token and no
  repository secrets for fork PRs. This is the safe choice for untrusted code.
- Pushes without a PR do not trigger the workflow.

## Jobs, runners and steps

| Job | Runner | Timeout | Depends on | Steps |
|---|---|---|---|---|
| `checks` | `ubuntu-latest` | 15 min | – | 7 |
| `e2e` | `ubuntu-latest` | 20 min | `checks` | 6 |

Each job gets its own fresh virtual machine, so `e2e` repeats checkout, Node setup and `npm ci`.

### `uses`, `with` and `run`

- `uses` runs a published action: `actions/checkout@v4`, `actions/setup-node@v4`,
  `actions/upload-artifact@v4`.
- `with` passes inputs to that action.
- `run` executes a shell command on the runner.

```yaml
      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm

      - name: Install dependencies
        id: install
        run: npm ci
```

## Node 20, `npm ci` and cache

- **Node 20** matches the README (Node 20+, npm 10+) and Playwright 1.65's `node >=20`.
  Node 20 reached end-of-life in April 2026, so it no longer gets security fixes.
- **`npm ci`** installs exactly what `package-lock.json` (lockfile v3) says, deletes any
  existing `node_modules`, and fails if `package.json` and the lockfile disagree. It also builds
  the native dependency `better-sqlite3` (prebuilt binary download, node-gyp fallback).
- **Cache:** `cache: npm` in `setup-node` caches the npm download cache (`~/.npm`), keyed on
  the lockfile hash. It does not cache `node_modules` or the Playwright browser.

## Variables, secrets, `GITHUB_TOKEN` and permissions

- **Contexts used:** `github.event.pull_request.number` (concurrency group, artifact name),
  `github.run_attempt` (artifact name), `steps.install.outcome` (step conditions).
- **Environment variables:**
  - `CI=true` is set by GitHub; `tests/e2e/playwright.config.ts` uses it for
    `forbidOnly: !!process.env.CI`, so a stray `test.only` fails the run.
  - `PORT` and `DB_PATH` are set per server by the Playwright `webServer` config, not by the
    workflow.
- **Secrets:** none. No PAT, no repository secrets.
- **`GITHUB_TOKEN`:** GitHub creates it for every run. The workflow never references it
  directly; `actions/checkout` uses it by default to fetch the code. Its rights are limited by:

```yaml
permissions:
  contents: read
```

  Every permission not listed is `none`. For fork PRs the token is read-only regardless.

## Concurrency

The group `ci-pr-<PR number>` with `cancel-in-progress: true` means a new push to the same PR
cancels the run still in progress for the previous commit. Different PRs never cancel each other.

## `needs` and conditions

```yaml
  e2e:
    needs: checks
```

`e2e` starts only if `checks` succeeded; otherwise it is skipped.

Inside `checks`, every step after `npm ci` uses:

```yaml
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
```

- Without an `if`, a step runs only if all earlier steps passed. This condition overrides that,
  so if the type check fails, the build and both test suites still run and one CI run reports
  every failure.
- If `npm ci` failed, the checks are skipped (they could not work without dependencies).
- If the run is cancelled, nothing else starts.

## Exit codes and error propagation

- A `run` step fails when its command exits with a non-zero code.
- A failed step marks the job as failed, even if later steps run and pass.
- A failed `checks` job makes `e2e` skip, and the PR shows a failing status.
- `npx --no -- tsc ...` exits non-zero on any type error; `--no` stops `npx` from downloading a
  package if TypeScript is missing.

## Static analysis

- **Backend:** `npx --no -- tsc -p server/tsconfig.json`. `server/tsconfig.json` has
  `strict: true` and `noEmit: true`, so this only type-checks `server/src` (tests included).
  The server workspace has no `typecheck` script, so the workflow calls the installed binary
  directly instead of inventing a script.
- **Frontend:** `npm run build -w web` runs `tsc && vite build`, so it type-checks `web/src`
  and `vite.config.ts`, then builds.
- **Not covered:** no ESLint/Prettier in the project; `tests/e2e` is not in any `tsconfig`.

## Tests

| Step | Command | Tool |
|---|---|---|
| Server unit/integration | `npm run test:server` | Vitest (`vitest run`) |
| Web unit/component | `npm run test:web` | Vitest + jsdom |
| End-to-end | `npm run test:e2e` | Playwright, Chromium only |

E2E preparation uses the existing script with an extra flag:

```yaml
      - name: Install Chromium with system dependencies
        run: npm run e2e:install -- --with-deps
```

`e2e:install` is `playwright install chromium`; `--with-deps` also installs the Linux system
libraries Chromium needs. The Playwright config starts three servers (ports 3001, 3002, 5173)
with a fresh temporary database, runs with `workers: 1` and `retries: 0`.

## Artifacts

```yaml
      - name: Upload Playwright artifacts
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: playwright-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            playwright-report/
            reports/results/playwright.json
            test-results/
          if-no-files-found: ignore
          retention-days: 14
```

- Uploads even when E2E fails (that is when the HTML report, traces and screenshots matter).
- The name includes the attempt number, so re-running a job does not clash with the first upload.
- `if-no-files-found: ignore` keeps the step green if Playwright produced nothing.
- Files are kept 14 days.

## Actual validation results

### Local (macOS, Node v20.20.2, npm 10.8.2)

Each command was run individually before committing the workflow:

| Command | Exit code | Status | Totals |
|---|---|---|---|
| `npx --no -- tsc -p server/tsconfig.json` | 0 | Pass | no type errors |
| `npm run build -w web` | 0 | Pass | 34 modules transformed |
| `npm run test:server` | 0 | Pass | 3 files, 215/215 tests |
| `npm run test:web` | 0 | Pass | 3 files, 181/181 tests |

- **YAML:** parsed successfully with Ruby's YAML library (jobs `checks` and `e2e`).
  `actionlint`, `yamllint` and `check-jsonschema` were **not installed**, so the Actions schema
  and expressions were not validated locally.
- **E2E:** not run locally for this module.
- Local results only prove the commands pass on macOS; they do not prove the workflow runs.

### GitHub Actions run

> **Pending evidence.** Fill in from the PR's Actions run. Do not record anything not seen there.

| Item | Observed |
|---|---|
| PR / run URL | _pending_ |
| `checks` result and duration | _pending_ |
| `e2e` result and duration | _pending_ |
| Server / web test totals in CI | _pending_ |
| E2E totals in CI | _pending_ |
| Artifact uploaded (name, size) | _pending – not confirmed_ |
| Actions runtime warning | _pending – record the exact text only if it appears_ |

**Actions v4 runtime warning:** `checkout@v4`, `setup-node@v4` and `upload-artifact@v4` are
JavaScript actions built for a Node.js runtime chosen by the action, separate from the
`node-version: 20` used by the project. If the run's annotations show a deprecation warning about
that runtime, copy it here verbatim with the affected actions. If none appears, write "none observed".

## Security considerations

- Least privilege: `contents: read`, no secrets, no PAT.
- `pull_request` trigger: fork PRs cannot reach secrets or write to the repository.
- `npx --no` prevents downloading an unexpected package named `tsc`.
- Actions are pinned to major tags (`@v4`), not commit SHAs: a compromised tag would run here.
- `actions/checkout` keeps the read-only token in `.git/config` for the job
  (`persist-credentials: false` would remove it).
- Artifacts (traces, screenshots) may contain test data and are downloadable by anyone with
  read access to the repository for 14 days.

## Limitations

- Node 20 is end-of-life; moving to Node 22 or 24 is a follow-up.
- `ubuntu-latest` moves to newer images over time.
- No linter; `tests/e2e` is not type-checked.
- `retries: 0` and `workers: 1`: E2E is slow and sensitive to flakiness.
- Dependencies are installed twice (once per job); the Playwright browser is not cached.
- A job that hits `timeout-minutes` is treated as cancelled, so the `!cancelled()` artifact
  upload would likely be skipped exactly when E2E hangs (not verified).

## Steps to reproduce

1. Locally, with Node 20 and npm 10, run `npm ci` and then each command:
   `npx --no -- tsc -p server/tsconfig.json`, `npm run build -w web`, `npm run test:server`,
   `npm run test:web`. Optionally (macOS/Linux only): `npm run e2e:install` and
   `npm run test:e2e`.
2. Add `.github/workflows/ci.yml` (fragments above), commit and push the branch.
3. Open a pull request on GitHub. The `Continuous Integration` workflow starts automatically.
4. In the PR's **Checks** tab, follow `checks`, then `e2e`.
5. Open the run summary to download the `playwright-pr-<N>-attempt-<M>` artifact, and check the
   annotations for warnings.
6. Push another commit to the PR and confirm the previous run is cancelled (concurrency).
