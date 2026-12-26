# Round 39 — CLI QA hardening (2026-12-26, branch `r39/atlas-qa-commands`)

Task: audit CLI argument parsing and errors (missing arguments, bad numbers, bad `--since` dates,
unknown flags, conflicting flags, `--limit` edges) and output masking across the commands; add
tests; fix bugs. Out of scope (owned by other agents): `timeline --html`, `export --csv`,
`weekly`, `agent-report`, `compare-sessions`.

## Bugs found and fixed

### 1. `export` printed its document and then started the MCP stdio server (`index.ts`)

The `export` branch in `main()` fell through to the server startup below (only the other file
commands returned). With stdin left open in a terminal, `vibe-atlas export latest --folder .` (and
`export --folder .`) printed its Markdown/JSON/HTML and then hung serving stdio, printing
`vibe-atlas 0.1.0 ready on stdio` on stderr and starting the companion. Tests missed it because
`execFileSync` closes stdin, which ends the accidental server at once. `export` now returns after
writing its output. Regression test in `cli-qa.test.ts` spawns both forms with an open stdin pipe
and expects exit 0, empty stderr and the document.

### 2. Loose whole-number flags and ports beyond 65535 (`cli.ts`)

`Number(value)` accepted `1e3`, `0x10`, `+5`, `5.0` and values with spaces for `--limit`,
`--days`, `--min-agents`, `--port`, `--companion-port`, `--max-files` and `--churn-days`; `--port
70000` parsed and failed later in `listen` (`RangeError`); `--limit 1e23` parsed as a number.
A shared `wholeNumber(value, min, max)` now accepts decimal digits only (`/^\d+$/`), within the
range and a safe integer:
- `--limit`: 1 to `Number.MAX_SAFE_INTEGER`; commands and projects still capped at 100.
- `--days`: 1 to 36500; `--min-agents`: 2 to 10.
- `--port` / `--companion-port`: 0 to 65535 (`--port needs a whole number from 0 to 65535.`).
- `--max-files` / `--churn-days`: 0 to 4294967295 (same message as before).

### 3. `--since` dates were checked only at runtime (`cli.ts`)

`recap --since soon` (or `-2h`, `1w`, `2026-13-45`) parsed fine and failed later in `show()` with
exit 1 after the store was opened. `--since` now runs `parseSince` during parsing and throws a
`UsageError` with the same message, so the CLI prints `Run vibe-atlas --help for usage.` and exits
2 before reading anything.

### 4. Missing-value flags swallowed the next flag; conflicts and `--` (`cli.ts`)

- `--root --json` set `root` to `--json`; `--allow-origin --http` passed `--http` to
  `normalizeOrigin`. Both now treat a value starting with `--` as missing.
- `--all` with `--limit` silently depended on order (`--all --limit 5` listed 5, `--limit 5 --all`
  listed all). Both orders are refused: `--all lists every session and --limit caps the list; use one.`
- `--` now ends option parsing, so `search -- -x` and `file-history -- -notes.ts` work; `--` is
  not an unknown option.
- The `--html` / `--md` missing-name example now names the command even when flags come first
  (`--json digest --html` → `digest.html`).

### 5. Digest / report / timeline masking gap in text and `--json`

README and HELP promise the digest and report write the home folder as `~` and mask tokens in
titles and paths; only the HTML and Markdown renderers scrubbed. `digest`, `digest --json`,
`report --json` and `timeline` printed raw `/Users/me/...` from titles and file paths, and a
secret-looking file name (`ghp_...ts`) stayed raw in digest/report text and JSON paths. Titles
were secret-masked by the session reader but not home-scrubbed. `buildDigest` now takes `home`
and scrubs each session's title and files once (the `day.files` and `topFiles` derive from
them); `buildReport` passes `home` through and `buildTimeline` takes `home` and scrubs titles.
Text, JSON, HTML and Markdown now agree; `root` stays the folder as given (documented in the
JSON shapes).

### 6. Commands example lost a deep home folder to `/***`

`maskCommandLine` ran `redactSecrets` before `scrub`; `redactSecrets` treats 40+ letters/digits
with `/` as an opaque key, so `cd /Users/me/Documents/Projects/.../project-10k-stars/backend`
became `cd /***` instead of `cd ~/...`. `maskCommandLine` (now in `recap-export.ts`, re-exported
from `activity-commands.ts`) scrubs the home prefix first, then runs `redactSecrets` on the whole
line (Bearer tokens, `scheme://user:pass@host` still masked), then scrubs. The commands ranking's
row preparation (`listSessions` with `commandLines: true`) also pre-redacted command lines before
the home folder was known, so it now keeps the line masked with `maskCommandLine(…, home)`; the
CLI and MCP command ranking pass `home: os.homedir()`.

## Files

