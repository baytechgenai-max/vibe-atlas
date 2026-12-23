# Round 36 — files two or more agents worked on in the same period (2026-12-24, branch r36/atlas-overlaps)

Task: add one user-facing feature: CLI `vibe-atlas overlaps [folder] [--days N] [--min-agents N]
[--json]` and MCP tool `agent_overlaps` — over the period (default 30 days), every file touched
by at least `--min-agents` (default 2, 2-10) different agents, ranked by number of agents then
total sessions that touched it, with each agent's session count and first/last touch times, the
file's first/last touch, and an `overlapping` flag when two agents' sessions that touched the
file overlap in time or touched within the same hour.

## What landed

- `backend/src/activity-overlaps.ts` (new):
  - `buildOverlaps(root, rows, { days, minAgents, now, home })` reuses the existing session scan
    rows (`listSessions` once with `paths: true`: files edited in the folder plus files its shell
    commands changed, from git) and the same window as `digest`/`report`: sessions whose interval
    intersects `[now - days, now]` (default 30 days). Files touched by fewer than `minAgents`
    different agents are dropped; `minAgents` is validated to a whole number 2-10 (otherwise
    throws `--min-agents needs a whole number from 2 to 10.`). Ranking: agent count desc, total
    sessions that touched the file desc, path asc.
  - Per file: `{ path, agents: [{ agent, sessions, firstTouch, lastTouch }], agentCount, touches,
    firstTouch, lastTouch, overlapping }`. A session counts once per file even if a row lists the
    path twice; an agent's `firstTouch` is the start of its earliest session that touched the
    file, `lastTouch` the end of its latest; the file's are the earliest start and latest end
    across agents. `overlapping` is true when two different agents' sessions that touched the
    file intersect in time, or sit within `SAME_HOUR_MS` (3,600,000 ms — one hour) of each other
    (`a.start <= b.end + HOUR && b.start <= a.end + HOUR`).
  - Result: `{ root, windowDays, minAgents, from, to, total, files, fileCount,
    overlappingCount, ms }`. Paths pass `scrub`: home folder written `~`, secrets masked.
  - `overlapsText(result, folderName?)` — the default stdout output: header
    (`Files touched by <min>+ agents in <folder> in the last N days.`), summary
    (`N files touched by 2+ agents, M overlapping.`), an aligned table (#, agents, touches,
    overlap yes/no, first, last, path; local `YYYY-MM-DD HH:MM`), an `Agents per file:` block with
    each agent's sessions and first–last range (`[overlap]` on overlapping files), and the notes.
    Empty result prints exactly `no file was touched by <min>+ agents in the last N days` (with
    the threshold and window in place).
  - Privacy: file paths, agent names, counts and times only; never prompts, titles, command
    lines or file contents.
- CLI: `overlaps` in `cli.ts` (`command` union, positional folder dispatch, `--days` default 30,
  `--min-agents` 2-10, `--json`, live off, `HELP` entry). `--days applies only to timeline, stats,
  digest, files, report and overlaps.`; `--min-agents applies only to overlaps.`; `--agent`,
  `--html`/`--md`, `--open`, `--limit` still refuse. `index.ts`: reads the folder's sessions once
  (`paths: true`, git when it is a repo) and prints `overlapsText` or the whole JSON object.
- MCP: `agent_overlaps` registered in `server.ts` (`path`, `days` 1-36500 default 30,
  `min_agents` 2-10 default 2; read-only; text output). Tool-list assertions in
  `backend/tests/e2e.test.ts` (3 places, count 10 -> 11) and `backend/tests/token-budget.test.ts`
  (2 lists) updated; the existing exact `--days` message assertions in 8 test files updated for
  the merged list.
- Tests: `backend/tests/activity-overlaps.test.ts` 10 pass: ranking and overlap flag (a file
  touched by two agents on different days is not overlapping; overlapping sessions are),
  same-hour non-intersecting sessions flagged, multi-hour gap not flagged, `--min-agents` filter
  and validation (1, 11, 2.5), `--days` window, duplicate path in one row counts once, home `~`,
  text table/summary/empty message, CLI flag parsing and errors, CLI on a synthetic folder with
  Claude Code and Codex (text + JSON shape + `--min-agents 3` + `--days 3` + empty folder), MCP
  `agent_overlaps` call and schema validation.
- Docs: README (new "Files two or more agents worked on (`overlaps`)" section with example
  output and JSON shape, shell block line, MCP paragraph, `agent_overlaps` row in the tools
  table, dsh tool list), `STATUS.md` top line, this log. No `CHANGELOG.md` exists in this
  repository (none in history), so none was added (as in rounds 30-35).

## Gates (all from the cache copy `~/.cache/vibe-r13/r36-atlas-overlaps`)

- Build: ok (`bun run build` in `backend`: 340 modules, `dist/index.js` 3.72 MB, UI copied from
  the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: clean (`tsc --noEmit` in backend and frontend).
- Tests: backend 2086 pass / 2 skip / 0 fail (2088 across 109 files, `bun test --timeout 60000`,
  49.14 s via `heavy.sh`; round 35 was 2076 pass / 2 skip / 2078 across 108 files, so the 10 new
  tests are the whole delta); new `activity-overlaps.test.ts` 10 pass / 0 fail; focused run of
  the overlaps, report, digest, files, timeline, stats, agent-list, export-doc, compare, cli,
  doctor and token-budget suites: 154 pass / 0 fail.
- Smoke: built CLI `node dist/index.js overlaps . --days 3` on the cache copy printed the empty
  message, `--json` printed the object, `--min-agents 1` exited with the usage message.
