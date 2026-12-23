# Qoder CLI layout (pinned from its npm bundle and README)

Qoder CLI, the `qodercli` command of Alibaba's Qoder coding agent: npm package `@qoder-ai/qodercli`,
version `1.2.3`, published 2026-12-22T12:31:42Z (302 versions since 2025-09-24; 106,907 downloads in
the last month, 2026-11-22 to 2026-12-21). Homepage `https://qoder.com/cli`; no public source
repository (the Qoder IDE is closed source). Read on 2026-12-23 from the npm tarball
`qodercli-1.2.3.tgz` (38,865,689 bytes; 93,169,813 bytes unpacked), extracted read-only to
`~/.cache/vibe-r13/qodercli-tarball/` (`package/bundle/qodercli.js`, 34.8 MB, and `package/README.md`).
Nothing was installed or run; the fixtures are hand-written from the bundle.

## Why this agent (the round-25 research)

Candidates, each checked against its public source or docs for a locally stored session format:

| Candidate | Public source / docs | Local session format | Readable? |
| --- | --- | --- | --- |
| Cursor CLI (`cursor-agent`) | cursor.com docs | `~/.cursor/projects/<folder>/agent-transcripts/<id>/<id>.jsonl` | **Already read**: `cursor-session.ts` covers the editor and `cursor-agent` alike |
| OpenAI Codex app | github.com/openai/codex | `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl` | **Already read**: `codex-session.ts` was built against the Codex Desktop sessions |
| Kiro | IDE and CLI closed source; kiro.dev/docs/cli/chat/session-management.md | "Local database (`~/.kiro/`)" per folder; `/chat save` writes a V3 zip archive, 2.x JSON session files; schema not documented, no public source | No: the database format is undocumented |
| Windsurf (Cascade) | closed source; docs.windsurf.com now "Cascade (Legacy)" under Devin Desktop; Devin CLI docs (docs.devin.ai/cli) | No local session storage documented (Devin CLI has `/resume`, `/ls`, session ids like `brisk-otter`, but no path or format); MCP config paths only | No: format not documented |
| Trae | IDE closed source; docs.trae.ai has no session storage page. `bytedance/trae-agent` (MIT, 12,260 stars) is a separate open-source CLI whose `trajectories/trajectory_<stamp>.json` (docs/TRAJECTORY_RECORDING.md) is written only when asked | IDE history: proprietary storage; trae-agent: a run report, not a session store | No for Trae; trae-agent is not the IDE |
| **Qoder (Qoder CLI)** | npm `@qoder-ai/qodercli` 1.2.3 (bundle readable), README documents the config folders | `~/.qoder/projects/<slug>/<session-id>.jsonl`, Claude Code's JSONL; sub-agents `<session-id>/subagents/agent-<id>.jsonl`; titles `custom-title` / `ai-title` / `summary` | **Yes**: plain JSONL, documented config root, same parser as Claude Code |

Qoder CLI wins: the largest agent of the list with a readable local format, and its format is Claude
Code's (the bundle is a Claude Code fork), so Atlas's existing `ClaudeTranscript` reads it.

## Home and paths

From the bundle (`si`, `Sle`, `dma`, `Tt.getGlobalSettingsPath`, `Dg`, `ZEp`/`lI`/`BE`) and the README
section "配置目录环境变量" (the two tables of environment variables):

- **Config root** (`si()`), in order:
  1. `$QODER_CONFIG_DIR` when non-empty (the README: `--config-dir` first at the CLI; the env var
     replaces it; resolved with `path.resolve`);
  2. `$QODER_CLI_HOME` when non-empty, joined with the folder name;
  3. the home folder, joined with the folder name.
