# Bookmarks App

## Stack
TypeScript everywhere. Express 4 + better-sqlite3 + Zod in /server, React 18 + Vite 5 in /web.
Monorepo with npm workspaces (server, web). ESM throughout.
Vitest for unit/integration, Playwright for E2E (/tests/e2e).

## Layout
/specs       feature specs (PM-owned): tags, favorites, search
/contracts   openapi.yaml (v0.5.0) + types.ts (architect-owned)
/tasks       task briefs (001-018), TEMPLATE.md, blocked.md
/server      Express backend (src/: app, bookmarks, db, index)
/web         React frontend (src/: App, Bookmarks, search, main)
/tests       cross-cutting tests (e2e/ with helpers)

## Commands
npm run dev              # server + web in parallel
npm run test:server      # vitest server workspace
npm run test:web         # vitest web workspace
npm test                 # both sequentially
npm run test:e2e         # playwright (chromium)

## Contracts
API: GET /health, GET|POST /bookmarks, PATCH|DELETE /bookmarks/{id}
Filters (tag, favorite, search) combine with AND.
Shared constants in contracts/types.ts: TITLE_MAX_LENGTH=200,
TAGS_MAX_COUNT=10, TAG_MAX_LENGTH=30, SEARCH_MAX_LENGTH=200.

## Rules
- Run the relevant tests before saying a task is done. Paste the result.
- Never change files in /contracts unless you are the architect.
- If a spec or contract is unclear, write the question to tasks/blocked.md and stop.
- Small commits with clear messages; never commit failing tests.

## Conventions
- Tests colocated with source (*.test.ts / *.test.tsx)
- E2E specs in /tests/e2e/ with shared helpers (helpers.ts, search-helpers.ts)
- Zod for server-side validation
- No auth; single shared bookmark list
