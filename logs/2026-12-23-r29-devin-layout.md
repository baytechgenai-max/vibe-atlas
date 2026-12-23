# Devin CLI layout (pinned from its npm package, binary strings, bundled docs and the CLI run offline)

Devin CLI, the `devin` command of Cognition's agent (the local agent of Devin Desktop, formerly Windsurf): npm
package `devin`, version `3000.18.2` (published 2026-12-23; repository `CognitionAI/devin-cli`), platform
binary `devin@3000.18.2-darwin-arm64` (a Rust Mach-O, about 239 MB, packed read-only to
`~/.cache/vibe-r13/devin-src/`). The package bundles its docs under `share/devin/docs`. The binary was run
read-only in scratch HOMEs (`/tmp/r29-devin-home*`): `devin --version`, `devin --help`, `devin mcp add`,
`devin ls`, and `devin acp` with `session/new` + `session/prompt` offline (the model call failed, the session
files were still written), which showed the real files in both stores. Nothing was sent to Cognition's service.

## Why this agent (candidate order: Amp, Trae, Windsurf/Cascade, Kiro)

| Candidate | npm / source | Local session format | Readable? |
| --- | --- | --- | --- |
| Amp CLI (`@sourcegraph/amp`) | npm stub renamed to `@ampcode/cli` 0.0.1797984065-gc40dae + native binary `@ampcode/cli-darwin-arm64` (132 MB Bun binary) + docs (ampcode.com) | none documented: threads live on ampcode.com (`amp threads list` / `export` / `markdown` call the API and answer 401 offline); `~/.local/share/amp` is the data dir and the binary has only undocumented `thread-cache` strings | Config yes; sessions **no** |
| Trae CLI / Trae Agent | no CLI package on npm (`@trae-ai/cli`, `@trae-ai/trae-cli`, `@trae/cli`, `trae-cli` and others all 404); Trae Agent is a Python project | not on npm | No |
| **Devin CLI** (`devin`) | npm `devin` 3000.18.2 + platform binary + bundled docs; the local agent of Devin Desktop (formerly Windsurf) | `~/.local/share/devin/cli/sessions.db` (SQLite) or `cli/sessions/<id>/meta.json` + `log.jsonl` (file store) | **Yes** |
| Kiro CLI | still no npm package (native zip; closed source) | database under `~/.kiro/`, undocumented | No |

Amp CLI was readable enough for its MCP config (`~/.config/amp/settings.json`, key `amp.mcpServers`, entries
`{ command, args, env?, disabled? }` or `{ url, headers?, transport?, oauth?, disabled? }`; `amp mcp add`), but it
keeps no readable local transcript: its threads are server-side and the CLI's own thread commands call the API.
Its undocumented `thread-cache` files are not a format to pin, so Amp was not built. Devin CLI is next and has
both a documented MCP config file and a real local session store, so it is this round's agent.

## Data folder and paths

From the binary's environment strings (`DEVIN_SESSIONS_DIR`, `DEVIN_SESSION_STORE`, `XDG_DATA_HOME`,
`XDG_CONFIG_HOME`, `APPDATA`) and confirmed by running the CLI:

- **Data folder**: `$DEVIN_SESSIONS_DIR` when non-empty (the CLI appends `cli/`), else `$XDG_DATA_HOME/devin`,
  else `~/.local/share/devin`; `%APPDATA%\devin` on Windows. This reader also takes `$VIBE_ATLAS_DEVIN_DIR` as
  the data folder itself (tests, `recap-check`).
- **CLI folder**: `<data>/cli`.
- **Default store (SQLite)**: `<data>/cli/sessions.db` (WAL; `-wal` / `-shm` beside it while open).
- **File store** (`DEVIN_SESSION_STORE=files`): `<data>/cli/sessions/<session-id>/` with `meta.json`,
  `log.jsonl` and `window_tools.json`. Session ids are two-word names (`accurate-nautilus`, `forest-singer`).
- **Config folder**: `$XDG_CONFIG_HOME/devin`, else `~/.config/devin`; `%APPDATA%\devin` on Windows.

## Sessions: the SQLite store

The binary's migrations `refinery_schema_history` V1..V21 end in these tables (read from the scratch database):

- `sessions`: `id`, `working_directory`, `backend_type`, `model`, `agent_mode`, `created_at`,
  `last_activity_at` (Unix seconds), `title`, `main_chain_id`, `shell_last_seen_index`, `cogs_json`,
  `workspace_dirs`, `hidden` (0/1; the summarizer and other helper sessions are hidden), `metadata`.
- `message_nodes`: `row_id`, `session_id`, `node_id`, `parent_node_id`, `chat_message` (JSON `ChatMessage`),
  `created_at` (Unix seconds), `metadata` (JSON: `is_system_prefix`, `extensions["compact/prior_node_ids"]`, ...).
  `UNIQUE(session_id, node_id)`.
- `subagent_heads`: `session_id`, `agent_id`, `chain_node_id`, `updated_at`: the node each sub-agent's chain
  hangs from.
- `tool_call_state`, `prompt_history`, `rendered_commits`, `live_row_times`, `session_window_tools`,
  `message_search` (FTS5), `app_state` (not read).

