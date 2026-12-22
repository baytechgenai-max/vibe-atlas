# DeepSeek Reasonix layout (pinned from source)

Reasonix `esengine/DeepSeek-Reasonix`, tag `studio-v2.61.0` = `v2.61.0`, commit
`cd20bb50be3b1eac5fad0648373a158c35767ae4` (authored 2026-11-11 23:44 -08:00, 2026-11-12 UTC),
MIT. Read from a clone at that tag on 2026-12-23 (nothing installed or run); the clone lives at
`~/.cache/vibe-r13/reasonix-src`. The repo is a Go 1.26 program (`go.mod` module `reasonix`,
`cmd/reasonix`, `cmd/reasonix-studio-host`), 35,897 stars, 2,646 forks, 738 open issues.

**Maintenance status: archived and unmaintained.** The GitHub API reports `archived: true`,
`pushed_at: 2026-11-12T08:30:31Z`, `default_branch: studio`; `main-v2` last moved 2026-11-02. The
`studio` README line 6 says: "Reasonix is no longer maintained as of 2026-11-12. The final release
is v2.61.0; there will be no further releases, fixes or issue triage." (The repo also carries a
`1.x` line whose docs sit in `docs/MIGRATING.md`; both lines share the same home.) Because the
format is frozen, the reader below stays correct without maintenance, and Reasonix is the largest
agent Atlas did not read yet (35.9k stars, DeepSeek-branded) — so this round builds support and
records the status here rather than waiting.

## Home and paths

From `internal/contract/config/storage_roots.go` (root table lines 66-78; defaults 252-330),
`internal/contract/config/storage_config.go` (lines 15-110), `docs/CONFIG_PATHS.md` (lines 1-70)
and `docs/MIGRATING.md` (lines 33-38):

- **Home** (`RootHome`, `REASONIX_HOME`): `~/.reasonix` on macOS and Linux; on Windows
  `%APPDATA%\reasonix`, falling back to `<home>\AppData\Roaming\reasonix` (Go `os.UserConfigDir`
  first, else `UserHomeDir`). `REASONIX_HOME` cannot be moved by config. When set, the runtime is
  self-contained: no legacy migration or OS-home convention scanning.
- **State root** (`RootState`, `REASONIX_STATE_HOME`), holds `sessions/`, `archive/`, `stats/`,
  `projects/`, `memory/`, `workspaces/`, `schedules/`, `trusted/`, `commands/`, `rules/`,
  `agent-presets/`, `sandbox/`, `repair/`, `themes/`, `appearance/`, `peers/`, and the instruction
  files (`REASONIX.md`, `AGENTS.md`, `CLAUDE.md` and `.local.md` variants). Default: the home
  root (`defaultStateDir` = `Dir(RootHome)`). Precedence (`Roots.Dir`, `storage_roots.go:91-110`):
  the environment variable (`REASONIX_STATE_HOME`, via `pinnedRootDir`), then a `[storage] state =
  "…"` entry in `<home>/config.toml` (`configuredRootDir`, `storage_config.go:35`), then the
  default. Values expand `${VAR}`, `~`, `~/…` and relative paths against the process cwd
  (`expandDirValue`, `paths.go:157-178`).
- **Cache root** (`REASONIX_CACHE_HOME`): `<home>/cache` when a home is pinned, else the OS user
  cache dir + `reasonix` (`defaultCacheDir`, `storage_roots.go:276`). Derived catalogs only:
  `session-catalog/v3.sqlite`, `history-search/v1.sqlite`, `usage-catalog/v1.sqlite`,
  `task-catalog/v1.sqlite`.
- **Locks root**: OS user cache dir + `reasonix` always (`defaultLocksDir`).
- **Global config**: `<home>/config.toml` (TOML). Project config: `<project>/reasonix.toml`, or
  `<project>/.reasonix/reasonix.toml` when that folder already holds one (project path rules,
  `docs/CONFIG_PATHS.md:240-265`). Global credentials: `<home>/.env`. Hooks: `<home>/settings.json`.
- **Legacy locations** migrated once on startup (`docs/CONFIG_PATHS.md:270-300`,
  `internal/state/migration/migration.go:450-500`): `~/Library/Application Support/reasonix/config.toml`,
  `~/.config/reasonix/config.toml`, `~/.reasonix/reasonix.toml`, `~/.reasonix/config.json`; their
  `sessions/` and `projects/<slug>/sessions/` are imported into the current state root.

