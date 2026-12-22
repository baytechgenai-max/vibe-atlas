# jcode local session layout — pinned from source (v1.11.7, commit 632b29e)

Source: https://github.com/1jehuang/jcode (MIT, 23.4k★), tag `v1.11.7`, commit `632b29e76cfe615b0e34253b025a10447ad241c3`
(2026-12-22). Read from the tag: `crates/jcode-storage/src/lib.rs`, `crates/jcode-env/src/lib.rs`,
`crates/jcode-base/src/session/storage_paths.rs`, `crates/jcode-base/src/session/persistence.rs`,
`crates/jcode-base/src/session/journal.rs`, `crates/jcode-base/src/session.rs`,
`crates/jcode-session-types/src/lib.rs` (+ `title.rs`, `transcript.rs`), `crates/jcode-message-types/src/lib.rs`,
`crates/jcode-base/src/recent_session_index.rs`, `crates/jcode-app-core/src/tool/{bash,edit,write,read,mod}.rs`,
`crates/jcode-app-core/src/agent/{tools,turn_execution,turn_loops}.rs`,
`crates/jcode-base/src/mcp/{protocol,manager}.rs`, `crates/jcode-base/src/session/message_helpers.rs`.
Not installed or run; everything below is from the source at that tag.

## Home dir and env override

- `jcode_dir()` (`crates/jcode-storage/src/lib.rs:164-171`): `$JCODE_HOME` if set (used verbatim, any path), else
  `home_dir()/.jcode`. `home_dir()` is `$HOME` (macOS/Linux) or `$USERPROFILE` (Windows), via `dirs::home_dir`
  fallback (`crates/jcode-env/src/lib.rs:227-234`). So `~/.jcode` on every platform; no XDG/macOS Library split.
- `JCODE_RUNTIME_DIR` only relocates ephemeral/durable state (`runtime_dir()`, `durable_state_dir()` →
  `$JCODE_RUNTIME_DIR/durable-state`), NOT sessions.
- With `JCODE_HOME` set, app config is sandboxed under `$JCODE_HOME/config/jcode`, external auth under
  `$JCODE_HOME/external/`; sessions are simply `$JCODE_HOME/sessions/`.
- Other things in the home: `logs/`, `state/`, `session-metadata-v1.sqlite3` (recent-session index),
  `mcp.json` (MCP servers), `mcp-oauth.json`, `mcp-discovery/`, active-pid files.

## Session files (path layout)

- Snapshot: `<jcode_dir>/sessions/<session_id>.json` — one JSON document (`Session`, serde), written atomically
  with a `.bak` kept beside it (`storage::write_json_fast`; `session_path()` in `storage_paths.rs:7-28`).
- Journal: `<jcode_dir>/sessions/<session_id>.journal.jsonl` — append-only JSONL of `SessionJournalEntry`
  (`session_journal_path_from_snapshot`). On every save after the first, jcode appends `{ meta, append_messages,
  append_env_snapshots, append_memory_injections, append_replay_events }` lines instead of rewriting the snapshot;
  a full "checkpoint" rewrites the snapshot and deletes the journal (also when the journal exceeds its cap).
  Load = read snapshot, then replay the journal: an entry whose `append_messages` are all already in the snapshot
  (stale prefix after a crashed checkpoint) is skipped; otherwise new messages are appended and `meta` is applied
  (`persistence.rs:57-120, 171-265, 387-490`). `meta.updated_at` is the save time; `meta` carries `title`,
  `custom_title`, `working_dir`, `status`, `last_active_at`, `model`, etc. (same shape as the snapshot fields).
- `<session_id>` is the `id` field, shaped `session_<name>_<unix ms>_<random hex>` (e.g.
  `session_fox_1797760800000_deadbeefcafebabe`; `crates/jcode-core/src/id.rs` `new_memorable_session_id`); there are no per-project folders — all sessions live flat in `sessions/`. The project folder is the `working_dir` field inside the JSON. The first 8 characters of an id are always `session_`, so show the part after it.
