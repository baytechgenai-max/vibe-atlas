# Qoder CLI CN layout (pinned from its npm bundle and README)

Qoder CLI CN, the `qoderclicn` command (also the `qodercn` bin dispatcher) of Alibaba's Qoder coding agent,
CN edition: npm package `@qodercn-ai/qoderclicn`, version `1.2.3`. The tarball
`qodercn-ai-qoderclicn-1.2.3.tgz` (38,872,697 bytes; 89 MB unpacked) was extracted read-only to
`~/.cache/vibe-r13/qodercn-src/package/` (`bundle/qoderclicn.js`, 34,896,797 bytes, and `README.md`). Nothing was
installed or run; the fixtures are hand-written from the bundle. The round-25 Qoder CLI layout note
(`logs/2026-12-23-r25-qoder-layout.md`) pinned `@qoder-ai/qodercli` 1.2.3; this note pins the CN build.

## What it is

The CN build is the same program as Qoder CLI 1.2.3 with a different brand table (`Cir.cn` in the bundle). The
bundle carries both tables (`Cir.global` and `Cir.cn`); `qs` picks `Cir.cn` for this package
(`Ho = JS = !0; uUe = JS ? Cir.cn : Cir.global`). `Cir.cn` sets:

- `BRAND_NAME: "QoderCN"`, `BRAND_CLI_NAME: "Qoder CLI CN"`, `BRAND_CLI_BIN: "qoderclicn"`,
  `BRAND_FIXED_CLI_BIN: "qodercli"`, `BRAND_CLI_SLUG: "qoder-cli-cn"`,
  `BRAND_NPM_PACKAGE: "@qodercn-ai/qoderclicn"`, `BRAND_MCP_CLIENT_NAME: "qoderclicn"`,
  `BRAND_WEBSITE_URL: "https://qoder.cn"`.
- `BRAND_USER_CONFIG_DIR_NAME: ".qoder-cn"` but `BRAND_PROJECT_CONFIG_DIR_NAME: ".qoder"` (the same project folder
  as Qoder CLI), `BRAND_IGNORE_FILE: ".qoder-cnignore"`, `BRAND_PLUGIN_META_DIR: ".qoder-plugin"`.
- `BRAND_ENV_PREFIX: "QODERCN_"` (so the env helpers `Use(name)` / `Fo(name)` read `QODERCN_*`; the fixed prefix
  `QODER_` still reads `QODER_*` for shared SDK variables such as `QODER_SDK_ACCESS_TOKEN`),
  `BRAND_CLI_IDENTIFICATION_ENV_VAR: "QODERCN_CLI"` (set to `"1"` in the environment of every shell and MCP
  server the CLI starts: `{ [jOe]: ZQn }` with `ZQn = "1"`, `beforeSanitization`), `BRAND_KEYCHAIN_PREFIX:
  "qoder-cli-cn"`, `BRAND_OAUTH_SERVICE: "qoder-cli-cn-oauth"`.

`package.json` bins: `qoderclicn` → `bundle/qoderclicn.js`, `qodercn` → `bundle/qodercn-npm-dispatcher.cjs`.
Engines `node >= 20.9.0`. The bundled README is Qoder's, with a "配置目录环境变量" section that has a QoderCN row.

## Home and paths

From the bundle (`si`, `Sl`, `Sle`, `dma`, `Hbr`, `Tt.getGlobalSettingsPath`) and the README section
"配置目录环境变量":

- **Config root** (`si()`), in order:
  1. `$QODERCN_CONFIG_DIR` when non-empty (resolved with `path.resolve`, then NFC-normalized);
  2. else `($QODERCN_CLI_HOME when non-empty, else os.homedir() or os.tmpdir())` joined with the folder name,
     NFC-normalized.
