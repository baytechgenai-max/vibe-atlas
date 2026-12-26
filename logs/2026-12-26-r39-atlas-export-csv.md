# Round 39 — sessions as CSV (2026-12-26, branch `r39/atlas-export-csv`)

Task: a new output — CSV export. Look at `export` (`command === "export"` in `backend/src/cli.ts`),
add a `--csv` output mode for the sessions table (id, agent, title per masking rules, started,
ended, prompts, files, commands), RFC-4180 quoted, with tests; if export is not the right command,
use the command that fits and say why.

## Which command got `--csv`, and why not `export`

**`vibe-atlas sessions [dir] --csv`** (not `export`).

- `export` writes a document, not the sessions table: with a session it is one session's recap (no
  table at all), and with no session it is the folder's activity overview, whose sessions list
  deliberately carries **no titles and no prompt counts** (`OverviewSession` has no `title`; the
  privacy line says "no prompts, titles, file contents or command lines", and
  `export-doc.test.ts` asserts `doc.sessions[0]` has no `title`). The requested CSV has a `title`
  per the masking rules and a `prompts` column, so `export --csv` would either break that promise
  or drop two required columns.
- `sessions` is the command whose table **is** the sessions table: newest first, one row per
  session, already including the masked title (the agent's own or made from the edits, secrets
  masked, cut to 60 characters), `--limit`/`--all`/`--agent`/`--prompts`, and a stdout output mode
  (`--json`). `--csv` is a third output mode next to the aligned table and `--json`:
  `vibe-atlas sessions . --csv > sessions.csv`.
- `timeline` also shows prompts / files changed / commands, but it is a day-by-day period view
  (oldest first, grouped by day, `--days` window); `sessions` is the list itself and the table the
  task describes.

## What landed

- `backend/src/session-csv.ts` (new): `SESSIONS_CSV_HEADER`, `csvField(value)`, `csvRecord(fields)`,
  `sessionsCsv(list, { home })`.
  - Header: `id,agent,title,started,ended,prompts,files,commands`; one record per `list.rows` in
    the table's order (newest first; `--limit`, `--all`, `--agent`, folder argument apply).
  - RFC 4180: comma-separated, **CRLF** after every record including the header; a field is quoted
    when it holds a comma, a double quote, CR or LF, and a double quote inside a quoted field is
    written twice (`""`); numbers and plain text are unquoted; `null`/`undefined` is an empty cell.
  - `id`: `scrub(row.id, home)` (secrets masked, home folder `~`).
  - `agent`: the agent id (`claude-code`, `codex`, ...), stable and the same id `--agent` takes.
  - `title`: `scrub(row.title, home)` — the table's masked title (agent's own or made from edits,
    secrets masked, cut to 60 characters), home folder written `~`; quoted after masking when it
    holds a comma or quote.
  - `started` / `ended`: ISO 8601 UTC to the second (`2026-12-15T10:01:00Z`), from the same
    `intervalOf(row)` as the timeline: no recorded start falls back to the transcript's last write,
    and an end never precedes the start.
  - `prompts`: the count of prompts the person typed, where the agent's reader counts them
    (`promptCounts: true` on `listSessions`); empty where none is recorded (not counted, or none
    typed — as stats/timeline show it). Never prompt text.
  - `files`: files edited in the folder plus files its shell commands changed (from git) — the
    timeline/stats "files changed" (`row.edited + (row.byCommands ?? 0)`).
  - `commands`: shell commands run (`row.commands`).
  - No sessions: the header row alone (still valid CSV), never the "No ... session found" sentence.
  - Doc comment on the file spells out columns, masking and RFC 4180 rules.
- CLI `backend/src/cli.ts`:
  - `CliOptions.csv?: boolean`; `--csv` switch; live off for `sessions` as before.
  - Rules: `--csv applies only to sessions.`; `--json` + `--csv` refused with
    `--json and --csv each print the whole sessions list; use one.`; `--prompts` + `--csv` refused
    with `--prompts shows each session's first prompt in the table; --csv writes the prompt count,
    not the prompt. Use one.` (CSV carries the count, not prompt text.)
  - `HELP` sessions entry updated: `--csv (the table as RFC 4180 CSV for a spreadsheet: id, agent,
    title, started, ended, prompts, files, commands; times in UTC, quotes doubled, CRLF line ends;
    never prompt text or command lines)`.
- `backend/src/index.ts`:
  - `sessions` passes `promptCounts: true` only when `args.csv` (so the table and `--json` rows are
    unchanged: `--json` still has no `prompts` field), prints `sessionsCsv(list, { home:
    os.homedir() })` when `--csv`, and suppresses the `elsewhereHint` note for `--csv` so stdout
    stays pure CSV.
  - Module doc comment lists `--csv`.
- Tests `backend/tests/session-csv.test.ts` (new, 12 tests): RFC 4180 field/record quoting (comma,
  quotes doubled, CR, LF, empty, numbers); header + CRLF + ISO UTC + prompts + files (edited plus
  by-commands) + commands on synthetic rows; start fallback / end clamp / empty prompts / no-git
  files; masking (home `~`, token `***`, id scrubbed) and quoting after masking; empty list header
  only; real Claude Code fixtures via `listSessions` (order, titles, prompt counts, 2-minute span,
  no prompt text / token / tool output leaks); CLI end-to-end (`sessions <dir> --csv`, `--json`
  and table unchanged, `--limit`/`--all`/`--agent`, empty folder header only with no hint, flag
  rules and errors, HELP); git case (files = 1 edited + 2 changed by `npm install` = 3).
- Docs: README (intro sentence, quickstart `sessions . --csv > sessions.csv` line, `--csv` in the
  "Private by default" bullet), `STATUS.md` top line, this log.

## Gates (from the cache copy `~/.cache/vibe-r13/r39-atlas-export-csv`)

- Typecheck: clean (`tsc --noEmit`, backend and frontend; exit 0 each).
- Focused tests: `bun test tests/cli.test.ts tests/session-list.test.ts tests/session-csv.test.ts
  --timeout 60000` -> **50 pass / 0 fail** (310 expect calls; `session-csv.test.ts` **12 pass / 0
  fail**, 95 expect calls).
- Build, `infra/scripts/pack-check.mjs` and the full backend suite were queued through
  `sh ~/.cache/vibe-r13/heavy.sh atlas` in the background; the shared queue did not start them
  within the 20-minute time-box (1-minute load 107-189, above the queue's 80 start / 120 pause
  marks, other round-39 jobs waiting too). Re-run before merge:
  `cd backend && bun run build`, `node infra/scripts/pack-check.mjs`, `cd backend && bun test
  --timeout 60000`. No MCP tool or tool count changed (17 tools; pack-check count untouched).