## Sessions

One conversation is one transcript file plus sidecars, in per-workspace or global folders:

- **Global folder**: `<state>/sessions/` (`Roots.SessionDir`, `paths.go:433-443`).
- **Per-project folder**: `<state>/projects/<slug>/sessions/` (`ProjectSessionDir`,
  `paths.go:463-478`; `<state>` here is `MemoryUserDir` = the state root, `paths.go:537-540`).
  `<slug>` is `WorkspaceSlug(absPath)`: the absolute workspace path with `/`, `\` and `:` each
  turned into `-`, lower-cased on Windows, capped at 255 bytes with `-<16 hex fnv64a>` appended
  when longer (`paths.go:486-512`). The workspace root is the explicit folder, else the nearest
  git root from cwd, else cwd (`resolveWorkspaceRoot`, `internal/assembly/boot/boot.go:213-225`).
  The CLI keys a folder's sessions to that project folder, falling back to the global one when no
  workspace resolves (`internal/frontend/clisession/session.go:15-28`).
- **Desktop projects**: `<home>/desktop-projects.json`, `{ "projects": [ { "root": "<abs path>" } ] }`
  (`internal/frontend/cli/catalogs.go:54-90`). The desktop catalog also includes a virtual
  `global-workspace` project: `ProjectSessionDir(<home>/global-workspace)`.
- **Filenames**: `<UTC YYYYMMDD-HHMMSS.nnnnnnnnn>-<safe model>.jsonl` (`NewSessionPath`,
  `sessionstore/session_path.go:13-21`; the model has `/ \ : < > " | ? *` replaced by `-`, and is
  `session` when empty). Rewind versions are `<ts>-version.jsonl` with `superseded: true` and
  `parent_id` (`SaveSupersededVersion`, `versions.go:27-45`). Recovery copies of a conflicting
  transcript are `<stem>-recovery-<16 hex>.jsonl` with `recovered`, `recovery_reason`,
  `recovery_digest` (`recovery_isolated.go:74-90`). 1.x `sessions-v4` conversations imported by
  2.x are `v4-<32 hex id>.jsonl` (`session_v4_import.go:37-52`). Sub-agent transcripts are
  `subagent-*.jsonl`, not listed as user conversations (`store/session.go:56-63`).
- **Transcript names**: anything ending `.jsonl` except the `.jsonl` sidecar suffixes
  `.events.jsonl`, `.conflicts.jsonl`, `.guardian.jsonl`, `.wire.jsonl`, `.adjudication.jsonl`,
  `.execution.jsonl`, `.turns.jsonl` (`store/session.go:31-54`). A missing sidecar suffix in a
  future version would show up as a phantom session.
- **Sidecars beside `<name>.jsonl`** (`internal/state/store/session.go:65-350`): `<name>.jsonl.meta`
  (branch metadata, JSON; note it appends `.meta` to the full name), `<stem>.events.jsonl` (event
  log, below), `<stem>.event-index.json` and `<stem>.display-index.json` (derived listing
  indexes), `<stem>.wire.jsonl` (frontend frames), `<stem>.execution.jsonl`, `<stem>.adjudication.jsonl`,
  `<stem>.conflicts.jsonl`, `<stem>.goal-state.json`, `<stem>.recovery.json`, `<stem>.context.json`,
  `<stem>.ckpt`, `<stem>.outputs/`, `<stem>.blobs/`, `<stem>.jobs/`, `<stem>.inbox/`,
  `<stem>.cleanup-pending.json`, `<stem>.jsonl.lock`, `<stem>.jsonl.lease.{lock,json}`.
  A folder of ≥100 sessions may carry `.list-index.json` (a cached listing keyed on
  transcript/meta/event size+mtime, `sessionstore/listindex.go`).
- **Listing and order** (`ListSessionOrder`, `session_order.go:19-65`, `orderInfoOf` 73-124;
  `ListSessions`, `save.go:1935`): scan transcript names, skip `superseded` (and a session with a
  pending cleanup marker), read `<name>.jsonl.meta` when present; `LastActivityAt` is
  `meta.updated_at` when set, else the newer mtime of the `.jsonl` and its `.events.jsonl`
  (`SessionContentModTime`, `session_content.go:131-142`); newest first, ties by path ascending.
  Archived sessions stay in the list with `archived: true`. Foreign 1.x logs and `sessions-v4`
  conversations are listed through separate legacy listing helpers (`legacy_listings.go`,
  `session_v4_import.go`).
