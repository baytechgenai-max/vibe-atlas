# Round 38 — the shell commands agents ran most (2026-12-26, branch r38/atlas-commands)

Task: add one user-facing feature: CLI `vibe-atlas commands [folder] [--days N] [--agent A]
[--limit N] [--json]` and MCP tool `top_commands` — over the period (default 30 days), count the
shell commands the sessions ran, group them by the command's first word (the program name), and
rank them by count then name with the program, how many times it ran, how many sessions ran it,
and one masked example command line.

## What landed

- `backend/src/activity-commands.ts` (new):
  - `buildCommands(rows, { agent, days, now, limit, home })` counts the recorded shell commands
    (`commandLines`, from `listSessions` with `commandLines: true`: the run tool calls `search`
    reads) over the same window as `stats`/`files`/`overlaps` (sessions whose interval intersects
    `[now - days, now]`, default 30 days, `DEFAULT_COMMANDS_DAYS`).
  - `commandProgram(command)` takes the command's first word, skipping leading `NAME=value`
    environment assignments (`FOO=1`, `FOO="a b"`), so `API_KEY=... npm test` is `npm`; a
    command with nothing left (empty, only assignments) is skipped. Programs are grouped by
    their masked name (a script under the home folder shows as `~/...`).
  - Per program: `{ program, count, sessions, example }`. `count` is every recorded command of
    that program; `sessions` counts each session once per program; `example` is the most
    frequent command line for the program (ties: first seen), masked and cut to 90 characters
    (`EXAMPLE_MAX`). Ranked by count, then program name (`<`/`>` byte order), at most `limit`
    (clamped to 1-100, default 20, `DEFAULT_COMMANDS_LIMIT` / `MAX_COMMANDS_LIMIT`).
  - Result: `{ windowDays, from, to, agent, total, commands }` (times Unix ms; `total` is every
    command counted in the window, including programs past the limit). Empty rows give
    `total: 0, commands: []`, not an error.
  - `maskCommandLine(command, home)` collapses whitespace, runs `redactSecrets` over the whole
    line, then `scrub` (home written `~`): the search/export privacy rule. `commandsText(result,
    folderName?)` prints `Top commands in <folder> [for <agent>] in the last N days: M
    commands.`, an aligned table (`#`, `program`, `count`, `sessions`, `example`), and two notes;
    with no commands it prints exactly `No commands in the last N days.`
- `backend/src/types.ts`: `SessionRow.commandLines?: string[]` (recorded shell command lines,
  collapsed and secrets masked; only with `commandLines: true`).
- `backend/src/session-list.ts`: `ListOptions.commandLines` adds `commandLines` to each row from
  `parsed.touches` (`kind === "run"` with a non-blank command), masked with `redactSecrets`; off
  by default, so the sessions output is unchanged.
- CLI: `commands` in `cli.ts` (command union, `positional` dir as stats/files, `--days` default
  30, `--agent`, `--limit` 1-100, `--json`, live off, HELP entry). `--agent`, `--days` and
  `--limit` messages now name commands; `--limit` over 100 for commands is refused with `--limit
  for commands goes from 1 to 100 (default 20).`; `--folder`, `--min-agents`, `--open`,
  `--html`/`--md`, `--prompts`/`--all` still refuse. `index.ts` reads the folder's sessions once
  (`findSessions` + `listSessions` with `commandLines: true`, no git), builds the ranking, and
  prints the text or the whole JSON object; a missing folder is the store's `Directory not
  found` (exit 1).
- MCP: `top_commands` registered in `server.ts` (model-facing, read-only; `path`, `days` 1-36500
  default 30, `agent`, `limit` 1-100 default 20; text output). Missing/outside-root folders are
  `isError` through `store.resolveDir`.
- Tests: `backend/tests/activity-commands.test.ts` 16 pass: grouping, counts, sessions, ordering,
  example choice (most frequent, first-seen tie, 90-character cut), masking and home `~`,
  environment-assignment programs, `--days` window (2-day and 1-day partial, empty), `--agent`,
  `--limit` and clamping, once-per-program session counting, `commandProgram`,
  `maskCommandLine`, already-masked lines; text table, agent header, singular program, empty
  message; CLI flags and errors; CLI on synthetic Claude Code and Codex sessions (text, JSON
  shape, `--days 7`, `--agent`, `--limit`, `--days 2` and empty folder message with exit 0,
  missing folder exit 1); in-process MCP `top_commands` (list, text, relative and absolute paths,
  days/agent/limit, missing folder `isError`, schema validation).
- Existing tests updated: tool lists and counts (`e2e.test.ts` 3 places, `token-budget.test.ts`
  2 places, `infra/scripts/pack-check.mjs` fourteen tools / plugin twelve); the `--days`,
  `--agent` and `--limit` message assertions in 12 test files.
- Docs: README (new "The shell commands your agents ran most (`commands`)" section with example
  output and JSON shape, intro sentence, shell block line, MCP paragraph, dsh tool list,
  `top_commands` row in the MCP tools table, verification tool count 14), `docs/architecture.md`,
  `code/dsh-plugin/README.md` (twelve tools, `top_commands` row), `STATUS.md` top line, this
  log. No `CHANGELOG.md` exists in this repository (none in history), so none was added (as in
  rounds 30-37).

## Gates (all from the cache copy `~/.cache/vibe-r13/r38-atlas-commands`)

- Build: ok (`bun run build` in `backend`: 343 modules, `dist/index.js` 3.75 MB, UI copied from
  the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: clean (`tsc --noEmit` in backend).
- Tests: backend 2128 pass / 2 skip / 0 fail (2130 across 112 files, `bun test --timeout 60000`,
  108.93 s, direct at nice 19); new `activity-commands.test.ts` 16 pass / 0 fail; e2e re-run
  after the last tool-count edit 45 pass / 0 fail. Runs through `heavy.sh` while the machine's
  1-minute load stayed above 120 were paused (`SIGSTOP`) and made some loaded tests hit their
  wall-clock timeouts, so the clean run was made directly at nice 19 once the load settled.
- Smoke: built CLI `node dist/index.js commands <folder>` on a synthetic fixture printed the
  table (npm, git, bun, curl with its bearer token masked), `--json` printed the object,
  `commands <empty>` printed `No commands in the last 30 days.` and exited 0, and a missing
  folder printed `vibe-atlas: Directory not found: …` and exited 1.