- **Folder name** (`Sle`): `$QODER_CONFIG_DIR_NAME` when set, else `.qoder`. A set value is
  NFC-normalised and must be 1-64 code points of Unicode letters, numbers, marks, `.`, `_`, `-` and
  inner spaces; no leading or trailing space, no trailing `.`, not `.` or `..`, not a Windows reserved
  name (`CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`, with or without an extension), and
  not one of `.git .svn .hg .vscode .idea .husky .github node_modules bower_components` (case-insensitive).
  An invalid name makes the CLI refuse to start; the reader falls back to `.qoder`.
  Default: `~/.qoder` on every platform (README table: 用户配置根目录 `~/.qoder`; Windows included —
  the `%APPDATA%\Qoder\qodercli` path in the bundle is the machine-id cache, not the config root).
- The QoderCN build is a separate npm package (`@qodercn-ai/qoderclicn`, `QODERCN_*` variables,
  `~/.qoder-cn`); not read here.

## Sessions

- **Project folder** (`ZPe`, `lI`, `Dg`): `<config>/projects/<slug>/`, where `<slug>` is the folder's
  path with every character that is not an ASCII letter or digit turned into `-` (no lower-casing).
  Over 200 characters it is the first 200 of that, `-`, and `Math.abs(h).toString(36)` where
  `h = 33 * h ^ code` starts at 5381 (JavaScript int32 arithmetic; `h = (33*h) ^ charCode`).
  The CLI's working folder is `realpathSync(...).normalize("NFC")` (`dS` / `tJ`), so the slug is taken
  from the NFC spelling (a decomposed accent is one `-`); `uAo` compares session paths NFC too.
- **Transcript**: `<config>/projects/<slug>/<session-id>.jsonl`, one record per line; `<session-id>` is
  a UUID (its file name). The CLI lists a project's `.jsonl` files by mtime, newest first, taking only
  names matching `CEe` = `/^[A-Za-z0-9][A-Za-z0-9._-]*$/` without `..`. Its reader skips malformed lines,
  invalid shapes and record kinds it does not know (not fatal to the session).
- **Sub-agents**: `<config>/projects/<slug>/<session-id>/subagents/agent-<id>.jsonl` (with
  `agent-<id>.meta.json`), the records carrying `isSidechain: true` and `agentId`.
- **State**: `<session-id>/state.json` is compression state (`compression-v2`), not the transcript.
  A logs folder (`logs/sessions/<project_id>/<session_id>/segments/<runId>.jsonl`) is diagnostics.

### Record format

Claude Code's JSONL, record for record (the bundle's writer and reader are Claude Code's):

- Every record: `uuid`, `parentUuid`, `sessionId`, `cwd`, `timestamp` (ISO), `version`, `userType`
  (`"external"`), `isSidechain`, `type`, and optionally `gitBranch`, `agentId`, `requestId`.