- **Title**: `custom_title` (user rename) > `topic_title` (the model/host topic) > `preview`
  (first user prompt), per the CLI picker (`resume_picker.go:12-27`) and the desktop/serve title
  cache (`serve/titlecache.go:76-96`). `meta.name` is the branch/recovery label, not the title.
  `preview` and `turns` are cached in the meta when `schema_version >= 2` (older zeros are
  re-derived from the transcript, `branch.go:83-100`).
- **Branch metadata** `<name>.jsonl.meta` (`BranchMeta`, `branch.go:23-106`): `id` (file stem),
  `name`, `parent_id`, `created_at`, `updated_at`, `scope` (`project`/`global`), `workspace_root`,
  `topic_id`, `topic_title`, `custom_title`, `archived`, `pinned`, `manual_rank`,
  `auto_archived_at`, `finished_at`, `viewed_at`, `model`, `token_mode`, `agent_preset`, `mode`,
  `tool_approval_mode`, `session_grants[]`, `goal`, `recovered`, `recovery_reason`,
  `recovery_digest`, `recovery_depth`, `recovery_root_id`, `superseded`, `revision`,
  `content_digest`, `writer_id`, `schema_version`, `turns`, `preview`, `in_flight_turn`
  (`{id, start_message_index, preserve_user, started_at, start_revision, start_digest,
  commit_digest}`), `imported_from` (`{line, log_size, digest}`), `adopted`.

## File format

### 1. Checkpoint transcript `<name>.jsonl` (2.x)

From `writeSessionMessages` (`save.go:458-490`) and `loadSessionMessagesFromJSONLWithLimits`
(`load_context.go:69-88`): **one JSON object per line, newline-terminated, no header**, each
object a `provider.Message` (below). Written atomically (temp file + fsync + rename). Every
2.x session has one; it is the compatibility checkpoint and discovery anchor.

### 2. Event log `<stem>.events.jsonl` (2.x native, read first)

From `session_events.go` (constants 22-55, record 124-137, replay 245-370, load decision
419-440), `session_event_probe.go:18-110`, `composition_events.go:5-6`:

- JSONL of records `{ "schema_version", "type": "replace" | "append", "revision"?,
  "base_revision"?, "message_index"?, "messages": [Message...], "content_digest"?, "writer_id"?,
  "reason"?, "created_at", "image_blobs"? }`. Native schema versions: 1 (original), 3 (image blobs),
  4 and 5 (agent composition/live composition). `schema_version` 2 is 1.x's DAG (below); a version
  above 3 on a non-native record is "future" and not owned by this build.
- **Fold**: `replace` resets the message list to its `messages`; `append` requires
  `message_index == current message count` (after a tail drop) and appends its `messages`.
  Decoding stops at the first undecodable/mis-chained record (a torn tail: the prefix still
  counts, `damaged = true`); an unknown schema or event type is a hard stop. Images live in blobs
  (`<stem>.blobs/`) in schema 3+ and are resolved back into `images`; missing ones are recorded in
  `unavailable_images` and can be backfilled from the checkpoint.
- **Which wins**: if the first record is a native replace/append (or the log is absent/empty) and
  replay yields ≥1 record, the event log is the transcript; otherwise the checkpoint `.jsonl` is.
  A foreign `.events.jsonl` (e.g. a v0.x leftover) is ignored and the checkpoint is read
  (`loadSessionMessagesWithLimits`, 423-440). The log is folded to a single `replace` past size
  thresholds (`sessionEventLogFoldBytes` 128 MiB, 4× the transcript, floor 256 KiB).

### 3. 1.x DAG event log (`schema_version: 2`, read-only)

`session_dag_read.go` (1-60, 155-190, 267-340, 412-481). Append-only entries
`{ schema_version: 2, type, id?, head?, at, parent?, msgs?, target?, new_head?, from?, to?,
targets? }`. Entry types: `message` (a node with `parent` and payload `msgs`), `patch`/`system`/
`redact` (overlays on a node id or head), `fork` (new head from `from`), `rewind` (head leaf →
`to`), `select`, `retire`, and ignored markers `log`, `writer`, `rename`, `turn_begin`,
`turn_end`, `compaction`, `checkpoint`. 2.x opens the **selected head**: the last explicit
`select` while alive, else the most recently active live head (larger file offset on ties), else
`main`. The transcript is the head's parent chain from the root (cycle-safe), patches then
redactions applied per node, the head's system message first (replacing a root system message or
prepended). 2.x never writes here.

