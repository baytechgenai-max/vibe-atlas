# Round 38 — compare two agents in a folder (2026-12-26, branch r38/atlas-compare-agents)

Task: add one user-facing feature: CLI `vibe-atlas compare-agents <A> <B> [folder] [--days N] [--json]`
and MCP tool `compare_agents` — over the period (default 30 days), compare two agents in one
folder's sessions: sessions, prompts, files edited, commands, active days, tool calls, average
session length and the top files for each; then the differences (A - B and which agent is
larger) and the files edited by both agents (the shared files).

## What landed

- `backend/src/activity-compare-agents.ts` (new):
  - `buildCompareAgents(root, rows, a, b, { days, now, home, top })` takes one folder's session
    rows (from `listSessions` once with `promptCounts: true, fileEdits: true`) and reuses
    `buildStats` per agent over the same window as `stats`/`overlaps`: sessions whose interval
    intersects `[now - days, now]` (default 30 days, `DEFAULT_COMPARE_AGENTS_DAYS`). No new
    queries and no git. `toolCalls` is the agent's tool calls summed in the window; the file set
    is the files its edit tools changed there (`fileEdits`), the same paths `files` ranks.
  - Per agent: `{ agent, label, sessions, prompts, filesEdited, commands, activeDays, toolCalls,
    averageSessionLengthMs, topFiles }`. `prompts` is null when that agent's reader does not
    count them; `averageSessionLengthMs` is null with no sessions; `topFiles` is up to `top`
    (default `DEFAULT_TOP_FILES`, 5) files the agent edited, `{ path, sessions, edits }`, ranked
    by sessions, then edits, then path, scrubbed. An agent with no sessions in the period is
    zeros (`prompts: null`, `averageSessionLengthMs: null`, `topFiles: []`), not an error.
  - `delta`: A - B for `sessions`, `prompts` (null when either side is null), `filesEdited`,
    `commands`, `activeDays`, `toolCalls`, `averageSessionLengthMs` (null when either side is
    null), plus `larger` (`"a" | "b" | null` for each metric; null on ties or when null).
  - `sharedFiles`: files edited by both agents, normalized (forward slashes, no leading `./`)
    and scrubbed, as `{ path, sessionsA, sessionsB }`, most sessions across the two first
    (ties: path). A path listed twice in one session counts once for sessions; edits are summed.
  - Result: `{ a, b, delta, sharedFiles, windowDays, from, to }` (times Unix ms).
  - `resolveAgentName(input, side)` accepts an agent id (`claude-code`, `codex`, ...) or its
    name from `AGENT_LABELS` (`Claude Code`, `Codex`, ...), case-insensitively; an unknown one
    throws `Unknown agent "<x>" for A|B. Choose an agent id (or a name like "Claude Code"):
    claude-code, codex, ... .` (every agent in `AGENT_LIST`, `AGENT_LABELS` order); `auto` gets
    its own message (`"auto" means every agent, not one (agent A).`) with the same list.
    `validAgentNames()` returns the list.
  - `compareAgentsText(result, folder?)` — the default stdout output: `Comparing Claude Code (A)
    and Codex (B) in <folder> over the last N days.`, the `A`/`B` agent lines, an aligned table
    (metric, A, B, delta, larger: sessions, prompts, files edited, commands, active days, tool
    calls, avg session), `Top files (ranked by sessions, then edits)` with a sessions / edits /
    path table per agent (`none` when empty), `Shared files (edited by both): N` with a
    sessions A / sessions B / path table or `none`, and two notes. Signed deltas (`+2`, `-1`,
    `0`); durations as `took` prints them (`8 min`, `+2 min`); `-` where not counted.
  - Privacy: counts, agent names and file paths only; never prompts, titles, command lines or
    file contents; paths pass `scrub` (home as `~`, secrets masked).
- CLI: `compare-agents <A> <B> [folder]` in `cli.ts` (`command` union, `compareAgents` pair,
  positional dispatch, `--days` default 30, `--json`, live off, `HELP` entry; the folder is the
  optional third positional, default the current folder). The `--days` message is now `--days
  applies only to timeline, stats, digest, files, report, overlaps, compare-folders and
  compare-agents.`; `--folder` and `--agent` still refuse. `index.ts` returns before the store
  (no scan, no git, no map): resolves the agents (`resolveAgentName`, unknown -> stderr and
  exit 1), the folder (`~` expanded, relative to cwd), a missing folder throws `Folder not
  found: <shown>.` (exit 1), a non-directory `Not a folder: <shown>.`, reads the folder's
  sessions once (`findSessions` + `listSessions`), and prints the text or the whole JSON object.
