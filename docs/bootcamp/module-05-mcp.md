# Module 05 – MCP: GitHub integration for remote PR context

## Objective

Connect Claude Code to GitHub through the Model Context Protocol (MCP) so Claude can read
Issues, Pull Requests, commits, files and patches straight from GitHub. The remote PR becomes
the main source for a technical review, and local files are only extra context.

## MCP fundamentals

MCP is an open protocol that lets an AI application reach external systems through one
standard interface. A server exposes **tools** (actions the model calls, such as
`list_pull_requests`), **resources** (data the client reads) and **prompts** (reusable templates).

## Client-server architecture

Claude Code is the **host**. Its built-in **MCP client** keeps one connection per server.
The **GitHub MCP server** (`https://api.githubcopilot.com/mcp/`) turns tool calls into GitHub
API requests and returns JSON. Claude sees its tools as `mcp__github__<tool>`.

```mermaid
flowchart LR
    A[Claude Code] --> B[MCP Client]
    B -- HTTP + Bearer PAT --> C[GitHub MCP Server]
    C --> D[GitHub API]
    D --> E[Repository Data: PRs, commits, files, patches, reviews]
    E --> F[Technical Review]
```

## Native tools vs MCP tools

| | Native tools | MCP tools |
|---|---|---|
| Examples | `Read`, `Edit`, `Bash`, `Grep` | `mcp__github__pull_request_read` |
| Scope | Local machine and working tree | Remote system (GitHub) |
| Defined by / auth | Claude Code / OS user | The MCP server / PAT sent by the client |

## Project-scoped configuration using `.mcp.json`

Project scope stores the server in `.mcp.json` at the repository root, so the team shares it.
It holds no secret: the token is referenced through an environment variable.

```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}",
        "X-MCP-Toolsets": "repos,issues,pull_requests",
        "X-MCP-Readonly": "true"
      }
    }
  }
}
```

## Configuration properties and HTTP headers

| Property / header | Purpose |
|---|---|
| `github` | Server name; becomes the `mcp__github__` tool prefix |
| `type: "http"` | Streamable HTTP transport to a remote server (no local process) |
| `url` | Remote GitHub MCP server endpoint |
| `Authorization` | `Bearer` PAT, expanded from the environment by Claude Code |
| `X-MCP-Toolsets` | Enables only the `repos`, `issues` and `pull_requests` toolsets |
| `X-MCP-Readonly` | `true` turns on read-only mode: the server disables every write tool |

## Secure PAT creation and environment variable setup

Create a **fine-grained token** (GitHub → Settings → Developer settings) with a short expiration,
only the repositories you need, and the read-only permissions below. The token is typed at a hidden prompt (zsh), so it never appears in the command, the shell
history or the terminal output:

```bash
read -rs "GITHUB_PERSONAL_ACCESS_TOKEN?GitHub PAT: "; echo
export GITHUB_PERSONAL_ACCESS_TOKEN
[ -n "$GITHUB_PERSONAL_ACCESS_TOKEN" ] && echo "PAT is set"   # prints no value
claude                                                      # start Claude Code from this shell
```

## Required read-only repository permissions

| Permission | Access | Needed for |
|---|---|---|
| Metadata | Read-only (mandatory) | Repository lookup |
| Contents | Read-only | Commits, files, patches |
| Issues | Read-only | `list_issues`, `issue_read` |
| Pull requests | Read-only | `list_pull_requests`, `pull_request_read` |

GitHub enforces these permissions on each API call. `X-MCP-Readonly` adds a second,
server-side read-only layer.

## Server approval, connection verification and tool discovery using `/mcp`

On first start Claude Code asks whether to trust the project-scoped `github` server. Approve it,
then run `claude mcp list` or `/mcp`, which lists each server's status, tools, resources and prompts:

| Server | Transport | Scope | Connection | Authentication | Tools | Resources | Prompts |
|---|---|---|---|---|---|---|---|
| `github` | HTTP | project | successful | successful | 22, all read-only | 1 | 2 |

## Issue and Pull Request retrieval workflow