### 4. 1.x `sessions-v4/<id>/` (zstd framed, read-only, imported on open)

`internal/state/sessionv4/{doc,frames,session,message}.go`. One directory per conversation under
the `sessions-v4` root beside a `sessions` dir (`v4RootFor`: `<state>/projects/<slug>/sessions-v4`
or `<state>/sessions-v4`): `manifest.json` (`{ schemaVersion, codec: "reasonix.session.linear/v4",
storageRevision 0-3, contentRoot, sessionId, createdAt }`), `events.frames` (frames magic `RX4F`,
zstd-compressed JSON records grouped into checksummed batches: `batch/begin`, `batch/event`,
`batch/end` with SHA-256 over the batch; `event = { id, seq, kind, payload | payloadRef }`), and a
content-addressed `contentRoot` pool for large payloads/images. Event `kind`s fold messages:
complete append, upsert by id, retract, history replace, legacy import. 2.x imports a v4
conversation to `<sessions>/v4-<id>.jsonl` the first time it opens it (`docs/MIGRATING.md:40-58`).

### 5. v0.x legacy events (migrated, not read in place)

`migrate.go:19-37`: v0.x wrote `<name>.events.jsonl` of typed events — `user.message {text}`,
`model.final {content, reasoningContent, toolCalls[{id, function:{name, arguments,
thought_signature}}]}`, `tool.result {callId, output}` — beside `<name>.meta.json`
(`{workspace, summary}`). 2.x imports them once into the message-log format (markers
`.legacy-imported*` in the sessions dir) and routes each to its workspace's project folder.

## Message fields (`provider.Message`)

`internal/contract/provider/provider.go:24-27, 40-135`; `local_metadata.go:9-29`:

- `role`: `system` | `user` | `assistant` | `tool`.
- `content` (provider-visible; a bounded first-visible text for tool results), `raw_content` (full
  original user text / full tool result when `content` was bounded), `provider_content` (legacy;
  migrated into content on load), `images` (data URLs or refs), `videos`, `unavailable_images`.
- assistant: `reasoning_content`, `reasoning_id`, `reasoning_status`, `reasoning_signature`,
  `tool_calls: [{ id, name, arguments (raw JSON string), argument_normalization?, thought_signature?,
  diff?, added?, removed?, resolved_name?, capability_id?, resolved_read_only? }]`,
  `responses_items`.
