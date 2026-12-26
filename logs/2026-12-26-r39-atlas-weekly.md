# Round 39 — this week at a glance: `vibe-atlas weekly` (2026-12-26, branch r39/atlas-weekly)

Task: add one user-facing CLI command: `vibe-atlas weekly [dir] [--days N] [--agent A] [--json]
[--html <file> | --md <file>]` — this week's (or `--days N`) activity summary: per-day session
counts, agents seen, files touched, top commands and highlights; supports `--json` and
`--html`/`--md` through the digest HTML helpers; masks like the other commands. Distinct from
`stats` (per-agent totals), `digest` (every session listed per day with titles and top files),
`heatmap` (weekday x hour grid) and `report` (stats + timeline + top files + sessions): `weekly`
lists no session and prints a one-screen summary instead.

## What landed

- `backend/src/activity-weekly.ts` (new):
  - `buildWeekly(root, rows, { agent, days, now, home, topFiles, topCommands })` reuses the
    session rows `listSessions` already builds (`promptCounts: true`, `paths: true`,
    `commandLines: true`) and the same window as `digest`/`stats`: sessions whose interval
    intersects `[now - days, now]`, default 7 days (`DEFAULT_WEEKLY_DAYS`), grouped under the
    local day they started; `--agent` keeps one agent's sessions.
  - `days` (oldest first): `{ date, weekday, sessions, agents, prompts, filesChanged,
    filesTouched, commands, activeMs }` (`weekday` 0 = Monday; `agents` sorted; `prompts`
    null when none of the day's readers counts them; `filesTouched` distinct; `activeMs`
    the sum of session durations).
  - `agents` (busiest first: sessions, files changed, commands, agent id): `{ agent, sessions,
    days, prompts, filesChanged, filesTouched, commands }`.
  - `totals`: `{ sessions, prompts, filesChanged, filesTouched, commands, activeDays,
    totalSessionMs, averageSessionLengthMs, firstActivity, lastActivity }`; `filesTouched` and
    `activeDays` are distinct across the period.
  - `commandsTotal` and `topCommands` (default 5, `DEFAULT_WEEKLY_TOP_COMMANDS`): the
    `buildCommands` ranking (count, then program name; one masked example per program, cut to
    `EXAMPLE_MAX` = 90 characters), sliced after the full ranking so `commandsTotal` counts every
    recorded command; `topFiles` (default 5, `DEFAULT_WEEKLY_TOP_FILES`): files touched by the
    most sessions (ties: path), with the agents that touched each.
  - `highlights`: `{ busiestDay, busiestWeekday, busiestHour, busiestAgent, topCommand, topFile,
    longestSession }`; ties go to the earliest day, weekday (Monday first) and hour (local start
    time), the longest session to the earliest start then smaller id; all null when the period
    is empty.
  - Masking at build time (text, JSON, Markdown and HTML all carry the masked values): file
    paths, command program names/examples and the longest session's title pass `scrub` (secrets
    masked, the home folder written `~`); files are de-duplicated per session. No prompts, file
    contents or other command lines are kept.
  - `weeklyText(weekly, folderName)`: header, `By day` table (date, day, sessions, agents,
    prompts, files touched, commands, active, `Total` row), `Agents seen` table, `Files touched`
    table, `Top commands` table, `Highlights` lines and three notes; empty:
    `No agent sessions found for <folder>[ for <Agent>] in the last N days.`
  - `weeklyHtml(weekly, folderName, { version, home })` and
    `weeklyMarkdown(weekly, folderName, { version, home })`: the same sections as one
    self-contained print-friendly page through `htmlDocument` / `DIGEST_STYLE` from
    `activity-digest.ts` (inline CSS by SHA-256 hash in a CSP, no scripts, links, images or URLs,
    every value escaped, `@media print`) and as Markdown; folder name scrubbed; footer
    `Made with vibe-atlas weekly <version> on <date>`.
- CLI (`backend/src/cli.ts`, `backend/src/index.ts`): `weekly` command (positional folder,
  `--days` default 7, `--agent`, `--json`, `--html <file>`, `--md <file>`), live off; `--json`
  with `--html`/`--md` refused (`--json, --html and --md each write the weekly summary; use
  one.`); `--html`/`--md` file-name examples name `weekly.html`/`weekly.md`; `--days`,
  `--agent` and `--html`/`--md` "applies only to" messages now name weekly; `HELP` and the
  `index.ts` header updated. `index.ts` reads the folder's sessions once (`findSessions` +
  `listSessions`, `promptCounts`, `paths`, `commandLines`, git when a repository), writes the
  `--html`/`--md` file with a `Wrote <file> (... KB)` note, else prints text or `--json`. No MCP
  tool (tool count stays 17; pack-check unchanged).
- Docs: README (intro sentence, quickstart shell lines, new `This week at a glance (weekly)`
  section with example output and JSON shape), `STATUS.md` top lines and this log.

## Tests

- `backend/tests/activity-weekly.test.ts` (new, 20 tests): engine days/agents/totals/top
  commands/top files/highlights and their sums; `--days` and straddling sessions; `--agent`;
  top list caps; tie-breaking; null prompts and duplicate files; masking (paths, examples,
  titles, JSON); empty window; text tables and wording; HTML and Markdown (escaping, CSP,
  no external loads, masked home, empty); CLI flags, conflicts and help; CLI synthetic folder
  (default 7-day window, `--days 30`, `--days 2`, `--agent codex`, empty, missing folder,
  `--html`/`--md` files, `<script>` file name escaped).
- Flag-message assertions updated for the new `weekly` entries in 16 existing test files.

## Gates (all from the cache copy `~/.cache/vibe-r13/r39-atlas-weekly`)

- Build: ok (`bun run build` in `backend`: 347 modules, `dist/index.js` 3.82 MB, UI copied
  from the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: clean (`tsc --noEmit` in backend).
- Tests: backend 2196 pass / 2 skip / 0 fail (2198 across 116 files, `bun test --timeout 60000`,
  201.35 s), new `activity-weekly.test.ts` 20 pass / 0 fail (9.97 s); focused run of the weekly,
  cli, digest, report, commands, heatmap, stats, files, overlaps, projects, compare-agents,
  compare-folders, agent-list, export-doc, session-compare, session-search, timeline and
  file-history suites 250 pass / 0 fail (119.38 s, 17 files). A queued `heavy.sh` run was paused
  and resumed as the machine's 1-minute load crossed 120, so paused tests hit their wall-clock
  timeouts; that job was stopped and the suite rerun directly at nice 19, all from the cache
  copy `~/.cache/vibe-r13/r39-atlas-weekly`.
- Smoke: built CLI `node dist/index.js weekly <folder>` on a synthetic fixture printed the table
  (curl and npm rows, the bearer token masked), `--json` the object (no token or prompt), `--html`
  and `--md` wrote the page and Markdown with a `Wrote` note, and `--json --html` exited 2 with
  `--json, --html and --md each write the weekly summary; use one.`
- pack-check: 21/21 checks passed (`node infra/scripts/pack-check.mjs`, run directly at nice 19 while the queue waited):
  17 tools (no MCP change), offline install of the server tarball, the `ui://` resource, and the
  dsh plugin start the packed server offline with its 15 tools.
