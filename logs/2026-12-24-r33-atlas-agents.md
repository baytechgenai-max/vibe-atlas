# Round 33 — which agents are on this machine (2026-12-24, branch r33/atlas-agents)

Task: add one user-facing feature: CLI `vibe-atlas agents [--json]` lists every agent Vibe Atlas
reads (from `AGENT_LABELS`, the same order), with the sessions found on this machine (all folders),
the newest session time (or `none`), and whether `setup --write` has a config entry for it (yes/no;
no paths with the home folder unexpanded — the output carries no paths at all, so the home folder
never appears). Text is an aligned table with a total line; JSON for scripting. Privacy: counts,
times and labels only — no titles, prompts or file paths.

## What landed

- `backend/src/agent-list.ts` (new):
  - `AGENT_LIST`: every agent in `AGENT_LABELS` order, without `auto`.
  - `findAllSessions(agent, env)` (in `sessions.ts`): the machine-wide walk `search` uses, with no
    cap — `newestSessionFolders(agent, env, ALL_FOLDERS)` (every folder each reader can name), then
    `findSessions([...new Set(dirs)], agent, env)` (the same per-agent lookup `sessions` and
    `timeline` use). Cursor's project folder names are lossy and its transcripts do not name their
    folder, so `findAllSessions("cursor")` calls the new `findAllCursorSessions(env)` in
    `cursor-session.ts`, which lists every `projects/*/agent-transcripts/<id>/<id>.jsonl` (sub-agents
    kept in `children`; `cwd` unset). Aider's history lives in each repository and nothing lists
    those repositories, so it finds none without a folder (as `search` documents).
  - `setupConfigTargets(agent, input, options)`: the config file(s) `setup --write` can write for
    that agent, built from `setup-write.ts`'s `target`/`configFile` table (its format, key, comment
    and keep rules come from the same `target`). Project and user files for cursor, opencode,
    mimocode, kilo, zed and continue (`--global`); Roo Code's project file plus each editor's
    global `mcp_settings.json`; Cline's shared 4.x file plus each editor's 3.x file; VS Code's
    `.vscode/mcp.json` and workspace-root `.mcp.json` (`--vscode-file root`); one file for the
    rest; none for Aider (no MCP client, setup writes nothing).
  - `hasSetupEntry(agent, { home, env, project, script })`: reads each existing candidate file and
    checks for a `vibe-atlas` entry with setup's own planners (`planJson`, `planToml`,
    `planVibeToml`, `planReasonixToml`, `planGooseConfig`, `planYaml`): `same` or `update` means
    yes, `add` (or a missing/malformed file) means no. OpenCode 2's `mcp.servers.vibe-atlas` form
    (`openCodeServersEntry`) counts too. No path is returned.
  - `buildAgentsReport({ env, home, project })`: one agent at a time (as `search` walks stores);
    per agent `{ agent, label, sessions, newest, config }` (`newest` is Unix ms of the newest
    session's last write, or `null`), plus `total`, `withSessions`, `withConfig`.
  - `agentsText(report)`: a heading line with the totals, then an aligned table
    (`agent`, `sessions`, `newest`, `config`; sessions and newest right-aligned, config
    left-aligned; `none` when no sessions; `yes`/`no`), a `Total` row (sessions, newest across all,
    `<n> yes`), and two notes explaining the columns. An empty machine lists every agent with
    `0`/`none`/`no` and `Total 0 none 0 yes`.
- CLI: `agents` in `cli.ts` (`command` union; `agents [--json]` takes no folder or other command's
  flags — `--agent`, `--days`, `--folder`, `--open`, `--limit`, `--prompts`, `--all`, `--html`,
  `--md`, `--session`, `--git` are refused as before; live mode off) and `index.ts` (returns
  before the store: no scan, no git, no map). `HELP` updated. No MCP tool.
- Privacy: counts, times and labels only. Text and JSON hold no title, prompt, command, transcript
  path or config path (the config column is just yes/no), so the home folder never appears.
- Tests: `backend/tests/agent-list.test.ts` (10 tests: flags and help; table alignment, `none` and
  the total row; empty report; CLI `--json` shape with two synthetic agents in two different
  folders and the rest none, config yes for Claude Code JSON and Codex TOML, `withConfig` count,
  privacy; CLI text table alignment and total line; empty machine all none; malformed config is no
  entry; Cursor's all-folders lookup ignoring a timestamp folder; setup config entry detection
  across JSON, TOML, Cursor project and user files, VS Code `servers`, OpenCode 2's form and a
  malformed file; `setupConfigTargets` files for Claude Code, Cursor, VS Code, Cline and Aider).
- Docs: README new "Which agents are on this machine (`agents`)" section with example output and
  a `agents` line in the sessions shell block, plus a bullet in the feature list; CLI `HELP`;
  `STATUS.md` top line; this log. No `CHANGELOG.md` exists in this repository (none in history
  either; round 32 noted the same), so none was added.

## Gates (all from the cache copy `~/.cache/vibe-r13/r33-atlas-agents`)

- Build: backend bundle built (`bun build src/index.ts`, `dist/index.js` 3.66 MB); the UI bundle
  was copied from the main checkout's `frontend/dist/index.html` (frontend unchanged).
- Typecheck: backend clean (`tsc --noEmit`).
- Tests: full backend suite `2032 pass / 2 skip / 0 fail` (2034 across 105 files,
  `--timeout 60000`, 98.89 s, via `heavy.sh atlas`), on the final code; new `agent-list.test.ts`:
  10 pass. Focused run of `cli`, `agent-list`, `session-list`, `activity-stats`,
  `activity-timeline`, `session-compare`, `setup-write`, `setup-write-goose`: 333 pass / 0 fail
  on the 9-test version, then `agent-list.test.ts` 10 pass and the full suite above. Main carried
  104 test files before this change; this adds one.
- Manual check: built bundle run with `node backend/dist/index.js agents [--json]` on a scratch
  HOME with synthetic Claude Code, Codex and Cursor sessions and configs showed the expected
  counts, newest times, `yes`/`no` and aligned table.

## Limits

- Sessions are counted where a reader can name the folder: Aider (history only inside a
  repository) shows `none` without a folder; Cursor's are counted from all its project folders
  (its `cwd` is not recoverable). Machine-wide counting walks each agent's store once; on a
  machine with very large histories `agents` takes longer than an empty one (0.3 s empty here).
- `config` means a `vibe-atlas` entry in the files `setup --write` edits for that agent from the
  current folder (project + user files where setup has both). A hand-written entry under a
  different key or an entry only in another project's file is not counted.