- tool: `tool_call_id` (pairs the call), `name`, `tool_execution`
  (`{ kind, shell, shellVersion, platform, supportsAndAnd, state, failurePhase, exitCode?, outputTail?,
  mutationRisk?, verification?, durationMs? }` — bash's exit code is here), `tool_failure`
  (`{ refusalCode?, blocked? }`).
- local-only metadata (never sent to a provider): `local_only` (interrupted partial output; skip
  as a real record), `interrupted_turn` (`{ stream_failure?, pending?, completed_tools?,
  interrupted_tools?, dropped_partial_text?, dropped_partial_reasoning? }`), `decision_receipt(s)`,
  `memoryCitations`, `workDurationMs`, `thoughtMs`, `createdAt` (unix ms), `edited`, `original`,
  `host_authored`, `modelRef`, `via`, `agent_composition`.
- Normalization on load (`NormalizeSessionMessages`, `provider.go:258-475`): unanswered tool calls
  get an `interruptedToolResult` placeholder tool message; orphan tool messages are dropped on
  the wire; empty tool names are backfilled from their results; truncated call-argument JSON is
  closed. A user message with `host_authored: true` or `local_only: true` is not a person's prompt.
- Ordering in a transcript: file order for the checkpoint; folded record order for the native
  event log; head-chain order for the 1.x DAG. Assistant tool calls are followed by their tool
  results (the host keeps that adjacency; `AddDecisionReceipt` attaches metadata to the newest
  assistant message rather than inserting an unmatched tool message).

## Tools

Built-ins registered in `internal/tools/builtin` (`RegisterBuiltin` in each file; bound per
workspace in `workspace.go:83-100`): `read_file`, `write_file`, `edit_file`, `multi_edit`,
`move_file`, `delete_range`, `delete_symbol`, `notebook_edit`, `code_index`, `bash`,
`bash_output`, `wait`, `kill_shell`, `ls`, `glob`, `grep`, `read_video`, `web_fetch`,
`import_web_image`, `browser_open`, `browser_read`, `browser_act`, `computer_read`,
`computer_act`, `render_chart`, `present_files`, `todo_write`, `update_goal`, `recall`,
`compress`, `complete_step`, `context_budget`, `setting`, `system_one`, `dispatch_to_project`,
`list_peers`, `open_projects`, `send_peer_message`, and MCP tools named
`mcp__<server>__<tool>` (`docs/GUIDE.md:1670-1675`). `bash` takes `command`, optional
`description`, `run_in_background`, `preserve_background_processes`, `timeout_seconds`,
`verifies`; its result text is the combined output and its exit code/state is on
`tool_execution.exitCode`/`state`/`failurePhase` (a timeout/kill is in `state`, not a text tail);
background runs return a job id at once (`bash_output`/`wait`/`kill_shell`). `edit_file` /
`multi_edit` carry old/new strings in arguments; `write_file` carries `content`; `read_file` reads;
`grep`/`glob`/`ls`/`code_index` search. Test summaries are the command's own output. Nothing in
Reasonix reads MCP `ui://` resources (`docs/GUIDE.md` MCP section; the terminal draws no MCP
Apps views).

## MCP config (`setup --write reasonix`)

From `internal/contract/config/mcpjson.go:16-62, 150-230`, `load.go:168-203`,
`plugin_entry.go:10-46`, `docs/CONFIG_PATHS.md:105-130`, `docs/GUIDE.md:1586-1765`,
`internal/frontend/cli/mcp.go:517-540`:

- **User file**: `<home>/config.toml`, an array of tables `[[plugins]]` (`name`, `type` =
  `stdio` (default) | `http` | `sse`, `command`, `args[]`, `env{}`, `url`, `headers{}`,
  `disabled_tools[]`, `startup_timeout_seconds`, `call_timeout_seconds`, `tool_timeout_seconds{}`,
  `auto_start`, `load` = `always` | `deferred`, `concurrency`, `oauth_allow_missing_pkce_metadata`).
  Plain TOML; a user-level `[[plugins]]` entry wins by `name`. The official command
  `reasonix mcp add vibe-atlas -- <command> <args...>` appends to the global `config.toml`
  (also `--env K=V`, `--http <url>`, `--header K=V`); `reasonix mcp list` shows it.
- **Project**: `<project>/reasonix.toml` `[[plugins]]` and Claude Code's `<project>/.mcp.json`
  (`mcpServers` map: `command`/`args`/`env` or `type`/`url`/`headers`, `${VAR}` expansion, plus
  the Reasonix timeout/disabled fields), read when the project is loaded; project declarations
  override same-name global ones; inside a project `reasonix.toml` beats `.mcp.json`.
- **Legacy v0.x**: `~/.reasonix/config.json` `mcpServers` (honouring `mcpDisabled`) is a
  lowest-priority source until the one-time v1.9.1 migration marker exists.
- Env expansion in values: `${VAR}` / `${VAR:-default}`, plus `${REASONIX_WORKSPACE_ROOT}`
  (or `${CLAUDE_PROJECT_DIR}`) = the workspace path. MCP tools are `mcp__<server>__<tool>`.
- `[[plugins]]` is a TOML array of tables, so `setup --write reasonix` writes a plain TOML
  block (append, or replace only the `vibe-atlas` entry's `command`/`args`), like Mistral Vibe's
  `[[mcp_servers]]`. A project's `reasonix.toml`/`.mcp.json` of the same name overrides the user
  entry there.

## Verdict

**BUILD** (the round-22 brief's "pinned and readable" branch). The layout is fully pinned and
readable: the 2.x transcript is one `provider.Message` per line in `<state>/sessions` or
`<state>/projects/<slug>/sessions`, with a simple replace/append event log folded over it and a
plain JSON `.jsonl.meta` sidecar; the 1.x DAG log is read the same way the line it replaced did
(2.x reads it read-only). The repo is archived, so the format will not move; Reasonix is the
largest agent Atlas did not read (35.9k stars) and the DeepSeek-branded one. Limitations of the
first cut (recorded in the reader): `sessions-v4` directories (1.x ≥ 1.38.8) are listed only
after 2.x imports them, and v0.x `.events.jsonl` logs are read only after 2.x migrates them.
