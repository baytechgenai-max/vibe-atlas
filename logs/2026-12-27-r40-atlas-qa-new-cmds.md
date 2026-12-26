# Round 40 — adversarial QA of the round-39 commands (2026-12-27, branch `r40/atlas-qa-new-cmds`)

Task: act as a hostile user of the round-39 additions — `timeline --html/--md`, `sessions --csv`,
`weekly`, `agent-report`, `compare-sessions`: empty folders and folders with no sessions,
malformed and huge transcripts, timezones and month/year/Sunday-Monday edges, CSV escaping and
CRLF, HTML/Markdown escaping of names, titles, files and commands, ids that do not exist or are
ambiguous, and `--days` / `--agent` / `--folder` / `--limit` flag validation. Report and fix
real bugs with failing-first tests; do not rewrite working features.

## Bugs found and fixed

### 1. Markdown inline code spans broke on backtick runs (`backend/src/html-doc.ts`, `mdCode`)

A file path or command example with two or more consecutive backticks got a two-backtick fence:
``src/``double`` `tick`.ts`` and `echo '<script>alert(1)</script>' ```x``` ` were written as
`` `` … `` ``, so the inner run of two or three backticks closed the code span early and the rest
of the path/command rendered as Markdown — a hostile git file name could break out of its code
span into raw HTML in the rendered page. `mdCode` now fences with one backtick more than the
longest run in the text (spaces pad it as GFM expects) and an empty text is `` ` ` `` instead of
two stray backticks. Affects `timeline --md` and `weekly --md` (and the digest, report and search
Markdown that share `mdCode`). Failing-first tests in `backend/tests/r39-commands-qa.test.ts`.

### 2. A lone CR split Markdown headings and table rows (`backend/src/html-doc.ts`, `mdCell`/`mdCode`)

Both collapsed only `\n`; a folder name containing a carriage return (legal on POSIX) turned
`# Activity timeline in proj\rCRname` into a heading cut at the CR. Both now collapse `[\r\n]+`
with their surrounding whitespace.

### 3. `compare-sessions --folder` did not check the folder (`backend/src/index.ts`)

A missing `--folder` skipped the `compare-sessions` check and printed the long "No Claude Code,
Codex, … session found for … Recaps read …" list; a `--folder` pointing at a regular file was
taken as a subfolder, walked up to the nearest ancestor that had sessions, and silently compared
that other folder's sessions (with a note saying so). `--folder` is now stat'ed first and says
`Folder not found: …` or `Not a folder: …`, as `agent-report` and `compare-agents` do. An
existing subfolder with no sessions of its own still falls back to the nearest folder above.

### 4. Ambiguous `compare-sessions` ids were indistinguishable (`backend/src/session-compare.ts`, `pickSessionById`)

- An exact id found in two folders said `Use a longer id or pass --folder <dir>`: a longer id can
  never pick between two identical ids. It now says `Pass --folder <dir> to pick the folder:`.
- The match list showed only the first 8 characters of the id, the UTC time and the agent, so two
  folders with the same id printed two identical lines. Ambiguous lists (duplicate id or shared
  prefix) now append each match's folder (home written `~`); the unknown-id "Newest sessions"
  listing is unchanged.

### 5. `agent-report --agent <name>` was reported as a missing agent (`backend/src/cli.ts`)

`agent-report --agent codex` consumed the flag and then threw `agent-report needs an agent: …`,
because the generic `--agent applies only to …` rule ran after the positional check. The
`agent-report` branch now refuses `--agent` with the usual flag message (with or without a
positional argument).

## Hostile cases checked that already held (pinned by tests)

- **Empty / missing / not-a-folder**: `timeline` and `weekly` on an empty folder print their
  message and write the empty HTML/Markdown; a missing folder is `Directory not found`, a file
  `Workspace root is not a directory`; `agent-report` says `Folder not found` / `Not a folder`;
  `sessions --csv` is the header row plus CRLF with empty stderr; `compare-sessions --folder` on
  an empty folder lists what recaps read.
