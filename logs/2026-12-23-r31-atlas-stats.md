# Round 31 — per-agent activity stats for a folder (2026-12-23, branch r31/atlas-stats)

Task: add one user-facing feature: per-agent activity totals for a folder, as CLI
`stats [folder] [--days N] [--agent <a>] [--json]`, an optional MCP tool `session_stats`, tests,
docs and this log.

## What landed

- `backend/src/activity-stats.ts` (new): `buildStats(root, rows, { agent, days, now })` sums the
  folder's session rows (the same `listSessions` rows as `timeline`, with
  `promptCounts: true`) per agent: sessions, prompts (summed where the reader counts them, `null`
  where it does not), files changed (`edited + byCommands`), commands, active days (distinct local
  days the agent's sessions started on), first activity (earliest start), last activity (latest
  end), average session length (`end - start` mean, rounded) and total session ms. Agents are
  ordered busiest first (sessions, then files changed, commands, agent id); `totals` holds the
  sums (active days are the distinct union; average is over all sessions shown), and
  `busiestAgent` is the first agent (`null` when empty). `--days N` uses the timeline's window
  (sessions whose interval intersects `[now - N days, now]`); `--agent` keeps one agent's
  sessions. `statsText` prints an aligned table (`agent`, `sessions`, `prompts`, `files changed`,
  `commands`, `active days`, `first activity`, `last activity`, `avg session`), a `Total` row, the
  busiest agent and a short footer; empty folders print `No agent sessions found for <folder>.`
  with the same filter wording as `timeline` (JSON: `total: 0`, `agents: []`,
  `busiestAgent: null`, zero/null totals).
- Shared: `intervalOf` in `activity-timeline.ts` is exported (unchanged behaviour) and reused by
  `activity-stats.ts` so both commands agree on a session's `[start, end]`.
- CLI: `stats` command in `cli.ts` (`--days N` 1..36500, now allowed for `timeline` and `stats`;
  `--agent` allowed for `recap`, `sessions`, `timeline` and `stats`; `--open` still
  recap/sessions only; `--prompts`/`--limit`/`--all` still sessions only) and `index.ts` (finds
  the folder's sessions, prefilters by transcript mtime for `--days`, reads git changes when the
  folder is a repo, prints text or JSON). Does not walk up to a nearest session folder, like
  `timeline`.
- MCP: `session_stats` in `server.ts`, following `session_timeline`: `path`, `days`, `agent`;
  text only.
- Privacy: counts and times only — no prompt text, command line, file path or title in text or
  JSON.
- Tests: `backend/tests/activity-stats.test.ts` (10 tests: per-agent sums, active days, first/last
  activity, average session length, totals equal the sum of agents, busiest agent; `--days` window
  incl. a straddling session; `--agent` filter; aligned text table and privacy; empty folder and
  filter wording; `prompts: null` for readers that do not count prompts; busiest tie-breaks; CLI
  flag parsing and errors; CLI empty folder text/JSON; CLI synthetic two-agent JSON shape, totals
  equal the sum, `--days` and `--agent` filters); `e2e.test.ts` tool lists (eight tools) and a
  `session_stats` call; `token-budget.test.ts` and `infra/scripts/pack-check.mjs` tool lists;
  `activity-timeline.test.ts` error-message assertion updated for `--days` applying to `timeline`
  and `stats`.
- Docs: README (new "Activity stats per agent (`stats`)" section with example, MCP intro, MCP
  tools row, DeepSeek Harness tool list, verification tool count eight), `code/dsh-plugin/README.md`
  tool table, `STATUS.md` top line, this log. No `CHANGELOG.md` exists in this repository (none in
  history either), so none was added.

## Gates (all from the cache copy `~/.cache/vibe-r13/r31-atlas-stats`)

- Build: backend bundle built (`bun build src/index.ts`, `dist/index.js` 3.58 MB); the UI bundle
  was copied from the main checkout's `frontend/dist/index.html` (frontend unchanged).
- Typecheck: backend clean (`tsc --noEmit`).
- Tests: first full run 1956 pass / 2 skip / 1 fail (1959 across 100 files, `--timeout 60000`,
  192 s): the one failure was `session-commits.test.ts` ("in a linked worktree, the agent's commit
  there counts...") whose `git add` got SIGTERM when heavy.sh paused the job under load
  (`heavy.sh: load 131 > 120, paused atlas job` / `killed 1 dangling process`); rerun alone it is
  9 pass / 0 fail. New `activity-stats.test.ts`: 10 pass. Focused run of `activity-stats`,
  `activity-timeline`, `session-list`, `token-budget`: 40 pass / 0 fail; `e2e.test.ts`: 44 pass /
  0 fail. A second full run was started under very high machine load (load 130+): heavy.sh paused
  and resumed it several times and `setup-write.test.ts`'s built-CLI test timed out (457 s), so it
  was stopped; no source changed between the two runs.
