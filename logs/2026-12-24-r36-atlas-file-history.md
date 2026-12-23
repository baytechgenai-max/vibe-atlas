# Round 36 — who touched this file, and when (2026-12-24, branch r36/atlas-file-history)

Task: add one user-facing feature: CLI `vibe-atlas file-history <path> [--folder F] [--agent A]
[--json]` and MCP tool `file_history` — for a file path (full path suffix, basename, or directory
prefix), list every session across all agents that touched it, oldest first: agent, session
time, title/id, edited or read only (or changed by a command), and the session's recorded prompt
when it names the file; summary line with session and agent counts and first/last touched; JSON
object; a clear no-match message with exit 0.

## What landed

- `backend/src/activity-file-history.ts` (new):
  - `normalizeFileQuery(query, root, home)` expands `~/`, turns an absolute path inside the
    folder into a relative one, drops `./` and repeated slashes, records whether the query is a
    directory (`dirOnly`, including a trailing `/` or the folder itself), and marks an absolute
    path outside the folder `outside` (matches nothing).
  - `matchesFile(file, query)` matches a full path suffix (`api/a.ts` → `src/api/a.ts`), a
    basename (case-sensitive), or a directory prefix (`src/api` matches files under it, not a
    sibling like `src/apix.ts`); a query ending in `/` matches only files under it.
  - `buildFileHistory(root, rows, { path, agent, home })` lists every session that touched a
    matched file, oldest first, as `{ id, agent, start, end, title, action, edits?, added?,
    removed?, created?, deleted?, lastEdited?, files, prompts }`: `action` is `edited` (an edit
    tool changed it in the folder, from `fileEdits`), `read` (read there but never edited, from
    `readOnly`) or `changed` (changed by a shell command, from `files` + git); `prompts` holds the
    session's recorded prompt when it names a matched file (masked, collapsed, at most 100
    characters; the readers keep only a session's first prompt, the one `sessions --prompts` and
    `search` show, so that is the one checked); `files` are the matched paths (scrubbed). The
    result is `{ root, path, agent, total, agentCount, agents, firstTouched, lastTouched,
    sessions, ms }`; `agents` are in first-touch order; `firstTouched` is the earliest session
    start and `lastTouched` the latest session end (null when nothing matched).
  - `fileHistoryText(history, folderName)` prints the summary line (`File history for <path> in
    <folder>[ for <Agent>]: N sessions, M agents, first touched …, last touched …`), then the
    sessions oldest first (time, agent, action with edit count, id, title; a `prompt:` line for
    each matching prompt; a `files:` line when a directory query matched more than one file) and
    two notes. No match prints `No session touched <path> in <folder>.` (exit 0).
  - Privacy: counts, times, titles and file paths only, plus the masked prompt snippet. The
    query, titles, prompts and matched files pass `scrub` (home folder written `~`, secrets
    masked); the prompt is first shortened with `shortText` (secrets masked, whitespace collapsed,
    ~100 characters).
- `backend/src/types.ts`: `SessionRow.readOnly?` (files read in the folder but never edited).
- `backend/src/session-list.ts`: `listSessions(..., { fileReads: true })` adds each row's
  `readOnly` (the recap's read-only files), and `promptMax` sets the prompt length for
  `prompts: true` (default 80). Both off by default, so the sessions list is unchanged.
- CLI: `file-history <path>` in `cli.ts` (`command` union, `filePath`, positional dispatch,
  `--folder` now also applies to it, `--agent` now also applies to it, live off, `HELP` entry)
  and `index.ts`: reads the folder's sessions once with `listSessions` (`fileEdits: true`,
  `paths: true`, `fileReads: true`, `prompts: true`, `promptMax: PROMPT_SNIPPET_MAX`, git when it
  is a repo), builds the history and prints text or `--json` (the structured object). No walk up
  to a nearest session folder, like `files`, `digest` and `report`. The `--agent` and `--folder`
  "applies only to" messages now name `file-history`; their assertions in the existing tests were
  updated to the merged messages (`activity-digest`, `activity-report`, `activity-files`,
  `activity-stats`, `agent-list`, `session-compare`).
- MCP: `file_history` in `server.ts` (model-facing, read-only): takes `file` (1..4096 chars,
  non-blank), optional `path` and `agent`; returns the text plus `structuredContent`. The tool
  lists in `e2e.test.ts` (stdio and HTTP) and `token-budget.test.ts`, and the HTTP tool count
  (`10` → `11`), were updated.
- Tests: `backend/tests/activity-file-history.test.ts` 13 pass: matching rules (suffix, basename
  and case sensitivity, directory prefix and trailing slash, absolute inside/outside the folder,
  `~`, `./`); two agents touching the same file oldest first; edited vs read only vs changed by a
  command; basename match; directory prefix and matched files; `--agent`; home `~`, secret masking
  and the ~100-character prompt; text summary, order and notes; CLI flags, text, `--json` key
  order, `--agent`, directory prefix, no-match message (exit 0) and empty folder; an in-process
  MCP `file_history` call (text, structured data, `--agent`, no match, blank `file` refused).
- Docs: README (new "Who touched a file, and when (`file-history`)" section with example output
  and JSON shape, a shell line, a sentence in "What a recap tells you", a `file_history` row in
  the MCP tools table), `STATUS.md` top line, this log. No `CHANGELOG.md` exists in this
  repository (none in history either), so none was added (as in rounds 30-35).

## Gates (all from the cache copy `~/.cache/vibe-r13/r36-atlas-file-history`)

- Build: ok (`bun run build` in `backend`: 340 modules, `dist/index.js` 3.72 MB, UI copied from
  the main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: clean (`tsc --noEmit` in backend; frontend unchanged).
- Tests: backend 2089 pass / 2 skip / 0 fail (2091 across 109 files, `bun test --timeout 60000`,
  66.85 s via `heavy.sh`; baseline on main was 2076 pass / 2 skip / 2078 across 108 files, so the
  13 new tests are the whole delta); new `activity-file-history.test.ts` 13 pass / 0 fail; focused
  run of `activity-file-history`, `cli`, `activity-files`, `activity-digest`, `activity-report`,
  `activity-stats`, `activity-timeline`, `agent-list`, `export-doc`, `session-compare`,
  `session-search`, `token-budget`: 158 pass / 0 fail; `e2e.test.ts` 45 pass / 0 fail.
- Smoke: built CLI `node dist/index.js file-history a.ts --folder <repo>` on a synthetic Claude
  Code session printed the summary line, the session (edited, 1 edit, title, prompt line) and the
  two notes; `file-history nope.ts --json` printed the empty object (`total: 0`, `agents: []`,
  `firstTouched: null`, `sessions: []`) and exited 0.
