# Janus layout (pinned from source)

Janus `janus-sh/Janus` v0.3.2, tag commit `acf2763` (2026-11-26), MIT. Read from a clone at that tag on
2026-12-22 (nothing installed or run). Janus is a thin wrapper: the engine is
`@earendil-works/pi-coding-agent` **1.6.1** (dependency in `package.json`), so sessions, settings and
tools are pi's. Janus only renames the app and adds the free-model router (`lib/`, `extension/janus.mjs`).

## Home and paths

From `lib/main.mjs` (lines 34-46), `lib/engine.mjs`, and pi 1.6.1 `dist/config.js`:

- `home = $JANUS_HOME ?? ~/.janus` (`main.mjs`). Old name `~/.anus` is copied once to `~/.janus` when
  neither `JANUS_HOME` nor `JANUS_CODING_AGENT_DIR` is set (`migrateHome`, `lib/home.mjs`); the old folder
  is left as it is.
- `agentDir = $JANUS_CODING_AGENT_DIR ?? <home>/agent` (`main.mjs:44`); Janus exports it as
  `JANUS_CODING_AGENT_DIR` for the engine.
- The engine reads `pkg.piConfig = { name: "janus", configDir: ".janus" }` from a "front" folder
  (`~/.janus/engine/<pi ver>-<janus ver>/package.json`, `prepareFront`, `lib/engine.mjs:36-50`). So pi's
  `APP_NAME` is `janus` and `CONFIG_DIR_NAME` is `.janus` (`dist/config.js:488-498`):
  - `ENV_AGENT_DIR = JANUS_CODING_AGENT_DIR` (a leading `~` expanded by `normalizePath`; relative from
    the folder Janus starts in)
  - `ENV_SESSION_DIR = JANUS_CODING_AGENT_SESSION_DIR`
  - project config folder = `<cwd>/.janus/` (settings, mcp; project MCP only after project trust:
    `dist/extensions/mcp/config.js:105-106`, `<cwd>/<CONFIG_DIR_NAME>/mcp.json`)
- App files actually seen under `~/.janus/agent`: `auth.json` (keys, 0600), `settings.json`,
  `sessions/`, `free-models.json`, `openrouter-models.json`, `janus-rest.json`, `themes/`,
  `janus-debug.log` (`README.md:55`, `lib/setup.mjs`, `extension/janus.mjs:35-40`).

## Sessions (pi 1.6.1 engine format)

From pi 1.6.1 `docs/session-format.md`, `docs/sessions.md`, `dist/config.js`, `dist/core/session-manager.js`
and `dist/utils/paths.js`:

- Default location: `<agentDir>/sessions/--<encoded cwd>--/<timestamp>_<session id>.jsonl`.
  `<encoded cwd>` = working folder with leading `/` or `\` removed and `/`, `\`, `:` turned into `-`
  (`getDefaultSessionDirPath`, `session-manager.js:293-296`). File timestamp = header time with `:` and
  `.` turned into `-` (`session-manager.js:726`). Session id is a UUID by default.
- Custom folder: `--session-dir` CLI flag > `$JANUS_CODING_AGENT_SESSION_DIR` (tilde expanded; relative
  from the start folder) > `sessionDir` setting (project `<cwd>/.janus/settings.json` over the agent dir's
  `settings.json`, deep-merged; `settings-manager.js:124,220,548`). A custom folder holds the files
  directly and only files whose header `cwd` matches the folder are listed (`sessionCwdMatches`).
- Format is unchanged from pi 1.11.0 (Atlas's pi reader): first line
  `{ "type": "session", "version": 3, "id", "timestamp", "cwd", "parentSession"? }`; every other line a
  tree entry `{ type, id, parentId, timestamp }`. Entry types: `message` (`role` `system` (prompt/tools;
  not read), `user`, `assistant` with `text`/`thinking`/`toolCall { id, name, arguments }` blocks,
  `toolResult { toolCallId, toolName, content, details, isError }`, `bashExecution` for `!` commands),
  `session_info { name }` (title), `model_change`, `thinking_level_change`, `usage`, `compaction`,
  `context_edit`, `branch_summary`, `custom`, `custom_message`, `label`. Versions 1 and 2 migrate on
  load; v3 is current.
- `/fork` copies source entries verbatim (same ids) into a file whose header names `parentSession`
  (`SessionManager.forkFrom`, `session-manager.js:1399`); `/tree` branches in place and stay in the file.
- Tools in pi 1.6.1 `dist/core/tools/`: `read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`,
  `powershell` (+ `codemode` for MCP tools). `edit` result `details` = `{ diff, patch, firstChangedLine }`
  with `patch` a unified diff (`edit-diff.js:452-478`); `write` result text
  `Successfully wrote to <path>`, `details: undefined` (no created/overwritten signal). Bash status line
  in the result text: `Command exited with code N`, `Command timed out after N seconds`,
  `Command aborted`, `Command terminated without an exit code` (`bash.js:300-335`).
- `extension/janus.mjs` registers the `janus` provider/router and hooks (`session_start`,
  `agent_start`, `agent_settled`, `session_shutdown`, `tool_call`); it adds no new tools and writes no
  custom session entries.

## MCP config

From pi 1.6.1 `docs/mcp.md`, `dist/extensions/mcp/{config,cli}.js`:

- User file: `<agentDir>/mcp.json` — i.e. `~/.janus/agent/mcp.json`, or
  `$JANUS_CODING_AGENT_DIR/mcp.json`, or `$JANUS_HOME/agent/mcp.json` when `JANUS_HOME` is set
  (`config.js:105`).
- Project file: `<project>/.janus/mcp.json`, read only after project trust; a project entry replaces a
  user-level entry of the same name (`config.js:106`).
- Shape: `{ "mcpServers": { "<name>": { "command", "args", "env", "cwd" } | { "url", "headers", ... } } }`,
  plain JSON; top-level `autoEnableCodemode` (default true). `pi mcp add` (here: `janus mcp add`) writes
  `{ "command", "args" }`; server name `[A-Za-z0-9_-]+`, tools named `mcp__<server>__<tool>`.
- Exposure: default `codemode`; `exposure: "direct"` declares the tools to the model. Entry keys the user
  may set: `enabled`, `exposure`, `toolExposure`, `timeout`, `description`, `env`, `cwd`.
- MCP Apps: none — resources with `ui://` URIs or `text/html;profile=mcp-app` are omitted
  (`docs/mcp.md:248`, inherited from pi).

## Verdict

Janus is **BUILD**: session layout is fully pinned and identical to the pi format Atlas already reads —
only the paths/env/config-folder differ (`~/.janus/agent`, `JANUS_HOME`, `JANUS_CODING_AGENT_DIR`,
`JANUS_CODING_AGENT_SESSION_DIR`, `.janus/settings.json`, `<agentDir>/mcp.json`).

## DeepSeek Reasonix

Not pinned in this round (time). Research note (2026-12-22): `esengine/DeepSeek-Reasonix`,
studio-v2.61.0 (2026-11-12), commit `cd20bb5`, `~/.reasonix` / `REASONIX_HOME`; README banner says
unmaintained since 2026-11-12; not DeepSeek-official. Stays **WAIT** until source is cloned and the layout
confirmed; the unmaintained banner argues against building.