- **Folder name** (`Sle` with `rawValue: process.env.QODERCN_CONFIG_DIR_NAME`, `userDefault: ".qoder-cn"`,
  `projectDefault: ".qoder"`; `iQ = Hbr.userConfigDirName`, `fn = Hbr.projectConfigDirName`):
  `$QODERCN_CONFIG_DIR_NAME` when set and valid, else `.qoder-cn`. The rules are Qoder CLI's `dma()`: NFC, 1 to
  64 code points of Unicode letters, numbers, marks, `.`, `_`, `-` and inner spaces; no leading or trailing space,
  no trailing `.`, not `.` or `..`, not a Windows reserved name (`CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`,
  `LPT1`-`LPT9`, with or without an extension), and not one of `.git .svn .hg .vscode .idea .husky .github
  node_modules bower_components` (case-insensitive). An invalid name makes the CLI refuse to start; the reader
  falls back to `.qoder-cn`. The project settings folder is `.qoder` by default (shared with Qoder CLI) and
  follows the same variable when set (the README's table: `<cwd>/abc` when the name is `abc`). The README says
  the directory-name variable never overrides `$QODERCN_CONFIG_DIR` and does not fall back to `.qoder-cn` once
  set.
- **Default user root**: `~/.qoder-cn` on every platform (also Windows; `%USERPROFILE%\.qoder-cn`).
  `--config-dir` (the `jK()` override) is a CLI flag and moves no file by disk itself.

## Sessions

- **Project folder** (`ZPe`, `lI`, `Dg`): `<config>/projects/<slug>/`, where `<slug>` is the folder's path with
  every character that is not an ASCII letter or digit turned into `-` (no lower-casing). Over 200 characters it is
  the first 200 of that, `-`, and `Math.abs(h).toString(36)` where `h = 33 * h ^ code` starts at 5381 (JavaScript
  int32 arithmetic). The CLI's working folder is `realpathSync(...).normalize("NFC")`, so the slug is taken from
  the NFC form.
- **Transcript** (`BE`): `<config>/projects/<slug>/<session-id>.jsonl`, one record per line; `<session-id>` is a
  UUID (its file name). The CLI's listing takes `*.jsonl` files named `[A-Za-z0-9][A-Za-z0-9._-]*` without `..`
  (`CEe`), by mtime, newest first, ties by file name.
- **Sub-agents**: `<config>/projects/<slug>/<session-id>/subagents/agent-<id>.jsonl` (with
  `agent-<id>.meta.json`), records carrying `isSidechain: true` and `agentId`.
- **State**: `<session-id>/state.json` (compression state) and `<session-id>/compression-v2/state.json` are not
  the transcript; a logs folder (`logs/sessions/<project_id>/<session_id>/segments/<runId>.jsonl`) is diagnostics.

### Record format

Claude Code's JSONL, record for record (the same as Qoder CLI 1.2.3):

- Every record: `uuid`, `parentUuid`, `sessionId`, `cwd`, `timestamp` (ISO), `version`, `userType`
  (`"external"`), `isSidechain`, `type`, and optionally `gitBranch`, `agentId`, `requestId`.
- `type: "user"`: `message: { role: "user", content }` — a string prompt, content blocks, or a `tool_result` block
  `{ type: "tool_result", tool_use_id, content, is_error? }`; `toolUseResult` beside `message`; `isMeta`,
  `isCompactSummary`, `isVisibleInTranscriptOnly`, `isVirtual` flags.
- `type: "assistant"`: `message: { id, type: "message", role: "assistant", model, stop_reason, content:
  [{ type: "text", text } | { type: "tool_use", id, name, input }] }`.
- Metadata records: `custom-title` (`customTitle`), `ai-title` (`aiTitle`), `summary` (`leafUuid`, `summary`),
  `last-prompt`, `tag`, `workspace-directories`, `runtime-config`, `mode`, `content-replacement`,
  `file-history-snapshot`, `token-stats`, `active-leaf`, `relocated`, `worktree-state`. The writer puts cached
  metadata records at the FRONT of a resumed, forked or relocated transcript; `maxLineBytes` is 8 MB; the reader
  skips malformed lines and record kinds it does not know.
- `toolUseResult` of an edit: `{ type: "create" | "update", filePath, content, originalFile, structuredPatch:
  [{ lines }] }` for Write/Edit; `{ filenames }` for Grep/Glob; Bash/PowerShell carry `exitCode`, `stdout`,
  `stderr`, `interrupted` (and `isImage`); PowerShell's result text puts `Exit code N` at the END, after
  `stdout:` / `stderr:`, followed optionally by `Signal: X` / `[Command was interrupted]` / `Full output (...) saved
  to: ...`; parallel results in one user entry carry `toolUseResult` as an array in block order.

### Tools

The same tool-name list as Qoder CLI 1.2.3: `Read`, `Write`, `Edit`, `NotebookEdit`, `Glob`, `Grep`, `Bash`,
`PowerShell` (the shell tool on Windows, `{ command }`), `WebFetch`, `WebSearch`, `ImageSearch`, `ImageGen`,
`ImageUnderstand`, `VideoGen`, `VideoGenRetrieve`, `TodoWrite`, `Skill`, `AskUserQuestion`,
`AskUserQuestionAsync`, `ExitPlanMode`, `EnterPlanMode`, `Agent` / `Task`, `SendMessage`, `EnterWorktree`,
`ExitWorktree`, `CompleteTask`, `Monitor`, `TaskStop`, `BashInput` / `BashOutput` / `BashResize`, `Sleep`,
`Workflow`, `CodebaseInvestigator`, `GetGoal` / `CreateGoal` / `UpdateGoal`, `CronCreate` / `CronDelete` /
`CronList`, `ScheduleWakeup`, `TaskCreate` / `TaskGet` / `TaskUpdate` / `TaskList`, and MCP tools
`mcp__<server>__<tool>`. `MultiEdit` is not in this version's tool list.

## MCP config

- **User**: `<config>/settings.json`, top-level `mcpServers` (`Tt.getGlobalSettingsPath()` =
  `path.join(Tt.getGlobalConfigDir(), "settings.json")`). Parsed as JSONC: comments and trailing commas allowed
  (`allowTrailingComma: true`). Entry schema (`zKr`, the same `MCPServerConfig` as Qoder CLI): `{ command?,
  args?, env?, cwd?, url?, http_url?, headers?, tcp?, type? ("sse" | "http"), timeout?, trust?, description?,
  include_tools?, exclude_tools? }` — a stdio entry is `{ command, args }` with no `type`.
- **Project**: `<cwd>/.qoder/settings.json`, `<cwd>/.qoder/settings.local.json` (the default scope of
  `qoderclicn mcp add`, loaded in a trusted folder), `<cwd>/.mcp.json`; project servers are merged over the user
  servers by name and a project server is `pending` until approved (`mcp.enabledProjectMcpServers`,
  `mcp.enableAllProjectMcpServers`, `mcp.disabledProjectMcpServers` in the user settings). Plugins carry
  `.mcp.json` / `mcp.json`.
- **Flag**: `--mcp-config` / `$QODERCN_MCP_CONFIG` (a file path or inline JSON; `$8n = QODERCN_MCP_CONFIG`).
- `${VAR}` / `${VAR:-default}` is expanded in a server's command, env values and remote URL/headers
  (`expandMcpEnvVars`, `Vu(...)` in the MCP server builder); an undefined variable is left as written.
- A stdio server starts in the folder the CLI runs in (`cwd` defaults to it): no `--root`.
- Commands: `qoderclicn mcp list`, `qoderclicn mcp get <name>`, `qoderclicn mcp add` (writes the local scope by
  default); in session, `/mcp`.
- MCP Apps: 1.2.3 reads no `ui://` resources (the bundle has no `ui://`, `mcp-ui` or `mcp-app` handling), so the
  tools answer in text with the link to the map.

## Verdict: BUILD

Pinned from its published bundle, readable, and documented; the CN build reuses the Qoder CLI reader (the same
Claude Code records) with its own home and env variables. The reader is `backend/src/qodercn-session.ts`; the
writer edits `<config>/settings.json` as JSONC.

## Limits recorded

- The folder is the only tell between a Qoder CLI CN transcript, a Qoder CLI transcript and a Claude Code one
  (the records are identical): a Qoder CLI CN transcript copied outside `~/.qoder-cn/projects` reads as Claude
  Code's (or Qoder CLI's, under `~/.qoder/projects`).
- Sub-agent metadata files (`agent-<id>.meta.json`), `state.json` and `compression-v2/state.json` are not read.
- `QODERCN_CONFIG_DIR_NAME` also renames the CN build's project settings folder (`.qoder` by default); Atlas
  writes only the user settings file, so it honours the variable for the user config root.
- The CN build shares `.qoder/` project settings with Qoder CLI; the two are told apart by their homes
  (`~/.qoder` vs `~/.qoder-cn`), env prefixes (`QODER_` vs `QODERCN_`) and process markers (`QODER_CLI` vs
  `QODERCN_CLI`).
- MCP Apps: none in 1.2.3.
