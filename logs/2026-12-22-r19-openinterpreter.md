# 2026-12-22 round 19: Open Interpreter, both ways (branch `r19/atlas-oi`)

Open Interpreter (openinterpreter/openinterpreter, the `interpreter` command) joins Vibe Atlas twice: `recap` / `sessions` /
`--agent open-interpreter` read its sessions, and `setup --write open-interpreter` / `--remove open-interpreter` put Atlas
into its MCP config. Neither Open Interpreter nor any other agent was installed, run or signed in to; no real session or
config was read. Everything is from its public source, github.com/openinterpreter/openinterpreter, tag `rust-v0.0.71`
(commit `cc09c2e27612fd23e3247d7e390d53a3a4bcb4d9`, 2026-12-07; the tag object `b0bcbe2` points at it; re-verified on
2026-12-22). Pattern: the Codex adapter (reused generically), as the researcher note suggested.

## Part 1: the sessions (`backend/src/codex-session.ts`, generalized)

Source facts (tag `rust-v0.0.71`, commit `cc09c2e`):

- A distribution fork of OpenAI Codex (`FORK_BRANDING.md`: crate, protocol and compatibility names stay Codex's;
  `codex-rs/` in-tree). Home: `INTERPRETER_HOME` (must exist and be a directory) or `~/.openinterpreter`;
  `CODEX_HOME` is deliberately ignored so the two products stay isolated (`codex-rs/utils/home-dir/src/lib.rs`).
- Rollouts: `<home>/sessions/YYYY/MM/DD/rollout-<timestamp>-<thread id>.jsonl` (`codex-rs/rollout/src/recorder.rs`
  `precompute_new_rollout_path`, `rollout_file_name.rs`), the same `session_meta` / `event_msg` / `response_item` lines
  as Codex; `session_index.jsonl` in the home names threads (`codex-rs/rollout/src/session_index.rs`).
- Tools: the same handlers (`codex-rs/core/src/tools/handlers/apply_patch.rs`, `unified_exec/exec_command.rs`):
  `apply_patch` and shell commands, so the existing Codex reader applies unchanged.

What changed:

- `CodexTranscript`, `parseCodexTranscript`, `findCodexSessions`, `loadCodexSession` take an agent
  (`"codex" | "open-interpreter"`, default `"codex"`), so Codex's behavior and tests are unchanged.
- `openInterpreterHome(env)` = `INTERPRETER_HOME` as given, else `~/.openinterpreter`; `codexLikeHome(agent, env)`;
  `isOpenInterpreterSessionFile(file, env)` tells a rollout under Open Interpreter's `sessions/` from Codex's when a
  file is given by path.
- `sessions.ts`: `open-interpreter` in `AgentChoice` / `AGENT_LABELS` / `agentOfFile` / `findSessions` /
  `loadSession` / `nearestSessionFolder` / `newestSessionFolders`. `codexTitles(env, agent)` reads the agent's own
  `session_index.jsonl`; `session-list.ts` and `index.ts` pass the session's agent.
- Labels, error lists, the MCP tool enum (`server.ts`), the CLI (`--agent open-interpreter`, `--write` /
  `--remove open-interpreter`), the frontend session picker, the dsh-plugin README and the README tables carry
  Open Interpreter. The empty-recap hint lists `~/.openinterpreter/sessions` (or `$INTERPRETER_HOME`).

## Part 2: `setup --write open-interpreter` / `--remove open-interpreter`

- File: `$INTERPRETER_HOME/config.toml` when set, else `~/.openinterpreter/config.toml`; the TOML writer and
  `[mcp_servers.vibe-atlas]` table are Codex's (`command` / `args`; `interpreter mcp add` writes there too,
  `codex-rs/cli/src/mcp_cmd.rs`). No `--root`: a stdio server starts in the folder Open Interpreter runs in.
- An `INTERPRETER_HOME` that does not exist is refused, as Open Interpreter refuses it; `CODEX_HOME` is ignored.
- `setup` prints `interpreter mcp add vibe-atlas -- <command> <args>` and the `--agent open-interpreter` recap line.
- MCP Apps: the app-server keeps Codex's `ui://` handling (`thread_history.rs`), but whether the terminal draws the
  map in the chat was not checked here; the reply says so and that otherwise the tools answer in text with the link.

## Tests and guards

- `backend/tests/open-interpreter-recap.test.ts` (12 tests: home/config paths for posix and win32, session discovery,
  loading with a sub-agent, prompt/title/times, text + export labels, sessions list, id prefix, by-path recognition,
  nearest/newest folders, CLI parsing, setup write/re-run/remove, `INTERPRETER_HOME` rules).
- `backend/tests/support/open-interpreter-fixture.mjs` + `.d.mts`: hand-written rollouts; shared with recap-check.
- `backend/tests/support/no-real-open-interpreter.ts` preloaded in `backend/bunfig.toml` (sets a missing
  `INTERPRETER_HOME`).
- `setup-write.test.ts` runs the shared fresh/re-run/update/remove, existing-file and malformed-file cases for
  `open-interpreter`; the `--agent` / `--write` error-list expectations in other test files name it.
- `infra/scripts/recap-check.mjs` section 38 (6 checks).

## Gates

Rebased onto main twice while other agents landed: first onto `a91265c` (OpenHands), then onto `75f8298` (Codewhale);
every other agent's entries are kept.

Gates in `~/.cache/vibe-r19/atlas-oi` through the heavy queue (`heavy.sh atlas`), scratch HOME / XDG / APPDATA:

- `bun run build`: ok (run on the tree rebased onto `a91265c`, before the Codewhale rebase; the Codewhale-based tree
  was not rebuilt before the deadline).
- `bun run typecheck`: ok (`tsc --noEmit`, both workspaces; on the Codewhale-based tree).
- `bun run test` (full suite): queued behind the shared queue's load gate and not finished by 11:30 HKT; on the
  Codewhale-based tree the affected files were run one at a time and passed: open-interpreter-recap 12, openhands-recap
  17, codewhale-recap 21, codex-recap 13, session-list 12, session-recap 70, setup 20, cli 22, recap-export 10,
  failed-runs 10, command-changes 16, session-review 26, kimi-recap 20, crush-recap 24, qwen-recap 20, cline-recap 17,
  copilot-recap 20, gemini-recap 21, vscode-recap 37, setup-write-goose 16; setup-write.test.ts 156 pass / 1 fail, the
  one failure the built-CLI test that needs a fresh `dist` (the dist in the scratch copy predates the Codewhale rebase).
- `node infra/scripts/recap-check.mjs`: not finished before the deadline (queued after the full test run).