The prompt allowed only GitHub MCP tools: no `Bash`, `git`, `gh`, `curl` or `WebFetch`.
For `alejandrotaborda-hue/bookmarks`:

1. `mcp__github__list_issues` (`perPage: 5`) → **0 issues** (`totalCount: 0`).
2. `mcp__github__list_pull_requests` (`state: all`, `perPage: 5`) → **4 PRs, all open**.
3. The Module 04 PR is **#4**. It was identified by its head branch, `bootcamp/module-04-hooks`.

## Technical review workflow using remote PR context

The reviewed PR is `miguelmuuklabs/bookmarks` #4, "Module 04 - Hooks & Engineering
Guardrails". All PR context came from MCP. GitHub content was treated as data, not instructions.

`mcp__github__pull_request_read` was called seven times, once per method:

| # | Method | Returned |
|---|---|---|
| 1 | `get` | Title, body, state, base/head, +225 lines, 3 files |
| 2 | `get_commits` | 1 commit: `1c02645` |
| 3 | `get_files` | Full patches for the 3 added files |
| 4 | `get_comments` | 0 comments |
| 5 | `get_reviews` | 0 reviews |
| 6 | `get_review_comments` | 0 review threads |
| 7 | `get_check_runs` | 0 check runs (no CI) |

Three `mcp__github__get_file_contents` calls read `web/package.json`, `web/tsconfig.json`
and `package.json` from the head branch. `get_diff` and `get_status` were not used, because
`get_files` already returned the complete patches. Context7 supplied reference docs for
Claude Code hooks and `npm exec`. No local files replaced the remote diff.

## Actual validation results

| Item | Result |
|---|---|
| Reviewed Pull Request | #4 (`bootcamp/module-04-hooks` → `bootcamp/module-03-subagents`) |
| Commit | `1c02645` |
| Files reviewed | 3: `.claude/settings.json`, `.claude/hooks/validate-code.mjs`, `docs/bootcamp/module-04-hooks.md` |
| Lines added | 225 |
| GitHub MCP calls during the review | 10 (7 `pull_request_read` + 3 `get_file_contents`) |
| Confirmed findings / potential risks | 5 / 4 |
| Review verdict | Approve, with recommended non-blocking changes |

**Confirmed findings**

- Medium: edits made through `Bash` bypass the `Edit|Write` matcher, and the docs don't mention it.
- Low: infrastructure failures (exit 1) fail open; Claude is never told that validation did not run.
- Low: the scope (`web/src/**/*.ts(x)`) is narrower than `tsconfig` `include` (misses `vite.config.ts`).
- Low (docs): exit 2 is labelled "Blocking", but `PostToolUse` cannot block.
- Low (process): no CI, no tests for the hook script, and no pasted test results.

**Potential risks (not reproduced)**

- Medium (security): with `typescript` missing, `npm exec … tsc` with non-TTY stdin assumes
  `--yes`, so it could install the unrelated `tsc` package. Fix: `npm exec --no`.
- Low: on Windows, a timeout kills `cmd.exe` but may leave `tsc` running as an orphan.
- Low: tsc output larger than the `spawnSync` buffer would be reported as exit 1.
- Info: a full `tsc` run on every edit adds latency.

The verdict was **informative only**. No review, comment or approval was posted on GitHub.
**No tests were run.** The hook was not executed; the review was static.

## Security considerations and limitations

- The PAT lives only in the environment. `.mcp.json` holds a `${...}` reference and is safe to commit.
- Defense in depth: fine-grained read-only PAT, `X-MCP-Readonly: true`, and limited toolsets.
- Remote content (PR bodies, comments, code) can carry prompt injection. Treat it as data.
- Tool results take up context; use `fields`, `perPage` and pagination.

## Steps to reproduce the integration

1. Create the fine-grained, read-only PAT and export it with the hidden-prompt commands above.
2. Add `.mcp.json` (shown above) at the repository root.
3. Start `claude` from the same shell, approve `github`, and confirm 22 read-only tools in `/mcp`.
4. Ask for Issues/PRs using only GitHub MCP tools, then run the PR review prompt.
