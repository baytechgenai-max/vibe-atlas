# Round 34 — doctor: is my setup healthy? (2026-12-24, branch r34/atlas-doctor)

Task: add one user-facing feature: CLI `vibe-atlas doctor [dir] [--json]` checks every agent's
setup config and the data folder, with tests, docs and this log.

## What landed

- `backend/src/doctor.ts` (new):
  - `buildDoctorReport({ home, env, project, script })` checks every agent in `WRITE_AGENTS` (36,
    in setup's table order; Aider has no MCP client, so setup writes nothing for it and it is
    skipped with a note). For each agent it reads the config file(s) `setupConfigChoices` names
    for it (the same table `setup --write` and `agents` use: project and user files where setup
    has both, Cline's shared and editor files, Roo Code's editor storage files, VS Code's two
    files, one file for the rest) and reports:
    - `ok`: a file exists, parses, has a `vibe-atlas` entry, and the entry starts something that
      exists;
    - `missing-config` (text: `missing config`): none of the agent's files exists;
    - `entry-missing` (text: `entry missing`): a file exists and parses but has no `vibe-atlas`
      entry (an empty file counts here: setup fills it in);
    - `broken-entry` (text: `broken entry`): a file does not parse as the JSON/JSONC/TOML/YAML
      setup edits it as (its planner throws), its entry is not a stdio server (no command, bad
      args, a remote URL), or the command/arguments name a path that no longer exists.
    An `npx` line is fine (and `cmd /c npx` on Windows); a bare command name (`node`, `vibe-atlas`)
    is assumed to be on `PATH`. Path-like command/args (absolute, `~/`, `./`, `../`, Windows drive)
    are checked with `fs.existsSync` (relative ones from the data folder). A working entry in any
    of an agent's files is `ok`; otherwise the worst file found is reported (broken > entry missing
    > missing). Each row: `{ agent, label, config, state, detail, fix }`, with `config` (and any
    missing path in `detail`) showing the home folder as `~` (raw or realpath, so macOS's
    `/var` → `/private/var` matches too). `fix` is the one-line command that writes the entry:
    `vibe-atlas setup --write <agent> [--global] [--editor <name>] [--vscode-file root] --yes`
    (flags from the candidate file). `detail` is null when ok, and for `entry-missing` too.
  - The data folder check: `doctor [dir]` checks that folder (default the current directory)
    exists and is a directory; a missing folder adds one to `issues` and makes `ok` false.
  - Report `{ ok, issues, agents }`: `ok` is `issues === 0`; `issues` is the count of agents not
    ok plus 1 when the data folder is missing.
  - `doctorText(report, folder)` prints `Data folder: <path> (exists|missing).`, `Setup check: N
    ok, M to fix.`, an aligned table (`agent`, `config`, `state`, `fix`; every column starts at its
    header's column, last column unpadded), a `What is wrong:` list for broken entries (label,
    path, detail) and notes on the columns, the fix command and Aider.
  - Read-only: `fs.statSync`/`fs.readFileSync` only; no config, backup or folder is written.
- `backend/src/agent-list.ts`: `setupConfigChoices(agent, input, options)` returns
  `{ target, flags }[]` (the flags that pick each file: `--global`, `--editor <name>`,
  `--vscode-file root`); `setupConfigTargets` now maps it (same result as before). Its agent
  parameter is `SetupAgent` (so `claude-desktop` can be passed too).
- `backend/src/setup-write.ts`: `planTargetEntry(t, text)` runs the planner setup --write uses for
  that file (validates the file and rejects forms setup cannot edit; returns `Edit`/`YamlEdit`),
  and `readTargetEntry(t, text)` reads the existing entry's `{ command, args }` (`EntryLaunch`)
  from JSON/JSONC (OpenCode's array command and OpenCode 2's `mcp.servers` form included), TOML
  `[mcp_servers.vibe-atlas]`, Vibe's `[[mcp_servers]]`, Reasonix's `[[plugins]]`, Goose YAML
  (`readGooseEntry`) and Continue's block YAML; it throws `ConfigError`/`YamlError` on a malformed
  file or entry and returns null when absent. `doctor.ts` mirrors setup's Codewhale/jcode
  `mcpServers` alias handling (edits there when the file uses that spelling).