`ChatMessage` (`ChatMessageInner`): `message_id`, `role` (`system` | `user` | `assistant` | `tool`), `content`,
`images?`, `media?`, `tool_call_id?`, `tool_calls?`, `reasoning_details?`, `metadata?`. A `user` message's
`metadata.is_user_input` marks the person's own words (injected context has it false); `metadata.created_at` is
an ISO time. `tool_calls` is `[{ id, name, arguments_json, is_custom_tool_call }]`; a tool result is a `tool`
message with `tool_call_id` and `content` (text, or JSON text such as `{ "output", "exit_code", "shell_id",
"is_error" }`).

## Sessions: the file store (`DEVIN_SESSION_STORE=files`)

- `meta.json`: `{ v: 1, id, working_directory, backend_type, model, agent_mode, created_at, last_activity_at,
  title, hidden, main_chain_id, cogs_json, workspace_dirs, has_user_input, metadata, subagent_heads:
  [{ agent_id, chain_node_id }] }` (times Unix seconds).
- `log.jsonl`: one JSON record per line. `{ "kind": "node", "at": <sec>, "node": { id, parent_id, metadata,
  message } }` is a message node; `started_at`, `tool_call_update`, `tool_call_state`, `timeout`, `interrupted`
  and other kinds are skipped. A torn last line is ignored.

## Reading the forest

Nodes are linked by `node_id` / `parent_node_id`; the main conversation is the tree without the subagents'
chains. This reader:

- skips every node in a subagent's chain (from `subagent_heads.chain_node_id` down through `parent_node_id`;
  a compaction copy whose `compact/prior_node_ids` are all in a subagent's chain is skipped too);
- reads a message once by `message_id` (compaction copies repeat earlier messages);
- takes the title from the `sessions` row / `meta.json`; without one, the first `is_user_input` message;
- times are Unix seconds, so sub-second order is not kept.

## Tools

From the binary's tool-name list (`StableToolName`) and input structs:

- `read { file_path, offset?, limit? }`, `notebook_read { notebook_path, cell_number? }` — reads.
- `edit { file_path, old_string, new_string, replace_all? }`, `write { file_path, content }`,
  `apply_patch { patch | input }` (Codex's `*** Begin Patch` envelope), `notebook_edit { notebook_path,
  cell_number?, new_source, cell_type?, edit_mode? }` — edits. Line counts come from the arguments and the
  patch; a result with `is_error` (or a failed-edit text such as `String not unique in file.`) changed nothing.
- `grep { pattern, path?, glob_pattern?, output_mode?, case_insensitive?, max_results?, context_lines? }`,
  `glob { pattern, path? }`, `find_file_by_name` — searches.
- `exec { command, workdir?, timeout?, run_in_background?, shell_id, ... }` (also `shell_command`,
  `local_exec`) — commands. Exit code from the result JSON's `exit_code`, else an `Exit code: N` line in the
  text; `run_in_background: true` or a result that starts a background shell is unknown; a call with no result
  is unknown; a test run's verdict comes from the runner's summary.
- `run_subagent`, `read_subagent`, `get_output`, `kill_shell`, `web_search`, `webfetch`, `todo_write`,
  `ask_user_question`, `exit_plan_mode` and MCP tools (`mcp__<server>__<tool>`) are counted as calls.

## MCP config

From the bundled docs and `devin mcp add` run in a scratch HOME:

- **User**: `<config>/mcp_config.json` (`~/.config/devin/mcp_config.json`, `$XDG_CONFIG_HOME/devin/mcp_config.json`,
  `%APPDATA%\devin\mcp_config.json` on Windows).
- **Project**: `.devin/mcp_config.json`; **local**: `.devin/mcp_config.local.json` (wins over project and user).
- Shape: `{ "mcpServers": { "<name>": Entry } }`; an entry is `{ "command", "args", "env"?, "disabled"? }` for
  stdio, or `{ "url", "transport"?, "headers"?, "oauth..."?, "disabled"? }` for remote. `devin mcp add` writes
  the local project file by default with `"transport": "stdio"`; `-s user` writes the user file. `${env:VAR}`,
  `${file:path}` and `${VAR}` are expanded; this writer refuses a path with `${`.
- A stdio server starts in the folder devin runs in (no `--root`).
- Devin CLI draws no `ui://` MCP Apps views, so the tools answer in text with the link to the map.
- `devin mcp list` reads the user file.

## Verdict: BUILD

Pinned from its published package, the scratch files the CLI wrote and its bundled docs. The reader is
`backend/src/devin-session.ts`; the writer edits `<config>/mcp_config.json` as plain JSON with `mcpServers`.

## Limits recorded

- Amp CLI's threads are server-side (no local transcript to read); Trae CLI and Kiro CLI are not on npm.
- The SQLite reader needs `bun:sqlite` / `node:sqlite` / the `sqlite3` command, as for other SQLite agents; with
  none of them the database's sessions are not listed and a warning says so.
- `message_search`, `prompt_history`, `tool_call_state` and `rendered_commits` are not read.
- `workspace_dirs` (extra folders in one session) is not used to match folders; a session is listed for its
  `working_directory`.
- Times are Unix seconds: order within a second is lost.
- Hidden helper sessions (`hidden = 1`) are skipped.
- Devin Desktop's own (non-CLI) store is not read; only the CLI's `cli/` folder.