- `sessions/<id>.json.bak` and `*.corrupt.jsonl` may exist; ignore them.

## Snapshot fields (`Session`, `crates/jcode-base/src/session.rs:80-200`)

- `id` (string), `parent_id` (forks), `title` (generated, from the first prompt via `prompt_title`, ≤64 chars,
  `session-types/src/title.rs`), `custom_title`, `short_name` (memorable name like "fox"), `saved` (bool),
  `save_label`, `created_at`, `updated_at`, `last_active_at` (RFC3339 UTC, chrono `DateTime<Utc>`),
  `messages: StoredMessage[]`, `working_dir` (the project folder; `original_working_dir` when moved),
  `system_prompt`, `compaction: { summary_text, covers_up_to_turn, original_turn_count, compacted_count }`,
  `model`, `provider_key`, `route_api_method`, `reasoning_effort`, `status` (`"Active" | "Closed" | "Crashed" |
  "Reloaded" | "Compacted" | "RateLimited" | "Error"`, serde enum), `last_pid`, `is_debug`, `is_canary`,
  `env_snapshots`, `memory_injections`, `replay_events`, `migration_epoch`.
- Display title precedence in the picker (`RecentSessionMetadata::display_title`): `custom_title` → (if `saved`)
  `save_label` → `todo_title` (from jcode's todo store, not in the session file) → `title` (generated).
  For Atlas: `custom_title` → `save_label` when `saved` → `title`; else first real user prompt.
- Ordering of the newest sessions: the SQLite index `session-metadata-v1.sqlite3` table `recent_sessions`
  (`session_id, working_dir, generated_title, custom_title, todo_title, updated_at_ms, last_active_at_ms, saved,
  save_label, ...`), `ORDER BY COALESCE(last_active_at_ms, updated_at_ms) DESC`
  (`recent_session_index.rs:152-176`). The same fields are in the session JSON (`updated_at`, `last_active_at`),
  and the journal's newest `meta.updated_at` is newer than the snapshot's `updated_at`. A reader can sort by
  max(snapshot mtime, journal mtime, `last_active_at`/`updated_at`).

## Messages (`StoredMessage`, `crates/jcode-session-types/src/lib.rs:280-293`)

- `{ id, role: "user" | "assistant" | "user" (serde snake_case of Role), content: ContentBlock[],
  display_role?: "jarvis_user" | "system" | "background_task" | "file_activity", timestamp?: RFC3339,
  tool_duration_ms?: u64, token_usage? }`.
- `content` is an array of blocks tagged `type` (`crates/jcode-message-types/src/lib.rs:124-216`):
  - `{ "type": "text", "text": "..." }` (optional `cache_control`)
  - `{ "type": "reasoning", "text": "..." }`, `reasoning_trace`, `anthropic_thinking { thinking, signature }`,
    `openai_reasoning { id, summary, encrypted_content? }`, `openai_compaction`, `provider_native`,
    `tool_reference`, `image { media_type, data }`, `video { media_type, data }`
  - `{ "type": "tool_use", "id": "...", "name": "bash", "input": {...} }` — in an `assistant` message
  - `{ "type": "tool_result", "tool_use_id": "...", "content": "string", "is_error"?: bool }` — in a `user` message
- Human prompts: `role: "user"` messages whose `display_role` is absent or `"jarvis_user"`, with a `text` block
  not starting with `<system-reminder>`, not `[Scheduled task]\n`, and not a legacy envelope
  (`message_helpers.rs`: `display_role()`, `is_visible_conversation_message`). Slash commands (`/model ...`)
  are stored as user text; jcode's own title skips them.
- Tool results are separate `user` messages holding `tool_result` blocks, paired with the preceding assistant
  `tool_use` blocks by `tool_use_id`. `is_error: true` = the tool failed/returned an error.
- `display_role: "system" | "background_task" | "file_activity"` marks non-human messages (notifications,
  background-task cards, file-activity notices) — skip them as prompts.

## Tools jcode runs (names, args, results)

Registry `crates/jcode-app-core/src/tool/mod.rs:454-545`: `read`, `write`, `edit` (legacy aliases `multiedit`,
`patch` resolve to `edit` / `apply_patch`), `apply_patch`, `bash`, `agentgrep`, `webfetch`, `websearch`, `todo`,
`bg`, `session_search`, `memory`, `browser`, `load_tools`, `side_panel`, `panel`, `jcode_docs`, `schedule`,
`selfdev`, `desktop_selfdev`, plus MCP tools (`mcp__<server>__<tool>` shape via `dispatch_name`).
- `bash` (`bash.rs:797-830`): input `{ command, intent?, timeout? (ms, default 120000, capped 600000),
  run_in_background?, notify?, wake?, stall_wake_seconds?, justification? }`. Result text = stdout then stderr
  (joined with `\n`); a non-zero exit appends `\n\nExit code: N`; empty success =
  `Command completed successfully (no output)`. Timeout: the command is NOT killed — the call returns
  `Command exceeded the foreground timeout after Xs and is continuing in background (not killed).` (result
  unknown / background). `run_in_background: true` returns at once (background task started; result unknown).
  A destructive-command gate can refuse before running (tool error). Output truncated at 30000 chars
  (`... (output truncated)`).
- `edit` (`edit.rs:25-45, 190-280`): input `{ file_path, edits: [{ old_string, new_string, replace_all? }] }`
  or legacy `{ file_path, old_string, new_string, replace_all? }`. All-or-nothing; success text
  `Edited <path>: replaced N occurrence(s)\n<diff>\n\nContext after edit ...` or
  `Edited <path>: applied N edits ...`. Failure = tool error (`No changes written to ...`, `File not found: ...`).
- `write` (`write.rs:25-145`): input `{ file_path, content }`; text says `created new file (N lines)` or
  `overwrote file (N lines)` plus a diff; creates or overwrites.
- `read` (`read.rs:24-33`): input `{ file_path, start_line?, end_line?, offset?, limit? }`; output is numbered
  lines (`<n>\t...` or similar); a read.
- `apply_patch` (`apply_patch.rs`): patch text; touches files in the patch.
- MCP tools: counted, not file touches.

## MCP config (for `setup --write jcode`)

- Global `~/.jcode/mcp.json` (`$JCODE_HOME/mcp.json`). `McpConfig { servers: HashMap<String, McpServerConfig> }`
  with `#[serde(alias = "mcpServers")]` (`protocol.rs:357-368`): jcode's own canonical key is `servers` (what
  `save_to_file` writes), and Claude Code's `mcpServers` is accepted on read. Project-local files resolved
  against the session project dir, later overriding earlier: `.jcode/mcp.json`, then `.mcp.json`, then
  `.claude/mcp.json` (`protocol.rs:680-697`). jcode also reads `~/.claude.json` (`mcpServers` +
  `projects.<abs>.mcpServers`) and legacy `~/.claude/mcp.json`.
- Entry (`McpServerConfig`, `protocol.rs:190-233`): stdio `{ command, args?, env?, shared?, timeout_secs? }`
  or remote `{ type?: "http"|"streamable-http"|"sse", url, headers? }`; `enabled` / `disabled` optional.
  `${VAR}` and `${VAR:-default}` expand in command/args/env/url/headers after merge. There is no `jcode mcp add`
  command (`src/cli/args/mcp.rs`: only `test`, `list`, `login`, `logout`), so the file is edited directly.
- MCP-UI `ui://` HTML resources are mounted as inline applets (`crates/jcode-base/src/applets.rs:262-300`), so
  Atlas's map view can render inline.

## Verdict

The layout is fully pinned and simple: a flat `sessions/` folder of JSON snapshots plus optional JSONL journals.
Promote jcode to BUILD: a session reader (snapshot + journal replay, dedupe by message id), recap builder
(bash/edit/write/read/apply_patch touches, test summaries from bash output, titles/folders), `setup --write jcode`
editing `mcpServers` in `~/.jcode/mcp.json` (`$JCODE_HOME/mcp.json`), plus the usual lists/README/recap-check.
