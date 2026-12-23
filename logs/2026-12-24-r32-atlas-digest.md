# Round 32 — activity digest across agents (2026-12-24, branch r32/atlas-digest)

Task: add one user-facing feature: a period report of what happened across agents, as CLI
`digest [folder] [--days N] [--agent <a>] [--json]` (default the last 7 days), an optional MCP
tool `session_digest`, tests, docs and this log.

## What landed

- `backend/src/activity-digest.ts` (new): `buildDigest(root, rows, { agent, days, now, top })`
  turns the folder's session rows into a period report. Sessions are the same rows `timeline` and
  `stats` use (`listSessions({ promptCounts: true, paths: true })`); `--days N` (default 7) keeps
  sessions whose interval intersects `[now - N days, now]`, `--agent` keeps one agent's, and a
  session is grouped under the local day it started, oldest first. Each day carries its sessions
  (agent, start/end, title, prompt count or `null`, files changed, commands, and the sorted
  `files` the session touched) and `files` (the day's files touched, union, sorted). Per-agent
  totals and `totals` come from `buildStats`, so they agree with `stats` and equal the sums;
  `topFiles` counts the sessions that touched each file (`touches`), with the agents that did,
  most touched first then path, top 10 by default. JSON also carries `windowDays`, `from` and
  `to` (the window's Unix ms bounds) and `total`. `digestText` prints compact Markdown-ish
  sections: an intro line, `## <date> (<n> sessions)` with one `-` line per session and
  `Files touched: ...`, `## Totals by agent` with a `- Total:` line, `## Top files`, and a short
  footer; an empty result prints `No agent sessions found for <folder> in the last 7 days.`
  (with the agent filter when given; JSON: `total: 0`, `days: []`, `agents: []`,
  `topFiles: []`).
- Files touched: `ListOptions.paths` in `session-list.ts` adds `SessionRow.files` (optional, only
  with `paths: true`, so `sessions` text and `--json` goldens are unchanged): files edited in the
  folder plus files its shell commands changed (from git), sorted. `commandFilesFor` is split out
  of `countFor` (same rules, returns the paths and the risky count; `countFor` wraps it), so the
  digest's files are exactly the files counted as `filesChanged` (`edited + byCommands`).
- CLI: `digest` command in `cli.ts` (`--days N` 1..36500, default 7 for `digest`; `--agent` also
  allowed for `digest`; error messages now say `timeline, stats and digest` and
  `recap, sessions, timeline, search, stats and digest`) and `index.ts` (finds the folder's
  sessions, prefilters by transcript mtime for the window, reads git changes when the folder is a
  repo, prints text or JSON). Does not walk up to a nearest session folder, like `timeline` and
  `stats`.
- MCP: `session_digest` in `server.ts`, following `session_timeline` and `session_stats`: `path`,
  `days` (default 7), `agent`; text only.
- Privacy: counts, times, titles and file paths only — no prompt text, no command line, no file
  contents in text or JSON.
- Tests: `backend/tests/activity-digest.test.ts` (11 tests: day grouping with per-day sessions
  and files, totals per agent and top files on a synthetic 3-day, two-agent fixture; totals equal
  the sums of the agent rows and of the days; default 7-day window and `--days` filter incl. a
  straddling session; `--agent` filter; Markdown-ish text and privacy; empty digest text/JSON and
  filter wording; `prompts: null` for readers that do not count prompts; `listSessions paths: true`
  adds edited and command-changed files from git while default rows have none, and the digest
  picks them up; CLI flag parsing, default 7 days and errors; CLI empty folder text/JSON; CLI
  synthetic 3-day JSON shape, totals equal sums and `--days`/`--agent` filters against the real
  clock); `e2e.test.ts` tool lists (ten tools, eight model-facing) and a `session_digest` call;
  `token-budget.test.ts` and `infra/scripts/pack-check.mjs` tool lists; `activity-timeline.test.ts`
  and `activity-stats.test.ts` CLI error-message assertions updated.
- Docs: README (new "Activity digest across agents (`digest`)" section with example, MCP intro,
  MCP tools row, DeepSeek Harness tool list, verification tool count ten),
  `code/dsh-plugin/README.md` tool table and counts (eight tools), `docs/architecture.md` tool
  list, `STATUS.md` top line, this log. No `CHANGELOG.md` exists in this repository (none in
  history either), so none was added.

## Gates (all from the cache copy `~/.cache/vibe-r13/r32-atlas-digest`)

- Build: backend bundle built (`bun run build`: 333 modules, `dist/index.js` 3.60 MB); the UI
  bundle was copied from the main checkout's `frontend/dist/index.html` (frontend unchanged).
- Typecheck: backend clean (`tsc --noEmit`).
- Tests: two full runs of the suite (`bun test --timeout 60000`):
  - First run (before the last edit, which only replaced the literal `7` with the
    `DEFAULT_DIGEST_DAYS` constant): 1986 pass / 2 skip / 1 fail (1989 across 102 files,
    200.85 s). The one failure was `live-watch.test.ts` ("poll mode ... an edit, a new file and a
    deletion pulse") timing out at 60 s while heavy.sh paused the job under machine load; rerun
    alone it is 18 pass / 0 fail in 2.29 s.
  - Second run (final source): 1986 pass / 2 skip / 1 fail / 1 error (1989 across 102 files,
    166.85 s). heavy.sh paused the job at load 121; `qoder-recap.test.ts` ("a metadata-first
    transcript ... is listed, recognized and read") timed out at 60 s and its next assertion
    threw as the unhandled error; rerun alone it is 30 pass / 0 fail in 0.46 s.
  - New `activity-digest.test.ts`: 11 pass. Focused run on the final source of
    `activity-digest`, `activity-timeline`, `activity-stats`, `session-list`, `command-changes`,
    `session-commits`, `token-budget` and `e2e`: 121 pass / 0 fail (23.31 s).
