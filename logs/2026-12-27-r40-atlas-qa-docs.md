# Round 40 — documentation claims audit (2026-12-27, branch `r40/atlas-qa-docs`)

Task: compare `README.md`, `STATUS.md`, `docs/*`, `docs/launch/*`, `backend/README.md`,
`infra/README.md` and `code/dsh-plugin/README.md` with the code — the command list and flags, the
tool count (17 total, 15 in the dsh plugin), agent lists, and every example output — and fix stale
or wrong statements. Docs only; no code changes.

## What was checked

- **Command list and flags** against `backend/src/cli.ts` (`HELP`, `parseArgs`): every command in
  `CliOptions` (26: serve/stdio/http, scan, open, recap, sessions, timeline, search, stats, heatmap,
  files, file-history, export, digest, report, weekly, overlaps, compare, compare-sessions,
  compare-folders, commands, compare-agents, agent-report, agents, projects, doctor, setup) parses
  and appears in `HELP`; every `--flag` the README mentions is in `parseArgs`; the `--html`/`--md`
  and `--json` exclusions for export, digest, report, search, timeline and weekly, `--csv` for
  `sessions` only, `--limit` 1-100 for commands / projects / agent-report (defaults 20 / 20 / 10),
  `--min-agents` 2-10, `--days` defaults (7 for digest and weekly; 30 for heatmap, report, overlaps,
  compare-folders, commands, compare-agents, projects; all time for agent-report, timeline, stats,
  files), the quoted refusal messages (`--json, --html and --md each write the search results /
  timeline / digest / report ...; use one.`), the defaults and caps in the activity modules
  (`DEFAULT_*`, `MAX_*`: 25 sessions and 25 MB for machine-wide search, 90-character examples,
  60-character titles, 80-character prompts), and the `--agent` values (the `claude`,
  `claude-code` and `mimo` aliases plus the 36 agent ids) and `setup --write` targets (37 agents,
  plus the `claude` alias): every accepted value checked with `parseArgs`.
- **Shell-completion lists:** the repository has no shell-completion script (`compgen` / `compdef`
  / `complete -` / zsh completion: no hits in `backend/`, `infra/`, `code/`, `tools/` or git
  history). The completion-like lists are the pipe-separated `--agent` lists and the `setup
  --write` lists in `HELP`, the README and the error messages; they were compared with the parser
  (see below for `HELP`).
- **Tool count:** `backend/src/server.ts` registers 17 tools — 15 model (`show_atlas`,
  `highlight_files`, `get_hotspots`, `session_recap`, `session_timeline`, `search_sessions`,
  `file_history`, `session_stats`, `session_digest`, `agent_overlaps`, `compare_folders`,
  `top_commands`, `compare_agents`, `activity_heatmap`, `projects`) and 2 view-only (`atlas_data`,
  `file_preview`). `code/dsh-plugin/launch.js` adds `--no-app-tools` unless `appTools: true`, so
  the dsh plugin offers 15. Checked against the README MCP tools table (17 rows), the README MCP
  paragraph, the README DeepSeek Harness paragraph, the dsh-plugin README table (15 rows),
  `backend/README.md` (17 rows), `docs/architecture.md`, `docs/launch/README.md`, and `pack-check`
  (`tools/list: seventeen tools`).
- **Agent lists:** all comma lists and `--agent ...` pipe lists in the README, dsh-plugin README,
  `backend/README.md`, `docs/live-mode.md` and `docs/launch/*` were compared with `AGENT_LABELS`
  (36 agents) and the CLI; the recap agent table has 36 rows.
- **Example outputs:** every `text` block in `README.md` was compared with the renderers
  (`sessionsText`, `timelineText`, `statsText`, `heatmapText`, `filesText`, `fileHistoryText`,
  `exportMarkdown`, `digestText`, `reportMarkdown`, `overlapsText`, `compareFoldersText`,
  `commandsText`, `weeklyText`, `compareAgentsText`, `agentReportText`, `compareText`,
  `compareSessionsText`, `agentsText`, `projectsText`, `doctorText`) — headers, column alignment,
  notes and footers — and against the synthetic fixtures of the matching tests; the JSON key sets
  quoted in the README (`files`, `file-history`, `export`, `overlaps`, `compare-folders`,
  `compare-agents`, `agent-report`, `compare`, `compare-sessions`, `agents`, `projects`, `doctor`,
  `commands`, `weekly`, `report`, `digest`, `heatmap`) were checked against the interfaces and the
  built CLI's `--json` output. 98 `node .../backend/dist/index.js` example lines were extracted from
  the README's `sh` blocks and run in a scratch git project with a scratch `HOME` (two start a
  browser page and were not started); the clone-relative quick-start lines were run from the
  clone.
- `.github/workflows/ci.yml`, `action.yml`, `infra/scripts/pack-check.mjs` and the agent lists; all
  relative links and assets in the docs exist.
- **`CHANGELOG.md`:** there is none in the repository, and none ever existed in its git history
  (`git log --all --name-only | grep -i changelog` is empty). `STATUS.md`'s iteration log and
  `logs/` are the change record.
- `docs/HOST_RUNS.md` and `docs/launch-plan.md` are dated records (the tool count of 6 tools in the
  2026-12-20 run was correct then); no changes.

## Fixed

`README.md`
1. The "Which agents `recap` reads" table was split into two tables by a blank line before the
   Amazon Q CLI row (Amazon Q CLI and Codebuff rendered without a header): blank line removed.
2. The MiMo Code reader bullet appeared twice (once after OpenCode, once between Kilo Code and
   Aider): removed the short duplicate.
