# Round 38 — activity heatmap: when your agents work (2026-12-26, branch r38/atlas-heatmap)

Task: add one user-facing feature: CLI `vibe-atlas heatmap [folder] [--days N] [--agent A] [--json]`
and MCP tool `activity_heatmap` — over the period (default 30 days), count sessions by weekday
(Mon-Sun) and hour of day (00-23, local time), across all agents or one: a 7x24 grid with a
scale legend, the busiest hour and weekday, and totals per weekday and hour.

## What landed

- `backend/src/activity-heatmap.ts` (new):
  - `buildHeatmap(rows, { agent, days, now })` reuses the session rows from `listSessions` and
    the same `[now - days, now]` window as `timeline`/`stats` (default 30 days,
    `DEFAULT_HEATMAP_DAYS`). The session scan records each session's start and end, not its
    prompts' timestamps, so the unit is sessions (`HEATMAP_UNIT = "sessions"`): each session
    counts once, in the local weekday (0 = Monday ... 6 = Sunday) and hour (0-23) of its start
    (`intervalOf` falls back to `modified`). No new queries and no git.
  - Result `{ windowDays, from, to, agent, unit, max, cells, totals }`: `from`/`to` Unix ms;
    `agent` is `"auto"` or one agent id; `max` is the busiest cell's count (0 when empty);
    `cells` lists only non-zero cells as `{ weekday, hour, count }` in weekday then hour order;
    `totals` is `{ byWeekday: [7], byHour: [24], total }`.
  - `shadeOf(count, max)` is 0 for 0, else `ceil(count * 4 / max)` (1-4: the quartiles of the
    busiest cell); `heatmapLegend(max)` labels the counts each shade covers
    (`Scale: · 0  ░ 1–2  ▒ 3–4  ▓ 5–6  █ 7–8` for a busiest cell of 8).
  - `heatmapText(heatmap, folderName)` prints the 7x24 grid (Mon-Sun rows, 00-23 columns, one
    character per hour), a totals column per weekday and a totals row per hour, the scale legend,
    the busiest hour (`HH:00`) and weekday (ties: the earliest), and notes; an empty window is
    `No activity in the last N days.` `localWeekdayHour(ms)` exposes the weekday/hour mapping.
  - Privacy: counts and times only; never prompts, titles, command paths or commands.
- CLI: `heatmap [dir]` in `cli.ts` (`command` union, positional dispatch, `--days` default 30,
  `--agent`, `--json`, live off, `HELP` entry). The `--days` message is now `--days applies only
  to timeline, stats, heatmap, digest, files, report, overlaps and compare-folders.` and `--agent`
  now includes heatmap (`--agent applies only to recap, sessions, timeline, search, stats,
  heatmap, export, digest, files, report and file-history.`); the existing message assertions
  were updated. `index.ts` reads the folder's sessions once (`findSessions` + `listSessions`, no
  scan, no git) and prints the text or the whole JSON object.
- MCP: `activity_heatmap` registered in `server.ts` (`path`, `days` 1-36500 default 30, `agent`;
  read-only; text output).
- Tests: `backend/tests/activity-heatmap.test.ts` 14 pass: engine cells/totals/max/window,
  `--agent` filter, determinism and row order, quartile shades and legend, large-count alignment,
  text grid/totals/legend/busiest hour and weekday/empty, CLI flags and errors, CLI on synthetic
  Claude Code and Codex sessions (text, JSON shape, `--days 7` and `--days 2`, `--agent`, cwd
  folder, empty folder, privacy), and the in-process MCP `activity_heatmap` (list, relative and
  absolute paths, agent filter, empty window, missing folder `isError`, schema validation).
- Existing tests updated: tool lists and counts (`e2e.test.ts` 3 places and the 13 -> 14 count,
  `token-budget.test.ts`, `infra/scripts/pack-check.mjs` fourteen tools / twelve for the plugin,
  `code/dsh-plugin/README.md` twelve tools); the `--days` and `--agent` message assertions in
  `activity-compare-folders`, `activity-digest`, `activity-timeline`, `session-compare`,
  `activity-overlaps`, `activity-stats`, `activity-files`, `activity-report`, `agent-list`,
  `activity-file-history` and `export-doc`.
- Docs: README (new "When your agents work (`heatmap`)" section with an example grid and JSON
  shape, intro blurb, shell block line, MCP paragraph, dsh tool list, `activity_heatmap` row in
  the MCP tools table, verification tool count 14), `docs/architecture.md`,
  `code/dsh-plugin/README.md`, `STATUS.md` top line, this log. No `CHANGELOG.md` exists in this
  repository (none in history either), so none was added (as in rounds 30-37).

## Gates (all from the cache copy `~/.cache/vibe-r13/r38-atlas-heatmap`)

- Build: ok (`bun run build` in `backend`: 343 modules, `dist/index.js` 3.75 MB, UI copied from
  the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: clean (`tsc --noEmit` in backend).
- Tests: backend 2126 pass / 2 skip / 0 fail (2128 across 112 files). The shared Mac was at load
  130-180 from unrelated processes, and a single parallel `bun test --timeout 60000` run hit
  wall-clock timeouts on CLI-spawning tests; every file was therefore run on its own with
  `nice -n 19 bun test <file> --timeout 60000` and the counts summed (0 failures). New
  `activity-heatmap.test.ts` 14 pass / 0 fail; `e2e.test.ts` 45 pass / 0 fail (including the
  three tool-list checks: stdio, HTTP and token); `token-budget.test.ts` 8 pass / 0 fail; the
  three heatmap-relevant e2e list tests and the token-budget tool-list test were also run
  directly by name and passed.
- Smoke: the built CLI `node dist/index.js heatmap <folder>` on a synthetic Claude Code fixture
  printed the 7x24 grid with totals, legend, busiest hour and weekday; `--json` printed the
  object; `--days 7` printed `No activity in the last 7 days.` and exited 0.
