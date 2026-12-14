#!/usr/bin/env node
// PostToolUse hook: type-checks the web workspace after Claude edits
// a .ts/.tsx file inside web/src. Reports errors only; never fixes them.
//
// Exit codes:
//   0 -> validation passed, or the file is out of scope
//   1 -> infrastructure error (non-blocking, shown to the user)
//   2 -> TypeScript errors (stderr is fed back to Claude)

import { spawnSync } from "node:child_process";
import path from "node:path";

const TAG = "[validate-code]";
// Must stay below the hook timeout configured in .claude/settings.json (120s).
const TSC_TIMEOUT_MS = 90_000;

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

async function main() {
  let event;
  try {
    event = JSON.parse(await readStdin());
  } catch {
    // Malformed input: do not block legitimate edits.
    process.exit(0);
  }

  const filePath = event?.tool_input?.file_path;
  if (typeof filePath !== "string" || filePath.length === 0) {
    process.exit(0);
  }

  const projectDir = path.resolve(
    process.env.CLAUDE_PROJECT_DIR || event.cwd || process.cwd()
  );

  // Normalize to a forward-slash path relative to the repo root so the
  // scope check behaves the same on Windows and macOS.
  const relative = path
    .relative(projectDir, path.resolve(projectDir, filePath))
    .split(path.sep)
    .join("/");

  const inScope =
    relative.startsWith("web/src/") && /\.(ts|tsx)$/.test(relative);
  if (!inScope) {
    process.exit(0);
  }

  const result = spawnSync(
    "npm",
    ["exec", "-w", "web", "--", "tsc", "--noEmit"],
    {
      cwd: projectDir,
      encoding: "utf8",
      timeout: TSC_TIMEOUT_MS,
      // npm is a .cmd shim on Windows and needs a shell to run.
      shell: process.platform === "win32",
    }
  );

  if (result.error) {
    const reason =
      result.error.code === "ETIMEDOUT"
        ? `tsc timed out after ${TSC_TIMEOUT_MS / 1000}s`
        : result.error.message;
    process.stderr.write(`${TAG} Infrastructure error: ${reason}\n`);
    process.exit(1);
  }

  if (result.status === 0) {
    process.stdout.write(
      `${TAG} TypeScript validation passed (${relative})\n`
    );
    process.exit(0);
  }

  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();

  // tsc reports type errors as "error TSxxxx". Anything else with a
  // non-zero status (missing npm/tsc, bad workspace) is infrastructure.
  if (!/error TS\d+/.test(output)) {
    process.stderr.write(
      `${TAG} Infrastructure error: tsc exited with status ${result.status}\n${output}\n`
    );
    process.exit(1);
  }

  process.stderr.write(
    `${TAG} TypeScript validation FAILED after editing ${relative}\n` +
      `${output}\n` +
      `${TAG} Report these errors; do not assume they are fixed automatically.\n`
  );
  process.exit(2);
}

main().catch((err) => {
  process.stderr.write(`${TAG} Infrastructure error: ${err?.message ?? err}\n`);
  process.exit(1);
});
