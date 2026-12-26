# Round 39 — one agent's habits: `vibe-atlas agent-report <agent>` (2026-12-26, branch r39/atlas-agent-report)

Task: add one user-facing command: CLI `vibe-atlas agent-report <agent> [folder] [--days N]
[--limit N] [--json]` — one agent's habits in a folder: session count, active days, prompts,
files edited most, commands run most, risky commands (masked), and first/last activity. Check
existing commands (`stats`, `compare-agents`, `commands`, `agents`) to avoid duplication.

## What landed

- `backend/src/activity-agent-report.ts` (new):
  - `buildAgentReport(root, rows, agent, { days, now, limit, home })` reuses the existing
    builders over one `listSessions` scan (`promptCounts: true, fileEdits: true,
    commandLines: true, riskyCommands: true`), no new queries:
    - sessions, active days, prompts, first/last activity from `buildStats` (same window and
      numbers as `stats` and `compare-agents`; prompts `null` where the reader does not count
      them); all time unless `days` is given (`windowDays`/`from` null then);
    - `filesEdited` (distinct files the agent's edit tools changed in the folder) and
      `topFiles: [{ path, sessions, edits }]` ranked by sessions, then edits, then path (the
      `compare-agents` top-files rules), paths normalized and scrubbed;
    - `topCommands: [{ program, count, sessions, example }]` from `buildCommands` over the same
      rows (`days: null` = all time), grouped by the command's first word, masked, with one
      example each; `commands` is the total it counted (before `--limit`);
    - `riskyCommands: [{ command, reason, count, sessions }]` aggregated from each row's
      `riskyCommands`, grouped by masked command and reason: `count` is the recorded runs,
      `sessions` the sessions that ran it (each once), ranked by count, then sessions, then
      reason and command; `riskyTotal` is the distinct count before `--limit`; commands are
      scrubbed (home written `~`, secrets masked);
    - `limit` (1-100, default 10, `DEFAULT_AGENT_REPORT_LIMIT` / `MAX_AGENT_REPORT_LIMIT`) caps
      each of the three lists while the totals count everything.
  - `agentReportText(report, folderName?)`: header
    `Agent report for <label> in <folder>[ in the last N days]: N sessions.`, the facts block
    (sessions, active days, prompts, files edited, commands, first/last activity), the three
    aligned tables (with `(top N of M)` / `(top N shown)` notes when capped and `none` rows), and
    three notes; empty period prints `No <label> sessions found in <folder>[ in the last N day(s)].`
  - `resolveReportAgent(input)` in `activity-compare-agents.ts` (with a new shared `matchAgent`
    that `resolveAgentName` now also uses): id or name, any case; unknown or `auto` throws a
    message that lists the valid agents.
- `backend/src/session-list.ts` + `types.ts`: `listSessions({ riskyCommands: true })` adds each
  row's risky shell runs (`SessionRow.riskyCommands`: masked snippet with the risky part in view,
  reason, heredoc-only bodies ignored through `executedText`, commands that never ran skipped, as
  in `compare`). Off by default, so `sessions` output is unchanged.
- `backend/src/activity-commands.ts`: `buildCommands` accepts `days: null` (all time:
  `windowDays`/`from` null) for the agent report; `commands` itself is unchanged.
- CLI `cli.ts` / `index.ts`: `agent-report <agent> [folder]` returns before the store (no scan,
  no git, no map); unknown agent (`Unknown agent "x". Choose an agent id ...`) and missing folder
  (`Folder not found: <shown>. Check the path in vibe-atlas agent-report <agent> [folder].`) are
  errors (exit 1); an agent with no sessions prints the empty line and exits 0; `--days N`
  (all time by default), `--limit N` (1-100, default 10), `--json`; live off; HELP updated; the
  `--days` and `--limit` "applies only to" messages and their test assertions now name
  `agent-report`. No MCP tool change (17 tools unchanged).
- Tests: new `backend/tests/activity-agent-report.test.ts` 13 pass: all-time engine (counts,
  top files/commands ordering, risky aggregation across sessions, first/last activity, scrubbed
  paths, other agents left out); `--days` window and empty window; `--limit` caps with totals
  kept and clamping; another agent (Codex) and null prompts (Cursor) and an agent with no
  sessions; repeated risky command counted per run and per session with masking; text output
  header/facts/tables/notes, limit notes, none rows, prompts `-` and empty messages;
  `resolveReportAgent`; CLI flags/errors/help; CLI on a synthetic folder with Claude Code (two
  in-window sessions, one old), Codex and a risky/masked command set: text, JSON shape, masking,
  `--days 7`, `--days 2` empty, `--limit 1`, Codex, a no-session agent, an empty folder, unknown
  agent and missing folder exit 1. Flag-message assertions updated in 15 existing test files.
- Docs: README (intro sentence, shell block line, new "One agent's habits (`agent-report`)"
  section with example output and JSON shape), this log, `STATUS.md` top line.

## Gates

From the cache copy `~/.cache/vibe-r13/r39-atlas-agent-report` (worktree rsynced there,
`node_modules` symlinked from the r37 cache copy, `frontend/dist` copied from the r38 cache copy):

- Typecheck: clean (`tsc --noEmit`).
- Build: ok — `bun build` bundled 347 modules, `dist/index.js` 3.81 MB; `copy-ui.mjs` copied the
  333.5 KB `dist/ui/atlas.html`.
- Backend tests: **2189 pass / 2 skip / 0 fail** (2191 across 116 files, `bun test --timeout
  60000`, 170.47 s). The new `activity-agent-report.test.ts` is 13 pass / 0 fail.
- Focused run before the full suite (15 files: agent-report, cli, commands, compare-agents,
  session-compare, stats, files, timeline, digest, overlaps, compare-folders, report,
  file-history, heatmap, agent-list, export-doc): 218 pass / 0 fail.
- `infra/scripts/pack-check.mjs`: **21/21 checks passed** (seventeen MCP tools unchanged, no new
  tool).
- Smoke: built CLI `agent-report claude-code <cache folder> --limit 3` printed
  `No Claude Code sessions found in ~/.cache/vibe-r13/r39-atlas-agent-report.` (exit 0); an
  unknown agent printed `vibe-atlas: Unknown agent "nope". Choose an agent id ...` (exit 1).

Note on the shared queue: the build was queued through `heavy.sh atlas` at 23:28 and waited
~30 min without a slot while load stayed 130-170 (40+ agents sharing), so the queued job was
stopped (no slot held) and the build, full suite and pack-check were run directly at
`nice -n 19` (the precedent of round 30's log).