- `backend/src/cli.ts`: shared `wholeNumber`, strict flags, port cap, `--since` parse-time check,
  `--root`/`--allow-origin` missing values, `--all`/`--limit` conflict, `--` terminator,
  `--html`/`--md` example command.
- `backend/src/index.ts`: `return` after `export`; `home` passed to `listSessions` for commands.
- `backend/src/server.ts`: `home` passed to `listSessions` for `top_commands`.
- `backend/src/activity-digest.ts`: `DigestOptions.home`; `buildDigest` scrubs title and file
  paths in the data; doc comment updated.
- `backend/src/activity-report.ts`: `ReportOptions.home`; passes `home` to `buildTimeline` and
  `buildDigest`.
- `backend/src/activity-timeline.ts`: `TimelineOptions.home`; scrubs titles; doc comment updated.
- `backend/src/recap-export.ts`: `maskCommandLine` (home first).
- `backend/src/activity-commands.ts`: imports/re-exports `maskCommandLine`.
- `backend/src/session-list.ts`: `ListOptions.home`; `commandLines` use `maskCommandLine`.
- `backend/src/types.ts`: `commandLines` doc comment (home written `~`).
- `backend/tests/cli-qa.test.ts` (new): 21 tests —
  - whole-number flags: 20+ malformed forms for `--limit`, `--days`, `--min-agents`, `--port`,
    `--companion-port`, `--max-files`, `--churn-days`; bounds (0, 1, 100, 101, 65535, 65536,
    36500, 36501, 4294967295, 4294967296, `MAX_SAFE_INTEGER`); missing values.
  - `--since`: bad durations/dates throw `UsageError` at parse, valid durations/dates still parse
    and imply `--git`; CLI exits 2 with the usage hint and empty stdout.
  - missing values for every value-taking flag (including a following flag and an empty string);
    missing positional arguments for `file-history`, `search`, `compare`, `compare-folders`,
    `compare-agents`; unknown options/commands; `--` terminator and `--help` after it.
  - conflicting flags and scoping rules (all/limit, markdown/json, head/base/since, git/session/
    agent, html/md, json+file for digest/report/search, setup write/remove/editor/global/vscode,
    allow-origin/token, folder/agent/days/min-agents/limit/open/prompts/all/git).
  - digest/report/timeline builders: home `~` and secret masking in text, JSON, Markdown and HTML.
  - CLI on a throwaway home with 3 sessions (Claude Code and Codex): no secret in text/JSON of
    23 command runs; home `~` in `files`, `commands`, `projects`, `timeline`, `stats`, `digest`,
    `report`, `overlaps`, `file-history`, `compare-folders`, `compare-agents`, `doctor` and the
    shareable files; `export` exit with stdin open.
- `backend/tests/activity-commands.test.ts`: deep-home `maskCommandLine` assertions (2 new).
- `backend/tests/cli.test.ts`: port error message expectations updated to the 0..65535 wording.

## Gates (from `~/.cache/vibe-r13/r39-atlas-qa-commands`)

- Typecheck: clean (`bun run typecheck`: `tsc --noEmit` in `backend` and `frontend`).
- Build: ok (`bun run build`: frontend Vite **341.54 kB / 97.79 kB gzip**; backend bundled 346
  modules, `dist/index.js` 3.80 MB; UI copied to `dist/ui/atlas.html`, 333.5 KB).
- Backend tests: **2197 pass / 2 skip / 0 fail** (2199 across 116 files, `bun test --timeout
  60000`, 177.01 s via `heavy.sh`, run after the build so the built-CLI tests had `dist/index.js`
  and `frontend/dist/index.html`; the first attempt in the gate ran before the build step and
  failed 14 built-CLI tests plus one timeout for that reason). Focused affected suites (`cli-qa`,
  `cli`, `activity-commands`, `activity-digest`, `activity-report`, `activity-timeline`,
  `session-list`, `session-compare`, `export-doc`, `session-search`): **174 pass / 0 fail**
  (10 files); the 6 built-CLI files that had failed before the build: **320 pass / 0 fail**
  (6 files); new `cli-qa.test.ts`: **21 pass / 0 fail**.
- `pack-check.mjs`: **21/21 checks passed** (17 tools, 15 for the dsh plugin).
- Smoke on the built CLI (`node dist/index.js`): `recap --since soon` → exit 2, `--since needs a
  duration (90m, 2h, 1d) or a date and time, not "soon".` + usage hint; `sessions --limit 1e3` →
  exit 2; `export latest --folder <fixture> --json` with stdin held open → exit 0, empty stderr,
  1769 bytes of JSON.

## Notes for the merge

- Another round-39 agent (`r39/atlas-qa-parsers`) is also changing CLI parsing; expect textual
  conflicts in `backend/src/cli.ts` and `backend/tests/cli.test.ts` (keep both sets of checks).
- No MCP tool list, command list or README command table changed; `pack-check.mjs` (17 tools)
  unchanged.
