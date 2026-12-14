# Module 04 — Hooks: Automatic TypeScript Validation

## Objective
Run a TypeScript check automatically whenever Claude Code edits frontend code, then show that the
hook catches a type error, reports it back to Claude, and passes again once the code is restored.

## Claude Code execution lifecycle
Claude picks a tool (for example `Edit`). Claude Code runs it and then fires `PostToolUse` hooks
whose matcher matches the tool name. Each hook gets the event as JSON on stdin. Its exit code
and output decide what Claude and the user see.

## PostToolUse event and Edit/Write matcher
`PostToolUse` fires **after** the tool has finished. The matcher `Edit|Write` limits the hook to
file-modifying tools. Because the edit is already on disk, **PostToolUse detects and reports
errors, but it does not prevent or revert the edit**. Claude (or the developer) must fix it.

## Hooks configuration in settings.json
`.claude/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          { "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/validate-code.mjs\"",
            "timeout": 120 }
        ]
      }
    ]
  }
}
```

## Validation script responsibilities
`.claude/hooks/validate-code.mjs`:
- reads the event from stdin and gets `tool_input.file_path`;
- decides whether the file is in scope;
- runs `npm exec -w web -- tsc --noEmit` from the project root;
- separates real type errors (`error TSxxxx`) from infrastructure failures;
- reports errors and never fixes them.

## JSON input through stdin
The script reads stdin until it ends and parses it as JSON. Only `tool_input.file_path` is
required, and `cwd` is used as a fallback for the project directory. If the JSON is malformed or
the path is missing, the script exits 0 so it never blocks a legitimate edit.

## File scope and execution constraints
- Only `.ts` / `.tsx` files under `web/src/` trigger validation. Everything else exits 0 at once.
- `tsc` checks the **whole** `web` project, not just the edited file.
- `tsc` has an internal 90 s timeout, kept below the 120 s hook timeout.

## Exit codes 0, 1 and 2
| Code | Meaning | Effect |
|---|---|---|
| 0 | Passed, or file out of scope | Non-blocking. stdout appears only in the transcript view |
| 1 | Infrastructure error (timeout, npm/tsc missing, unexpected status) | Non-blocking. Shown to the user |
| 2 | TypeScript errors found | stderr is fed back to Claude as a blocking error |

## Windows and macOS compatibility design
- Paths are resolved with `path.resolve` / `path.relative` and then normalized to `/` before the
  scope check.
- `spawnSync` sets `shell: true` only on `win32`, because `npm` is a `.cmd` shim there.
- The hook runs through `node` and the configuration uses `$CLAUDE_PROJECT_DIR`. No shell-specific
  syntax is involved.

## Execution flow

```mermaid
flowchart TD
    A[Claude calls Edit/Write] --> B[File written to disk]
    B --> C{PostToolUse matcher<br/>Edit or Write?}
    C -- no --> Z[No hook]
    C -- yes --> D[validate-code.mjs reads JSON from stdin]
    D --> E{.ts/.tsx under web/src/?}
    E -- no --> F[exit 0 — skipped]
    E -- yes --> G[npm exec -w web -- tsc --noEmit]
    G --> H{Result}
    H -- passed --> I[exit 0 — stdout only in transcript]
    H -- error TSxxxx --> J[exit 2 — stderr sent to Claude]
    H -- timeout / other failure --> K[exit 1 — non-blocking notice to user]
    J --> L[Claude reports errors; edit stays on disk]
```

## Exercise results

**Initial TypeScript validation.** Running the hook by hand on `web/src/App.tsx` gave exit code 0:
`[validate-code] TypeScript validation passed (web/src/App.tsx)`.

**Controlled TypeScript error introduced.** Using only `Edit`, line 20 of `web/src/search.ts` was
changed from `const url = foldAscii(bookmark.url);` to `const url: number = foldAscii(bookmark.url);`.

**Actual automatic hook execution.** No validation command was run by hand. The hook fired on
its own and returned a blocking error (exit 2):

```
[validate-code] TypeScript validation FAILED after editing web/src/search.ts
src/search.ts(20,9): error TS2322: Type 'string' is not assignable to type 'number'.
src/search.ts(25,42): error TS2339: Property 'includes' does not exist on type 'number'.
[validate-code] Report these errors; do not assume they are fixed automatically.
```

**Detected errors.**
- **TS2322** (line 20): `foldAscii` returns `string`, which cannot be assigned to `number`.
- **TS2339** (line 25): a knock-on error. `url` is now typed `number`, and `number` has no `.includes`.

The edit stayed on disk after the error was reported, which confirms that PostToolUse does not revert.

**Application code restoration.** Line 20 was restored with `Edit`. No hook error was reported.
The successful automatic validation did **not** show an explicit message, because exit-0 stdout
is not shown to Claude. The final result was confirmed by a separate run of TypeScript, which
returned exit code 0. `git status` shows no remaining application code changes. Only the untracked
`.claude/hooks/` and `.claude/settings.json` remain.

No unit, integration or E2E tests were run as part of this exercise.

## Lessons learned and limitations
- PostToolUse is a feedback loop, not a gate. Use `PreToolUse` to block before a change happens.
- Exit code 2 is what puts the errors in front of Claude. Exit 0 output is effectively invisible
  to Claude, so a pass looks the same as "no output".
- One wrong annotation can produce several errors. Read them together.
- Because `tsc` checks the whole project, an error that already exists in another file is reported
  as "FAILED after editing" whatever file was just edited.
- tsc prints paths relative to `web/` (`src/...`), while the hook header uses `web/src/...`.
- `vite.config.ts`, `.mts`/`.cts` files and the `server` workspace are outside the hook's scope.
- On case-insensitive file systems (macOS), a path with different casing can resolve outside the
  project and be skipped without any notice.
