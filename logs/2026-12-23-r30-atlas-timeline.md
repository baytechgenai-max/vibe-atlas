# Round 30 — activity timeline across agents (2026-12-23, branch r30/atlas-timeline)

Task: add one user-facing feature: an activity timeline across agents, as CLI `timeline [folder]
[--days N] [--agent <a>] [--json]`, an optional MCP tool `session_timeline`, tests, docs and this log.

## What landed

- `backend/src/activity-timeline.ts` (new): `buildTimeline(root, rows, { agent, days, now })` turns
  the folder's session rows into a chronological, day-grouped timeline. Each session is an
  interval `[start, end]` (start falls back to `modified`, end never precedes start) with agent,
  title, prompt count (`null` where the reader does not count prompts), tool calls, files changed
  (`edited + byCommands`), edited/created/byCommands counts, commands, areas, and `overlap` /
  `overlapsWith` for sessions of another agent whose intervals intersect. `--days N` keeps
  sessions whose interval intersects `[now - N days, now]`; `--agent` keeps one agent's sessions
  (overlaps are computed among the sessions shown). Days are local `YYYY-MM-DD` of the session's
  start, oldest first, sessions within a day by start. `timelineText` prints the day-by-day
  listing (time range, agent, prompts, files changed, commands, `[overlap: ...]`, title);
  `timeRange` shows a single clock when start and end match and the end date across midnight.
- Prompt counting: `ParsedSession.prompts` (optional) counted in `session-recap.ts`
  (`ClaudeTranscript`: user entries that pass `promptText`, not tool results / meta / sidechain /
  compact summaries, deduped by text) and `codex-session.ts` (`CodexTranscript`, also Open
  Interpreter: `user_message` events and user message items, excluding AGENTS.md and
  `<environment_context>`, deduped by timestamp + text). `SessionRow.prompts` is optional and
  added only when `listSessions` is asked for `promptCounts: true` (the timeline), so the
  `sessions` text and `--json` output are unchanged (recap-perf goldens). Other agents' readers
  leave it absent and the timeline shows `prompts -`.
- CLI: `timeline` command in `cli.ts` (`--days N`, `--agent <a>`, `--json`; `--days` requires a
  whole number 1..36500 and applies only to timeline; `--agent` now also allowed for timeline;
  `--open` still recap/sessions only) and `index.ts` (finds the folder's sessions, prefilters by
  transcript mtime for `--days`, reads git changes when the folder is a repo, prints text or
  JSON). Does not walk up to a nearest session folder: an empty folder prints
  `No agent sessions found for <folder>.` (JSON: `total: 0`, `days: []`).
- MCP: `session_timeline` in `server.ts`, following `session_recap`: `path`, `days`, `agent`;
  text only, counts/times/folders only (never prompts, command lines or file contents).
- Privacy: same as `sessions` — counts, times, areas and the title (the agent's own or made from
  the edits); no prompt text, command line or file content.
- Tests: `backend/tests/activity-timeline.test.ts` (10 tests: day grouping and overlap with a gap,
  `--days` window incl. a straddling session and future exclusion, `--agent` filter, text listing
  and privacy, empty timeline and filter wording, `timeRange` midnight, `prompts: null`, CLI flag
  parsing and errors, CLI empty folder text/JSON, CLI synthetic two-agent JSON shape and filters);
  `e2e.test.ts` tool lists and a `session_timeline` call; `token-budget.test.ts` and
  `infra/scripts/pack-check.mjs` tool lists (seven tools).
- Docs: README (new "Activity timeline across agents" section with example, MCP intro, MCP tools
  row, DeepSeek Harness tool list, verification tool count), `code/dsh-plugin/README.md` tool
  table, `STATUS.md` top line, this log. No `CHANGELOG.md` exists in this repository (none in
  history either), so none was added.

## Gates (all from the cache copy `~/.cache/vibe-r13/r30-atlas-timeline`)

- Build: ok (`bun run build` in `backend`: 330 modules, `dist/index.js` 3.57 MB, UI copied).
- Typecheck: backend clean (`tsc --noEmit`).
- Tests: backend 1946 pass / 2 skip / 0 fail (1948 across 99 files, `bun test --timeout 60000`).
  New `activity-timeline.test.ts`: 10 pass. Focused rerun of `recap-perf` (goldens unchanged),
  `activity-timeline`, `session-list`, `codex-recap`, `e2e` and `token-budget`: 93 pass / 0 fail.
- One golden failure seen on the first full run (`recap-perf` sessions `--json`): fixed by adding
  prompt counts to rows only when `listSessions` gets `promptCounts: true`, so `sessions` output is
  byte-identical to its golden.