- **CSV**: quotes, commas, LF and CRLF inside a field, leading quotes, unicode (CJK, emoji,
  accents), a hostile session id taken from the transcript file name (`id"quote,comma_日本_😀`),
  prompt count 0 vs uncounted (empty). Every record ends CRLF; no bare LF outside quotes; a small
  RFC 4180 reader in the tests round-trips every field exactly.
- **HTML escaping**: folder names, titles, file paths (edited files and git command-changed
  files) and weekly command examples with `<script>`, `<img onerror>`, `</td>`, `&`, `"`, `'`:
  no raw tag, `&lt;`/`&quot;`/`&#39;`, home written `~`, tokens masked, CSP header and SHA-256
  style hash intact (no scripts, nothing loaded).
- **Timezones / boundaries**: weekly and timeline day grouping, ISO weekday (Monday 0 … Sunday 6),
  busiest day/weekday/hour, and text time ranges under UTC, Pacific/Kiritimati (+14), Pacific/Niue
  (-11) and America/Los_Angeles (-8) for sessions crossing 2026-12-31 → 2027-01-01 and a Sunday
  23:50Z → Monday 00:10Z session; ties pick the earliest date, the earliest weekday in the week
  (Monday) and the earliest hour.
- **Malformed / huge**: garbage JSON, empty file, binary junk, wrong-typed JSON (numbers, nulls,
  string timestamps, non-array content, numeric tool names), truncated last line, a 1.5 MB single
  line, a 100 KB command and 400 tool calls: `sessions --csv`, `timeline` (text/JSON/HTML/MD),
  `weekly` and `agent-report` all list the six sessions, counts agree (400 commands, 400 command
  lines), every example is cut to 90 characters, outputs stay bounded; `compare-sessions` compares
  two malformed sessions (no times) without crashing.
- **Flags**: the round-39 matrices already covered `--days` 1..36500, `--limit` 1..100 for
  `agent-report`, `--agent` ids, `--html`/`--md` against `--json`, `--csv` against `--json` /
  `--prompts` / other commands, and `--folder` / `--limit` / `--days` on the wrong commands; the
  new tests add `--agent` on `agent-report`.

## Gates (worktree `.claude/worktrees/r40-atlas-qa-new-cmds`, `nice -n 19`)

- Typecheck: clean (`npx tsc --noEmit` in `backend`, exit 0).
- Build: ok (`bun build src/index.ts --outfile dist/index.js --target node`: 350 modules,
  `dist/index.js` 3.83 MB; UI copied from the main clone's build for the built-CLI tests).
- New tests: `backend/tests/r39-commands-qa.test.ts` **19 pass / 0 fail** (149 `expect()` calls,
  4.5 s).
- Related suites (timeline, csv, weekly, agent-report, compare-sessions, compare, digest, report,
  search, export, cli, cli-qa + the new file): **219 pass / 0 fail** (12 files, 3,235 `expect()`
  calls).
- Full backend suite: **2,337 pass / 1 skip / 0 fail** across 123 files (2,338 tests), 124.86 s.
  (Before the worktree's `dist` was built the baseline had 15 failures in the "built CLI" setup
  tests — `Built server not found … Run bun run build first` — plus 4 frontend module errors; all
  pass once built, none related to this change.)

## Files

- `backend/src/html-doc.ts` — `mdCode` fence length; `mdCell`/`mdCode` CR collapse.
- `backend/src/session-compare.ts` — ambiguous id messages and folder column.
- `backend/src/index.ts` — `compare-sessions --folder` exists/is-directory check.
- `backend/src/cli.ts` — `agent-report --agent` flag error.
- `README.md` — `compare-sessions` note on ambiguous matches and `--folder` errors.
- `backend/tests/r39-commands-qa.test.ts` — new, 19 tests.