- `type: "user"`: `message: { role: "user", content }` — a string prompt, content blocks, or a
  `tool_result` block `{ type: "tool_result", tool_use_id, content, is_error? }`; `toolUseResult`
  beside `message` (an object for one result; an array in block order when the entry holds several
  `tool_result` blocks — parallel tool calls; `D6` reads the block's own); `isMeta`, `isCompactSummary`,
  `isVisibleInTranscriptOnly`, `isVirtual` flags.
- `type: "assistant"`: `message: { id, type: "message", role: "assistant", model, stop_reason,
  content: [{ type: "text", text } | { type: "tool_use", id, name, input }] }`.
- Metadata records: `custom-title` (`customTitle`), `ai-title` (`aiTitle`), `summary` (`leafUuid`,
  `summary`), `last-prompt`, `tag`, `workspace-directories`, `mode`, `content-replacement`,
  `file-history-snapshot`, `token-stats`, `active-leaf`, `relocated`, `worktree-state`. A resumed,
  forked or relocated transcript opens with its cached metadata records (no `uuid`): `last-prompt`,
  `custom-title`, `ai-title`, `tag`, `workspace-directories`, `runtime-config`, `active-leaf`.
- `toolUseResult` of an edit is Claude Code's: `{ type: "create" | "update", filePath, content,
  originalFile, structuredPatch: [{ lines }] }` for Write/Edit; `{ filenames }` for Grep/Glob.

### Tools

From the bundle's tool-name constants: `Read` (`file_path`), `Write` (`file_path`, `content`),
`Edit` (`file_path`, `old_string`, `new_string`, `replace_all`), `NotebookEdit`, `Glob`
(`pattern`, `path`), `Grep` (`pattern`, `path`), `Bash` (`command`, `run_in_background`), `PowerShell`
(the shell tool on Windows; same `{ command }` input; its result text is `stdout:\n…`, `stderr:\n…`,
then `Exit code N` (and `Signal: X` when signalled) at the END, then `[Command was interrupted]` /
`Full output (…) saved to: …` when present; its `toolUseResult` carries `exitCode`, `stdout`, `stderr`,
`interrupted`, `timedOut?`),
`WebFetch`, `WebSearch`, `ImageSearch`, `ImageGen`, `ImageUnderstand`, `VideoGen`, `VideoGenRetrieve`,
`TodoWrite`, `Skill`, `AskUserQuestion`, `AskUserQuestionAsync`, `ExitPlanMode`, `EnterPlanMode`,
`Agent` / `Task`, `SendMessage`, `EnterWorktree`, `ExitWorktree`, `CompleteTask`, `Monitor`,
`TaskStop`, `BashInput` / `BashOutput` / `BashResize`, `Sleep`, `Workflow`, `CodebaseInvestigator`,
`GetGoal` / `CreateGoal` / `UpdateGoal`, `CronCreate` / `CronDelete` / `CronList`, `ScheduleWakeup`,
`TaskCreate` / `TaskGet` / `TaskUpdate` / `TaskList`, and MCP tools `mcp__<server>__<tool>`.
`MultiEdit` is not in this version's tool list.

## MCP config

- **User**: `<config>/settings.json`, top-level `mcpServers` (`Tt.getGlobalSettingsPath()`). Parsed as
  JSONC: comments and trailing commas allowed (`allowTrailingComma: true`, comments not disallowed).
  Entry schema (`zKr` in the bundle): `{ command?, args?, env?, cwd?, url?, http_url?, headers?,
  tcp?, type? ("sse" | "http"), timeout?, trust?, description?, include_tools?, exclude_tools? }` —
  a stdio entry is `{ command, args }` with no `type`.
- **Project**: `<cwd>/.mcp.json` (`mcpServers`), merged over the user servers by name; a project
  server is `pending` until approved (`mcp.enabledProjectMcpServers`, `mcp.enableAllProjectMcpServers`,
  `mcp.disabledProjectMcpServers` in the user settings). `<cwd>/.qoder/settings.json` and
  `settings.local.json` hold project settings. Plugins carry `.mcp.json` / `mcp.json`.
- **Flag**: `--mcp-config` / `$QODER_MCP_CONFIG` (a file path or inline JSON).
- `${VAR}` / `${VAR:-default}` is expanded in a server's command, env values and remote URL/headers
  (`expandMcpEnvVars`); an undefined variable is left as written.
- A stdio server starts in the folder the CLI runs in (`cwd` defaults to it): no `--root`.
- Commands: `qodercli mcp list`, `qodercli mcp get <name>`; no `mcp add`. In session, `/mcp`.
- MCP Apps: 1.2.3 reads no `ui://` resources (the bundle has no `ui://`, `mcp-ui` or `mcp-app`
  handling), so the tools answer in text with the link to the map.

## Verdict: BUILD

Pinned, readable, documented, and the largest agent of the candidates. The reader reuses
`ClaudeTranscript` (with `PowerShell` added to its shell tools); the writer edits
`<config>/settings.json` as JSONC.

## Limits recorded

- The folder is the only tell between a Qoder CLI transcript and a Claude Code one (the records are
  identical): a Qoder transcript copied outside `~/.qoder/projects` reads as Claude Code's.
- QoderCN (`~/.qoder-cn`) is not read.
- Sub-agent metadata files (`agent-<id>.meta.json`) and `state.json` are not read.
- MCP Apps: none in 1.2.3.
