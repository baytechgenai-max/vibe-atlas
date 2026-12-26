# Round 38 — which folders your agents worked in, ranked (2026-12-26, branch r38/atlas-projects)

Task: add one user-facing feature: CLI `vibe-atlas projects [--days N] [--agent A] [--limit N]
[--json]` (no folder argument: all folders on this machine) and MCP tool `projects` — over the
period (default 30 days), list every folder with sessions on this machine, with its sessions,
prompts, files edited, commands, last activity (relative) and agents seen; ranked by sessions
then last activity; default `--limit` 20 (1-100).

## What landed

- `backend/src/activity-projects.ts` (new):
  - `buildProjects(folders, { days, now, limit, agent, home })` takes per-folder `{ root, rows }`
    (rows from `listSessions` with `promptCounts: true, fileEdits: true`) and sums each folder
    with `buildStats` over the same window as `stats`/`overlaps` (sessions whose interval
    intersects `[now - days, now]`, default 30 days, `DEFAULT_PROJECTS_DAYS`). Per folder:
    `{ folder (scrubbed, home as ~), sessions, prompts (null when no reader in the folder
    counts them), filesEdited (distinct files the edit tools changed in the folder, normalized
    like `files`), commands, agents: [{ agent, sessions }] (busiest first, as in `stats`),
    lastActivity (Unix ms of the latest session end) }`. A folder with no sessions in the period
    is left out. Ranked by sessions, then last activity, then folder name.
  - Result: `{ windowDays, from, to, total, projects }`; `total` is the folders with sessions in
    the period before `limit` (default 20, `DEFAULT_PROJECTS_LIMIT`; 1-100,
    `MIN_PROJECTS_LIMIT`/`MAX_PROJECTS_LIMIT`).
  - `projectsForMachine({ days, agent, limit, now, home, env })` walks the machine once: per
    agent (`AGENT_LIST`, or the one `--agent`), `findAllSessions` (the same machine-wide walk
    `agents` uses); sessions are grouped by the folder they ran in (`session.cwd`; Claude Code's
    SessionFiles carry no `cwd`, so its folders come from `findAllSessionFolders` — the project
    folder name → folder map read from the newest transcript of each project folder); sessions
    with no folder (Cursor,) are skipped, and Aider finds none without a folder. Each folder
    whose newest session is inside the window is read once with `listSessions(roots, { agent,
    limit: Infinity, sessions: inWindow, promptCounts: true, fileEdits: true })`, then
    `buildProjects` ranks and limits. No scan, no git, no map.
  - `projectsText(report)` — the default stdout output: `Projects with agent sessions in the
    last N days: F folders, S sessions.` (with `(top L)` when limited), an aligned table
    (folder, sessions, prompts, files edited, commands, last activity, agents; relative last
    activity via `ago`; prompts `-` where not counted; agents `Claude Code 2, Codex 1`), a
    `K more folders not shown (--limit <n>).` note when cut, and three notes. Empty: `No sessions
    in the last N days.` (exit 0).
  - Privacy: counts, agent names and folder paths only; never prompts, titles, command lines or
    file contents; folder names pass `scrub` (home as `~`, secrets masked).
- `backend/src/sessions.ts`: exported `findAllSessionFolders(agent, env)` (the machine-wide
  `newestSessionFolders` walk with no cap that `findAllSessions` already used); `findAllSessions`
  now calls it (same behavior).
- CLI: `projects` in `cli.ts` (`command` union, no folder argument — a positional is `unexpected
  argument <x>.`, `--days` default 30, `--agent`, `--limit` 1-100 (`--limit for projects needs a
  whole number from 1 to 100.`), `--json`, live off, `HELP` entry). The `--agent`, `--days` and
  `--limit` "applies only to" messages now name `projects`, and their existing test assertions
  were updated. `--folder`, `--open`, `--prompts`/`--all`, `--min-agents`, `--html`/`--md` still
  refuse. `index.ts` returns before the store: `projectsForMachine`, then text or the JSON object.
- MCP: `projects` registered in `server.ts` (`days` 1..36500 default 30, `agent` enum optional,
  `limit` 1..100 default 20; read-only; text output). `createServer`'s tool list comment updated.
- Tests: `backend/tests/activity-projects.test.ts` 11 pass: flags/help; engine totals, agents,
  last activity and ranking (sessions then last activity then folder); `--days` window,
  `--agent`, `--limit` with `total` before the limit; empty folders left out, null prompts for
  Cursor, home `~` and secret masking; exact text table and limited note; CLI on synthetic
  Claude Code + Codex sessions in four folders (text, JSON shape and values, `--days 7` partial
  window, `--days 2` empty message with exit 0, `--agent codex` / `--agent claude-code`,
  `--limit 2`, bad `--limit`, positional, `--folder` exit 2); in-process MCP `projects` (list,
  default, `days`, `agent`, `limit`, empty, schema validation). Every fixture lives in a
  temporary HOME; no real agent folder is read.
- Existing tests updated: tool lists and counts (`e2e.test.ts` 2 places, `token-budget.test.ts`,
  `infra/scripts/pack-check.mjs` fourteen tools / twelve model-facing for the plugin); the
  `--days`, `--agent` and `--limit` message assertions in 15 test files.
- Docs: README (new "Which folders your agents worked in (`projects`)" section with example
  output and JSON shape, intro sentence, shell block line, MCP paragraph, dsh tool list,
  `projects` row in the MCP tools table, verification tool count 14), `docs/architecture.md`,
  `code/dsh-plugin/README.md` (twelve tools, `projects` row), `STATUS.md` top line, this log.
  No `CHANGELOG.md` exists in this repository (none in history), so none was added (as in rounds
  30-37).

## Gates (all from the cache copy `~/.cache/vibe-r13/r38-atlas-projects`)

- Build: ok (`bun run build` in `backend`: 343 modules, `dist/index.js` 3.75 MB, UI copied from
  the main checkout's `frontend/dist/index.html` (333.5 KB); frontend unchanged).
- Typecheck: clean (`tsc --noEmit` in backend).
- Tests: backend 2123 pass / 2 skip / 0 fail (2125 across 112 files, `bun test --timeout 60000`,
  134.96 s via `heavy.sh`); new `activity-projects.test.ts` 11 pass / 0 fail; focused run of the
  file-history, compare-folders, files, digest, timeline, stats, overlaps, report, agent-list,
  export-doc, session-compare, doctor, cli and token-budget suites: 190 pass / 0 fail (190
  across 14 files). Two earlier full runs under load 120-200 each had one timing-only
  failure in an unrelated suite (setup-write's built-CLI 20 s spawn; live-e2e's git killed by
  the heavy-queue pause); both pass alone: 242 pass / 0 fail across `live-e2e.test.ts` and
  `setup-write.test.ts`.
- Smoke: built CLI `node dist/index.js projects` on a synthetic three-folder fixture printed
  the table (sessions, prompts, files edited, commands, last activity, agents), `--json`
  printed the object, `projects --days 1` printed `No sessions in the last 1 day.` and exited
  0, and `projects --limit 101` printed `vibe-atlas: --limit for projects needs a whole number
  from 1 to 100.` and exited 2.