- `backend/src/setup-yaml.ts`: `readGooseEntry(text, name)` reads the Goose entry's `cmd` and
  `args` with the module's own parser (null when absent; `YamlError` on an entry without them).
- CLI: `doctor` in `cli.ts` (`command` union; `doctor [dir] [--json]`, takes no other command's
  flags, live off; `HELP` has the command) and `index.ts` (returns before the store: no scan, no
  git, no map; exit 0 whether ok or not — read `ok`/`issues` in `--json`). No MCP tool.
- Tests: `backend/tests/doctor.test.ts` (10 tests, 515 expects): flags and help; a temp HOME with
  one good entry (Claude Code), one missing config (Codex), one entry missing (Gemini CLI), one
  broken JSON (Cursor's project file) and an empty file (Qoder), each state/config/fix and the
  aligned text table + summary + `What is wrong:`; `--json` shape `{ ok, issues, agents }` and
  every row's fields, no HOME path or config content in text or JSON; read-only (files, contents
  and mtimes unchanged after both runs); missing script, missing command, npx line, bare command,
  OpenCode's array form, malformed entry, jcode/Codewhale alias; TOML, Vibe/Reasonix TOML arrays,
  Goose YAML, Continue YAML (valid and malformed); multi-file agents (Cursor user file ok, VS Code
  root `--vscode-file root`, Roo Code `--global --editor cursor`, Cline shared); missing data
  folder (issue count + text); all 36 configs written with setup's own planners → `36 ok, 0 to
  fix`, JSON `ok: true, issues: 0`.
- Docs: README (a paragraph in the `setup --write` section, a `doctor` line in the CLI examples, a
  feature-list bullet, and a new "Is my setup healthy (`doctor`)" section with the states, sample
  output, JSON shape and notes); `STATUS.md` top line; this log. No `CHANGELOG.md` exists in this
  repository (none in history either, as rounds 30-33 noted), so none was added.

## Gates (all from the cache copy `~/.cache/vibe-r13/r34-atlas-doctor`)

- Build: ok (`bun run build` in `backend`: 338 modules, `dist/index.js` 3.68 MB; UI copied from the
  main checkout's `frontend/dist/index.html`; frontend unchanged).
- Typecheck: backend clean (`tsc --noEmit`).
- Tests: full backend suite `2054 pass / 2 skip / 0 fail` (2056 across 107 files, `--timeout
  60000`, 100.08 s on the final run (119.05 s on an earlier run), via `heavy.sh atlas`); new `doctor.test.ts` 10 pass / 0 fail. Focused run of
  `doctor`, `agent-list`, `cli`, `setup-write`, `setup-write-goose`, `setup`: 316 pass / 0 fail.
- Smoke: built `node backend/dist/index.js doctor` on a synthetic HOME with a good Claude Code
  entry, a broken Cursor JSON and a Gemini file without the entry printed the aligned table,
  `1 ok, 35 to fix.`, the `What is wrong:` line and `--json` `{ ok: false, issues: 35, agents }`
  with 36 rows and home written `~`.

## Limits

- A config is checked the way `setup --write` reads it: an entry in another project's file, a
  different spelling of the server name, or a form setup refuses to edit (e.g. an inline TOML
  table) is reported as missing or broken rather than guessed at.
- Bare command names (`node`, `vibe-atlas`) are not looked up on `PATH` (which PATH an agent uses
  differs from the shell's); only path-like commands and arguments are checked, and npx lines are
  always accepted.
- The data folder check is `existsSync` + `isDirectory`; it does not scan the folder or test git.
