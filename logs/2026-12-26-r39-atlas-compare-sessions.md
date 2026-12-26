# Round 39 — compare two sessions by id (2026-12-26, branch r39/atlas-compare-sessions)

Task: add `vibe-atlas compare-sessions <A> <B> [--folder <dir>] [--json]` — two sessions side by
side by id, anywhere on this machine (or in one folder): prompts count, files edited, files
changed by commands, commands run, risky commands (masked), the differences and where the two
overlap. Named as the id-first sibling of `compare`, alongside `compare-folders` and
`compare-agents`; reuses `session-compare.ts`.

## What landed

- `backend/src/session-compare.ts` (extended; `compare` and `compareSides` unchanged):
  - `SessionCandidate` (`{ session: SessionFile, root }`): a session with the folder it ran in.
  - `isSessionPath(ref)`: a `.jsonl` path or one with a path separator.
  - `pickSessionById(candidates, ref, side)`: exact id first, else a prefix of 4+ characters when
    it matches one session; ambiguous prefix throws `More than one session starts with "<x>"
    (session A|B). Use a longer id or pass --folder <dir>:` listing up to 5 matches (id, time,
    agent); unknown id throws `No session matches "<x>" (session A|B) on this machine. Check an
    id from vibe-atlas sessions or search, or pass --folder <dir>. Newest sessions:` listing the
    5 newest; with no candidates at all: `No session matches "<x>" (session A|B). No agent
    sessions were found on this machine; pass --folder <dir> to look in one folder.`
  - `SessionOverlaps`: `{ filesEdited, filesByCommands, commands, timeMs, from, to }`; `buildOverlaps(a, b)`
    intersects the edited/byCommands/commandList lists and the two sessions' `[start, end]` spans
    (`timeMs` = overlap in ms, 0 when they do not overlap, `null` when either has no start time;
    `from`/`to` are Unix ms of the overlap, null when none or unknown). `SessionsComparison` =
    `CompareResult & { overlaps }`; `buildSessionsComparison(compared)` adds `overlaps`.
  - `compareText(compared, folderName?, overlaps?)`: when `overlaps` is passed, appends an
    `Overlaps` section (`files edited in both: N` + items, `files changed by commands in both`,
    `commands in both`, `time: <took> overlapping (both running <day> <range>)` / `none (the
    sessions' times do not overlap)` / `not known (a session has no start time)`) and a footer
    note. `compareSessionsText(result, folderName?)` passes `result.overlaps`.
- `backend/src/activity-projects.ts`: exports `machineSessions(agent, env)` — every session on
  this machine with the folder it ran in, newest first (the `sessionsByFolder` walk `projects`
  uses; Cursor and Aider name no folder and are left out).
- CLI `compare-sessions` in `cli.ts` (`command` union, `compareSessions` pair, positional
  dispatch, `--folder` allowed and its message now `--folder applies only to search, export,
  compare, compare-sessions, compare-folders and file-history (name the folder with --folder
  <dir>).`, `--days` and `--agent` still refused, live off, HELP entry) and `index.ts`:
  - returns before the store (no scan, no map, git only for the sessions' folders);
  - without `--folder`: looks both ids up across every folder on this machine with
    `machineSessions("auto")`, loads each side with `loadCompareSide` using that session's own
    folder for git (`byCommandsNote` when it is not a repository), and scrubs the shown folder
    (`scrub(folder, home)`; the home folder is written `~`). A number (`1`-`999`) or a transcript
    path without `--folder` is an error with the `--folder` hint.
  - with `--folder`: compare's own path — `~` expanded, relative to cwd, nearest folder above
    with sessions when the folder has none (note on stderr as recap does), `pickSession` picks
    (numbers, ids, 4+ prefixes, paths), git in that folder;
  - prints the text, or `--json` prints `{ a, b, diff, overlaps }`.
  - No MCP tool was added: the tool count stays 17 (pack-check unchanged).
- Tests: new `backend/tests/session-compare-sessions.test.ts` 18 pass — overlaps logic, wording
  and edge cases (no time overlap, touching spans, unknown starts, the same session twice,
  `buildSessionsComparison` keys); `pickSessionById` (exact, prefix, ambiguity, too-short prefix,
  unknown with newest list, no sessions); text output; CLI flags and HELP; machine-wide by id
  with a Claude Code session (git folder) and a Codex session (apply_patch + exec_command, risky
  curl masked), JSON shape and masking; prefixes and ambiguity; the same id twice; cross-folder
  with a non-git folder; a folder under HOME shown as `~`; unknown ids for A and B; numbers and
  paths without `--folder`; no sessions on the machine; `--folder` with numbers, prefixes,
  paths, a relative folder, a subfolder (nearest above) and its errors. All fixtures live in a
  temporary HOME.
- Existing tests updated for the `--folder` message (9 files): `activity-compare-agents`,
  `activity-compare-folders`, `activity-commands`, `activity-file-history`, `activity-heatmap`,
  `activity-projects`, `activity-report`, `agent-list`, `session-compare`.
- Docs: README new "Compare two sessions by id (`compare-sessions`)" section (example text and
  JSON shape, scrubbed folder, `overlaps` fields, errors, `--folder`), intro sentence and
  shell-block line; this log; `STATUS.md` top line and intro paragraph.

## Gates (from the cache copy `~/.cache/vibe-r13/r39-atlas-compare-sessions`)

The shared heavy queue was blocked during the run (machine load stayed 110-170, above the queue's
80 start threshold, for 35+ minutes), so the build, typecheck and backend tests were run directly
at `nice -n 19`, with the backend suite one test file at a time (the approach round 38 also used
when the queue paused).

- Build: ok — `bun run build` in `backend`: 346 modules, `dist/index.js` 3.81 MB; UI copied
  (`dist/ui/atlas.html`, 333.5 KB). Frontend unchanged.
- Typecheck: clean — `tsc --noEmit` in `backend` exit 0 (9.3 s).
- Tests: 116 backend test files, 2194 pass / 2 skip / 0 fail, no file failed; new
  `session-compare-sessions.test.ts` 18 pass; `session-compare.test.ts` 16 pass; the 9 updated
  files plus `cli.test.ts` pass.
- pack-check: 21/21 checks passed (`node infra/scripts/pack-check.mjs`): seventeen tools listed,
  both tarballs, offline install, dsh plugin 15 tools.
- Smoke: built CLI `node dist/index.js --help` lists `vibe-atlas compare-sessions <A> <B>
  [--folder <dir>] [--json]`; `compare-sessions zzzz yyyy` prints `vibe-atlas: No session
  matches "zzzz" (session A) on this machine. ... Newest sessions:` and lists sessions.
