# Factory Droid CLI layout (pinned from its npm package, binary strings, SDK types and docs)

Factory Droid CLI, the `droid` command of Factory's coding agent: npm package `@factory/cli` (and `droid`),
version `1.40.0`, published 2026-12-23T01:27:36Z. The package is a 20 KB Node launcher; the agent itself is a
platform binary in `@factory/cli-darwin-arm64` 1.40.0 (159,949,872 bytes, a Bun-compiled Mach-O; strings read
read-only from `~/.cache/vibe-r13/factory-src/cli-ext/package/bin/droid`). The TypeScript SDK `@factory/droid-sdk`
0.12.0 (31 MB unpacked) carries the daemon protocol's Zod schemas, `FactoryDroidMessageSchema` among them. Docs:
`docs.factory.com` (redirected from `docs.factory.ai`): `droid-cli/settings`, `harness/mcp`,
`enterprise/droid-session-data`, `droid-cli/cli-reference`. Nothing was installed or run; the fixtures are
hand-written from those sources.

## Why this agent (after Kiro CLI)

The round-25 research left Kiro, Windsurf/Devin CLI, Trae and QoderCN unread, and this round added Kiro CLI as
the primary candidate. Kiro CLI is not on npm: `kiro-cli` on npm is an unrelated placeholder (0.0.1, `kirox`,
published 2025-11-19); the real CLI is a native download from `prod.download.cli.kiro.dev` (the installer at
`cli.kiro.dev/install`: `kirocli-universal-darwin.zip`, "the largest package currently needs 1.81 GiB while its
archive and extracted files coexist"), and its docs (`kiro.dev/docs/cli/chat/session-management`) still say
sessions are stored "per-directory in the database (`~/.kiro/`)" with no schema. Not inspectable on npm, so the
next candidate was read: **Factory Droid CLI**.

| Candidate | npm / source | Local session format | Readable? |
| --- | --- | --- | --- |
| Kiro CLI | no npm package; native zip ~1.8 GiB; closed source | database under `~/.kiro/`, undocumented | No |
| **Factory Droid CLI** | npm `@factory/cli` 1.40.0 + platform binary (Bun) + `@factory/droid-sdk` 0.12.0 + docs | `~/.factory/sessions/<project-dir>/<uuid>.jsonl` (`session_start` summary + `message` records) | **Yes** |
| QoderCN | npm `@qodercn-ai/qoderclicn` | `~/.qoder-cn`, `QODERCN_*` (a Qoder CLI clone) | Yes (not needed) |

Factory Droid CLI wins: a documented MCP config file and a plain JSONL session store whose message shape is in
the published SDK's schema.

## Home and paths

From the docs (`droid-cli/settings`: "macOS / Linux `~/.factory/settings.json`, Windows
`%USERPROFILE%\.factory\settings.json`"), the binary's environment list (around the string `factoryDirName`,
which sits beside `.factory` and `.factory-dev`), and the binary's sandbox message ("Move the Factory home
(FACTORY_HOME_OVERRIDE)"):

- **Home**: `~/.factory` (`%USERPROFILE%\.factory` on Windows). `$FACTORY_HOME_OVERRIDE` when non-empty replaces the
  user home it hangs under, so the home is `<override>/.factory` (corrected in round 28: the SDK's `droidStore` reads
  `FACTORY_HOME_OVERRIDE || HOME` — `USERPROFILE` on Windows, names case-insensitive there — and joins
  `.factory/sdk-droid/<platform>` under it; its example sets the override to a disposable HOME and the CLI writes
  `<home>/.factory-dev/settings.json` there). Dev builds use `.factory-dev`; this reader uses `.factory` only.
- **Sessions folder**: `<home>/sessions`; `$FACTORY_SESSIONS_HOME` when non-empty is the folder itself.
- **Sessions**: `<sessions>/<project-dir>/<uuid>.jsonl`, and the older flat `<sessions>/<uuid>.jsonl` (the
  binary: "a session that moved between layouts is at a new path under the same id"; the third-party viewer
  `droidview` 0.1.3 scans both `sessions/*.jsonl` and `sessions/*/*.jsonl`). `<project-dir>` is a sanitised
  working-folder name (`sanitizePathToDirectoryName`, `sessionProjectKey`, `sessionFilePathsForProjectKey` in the
  binary; `droidview`'s skill string says `ls ~/.factory/sessions/*/<uuid>.jsonl`). The transformation itself is
  not readable in the compiled binary, so this reader does not rebuild it: it matches the summary line's `cwd`
  (or `lastCwd`) against the folder.
- **Settings beside the transcript**: `<uuid>.settings.json` (`settingsPathBesideTranscript` in the binary;
  `droidview`, `droid-sync`, `@aiusage/cli` all read it): model, reasoningEffort, interactionMode, autonomyLevel,
  tokenUsage, tags. Not read by Atlas.
- `~/.factory/mcp.json`, `settings.json`, `settings.local.json`, `droids/`, `skills/`, `commands/`, `docs/`,
  `logs/`, `artifacts/`, `computer.json` (computerId) sit in the same home.

## Sessions

A transcript is JSONL; the CLI's own reader skips lines it cannot decode (`[Session] Skipping a transcript record
that cannot be decoded`), and a trailing partial line is deferred (`session-index-deferred-trailing-line`).

- **Line 1, the summary** (`session_start`; the session index calls it the summary line: "Session summary is not
  valid JSON", "Missing transcript summary for settings fallback", "Session summary changed during refresh",
  `readSummaryLine`, `summary-line`): `{ "type": "session_start", "sessionId"?, "cwd"?, "lastCwd"?, "title"?,
  "isSessionTitleManuallySet"?, "callingSessionId"?, "callingToolUseId"?, "forkedAtMessageId"?, ... }`. The binary
  lists the title/cwd fields beside `session_start` (`isSessionTitleManuallySet`, `sessionTitleUpdatedAt`,
  `sessionTitleAutoStage`, `isSessionTitleLoadRetryDisabled`, `lastCwd`, `forkedAtMessageId`), and `droidview`
  reads `title`, `callingSessionId`, `callingToolUseId` from it. A file whose first line is not `session_start`
  is not a transcript; the first line is read up to 64 KB (droidview's `FIRST_LINE_MAX`).
- **Message records**: `{ "type": "message", "message": Message }`, whole messages (not streams). `Message` is
  the SDK's `FactoryDroidMessageSchema`: `{ id, role: "user" | "assistant" | "tool" | "system", content: Block[],
  createdAt, updatedAt, parentId?, seq?, modelId?, visibility?: "both" | "llm_only" | "user_only", systemNotice?,
  noticeKind?, hookEventName?, isError?, hiddenFromUserViews?, literalText?, sender?, ... }`. `createdAt` /
  `updatedAt` are numbers (Unix ms); `seq` is "per-session monotonic order stamped at the daemon's JSONL
  persistence boundary". `visibility`: `llm_only` is context the CLI injected, `user_only` is shown to the person
  and never typed by them (droidview: "llm_only is context the CLI injects; user_only is shown to the person,
  never typed by them"); a message with `hookEventName` is a hook run logged as a message ("Hook runs are logged
  as messages; they are not the conversation"). `hiddenFromUserViews: true` is skipped by the daemon's
  `filterMessagesForUI`; `literalText: true` marks "user messages nobody typed into the session: an automation's
  event its sender composed"; `sender` is "set on user messages another mission session sent; absent for the
  human".
- **Tool results ride in role `tool` messages** (corrected in round 28): the SDK's daemon `placeToolResult` makes a
  message `{ role: "tool", content: [toolResult], parentId }` and its comment says "The messageId parameter names
  the message that carries this result: a tool message, or a user message in an older transcript". droidview
  0.1.3 only knew the older user-message carrier.
- **Blocks** (Anthropic-shaped; the persisted message pool in the binary lists `text`, `thinking`, `signature`,
  `signatureProvider`, `durationMs`, `progressUpdate`, `input`, `thoughtSignature`, `toolUseId`, `content`,
  `isError`, `modelContent`, `displayContent`, `appIdentity`, `respondedBy`, `modelOnly`, `isStreaming`,
  `suppressOutput`, `codexOutput`, `title`):
  - `text { text }`, `image { source }`, `thinking { thinking, signature, durationMs?, progressUpdate? }`,
    `redacted_thinking { data }`, `document`.
  - `tool_use { id, name, input }` in an assistant message: one tool call.
  - `tool_result { toolUseId, content, isError? }` in a user message (the SDK schema; `droidview` reads
    `tool_use_id` / `is_error`, so the reader accepts both spellings). `content` is a string or `text` parts.
- **Other records**: `{ "type": "agent_turn_outcome", ... }` (a turn ended; `reason`), `{ "type":
  "compaction_state", ... }` (history compacted), `message_reaction` and other metadata records
  (`appendTranscriptMetadataRecordSync`, `transcriptRecordOfType`); skipped. The index also stores `title`,
  `cwd`, `tags`, `mission`, `worktree`, `artifacts`, `owner`, `org_id`, `host_id`, `parent`, `calling_*`.

### Tools

The binary's tool-name list (a contiguous string table): `StructuredOutput`, `AnswerPrompt`, `ApplyPatch`,
`ArchiveAgent`, `AskUser`, `ConnectApp`, `ConnectorSearch`, `Create`, `CreateAutomation`, `CreateListener`,
`CreateTask`, `DecisionModel`, `DeferredToolPlaceholder`, `DeleteAutomation`, `DeleteTask`,
`DismissHandoffItems`, `Edit`, `EditAutomation`, `EditAutomationFiles`, `EndFeatureRun`, `Execute`,
`ExitSpecMode`, `FetchUrl`, `GenerateDroid`, `GenerateImage`, `getIdeDiagnostics`, `Glob`, `Grep`,
`InterruptAgent`, `ListAgents`, `ListAutomations`, `ListAutomationTemplates`, `ListSettings`, `ListTasks`,
`ListSessions`, `ListOrganizationSessions`, `LS`, `MessageSession`, `MessageUser`, `MultiEdit`, `openFile`,
`ProposeMission`, `Read`, `ReadAutomation`, `ReadAutomationFiles`, `ReadSession`, `ReadTask`, `RecommendMission`,
`RenameAgent`, `RequestAttention`, `RunAutomation`, `Script`, `SearchSessions`, `SelectFeature`,
`SendInboxMessage`, `SendMessage`, `SetAutomationRunOutcome`, `SetPrAutofix`, `SetWorkstreamPrAutofix`,
`Skill`, `Slack*`, `SpawnAgent`, `StageSettingsChanges`, `StartMissionRun`, `StartSession`, `StartWorkstream`,
`Task`, `TodoWrite`, `ToolSearch`, `Unwatch`, `UpdateTask`, `UpgradeSessionModel`, `ViewSession`,
`ViewOrganizationSession`, `ReadChangedOrganizationWorkstreams`, `WaitFor`, `Watch`, `WebSearch`,
`WithdrawAskUser`, `WaitForScript`, `SetUpComputerUse`.

Input shapes read from the binary's tool descriptions and schema keys:

- `Execute`: `{ command, summary? (a 3-8 word summary), timeout? (seconds, default 60), riskLevel?,
  riskLevelReason?, fireAndForget? }` — SDK 0.12.0 `ExecuteToolInputSchema` and the binary's keys (corrected in
  round 28: there is no `description` or `background` field). `fireAndForget` is "Run command in background
  without waiting for completion. The PID and temp log path are returned." A running job "returns launch text in
  `output`, `exitCode: null`, and `pid`/`outputFile`"; one that "finishes during launch ... instead returns real
  command output and exit status inline"; a timeout resolves with `exitCode: null`, `signal: 'TIMEOUT'`. The
  result object also has `stoppedProcesses`, `outputBytes`, `desktopNote` (binary strings). Its UI strings format
  a failure as "Command failed (exit code: {{code}})" and "Exit code {{code}} ({{count}} lines output)"; a
  result text states `Exit code N` / `exit code: N`.
- `Read`: `{ file_path, offset?, limit? }`.
- `Create`: `{ file_path, content }` ("Writes a file to the local filesystem, overwriting if one exists ... For
  partial changes, use Edit instead": a replacement of a file the session already read is not a new file).
- `Edit`: `{ file_path, old_str, new_str, change_all? }` ("The path to the file to edit", "The exact text to find
  and replace in the file", "The text to replace the old_str with", "Whether to replace all occurrences (true)
  or just the first one (false). Defaults to false").
- `ApplyPatch`: `{ patch }` ("The apply_patch command that you wish to execute"; `*** Begin Patch` / `*** Add
  File:` / `*** Update File:` / `*** Delete File:` / `*** Move to:` / `*** End Patch`, Codex's envelope).
- `Grep`: `{ pattern, path?, glob_pattern?, output_mode? ("file_paths" | "content"), case_insensitive?,
  context_before?, context_after?, head_limit?, multiline?, fixed_string?, type? }`.
- `Glob`: `{ patterns?, folder?, excludePatterns? }` (`folder`: "Absolute path to the directory to search in");
  `LS`: `{ directory_path?, ignorePatterns? }` (SDK 0.12.0 input schemas; neither takes `path`).

## MCP config

From `docs.factory.com/harness/mcp` ("Files and schema") and the binary (`parseJsoncText`, `mcp.json`,
`settings.json`, `jsonc-parser` in its bundled modules):

- **User**: `<home>/mcp.json` (`~/.factory/mcp.json`; `%USERPROFILE%\.factory\mcp.json` on Windows).
- **Folder**: `.factory/mcp.json` in an ancestor directory of the project.
- **Project**: `.factory/mcp.json` in the project root.
- Shape: `{ "mcpServers": { "<name>": Entry } }`. An entry: `type?: "stdio" | "http" | "sse"` (omitted means
  stdio), `command`, `args`, `env?` for stdio; `url`, `headers?`, `oauth?` for http/sse; and the common
  `disabled?`, `enabledTools?`, `disabledTools?`, `timeout?`, `connectTimeout?` (10 s http/sse, 30 s stdio by
  default). Parsed with `jsonc-parser` (`parseJsoncText` in the binary; comments and trailing commas allowed).
- `droid mcp add <name> <command-or-url> [--args/--env/--type/--header/--no-oauth]` writes the user file;
  `droid mcp list`, `droid mcp remove <name>` (user servers only), `droid mcp auth`, `droid mcp permissions`.
  A project server of the same name is loaded instead (one definition per name; organization-managed servers
  first); enabling/disabling a project server copies it into the user file and leaves the project file
  untouched. Droid reloads when an `mcp.json` changes.
- `${NAME}` is expanded in **env values, headers values, and oauth.clientId / oauth.clientSecret only**; it does
  not apply to `command`, `args` or `url` (docs). There is no default-value syntax.
- A stdio server starts in the folder droid runs in (no `cwd` key, no `--root`).
- MCP Apps: the binary has no `ui://`, `mcp-ui` or `ext-apps` handling (the one `mcp-app` hit is a path in
  another agent's state-file ignore list), so the tools answer in text.

## Verdict: BUILD

Pinned from its own published package, SDK types and docs; a plain JSONL store and a documented JSONC MCP file.
The reader is `backend/src/droid-session.ts`; the writer edits `<home>/mcp.json` as JSONC.

## Limits recorded

- The project folder name under `sessions/` is not rebuilt (the sanitizer is compiled bytecode); sessions are
  found by the summary line's `cwd` / `lastCwd`.
- Dev-build homes (`.factory-dev`), `<uuid>.settings.json`, the session index SQLite database, and sub-agent
  lineage (`callingSessionId` / `callingToolUseId`) are not read as sub-agents.
- Kiro CLI, Windsurf/Devin CLI, Trae and QoderCN remain unread.
- MCP Apps: none in 1.40.0.

## QA corrections (round 28, 2026-12-23)

Independent re-read of `@factory/cli` 1.40.0 and `@factory/droid-sdk` 0.12.0 found five divergences in the round-27
reader and one in the home override; see `logs/2026-12-23-r28-atlas-qa-droid.md`:

- Tool results arrive in `role: "tool"` messages (current daemon); the reader only read `role: "user"`.
- Execute's input has `summary` and `fireAndForget`, not `description` / `background`.
- Execute results can be the serialized `{ output, exitCode, signal, pid, outputFile }` object; exit codes also
  appear as "Command failed (exit code: N)" and `"exitCode": N`.
- `Glob` takes `folder` and `LS` takes `directory_path`, not `path`.
- `Create` overwrites a file the session already read; a failed Create / ApplyPatch add is not a created file.
- `FACTORY_HOME_OVERRIDE` replaces the user home (home is `<override>/.factory`), and Windows env names are
  case-insensitive; `hiddenFromUserViews`, `literalText` and `sender` user messages are not the person's prompt.
