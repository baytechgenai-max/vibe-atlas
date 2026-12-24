# Round 37 — compare two folders' agent activity (2026-12-24, branch r37/atlas-compare-folders)

Task: add one user-facing feature: CLI `vibe-atlas compare-folders <A> <B> [--days N] [--json]`
and MCP tool `compare_folders` — over the period (default 30 days), compare two folders'
sessions: per folder sessions, prompts, files edited, commands, active days and agents seen
(with counts); then the differences (A - B and which side is larger) and the files edited in
both folders (the shared files).

## What landed

- `backend/src/activity-compare-folders.ts` (new):
  - `buildCompareFolders(a, b, { days, now, home })` takes two sides `{ root, rows }` (each from
    `listSessions` once with `promptCounts: true, fileEdits: true`) and reuses `buildStats` for
    sessions, prompts, commands and active days, over the same window as `stats`/`overlaps`:
    sessions whose interval intersects `[now - days, now]` (default 30 days,
    `DEFAULT_COMPARE_FOLDERS_DAYS`). No new queries and no git: the file set is the files the
    edit tools changed in the folder (`fileEdits`), the same paths `files` ranks.
  - Per folder: `{ folder, sessions, prompts, filesEdited, commands, activeDays, agents }`.
    `folder` is scrubbed (home folder written `~`, secrets masked); `prompts` is null when no
    reader in that folder counts them; `filesEdited` is the number of distinct edited paths in
    the window; `agents` is `[{ agent, sessions }]` in `stats` order (busiest first). A folder
    with no sessions in the period is zeros (`prompts: null`, `agents: []`), not an error.
  - `delta`: A - B for `sessions`, `prompts` (null when either side is null), `filesEdited`,
    `commands`, `activeDays`, plus `larger` (`"a" | "b" | null` for each metric; null on ties or
    when prompts are not counted).
  - `sharedFiles`: files edited in both folders, normalized (forward slashes, no leading `./`)
    and scrubbed, as `{ path, sessionsA, sessionsB }`, most sessions across the two first (ties:
    path). A path listed twice in one session counts once.
  - Result: `{ a, b, delta, sharedFiles, windowDays, from, to }` (times Unix ms).
  - `compareFoldersText(result)` — the default stdout output: `Comparing A and B in the last N
    days.`, the two folders (`A  <folder>`, `B  <folder>`), an aligned table (metric, A, B,
    delta, larger; signed deltas `+2`, `-1`, `0`; `-` where prompts are not counted), `Agents
    seen` (`A  Claude Code 2, Codex 1`, `none` when empty), `Shared files (edited in both
    folders): N` with a `sessions A / sessions B / path` table or `none`, and two notes.
  - `expandFolderInput(input, home)` expands `~` / `~/` to the home folder.
  - Privacy: counts, agent names and file paths only; never prompts, titles, command lines or
    file contents; paths and folders pass `scrub` (home as `~`, secrets masked).
- CLI: `compare-folders <A> <B>` in `cli.ts` (`command` union, `compareFolders` pair, positional
  dispatch, `--days` default 30, `--folder <dir>` resolves relative folders against it, `--json`,
  live off, `HELP` entry). The `--days` message is now `--days applies only to timeline, stats,
  digest, files, report, overlaps and compare-folders.`; `--folder` now also applies to it
  (`--folder applies only to search, export, compare, compare-folders and file-history (name
  the folder with --folder <dir>).`). `--agent`, `--min-agents`, `--open`, `--html`/`--md`,
  `--limit`, `--prompts` still refuse. `index.ts` returns before the store (no scan, no git, no
  map): resolves both folders (relative to `--folder` or cwd, `~` expanded), a missing folder
  throws `Folder A|B not found: <shown>.` (exit 1), a non-directory `Not a folder: <shown>`,
  reads each folder's sessions once (`findSessions` + `listSessions`), and prints the text or
  the whole JSON object.
- MCP: `compare_folders` registered in `server.ts` (`a`, `b` 1..4096 chars non-blank; `days`
  1-36500 default 30; read-only; folders resolved with `store.resolveDir` after `~` expansion,
  so a missing or outside-root folder is `isError`; text output).
- Tests: `backend/tests/activity-compare-folders.test.ts` 13 pass: totals, deltas and `larger`,
  agents per folder, shared files and order; `--days` window (partial and empty); empty folder
  zeros and null prompts for Cursor; duplicate paths and separator normalization; home `~` and
  secret masking; `expandFolderInput`; text table, empty shared files and empty folders; CLI
  flags and errors; CLI on two synthetic folders with Claude Code and Codex (text, JSON shape,
  `--days 7` partial window with one folder at zeros, `--days 2` empty, relative paths,
  `--folder`, missing folder exit 1, non-directory); in-process MCP `compare_folders` (list,
  text, relative and absolute paths, missing folder `isError`, schema validation).
- Existing tests updated: tool lists and counts (`e2e.test.ts` 3 places, `token-budget.test.ts`,
  `infra/scripts/pack-check.mjs` thirteen tools / plugin eleven); the `--days` and `--folder`
  message assertions in `activity-digest`, `activity-timeline`, `session-compare`,
  `activity-overlaps`, `activity-stats`, `activity-files`, `activity-report`, `agent-list`,
  `activity-file-history` and `export-doc`. Also `activity-overlaps.test.ts`'s CLI date
  expectation now uses its own `stamp(day1)` helper: it hardcoded 2026-12-18 and failed on main
  on 2026-12-24 once `day1` (today - 5) moved to 2026-12-19.
- Docs: README (new "Compare two folders (`compare-folders`)" section with example output and
  JSON shape, intro sentence, shell block line, MCP paragraph, dsh tool list, `compare_folders`
  row in the MCP tools table, verification tool count 13), `docs/architecture.md`,
  `code/dsh-plugin/README.md` (eleven tools; `file_history` and `agent_overlaps` rows added
  too), `STATUS.md` top line, this log. No `CHANGELOG.md` exists in this repository (none in
  history), so none was added (as in rounds 30-36).

## Gates (all from the cache copy `~/.cache/vibe-r13/r37-atlas-compare-folders`)

- Build: ok (`bun run build` in `backend`: 342 modules, `dist/index.js` 3.74 MB, UI copied from
  the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: clean (`tsc --noEmit` in backend).
- Tests: backend 2112 pass / 2 skip / 0 fail (2114 across 111 files, `bun test --timeout 60000`,
  135.94 s via `heavy.sh`); new `activity-compare-folders.test.ts` 13 pass / 0 fail; focused run
  of the compare-folders, overlaps, file-history, files, stats, timeline, digest, report,
  agent-list, session-compare, export-doc, cli, doctor and token-budget suites: 190 pass / 0
  fail (190 across 14 files).
- Smoke: built CLI `node dist/index.js compare-folders web api` on a synthetic two-folder
  fixture printed the table (sessions, prompts, files edited, commands, active days, larger,
  agents, shared files), `--json` printed the object, and `compare-folders web nope` printed
  `vibe-atlas: Folder B not found: …` and exited 1.