- MCP: `compare_agents` registered in `server.ts` (`path`, `a`, `b` 1..64 chars non-blank, `days`
  1-36500 default 30; read-only; agents resolved with `resolveAgentName`, so an unknown agent is
  `isError` listing the valid ones; folder resolved with `store.resolveDir`, so a missing or
  outside-root folder is `isError`; text output).
- Tests: `backend/tests/activity-compare-agents.test.ts` 16 pass: totals, deltas and `larger`,
  top files and shared files; top-file cap and ordering; `--days` window (partial and empty);
  no sessions zeros for both; null prompts for Cursor; duplicate paths and separator
  normalization, edit counts summed; home `~` and secret masking; `resolveAgentName` (ids,
  names, case, unknown list, `auto`); text table, top files, shared files and empty output; CLI
  flags and errors; CLI on a synthetic folder with Claude Code and Codex (text, JSON shape,
  names, `--days 7` partial window, `--days 2` empty, folder default cwd, relative folder, empty
  folder zeros, unknown agent for A/B and `auto` exit 1 with the list, missing folder exit 1,
  non-directory); in-process MCP `compare_agents` (list, text, names, `--days 7`, empty folder,
  unknown agent `isError` with the list, missing folder `isError`, schema validation).
- Existing tests updated: tool lists and counts (`e2e.test.ts` 3 places, `token-budget.test.ts`,
  `infra/scripts/pack-check.mjs` fourteen tools / plugin twelve); the `--days` message assertions
  in 11 test files (`activity-compare-agents`, `activity-compare-folders`, `activity-digest`,
  `activity-timeline`, `activity-overlaps`, `activity-stats`, `activity-files`, `activity-report`,
  `activity-file-history`, `agent-list`, `session-compare`, `export-doc`).
- Docs: README (new "Compare two agents (`compare-agents`)" section with example output and JSON
  shape, intro sentence, shell block line, MCP paragraph, dsh tool list, `compare_agents` row in
  the MCP tools table, verification tool count 14), `docs/architecture.md`,
  `code/dsh-plugin/README.md` (twelve tools; `compare_agents` row), `STATUS.md` top line, this
  log. No `CHANGELOG.md` exists in this repository (none in history), so none was added (as in
  rounds 30-37).

## Gates (all from the cache copy `~/.cache/vibe-r13/r38-atlas-compare-agents`)

- Build: ok (`bun run build` in `backend`: 343 modules, `dist/index.js` 3.76 MB, `dist/ui/atlas.html`
  copied from the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: clean (`tsc --noEmit` in backend).
- Tests: the machine was heavily loaded during the run (load 120-250, other agents' jobs): the
  single-invocation suite through `heavy.sh` (`bun test --timeout 60000`) gave 2127 pass / 2 skip
  / 1 fail across 112 files in 375.36 s, the one fail `live-watch.test.ts`'s git call timing out
  after `heavy.sh` had paused the whole job at load 129 (> 120); it passes 18/18 on rerun. Run one
  test file at a time at nice 19 (no pause), the whole backend is 2128 pass / 2 skip / 0 fail
  across 112 files; new `activity-compare-agents.test.ts` 16 pass / 0 fail; focused run of the
  compare-agents, compare-folders, overlaps, file-history, files, stats, timeline, digest, report,
  agent-list, session-compare, export-doc, cli and doctor suites (14 files in one process): 198
  pass / 0 fail. `e2e.test.ts` 45, `token-budget.test.ts` 8, `packaging.test.ts` 11 all pass.
- Smoke: built CLI (`node dist/index.js compare-agents claude-code codex <folder>`) on a synthetic
  Claude Code + Codex folder printed the table (sessions, prompts, files edited, commands, active
  days, tool calls, avg session, top files, shared files), `--days 7 --json` printed the object
  with the seven keys, an unknown agent printed `vibe-atlas: Unknown agent "nope" for B. Choose
  an agent id ...` (exit 1), and a missing folder printed `vibe-atlas: Folder not found: ...`
  (exit 1).
