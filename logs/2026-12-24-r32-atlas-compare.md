# Round 32 — compare two sessions (2026-12-24, branch r32/atlas-compare)

Task: add one user-facing feature: compare two sessions of a folder side by side, as CLI
`vibe-atlas compare <A> <B> [--folder <dir>] [--json]`, with tests, docs and this log.

## What landed

- `backend/src/session-compare.ts` (new):
  - `loadCompareSide(session, { root, roots, git, env })` reads one session the way `recap` and
    MCP `session_recap` do: `loadSession` with the agent's own parser (title from the transcript
    for Claude Code, from `codexTitles` for Codex / Open Interpreter, else `editsTitle`),
    `buildRecap(parsed, roots)`, `attachCommandChanges` when the folder is a git repository and
    `noGitCommandChanges` otherwise. The folder is the session's `cwd`, resolved with `realpath`.
  - `buildCompareSide(parsed, recap, ownTitle?, folder?)` makes one side: `id`, `agent`, `title`
    (masked and cut to 60 characters with `shortText`), `folder`, `start`, `end`, `prompts`
    (`null` where the reader does not count them), `edited` (files edited in the folder, relative,
    sorted), `byCommands` (files git saw change during the session that no edit tool touched,
    sorted; `byCommandsNote` says why when not counted), `commands` (run tool calls),
    `commandList` (distinct command lines, secrets masked with `redactSecrets` and at most 90
    characters with `commandSnippet`, in first-run order) and `riskyCommands` (`{ command,
    reason }`, masked; commands that never ran are skipped as in a recap, duplicates by reason and
    command dropped).
  - `compareSides(a, b)` returns `{ a, b, diff }`: `files`, `byCommands` and `commands` split into
    `{ onlyA, onlyB, both }`; `prompts: { a, b, difference }` (A minus B, `null` when either side
    is unknown); `sameSession`, `sameAgent`, `sameFolder` (case-folded on macOS and Windows),
    `continuation` (a different session of the same agent in the same folder), `later` (`"a"` or
    `"b"`, the one that started later, when one continues the other) and `identical` (no file,
    command or prompt differences).
  - `compareText(result, folderName?)`: two aligned blocks (A, then B; labels padded to the
    longest, values and list items in one column) for agent/id, title, folder, time range,
    prompts, files edited, files by commands, commands run and risky commands (masked, with
    reasons), then `Differences`: files edited only in A / only in B / in both, files changed by
    commands the same way, commands only in A / only in B, `prompts: ...` and `continuation: ...`
    wording; `No differences: ...` when identical; notes when files changed by commands were not
    counted and the privacy footer.
- Shared: `riskyPart` in `session-recap.ts` is now exported (unchanged behaviour) so compare
  masks a risky command at the same spot a recap does.
- CLI: `compare` in `cli.ts` (`compare: [string, string]`; two positional session refs — a number
  from `vibe-atlas sessions`, an id, a 4+ character id prefix or a transcript path, as `recap`
  takes; `--folder` now applies to `search` and `compare`; `--json`; `--agent`, `--days`,
  `--open`, `--session`, `--prompts`, `--all`, `--limit` still refused) and `index.ts`:
  `findSessions` / `pickSession` (all agents, as `recap`), the nearest folder above with sessions
  when `--folder` is a subfolder (as `recap`), `loadCompareSide` for both, prints text or JSON.
  No MCP tool.
- Privacy: paths, counts and masked commands only; prompt text, tool outputs and file contents
  never appear in text or JSON. Commands in `commandList`, `riskyCommands` and the difference
  list are secrets-masked.
- Tests: `backend/tests/session-compare.test.ts` (16 tests: pure diff — overlapping and unique
  files, byCommands and commands, prompt difference, continuation and `later`; identical
  sessions, same session twice; prompt counts `null` for readers that do not count them;
  continuation needs same agent and same folder, path case folding; `buildCompareSide` from a
  transcript — deduped masked commands, risky commands, a refused command not counted as risky,
  no prompt text or outputs; `loadCompareSide` with and without git; text — aligned blocks,
  difference list, masking, identical and other continuation/prompt wording, non-git note; CLI
  flags and errors; CLI JSON `{ a, b, diff }` shape with synthetic two-session repo and git
  command changes; CLI text; numbers and prefixes and default `--folder`; identical via CLI;
  different folder not a continuation; unknown id, out-of-range number and empty folder errors;
  `--folder` in a subfolder uses the nearest folder above).
- Docs: README new "Compare two sessions (`compare`)" section with example output, a `compare`
  line in the sessions shell block; CLI `HELP`; `STATUS.md` top line; this log. No
  `CHANGELOG.md` exists in this repository (none in history either), so none was added.

## Gates (all from the cache copy `~/.cache/vibe-r13/r32-atlas-compare`)

- Build: backend bundle built (`bun build src/index.ts`, `dist/index.js` 3.60 MB); the UI bundle
  was copied from the main checkout's `frontend/dist/index.html` (frontend unchanged).
- Typecheck: backend clean (`tsc --noEmit`).
- Tests: full backend suite `1991 pass / 2 skip / 0 fail` (1993 across 102 files,
  `--timeout 60000`, 98.09 s on the final code, via `heavy.sh atlas`; an earlier run before the
  last one-line text tweak had the same counts in 144.59 s); new `session-compare.test.ts`: 16
  pass. Focused run of `cli`, `session-list`, `activity-stats`, `activity-timeline`: 58 pass / 0
  fail; `session-compare` + `cli` on the final code: 42 pass / 0 fail. Main already carried
  `session-search.test.ts` (18 tests, from round 30) which round 31's cache copy lacked, so
  before this change main had 101 test files and 1977 tests.