3. The Codewhale reader bullet appeared twice; one copy was glued to the end of the Deep Code CLI
   line (`summary`.- **Codewhale:** ...`): the glued copy removed, the standalone bullet kept.
4. The MCP paragraph named 13 of the 15 model tools: added `file_history` and `activity_heatmap`
   (the table already listed all 17).
5. Verification table: "Inline in chat (our test host only)" → also the robot runs in MCP
   Inspector 2.20.0, Open WebUI 0.14.3 and MCPJam CLI 7.5.0 (`docs/HOST_RUNS.md`); DeepSeek Harness
   row → `dsh-check.mjs` on `dsh` 0.2.3-alpha.4 and 0.3.0-rc.4 (17/17; plugin 4/4), plus the
   2026-12-05 `dsh plugin add` runs.
6. npx bundle 3.9 → 3.98 MB (`dist/index.js` 3,830,185 B + `ui/atlas.html` 343,059 B); UI gzip
   about 97 → 98 KB; `ui-check-live.mjs` added to the check list in Development.
7. Search: machine-wide it reads the newest 25 sessions overall (found in each agent's newest 25
   folders), not 25 sessions per agent (two places).

`code/dsh-plugin/README.md`
- The server package is ~930 KB (was "~600 KB"; `pack-check.mjs`: 931 KB packed, 5 files).
- The `dsh-check --plugin` run offered the fifteen tools to the model (was "the eight tools"; eight
  existed on 2026-12-20).

`backend/README.md`
- ~920 KB → ~930 KB tarball.

`docs/architecture.md`
- MCP Apps host: "tested: our infra/host-check only" → our host, and by a robot in MCP Inspector
  and Open WebUI (`docs/HOST_RUNS.md`).
- Security boundaries: the old sentence said the MCP HTTP transport "allows CORS"; it sends CORS
  only to origins named with `--allow-origin` (none by default; other browser origins get 403) and
  allowing one turns on the bearer token.
- 60,000-candidate ceiling → 250,000 (`MAX_CANDIDATES` in `scanner.ts`); poll stop rule (three
  failures in a browser, the first failure in a host, then Resume).

`docs/launch/`
- `README.md` shared facts: 15 model tools (was 3); Windows now also runs the release rehearsal
  and the GitHub install in CI; local suite count added (2,317 pass / 2 skip / 0 fail, 122 files).
- `show-hn.md`: `recap` reads 36 agents (was "Claude Code or Codex"); inline view runs in MCP
  Inspector and Open WebUI (not "only our own test host"); supported-agents answer updated.
- `x-thread.md`: post 4 names Claude Code, Codex, Cursor + 33 more; posts 4 and 6 back under 280
  characters (post 6 was 295).
- `reddit.md`: `claude mcp add --scope user ...` (without `--scope user` the entry is filed under
  the current folder).
- `checklist.md`: A4 notes the GitHub org is named (2026-12-20).

`infra/README.md`
- The CI workflow is at `.github/workflows/ci.yml` (the "copy it when this becomes its own
  repository" line was stale); lists what each job runs.

`STATUS.md`
- Removed the duplicate "Unit / e2e" and "Browser" rows in "Status at a glance" (the round-39 docs
  merge had left the older copies, one without the round-39 a11y QA line, in place).
- Build row: UI 343.06 kB / 98.22 kB gzip (after the round-39 view QA), UI 335.0 KB,
  `dist/index.js` 3.83 MB.
- Release row: the `GITHUB-ORG-TBD` placeholder is gone (both packages and
  `infra/registry/server.json` point at `baytechgenai-max`); pack-check 21/21 on `main` (tarballs
  931 KB / 9.0 KB).
- Unit / e2e row: 2,317 pass / 2 skip / 0 fail across 122 files (2,319 tests).
- "What it is": inline host sentence now includes the robot host runs.
- Launch kit row: registry entry points at `baytechgenai-max/vibe-atlas`.
- Open issue 9: 60,000 → 250,000 candidate ceiling.
- Roadmap 5: org named and workflows already in `.github/`.
- New "Updated:" line, iteration log entry and this log.

## Found, not fixed (code, not docs)

- `HELP`'s two `--agent` lists (the `recap` and `sessions` lines in `backend/src/cli.ts`) still
  omit `reasonix`; `parseArgs` accepts it and the error message names it (reported in round 39,
  still open). Every other list in `HELP`, the README and the error messages matches the parser.
- `STATUS.md` has a few duplicated "Updated:" header lines from earlier merges (round 39 parser
  and perf lines), left as they are.

## Gates (from `~/.cache/vibe-r13/r40/atlas-qa-docs`, 2026-12-27, `nice -n 19`)

- `bun run build`: ok. Frontend Vite: `dist/index.html` 343.06 kB, gzip 98.22 kB; backend: 350
  modules, `dist/index.js` 3.83 MB, UI copied `dist/ui/atlas.html` 335.0 KB.
- `bun run typecheck`: clean (backend + frontend).
- `cd backend && bun test`: **2,317 pass / 2 skip / 0 fail** across 122 files (2,319 tests, 34,139
  `expect()` calls, 143 s). One run had one failure: `compare-sessions: CLI > --folder: numbers,
  prefixes, paths ...` hit bun's 5 s timeout (5,752 ms) at load 50-80; the file passed on rerun
  (18/18, 6.5 s) — a flake under load, not a code change.
- `node infra/scripts/pack-check.mjs`: **21/21 checks passed** (server tarball 931 KB, 5 files;
  dsh plugin 9.0 KB, 8 files; `tools/list`: seventeen tools).
- `node infra/scripts/recap-check.mjs` (no CDP port): **286/286 checks passed**.

Not rerun: CI, the browser suites (`ui-check*`, `ui-check-live`, `ui-check-a11y`), the host checks,
consent check, dsh check, web-demo check, quickstart check (needs `npm ci` in a checkout) and
`git-install-check.mjs` (needs network).
