/**
 * `vibe-atlas setup --write <agent>` / `--remove <agent>`: add (or take out) the Vibe Atlas MCP
 * server in one agent's own config, after showing the exact change as a diff and asking. Only the
 * `vibe-atlas` entry is touched: everything else in the file keeps its bytes (the edit is one splice
 * of the original text, checked afterwards by parsing both versions and comparing everything but
 * that entry). The original is copied to `<file>.vibe-atlas-<time>.bak` first. A file that does not
 * parse is refused and left as it is.
 *
 * Where each agent keeps its servers (read 2026-12-21 in each tool's own documentation or source,
 * and measured with a throwaway HOME where the tool was installed):
 *
 * - Claude Code: user scope is `~/.claude.json`, top-level `mcpServers` ("User-scoped servers are
 *   stored in ~/.claude.json", https://code.claude.com/docs/en/mcp#user-scope); with
 *   `CLAUDE_CONFIG_DIR` set, the `.claude.json` file lives in that folder instead
 *   (https://code.claude.com/docs/en/claude-directory). When the `claude` CLI is on PATH the change
 *   is made by its own command, `claude mcp add-json --scope user <name> <json>` (and `claude mcp
 *   remove --scope user <name>`), documented on the same page; measured with Claude Code 2.1.351:
 *   it writes `{"type":"stdio","command":...,"args":[...]}` and refuses a name that exists, so a
 *   stale entry is removed first. The JSON goes as an argument: Claude Code refuses JSON on stdin
 *   inside a Claude Code session. On Windows a `claude.cmd` shim cannot take a JSON argument
 *   through cmd.exe safely, so there the file is edited directly unless `claude.exe` is found.
 * - Codex: `~/.codex/config.toml`, a `[mcp_servers.<name>]` table with `command` and `args`
 *   (https://developers.openai.com/codex/mcp; `CODEX_HOME` replaces `~/.codex`, and Codex refuses a
 *   `CODEX_HOME` that does not exist). Measured with codex-cli 0.177.4: `codex mcp add` writes
 *   exactly `[mcp_servers.vibe-atlas]` / `command = "node"` / `args = [...]`, replaces a stale table
 *   whole (its `.env` subtable too) and keeps the rest of the file as it was.
 * - Open Interpreter (github.com/openinterpreter/openinterpreter), a distribution fork of Codex, read at tag
 *   `rust-v0.0.71` (commit `cc09c2e`, 2026-12-07); Open Interpreter was not run here. Its product home is
 *   `$INTERPRETER_HOME` (which must exist and be a directory, or the tool errors) or `~/.openinterpreter`;
 *   `CODEX_HOME` is deliberately ignored so the two stay apart (codex-rs/utils/home-dir/src/lib.rs). User config
 *   is `<home>/config.toml` with the same `[mcp_servers.<name>]` table as Codex and `command` / `args`
 *   (docs/config.md, `codex-rs/cli/src/mcp_cmd.rs`; `interpreter mcp add` writes there too); project config
 *   `.openinterpreter/config.toml` exists in a trusted project (docs/config.md) but, as for Codex, the user file
 *   is what is written. A stdio server starts in the folder Open Interpreter runs in: no `--root`. Its app-server
 *   code keeps Codex's MCP Apps (`ui://`) handling (`codex-rs/app-server-protocol/src/protocol/thread_history.rs`);
 *   whether its terminal draws the view was not checked here.
 * - Cursor: the project's `.cursor/mcp.json` or the global `~/.cursor/mcp.json`, `mcpServers`
 *   ("Project Configuration: create .cursor/mcp.json in your project", "Global Configuration:
 *   create ~/.cursor/mcp.json in your home directory", https://cursor.com/docs/context/mcp, which
 *   now redirects to https://docs.grok.com/build/agents-window/mcp). Measured with the Cursor CLI
 *   2026.12.15: a global server starts in the folder `cursor-agent` runs in, so the global entry has
 *   no `--root`; the project entry names the project (the CLI does not expand `${workspaceFolder}`).
 * - Gemini CLI: `~/.gemini/settings.json`, `mcpServers` with `command` and `args`
 *   (https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md, "Configure the
 *   MCP server in settings.json"; user settings file in docs/reference/configuration.md).
 *   `GEMINI_CLI_HOME` replaces the home folder (same page, and `homedir()` in
 *   packages/core/src/utils/paths.ts). Gemini CLI reads the file with comments stripped
 *   (`JSON.parse(stripJsonComments(content))`, packages/cli/src/config/settings.ts), so comments
 *   are accepted here too, and kept. It starts a stdio server without a `cwd` unless one is given
 *   (packages/core/src/tools/mcp-client.ts), so in the folder it runs in: no `--root`.
 * - OpenCode: read in its source, github.com/anomalyco/opencode (formerly sst/opencode) at tag
 *   v2.6.6 (commit bd15a6c), and at v1.1.65 (34ebe81) for 1.x; OpenCode itself was not run here.
 *   `opencode mcp add` picks the first of `opencode.json`, `opencode.jsonc`, `.opencode/opencode.json`
 *   and `.opencode/opencode.jsonc` that exists in the project, else `opencode.json`; `--global` does the
 *   same in the global config folder (packages/cli/src/commands/handlers/mcp/add.ts,
 *   `resolveConfigPath`). That folder is `$OPENCODE_CONFIG_DIR` (packages/util/src/global.ts; 1.x
 *   reads it as one more folder), else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`, on
 *   every platform (packages/util/src/global-roots.ts). Both files are JSONC: comments and trailing
 *   commas are allowed, and kept. The entry is the 1.x form, `"mcp": { "<name>": { "type": "local",
 *   "command": [command, ...args], "enabled": true } }` (packages/core/src/v1/config/mcp.ts), which
 *   1.x reads as it is and 2.x converts (packages/core/src/config/normalize.ts, `normalizeMcp`, and
 *   v1/config/migrate.ts, `migrateMcp`). 2.x's own form, `mcp.servers.<name>` (services/site/src/
 *   docs/content/mcp-servers.mdx), would be read by 1.x as a server named "servers" and refused.
 *   When a file holds both forms under one name, 2.x keeps `mcp.servers.<name>`: that is pointed
 *   out, not edited. OpenCode starts a local server in the workspace folder (`cwd` "defaults to the
 *   workspace", same docs page). As with Cursor, the project file is the default (its entry names
 *   the project with `--root`) and `--global` writes the global file (no `--root`). MCP Apps: the
 *   terminal does not draw them; 2.x's desktop app can, behind the experimental `mcp_apps` flag
 *   (packages/schema/src/config/flag.ts; packages/desktop/features/mcp-apps).
 * - MiMo Code (github.com/XiaomiMiMo/MiMo-Code), read at tag v0.1.18 (commit c76be68, 2026-11-27, the
 *   newest release); MiMo Code was not run here. Xiaomi's fork of OpenCode, so its config is OpenCode's
 *   with MiMo's names and the XDG folders on every platform (packages/shared/src/global.ts
 *   `resolveMimocodeHome` with xdg-basedir 5.1.0): the global folder is `$MIMOCODE_HOME/config`,
 *   else `$XDG_CONFIG_HOME/mimocode`, else `~/.config/mimocode` (`MIMOCODE_HOME` must be an absolute
 *   path, as MiMo Code checks); its data folder is `<MIMOCODE_HOME>/data`, else
 *   `$XDG_DATA_HOME/mimocode`, else `~/.local/share/mimocode` (the README says macOS
 *   `~/Library/Application Support/mimocode`, but no source code branches by platform).
 *   `mimo mcp add` (packages/cli/src/cli/cmd/mcp.ts `resolveConfigPath`) picks the first that exists
 *   of `mimocode.json`, `mimocode.jsonc`, `.mimocode/mimocode.json`, `.mimocode/mimocode.jsonc` in
 *   the project (the folder's files before `.mimocode/`'s), else `mimocode.json`; with `--global`
 *   the first of `mimocode.json` / `mimocode.jsonc` in the global folder, else `mimocode.json`. Key
 *   `mcp`, entries the 1.x form `{ "type": "local", "command": [command, ...args], "environment"?,
 *   "enabled"?, "timeout"?, "sampling"?, "alwaysDirectTools"? }` (packages/cli/src/config/mcp.ts
 *   `Local`); the matcher accepts `stdio` as well as `local` for Claude Code's `.claude.json`
 *   import, not in a config file. Files are read as JSONC with trailing commas allowed
 *   (packages/cli/src/config/parse.ts, jsonc-parser `allowTrailingComma`): comments and trailing
 *   commas are kept. A local server starts in the instance's folder (`packages/cli/src/mcp/index.ts`
 *   `connectLocal`, `cwd` = the project folder) with MiMo Code's environment (a terminal's PATH,
 *   minus credentials) plus the entry's `environment`, so as for OpenCode the project entry names
 *   the project with `--root` and the global one has none; `{env:NAME}` and `{file:path}` are
 *   substituted in the config text (`packages/cli/src/config/variable.ts`), so a path with either
 *   is refused; the user's `timeout`, `sampling` and `alwaysDirectTools` are kept. MCP Apps: no
 *   `ui://` or ext-apps handling in its MCP client (`packages/cli/src/mcp/index.ts`) or TUI, so
 *   the map does not draw there.
 * - GitHub Copilot CLI: `$COPILOT_HOME/mcp-config.json`, else `~/.copilot/mcp-config.json`, the
 *   servers under a top-level `mcpServers`, each `{ "type": "local", "command", "args", "tools":
 *   ["*"] }` (docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers,
 *   "Using the copilot mcp add subcommand" and the JSON example; docs.github.com/en/copilot/reference/
 *   copilot-cli-reference/cli-config-dir-reference, "mcp-config.json" and "COPILOT_HOME replaces the
 *   entire ~/.copilot path"). Checked in the published npm package `@github/copilot` 1.0.40 (`app.js`,
 *   read, never run): the folder is `process.env.COPILOT_HOME` when non-empty, else `~/.copilot`; the
 *   schema is `{ mcpServers: { <name>: { type?: "local" | "stdio", command, args, cwd?, env?, tools
 *   (default ["*"]) } } }`; the file is read with the `jsonc-parser` library (comments are accepted
 *   and kept here) and written back by Copilot as plain JSON with mode 0600; a server with no `cwd` is
 *   started in the folder Copilot runs in (the MCP SDK's stdio transport, no cwd set), so, as for
 *   Gemini CLI, the entry has no `--root`. Project files (`.mcp.json`, `.github/mcp.json`) are also
 *   read there but not written here. Copilot expands `${NAME}` in the command and args (the same page
 *   says shell-style): a path with a `$` in it is refused, not written wrongly.
 * - Cline, read in github.com/cline/cline at tag v4.1.30 (commit 9989d14, 2026-12-16, the newest
 *   release) and v3.88.1 (4bb93ee, the last before the SDK rewrite); Cline was not run here. The
 *   file is `cline_mcp_settings.json`, key `mcpServers` (apps/vscode/src/services/mcp/schemas.ts,
 *   `McpSettingsSchema`), read with `JSON.parse`: plain JSON, comments refused. Where it lives
 *   depends on the version. 4.x (the VS Code extension too, since 4.0.0: apps/vscode/src/sdk/
 *   SdkController.ts, "the MCP settings file lives at ~/.cline/data/settings/cline_mcp_settings.json,
 *   shared across VSCode, CLI, and JetBrains"; docs/mcp/mcp-overview.mdx): `$CLINE_MCP_SETTINGS_PATH`,
 *   else `$CLINE_DATA_DIR/settings`, else `$CLINE_DIR/data/settings` (sdk/packages/shared/src/storage/
 *   paths.ts, `resolveMcpSettingsPath`; apps/vscode/src/hosts/vscode/mcp-settings-legacy-migration.ts,
 *   `getSharedMcpSettingsPath`), `$CLINE_DIR` being `~/.cline`. 3.x (and the standalone 3.x build):
 *   `<globalStorage>/settings/` of the extension `saoudrizwan.claude-dev` (apps/vscode/src/core/
 *   storage/disk.ts, `ensureSettingsDirectoryExists`, `getMcpSettingsFilePath`), in VS Code's user
 *   data: `~/Library/Application Support/Code` (macOS), `$XDG_CONFIG_HOME` or `~/.config` + `/Code`
 *   (Linux), `%APPDATA%\Code` (Windows); `Code - Insiders`, `VSCodium`, `Cursor`, `Windsurf` are the
 *   same folder in the other editors (`--editor`). 4.x copies the 3.x file's servers into the shared
 *   file once and never looks again, so a 3.x file edited after the upgrade is not read. Without
 *   `--editor`: the shared file if it exists, else the first 3.x file that exists, else the shared
 *   one (a new Cline 4 install). The entry is the flat form both read: `{ "type": "stdio", "command",
 *   "args", "env"? }` (3.x schemas.ts and 4.x schemas.ts both accept it; 4.x's CLI also writes
 *   `{ "transport": {...} }`, which counts as the same entry here). `disabled`, `autoApprove`,
 *   `timeout` and `metadata` are the user's: left as they are, kept when the entry is updated. Only
 *   `${env:NAME}` is expanded (utils/envExpansion.ts): a path with that is refused. A stdio server
 *   with no `cwd` starts in the extension host's folder, so, as for Claude Desktop, the entry names
 *   the project with `--root` (one project at a time: run it again in another and the entry is
 *   replaced), and through npx carries `env.PATH` (Cline passes `getDefaultEnvironment()` plus the
 *   entry's `env`). MCP Apps: tool results are text; neither 3.88.1 nor 4.1.30's VS Code extension
 *   reads `ui://` resources into its chat (the 4.x SDK has the plumbing, `extensions/mcp/apps.ts`,
 *   and the extension never turns it on), so the map does not draw there.
 * - Roo Code (`rooveterinaryinc.roo-cline`), read in github.com/RooCodeInc/Roo-Code at tag v3.54.0
 *   (commit 27001b2, 2026-05-15, the newest release); Roo Code was not run here. Two files, both
 *   `{ "mcpServers": { "<name>": {...} } }`, read by `McpHub` (src/services/mcp/McpHub.ts) with
 *   `JSON.parse`, so plain JSON: comments are refused. The project's is `.roo/mcp.json` (read only
 *   when it exists, watched for creation and change; "Roo Code automatically detects and loads this
 *   file", apps/docs/docs/features/mcp/using-mcp-in-roo.mdx), and wins over the global file for a
 *   server of the same name. The global one is `mcp_settings.json` (`GlobalFileNames.mcpSettings`,
 *   src/shared/globalFileNames.ts) in the `settings/` folder of the extension's global storage
 *   (`getSettingsDirectoryPath`, src/utils/storage.ts): `<VS Code user data>/User/globalStorage/
 *   rooveterinaryinc.roo-cline/settings/` (the id is `publisher.name`, `RooVeterinaryInc`,
 *   `roo-cline`; VS Code lowercases it for the folder), user data being `~/Library/Application
 *   Support/Code` on macOS, `$XDG_CONFIG_HOME` or `~/.config` on Linux, `%APPDATA%\Code` on Windows
 *   (also `Code - Insiders`, `VSCodium`, `Cursor`, `Windsurf`, as for Cline). The setting
 *   `roo-cline.customStoragePath` moves that folder (`getStorageBasePath`) and is not read here.
 *   The entry (`ServerConfigSchema`): stdio is `{ "type": "stdio" (optional), "command", "args",
 *   "env", "cwd" (default: the first workspace folder), "disabled", "timeout" (1 to 3600 seconds,
 *   default 60), "alwaysAllow" (tool names), "watchPaths", "disabledTools" }`; the user's `disabled`,
 *   `alwaysAllow`, `timeout`, `watchPaths` and `disabledTools` are kept, `cwd` is not (the global entry
 *   relies on the default). Roo expands `${env:NAME}` and `${workspaceFolder}` over the whole entry
 *   (`injectVariables`, src/utils/config.ts): a path with either is refused. Roo starts the server
 *   with the MCP SDK's default environment plus the entry's `env`, so through npx the entry carries
 *   `env.PATH` as for Claude Desktop. As with Cursor, the project file is the default (its entry
 *   names the project with `--root`) and `--global` writes the user file (no `--root`: the server
 *   starts in the workspace folder). `--editor code|insiders|vscodium|cursor|windsurf` picks the
 *   editor; without it the first of them whose file exists, else VS Code's. The Roo CLI keeps the
 *   same file under `~/.vscode-mock/global-storage/` and is not written here. MCP Apps: Roo's
 *   `use_mcp_tool` turns a tool's result into text and images (src/core/tools/UseMcpToolTool.ts); the
 *   source has no `ui://` handling, so the map does not draw there.
 * - Kilo Code (`kilocode.kilo-code`), read in github.com/Kilo-Org/kilocode at tag v7.10.0 (commit
 *   e615748, 2026-12-18, the newest release); Kilo Code was not run here. Kilo 7 is a fork of
 *   OpenCode (VS Code extension, CLI `kilo`, desktop app on one engine), so its config is
 *   OpenCode's with Kilo's names: `kilo.jsonc` or `kilo.json` (also `opencode.jsonc` / `opencode.json`),
 *   key `mcp`, entries `{ "type": "local", "command": [command, ...args], "environment", "cwd",
 *   "enabled", "timeout" }` (packages/core/src/v1/config/mcp.ts; `env` is accepted for `environment`).
 *   `kilo mcp add` picks the first of `kilo.jsonc`, `kilo.json`, `opencode.jsonc`, `opencode.json` in
 *   `.kilo/`, then `.kilocode/`, then the project folder that exists, else `kilo.json` in the project;
 *   with `--global` (and in its non-interactive form) the first of those four in the global folder, else
 *   `kilo.json` (packages/opencode/src/cli/cmd/mcp.ts, `resolveConfigPath`). The global folder is
 *   `$KILO_CONFIG_DIR`, else `$XDG_CONFIG_HOME/kilo`, else `~/.config/kilo` on every platform
 *   (packages/core/src/global.ts with xdg-basedir; the extension lists the same folder in
 *   packages/kilo-vscode/src/kilo-provider/config-file.ts). Files are read as JSONC with trailing
 *   commas allowed (`ConfigParse.jsonc`): comments and trailing commas are kept here, though `kilo
 *   mcp add` itself rewrites a `.json` file without comments (`KilocodeMcpConfig.format`). A local
 *   server starts in the workspace folder (`cwd` "Relative paths resolve from the workspace
 *   directory") with the engine's environment plus the entry's `environment`
 *   (packages/opencode/src/mcp/index.ts, `connectLocal`). The entry is OpenCode's 1.x one, `enabled:
 *   true`, and through npx carries `environment.PATH` as above; the user's `timeout` is kept. As for
 *   OpenCode the project file is the default (`--root`) and `--global` the user file (no `--root`).
 *   `{env:NAME}` and `{file:path}` are substituted in the config text: a path with either is refused.
 *   MCP Apps: neither the extension nor the engine reads `ui://` resources into the chat, so the map
 *   does not draw there.
 * - Zed (the editor's built-in agent panel), read in github.com/zed-industries/zed at tag v1.33.0
 *   (commit 3b41dc2, the newest release) with the docs at that tag; Zed was not run here. MCP servers are
 *   `context_servers` in `settings.json` (docs/src/ai/mcp.md, "Settings -> AI -> MCP Servers"), a map of
 *   name to entry (`ContextServerSettingsContent`, crates/settings_content/src/project.rs: untagged,
 *   `Stdio { enabled (default true), remote, command, args, env, timeout }`, `Http { url, headers, ... }`,
 *   `Extension { settings }`). The stdio entry is the flat form, `{ "command": "<path>", "args": [...],
 *   "env": {...} }`. Older Zed wrote `{ "source": "custom", "command": { "path", "args", "env" } }`
 *   (the nested form, migrated to this one when Zed starts: crates/migrator, m_2025_11_25 and the
 *   flatten migration), so an old-shaped entry is replaced here, not kept. The user file is
 *   `settings.json` in Zed's config folder (crates/paths/src/paths.rs `config_dir()`): `~/.config/zed`
 *   on macOS (not `$XDG_CONFIG_HOME`), `$XDG_CONFIG_HOME/zed` on Linux and FreeBSD (`$FLATPAK_XDG_CONFIG_HOME`
 *   first under Flatpak), `%APPDATA%\Zed` on Windows. A project's is `.zed/settings.json` in a worktree root
 *   (`local_settings_file_relative_path`); the context server store reads each visible worktree's merged
 *   settings (crates/project/src/context_server_store.rs `resolve_all_context_server_settings`), but
 *   Zed starts no server from a project's file until the worktree is trusted (docs/src/worktree-trust.md:
 *   Restricted Mode stops "MCP servers from being installed and spawned"; global ones start regardless).
 *   Settings are JSONC (`parse_json_with_comments`, crates/settings_json, serde_json_lenient): comments
 *   and trailing commas are allowed, and kept. Zed starts a stdio server through the system shell with
 *   its own environment plus `env`, in the active project's folder (`ContextServer::stdio`,
 *   crates/context_server/src/transport/stdio_transport.rs; `resolve_root_path`), program and arguments
 *   quoted for that shell: so, as for Cursor, the project entry is absolute Node (Zed started from the
 *   Dock has no shell PATH) with `--root` the project, through npx with `env.PATH`; the user entry has no
 *   `--root`. As with Cursor, the project file is the default and `--global` writes the user file. The
 *   user's `enabled`, `remote` and `timeout` on the entry are kept. MCP Apps: Zed's MCP client
 *   (crates/context_server) declares only sampling, roots and experimental capabilities and has no
 *   `ui://` handling, so the map does not draw there; the tools answer in text.
 * - Goose (Block's open-source agent: the `goose` CLI and Goose Desktop, one engine; the repository is
 *   github.com/block/goose, now redirecting to aaif-goose/goose), read at tag v1.64.0 (2026-12-17) with the docs at
 *   that tag; Goose was not run here. MCP servers are "extensions" in `config.yaml`, key `extensions`, a map of key to
 *   entry (documentation/docs/guides/config-files.md, crates/goose/src/config/extensions.rs `ExtensionEntry { enabled,
 *   ..config }`; the stdio variant in crates/oi-kit-agent/src/extension.rs: `type: stdio`, `name`, `cmd`, `args`,
 *   `envs` (alias `env`), `env_keys`, `timeout` (default 300), `description`, `cwd`, `available_tools`; `enabled` has no
 *   default, an entry without it is skipped as malformed). The file is `Paths::config_dir()/config.yaml`
 *   (crates/goose/src/config/paths.rs, base.rs): `$GOOSE_PATH_ROOT/config` when that is an absolute path, else
 *   `~/.config/goose` (`$XDG_CONFIG_HOME/goose`) on macOS and Linux and `%APPDATA%\Block\goose\config` on Windows
 *   (the docs print the same two). There is no project-level file, so the entry has no `--root`: a stdio extension
 *   starts in the session's working folder (crates/oi-kit-agent/src/mcp/mod.rs: the `cwd` key, else the session's
 *   folder), which is the folder Atlas then maps. Goose itself rewrites the whole file through serde_yaml when an
 *   extension changes (base.rs `save_values`), so its comments do not last; this edit keeps them while the file is
 *   Goose's own plain block style, and refuses anything else (setup-yaml.ts lists what). A missing file is not
 *   created: Goose's first run (provider, default extensions) is what makes it. MCP Apps: Goose Desktop is a host
 *   (since 1.19: the agent attaches a tool's `_meta.ui.resourceUri` resource to its result, crates/oi-kit-agent/src/mcp/lease.rs,
 *   and ui/desktop/src/components/McpApps renders it in a sandboxed iframe); the CLI is a terminal, so the map
 *   draws in the desktop app only.
 * - Qwen Code (github.com/QwenLM/qwen-code, an open-source fork of Gemini CLI), read at tag v0.30.9 (commit 07cb75e,
 *   2026-12-20); Qwen Code was not run here. MCP servers are `mcpServers` in `settings.json`, the same
 *   `{ command, args, env?, cwd?, timeout?, trust? }` shape as Gemini CLI (packages/settings/src/config/settingsSchema.ts;
 *   `qwen mcp add`, packages/cli/src/commands/mcp/add.ts; docs/users/features/mcp.md "Where configuration is stored":
 *   user scope `~/.qwen/settings.json`, project scope `.qwen/settings.json`). The user file is in Qwen Code's global
 *   folder, `$QWEN_HOME` when set (it replaces `~/.qwen` itself, unlike `GEMINI_CLI_HOME`; a leading `~` is the home
 *   folder and a relative path is taken from the current folder: `Storage.getGlobalQwenDir`,
 *   packages/core/src/config/storage.ts). Qwen Code reads it with comments stripped (`stripJsonComments`,
 *   packages/settings/src/config/settings.ts), so comments are kept. A stdio server starts with the entry's `cwd`, else
 *   in the folder Qwen Code runs in (packages/core/src/tools/mcp-client.ts): no `--root`. In an untrusted folder Qwen
 *   Code connects no MCP server, user scope included. MCP Apps: Qwen Code's Web Shell (the browser UI `qwen serve`
 *   serves, which the desktop app also shows) is a host (packages/web-shell/client/components/messages/McpApp.tsx, the
 *   ext-apps AppBridge; `rendersMcpApps` in packages/core/src/config/config.ts); the `qwen` terminal is not, so the
 *   map draws in the Web Shell only.
 * - Kimi CLI (github.com/MoonshotAI/kimi-cli), read at tag 1.52.0 (commit 9ab1286, 2026-09-22, the newest release tag on
 *   2026-12-22); Kimi CLI was not run here. MCP servers are `mcpServers` in one user file, `<share>/mcp.json`
 *   (src/kimi_cli/cli/mcp.py `get_global_mcp_config_file`), `<share>` being `$KIMI_SHARE_DIR` taken as given (no `~`;
 *   a relative path from the current folder) or `~/.kimi` (src/kimi_cli/share.py). There is no project file: the
 *   `--mcp-config-file` / `--mcp-config` flags replace it for one run. `kimi mcp add --transport stdio <name> --
 *   <command> [args...]` writes `{ "command", "args", "env"? }` (HTTP servers: `{ "url", "transport": "http",
 *   "headers"?, "auth"? }`), checked with fastmcp's `MCPConfig`. Kimi CLI reads the file with `json.loads` and
 *   rewrites it with `json.dumps(indent=2)`: plain JSON, no comments, no trailing commas. A stdio server starts in
 *   the work folder (Kimi CLI changes to it before loading MCP servers, src/kimi_cli/app.py `_env`): no `--root`.
 *   MCP Apps: nothing in Kimi CLI renders a `ui://` resource (its terminal shell, `kimi web`'s browser UI in web/,
 *   `kimi vis`, the ACP server for editors; searched for `ui://`, `resourceUri` and the ext-apps bridge: none), so
 *   the tools answer in text with the link to the map.
 * - Mistral Vibe (github.com/mistralai/mistral-vibe, Mistral AI's open-source coding agent, the `vibe` CLI), read at
 *   tag v3.2.7 (commit c3b1461, 2026-12-18); Mistral Vibe was not run here. MCP servers are a list of tables in TOML:
 *   `[[mcp_servers]]` with `name`, `transport = "stdio"`, `command`, `args` (and optionally `env`, `cwd`, `disabled`,
 *   `disabled_tools`, timeouts...), in `<VIBE_HOME>/config.toml` (user; `$VIBE_HOME`, leading `~` expanded, relative
 *   from where Vibe runs, else `~/.vibe`) and in a project's `.vibe/config.toml` (used only when that folder is trusted;
 *   `vibe/core/config/layers/project.py`, `vibe/core/config/vibe_schema.py`, `vibe/core/config/models.py:477-737,
 *   1123-1128`, `vibe/core/config/mcp_servers.py`). `vibe mcp add NAME --transport stdio --command COMMAND --arg VALUE`
 *   appends such a table (tomlkit keeps comments). A stdio server starts in its `cwd`, else the session folder
 *   (`vibe/plugins/builtins/vibe/skills/vibe/SKILL.md:660`): no `cwd` here. Atlas edits the user config as plain text:
 *   a new `[[mcp_servers]]` block is appended, or only its `command` / `args` values are replaced, so comments and
 *   the user's keys stay. MCP Apps: the app server sends `_meta.ui` / `ui://` apps to clients that declare
 *   `initialize.capabilities.mcpServerApps: true` (`vibe/app_server/_mcp_apps.py`); the CLI does not draw them.
 *
 * - Crush (github.com/charmbracelet/crush, Charm's terminal agent), read at tag v1.1.0 (commit fab3133, 2026-12-17);
 *   Crush was not run here. Its global JSON config is `$CRUSH_GLOBAL_CONFIG/crush.json`, else `crush/crush.json` in
 *   `$XDG_CONFIG_HOME`, else in `~/.config`, Windows too (internal/config/load.go `GlobalConfig`, internal/home
 *   `Config()`, which has no Windows branch). One file for every project: `--global` is not taken. Servers are the
 *   top-level `mcp` object, a stdio entry `{ "type": "stdio", "command", "args", "env"? }` (internal/config/config.go
 *   `MCPConfig`; `disabled`, `disabled_tools`, `enabled_tools`, `timeout` and `sessionless` on it are the user's).
 *   Crush checks the file with `json.Valid`: plain JSON, no comments or trailing commas. Crush now prefers a Bash
 *   `crushrc` beside it and calls the JSON "legacy", but still reads both and merges them (docs/configuration/index.md;
 *   a crushrc wins on the same key); Atlas edits the JSON, which it can change and undo without running anyone's
 *   script, and `setup` prints the crushrc line too (`mcp add <name> --command ... --args ...`,
 *   docs/configuration/06-commands.md). Crush starts a stdio server in the workspace folder (agent/tools/mcp/init.go
 *   `createTransport`, `cmd.Dir = cfg.WorkingDir()`): no `--root`. It runs `command` and each of `args` through its
 *   shell's here-document expansion first (`ResolveValue`, mvdan.cc/sh v3.15.0 `expand.Document`): `$`, a backquote
 *   and a backslash before one of those three would change, so they are escaped ({@link crushLiteral}). MCP Apps:
 *   nothing in Crush reads a `ui://` resource or the MCP Apps extension (a terminal UI), so the tools answer in text
 *   with the link to the map.
 *
 * - pi (github.com/earendil-works/pi, the terminal coding agent `pi`), read at tag v1.11.0 (commit 968e938,
 *   2026-12-21); pi was not run here. MCP servers are `mcpServers` in the agent directory's `mcp.json` (every project)
 *   and in a trusted project's `.pi/mcp.json` (docs/mcp.md, docs/configuration.md; `loadMcpConfig`,
 *   src/extensions/mcp/config.ts). The agent directory is `$PI_CODING_AGENT_DIR` (a leading `~` is the home folder; a
 *   relative path from the folder pi starts in: `normalizePath` / `resolvePath`, src/utils/paths.ts; `--agent-dir`
 *   sets the variable) else `~/.pi/agent` (`getAgentDir`, src/config.ts). Atlas writes the user file: one file for every
 *   project, `--global` is not taken. The entry is what `pi mcp add vibe-atlas -- <command> [args...]` writes
 *   (src/extensions/mcp/cli.ts): `{ "command", "args" }`, no `type`, no `cwd` (pi starts a stdio server in the
 *   session's working folder: `resolve(cwd, expandHome(config.cwd ?? "."))`, src/extensions/mcp/runtime.ts). pi reads
 *   the file with `JSON.parse`: plain JSON, no comments or trailing commas. Entry keys pi's `/mcp` screens and the CLI
 *   set are the user's: `enabled`, `exposure`, `toolExposure`, `timeout`, `protocol`, `description`. A project
 *   `.pi/mcp.json` overrides a global entry of the same name. pi reaches an MCP server's tools through its `codemode`
 *   tool by default (`exposure: "codemode"`: the model calls them from scripts); `exposure: "direct"` declares them to
 *   the model as built-in tools (`pi mcp add --exposure direct`). MCP Apps: pi draws no App views; resources with a
 *   `ui://` URI or the MCP App profile are left out (docs/mcp.md "Use resources", `isMcpAppResource`,
 *   src/extensions/mcp/resources.ts), so the tools answer in text with the link to the map.
 *
 * - janus (github.com/janus-sh/Janus, "a free coding agent in your terminal"), read at tag v0.3.2 (commit acf2763,
 *   2026-11-26); Janus was not run here. It is a wrapper around the pi coding-agent engine 1.6.1 (package.json
 *   dependency; a "front" package.json with `piConfig: { name: "janus", configDir: ".janus" }` makes the engine run
 *   as janus, lib/engine.mjs), so its MCP config is pi's: `mcpServers` in the agent directory's `mcp.json` (every
 *   project) and in a trusted project's `.janus/mcp.json` (pi 1.6.1 docs/mcp.md; dist/extensions/mcp/config.js).
 *   The agent directory is `$JANUS_CODING_AGENT_DIR` (tilde expanded; relative from the folder Janus starts in:
 *   pi's `normalizePath`, dist/utils/paths.js), else `<home>/agent` with `<home>` `$JANUS_HOME` (or the old
 *   `$ANUS_HOME`) else `~/.janus` (lib/main.mjs:34-45; README "Where things live"). Atlas writes the user file: one
 *   file for every project, `--global` is not taken. The entry is what `janus mcp add vibe-atlas -- <command>
 *   [args...]` writes: `{ "command", "args" }`, no `type`, no `cwd` (the engine starts a stdio server in the
 *   session's working folder). Entry keys the user may set are kept as for pi (`enabled`, `exposure`, `toolExposure`,
 *   `timeout`, `protocol`, `description`). Janus reaches MCP servers through `codemode` by default; `exposure:
 *   "direct"` declares the tools to the model. MCP Apps: none — `ui://` resources are left out (pi 1.6.1
 *   docs/mcp.md:248), so the tools answer in text with the link to the map.
 *
 * The two MCP Apps hosts, where the map draws inside the chat (read 2026-12-21; neither app was
 * started here):
 *
 * - Claude Desktop: `claude_desktop_config.json`, `mcpServers` with `command` and `args`, at
 *   `~/Library/Application Support/Claude/` on macOS, `%APPDATA%\Claude\` on Windows and
 *   `~/.config/Claude/` on Linux ("Connect to local MCP servers",
 *   https://modelcontextprotocol.io/docs/develop/connect-local-servers, which also says to quit
 *   Claude Desktop completely and restart it after saving). Linux is an official target since
 *   Claude Desktop for Linux shipped as a beta, Ubuntu 22.04+ and Debian 12+ ("Claude Desktop is
 *   available on macOS, Windows, and Linux (beta)",
 *   https://support.claude.com/en/articles/10065433-install-claude-desktop); `$XDG_CONFIG_HOME`
 *   replaces `~/.config` there, as VS Code's discovery table for Claude Desktop says
 *   (https://code.visualstudio.com/docs/agents/reference/mcp-configuration, "Automatic MCP server
 *   discovery"). Other platforms are refused. The examples are plain JSON, so comments are refused
 *   too. A GUI app does not see a shell's PATH and does not start the server in a project, so the
 *   entry is the Cursor project one: absolute Node and `--root`; through npx it also carries
 *   `env.PATH` with this Node's folder, since npx itself is a `#!/usr/bin/env node` script.
 * - VS Code: the workspace's `.vscode/mcp.json`, key `servers`, entries `{ "type": "stdio",
 *   "command", "args" }`, with `inputs` and `sandbox` beside it
 *   (https://code.visualstudio.com/docs/agents/reference/mcp-configuration, "Editor-managed
 *   configuration"). VS Code edits it as JSON with comments, so comments are kept. The same page
 *   marks this file as the format of the Local harness, deprecated and removed in February 2027:
 *   its entries are forwarded to Copilot sessions (no `${input:...}` here, so this one qualifies)
 *   and VS Code offers to migrate them to the workspace-root `.mcp.json`. The user-profile
 *   `mcp.json` has no documented file path (only "MCP: Open User Configuration" and `code
 *   --add-mcp`, same page), so `--global` prints the `code --add-mcp` line and writes nothing.
 *   The same page now offers the workspace-root `.mcp.json` as the way forward ("Portable
 *   configuration": "Use a top-level mcpServers object in workspace-root .mcp.json or Copilot user
 *   mcp-config.json", entries `{ "type": "stdio", "command", "args", "tools": ["*"] }`, `tools` optional;
 *   the guided setup for it sits behind the experimental `chat.mcp.workspaceRootConfig.enabled`).
 *   That file is read by Claude Code and Copilot CLI too, as plain JSON, so with `--vscode-file root`
 *   the entry is the same one (type stdio, `--root` the project, no `tools`) in `mcpServers`, comments
 *   refused, and `${...}` in the command refused. Off by default: the owner has not decided yet.
 * - OpenHands (github.com/All-Hands-AI/OpenHands, and its CLI github.com/OpenHands/OpenHands-CLI), read at
 *   OpenHands-CLI tag 1.16.0 (commit 2963442, 2026-05-08) and OpenHands tag v1.58.0 (commit c83a461, 2026-12-21, the
 *   Agent Canvas GUI); OpenHands was not run here. The CLI keeps its MCP servers in `<persistence>/mcp.json`
 *   (openhands_cli/locations.py `get_persistence_dir`: `$OPENHANDS_PERSISTENCE_DIR` as given, a relative path from the
 *   current folder, else `~/.openhands`; `MCP_CONFIG_FILE`), read and written with fastmcp's `MCPConfig`
 *   (mcp/mcp_utils.py): `{ "mcpServers": { "<name>": { "command", "args", "env"?, "transport"? } } }`. The CLI starts a
 *   stdio server in its work folder (`get_work_dir`, `OPENHANDS_WORK_DIR` or the folder it was started in), so the
 *   entry has no `--root`. Its own `openhands mcp add --transport stdio` writes `transport: "stdio"` and
 *   `enabled: true` beside `command` and `args` (fastmcp's StdioMCPServer; `enabled` is the CLI's own switch,
 *   `is_server_enabled`, kept as the user's); the entry written here is `{ "command", "args" }`, which fastmcp reads
 *   as stdio. Agent Canvas (the GUI, `agent-canvas`) keeps its MCP servers elsewhere, in `~/.openhands/settings.json`
 *   under `agent_settings.mcp_config` (agent-server 1.73.1 persistence/models.py, settings_router.py; encrypted
 *   secrets, so not edited here); `setup` says so. MCP Apps: Agent Canvas has no MCP Apps (`ui://`) renderer (searched
 *   its src/ for `ui://`, `resourceUri` and the ext-apps bridge: none), and the CLI's terminal does not draw them
 *   either, so the tools answer in text with the link to the map.
 * - Deep Code CLI (github.com/lessweb/deepcode-cli, MIT), read at tag v0.7.2 (commit 09e1e49, 2026-12-18); Deep Code
 *   was not run here. Its MCP servers live in `~/.deepcode/settings.json` under `mcpServers` (docs/mcp_en.md,
 *   docs/session-persistence_en.md; `getUserSettingsPath()` and `McpServerConfig` in packages/core/src/settings.ts:
 *   `{ command, args?, env? }`), read with `JSON.parse` (plain JSON, comments refused); its `env` block,
 *   `thinkingEnabled` and other settings stay as they are. Project settings (`./.deepcode/settings.json`) may add
 *   servers too; `mergeMcpServers` lets a project's entry win over the user's of the same name, so a project file
 *   with its own `vibe-atlas` wins there. The file is shared with the Deep Code VSCode extension. There is no
 *   `deepcode mcp add` command: the file is edited directly. The CLI starts a stdio server in the folder it runs in
 *   (`packages/core/src/mcp/mcp-client.ts` spawns with no `cwd`), so the entry has no `--root`; `npx` gets `-y`
 *   added by the CLI itself. MCP Apps: Deep Code is a terminal and has no `ui://` renderer (`/mcp` lists the
 *   servers' tools), so the tools answer in text with the link to the map.
 * - Codewhale (github.com/codewhale-hq/Codewhale, the Rust terminal, web and desktop agent), read at tag v0.10.5
 *   (commit fbfb047, 2026-12-09, the newest release tag on 2026-12-22); Codewhale was not run here. Its global MCP
 *   config is `<home>/mcp.json`: `$CODEWHALE_MCP_CONFIG` (or legacy `$DEEPSEEK_MCP_CONFIG`) when absolute (a leading
 *   `~` is expanded; a relative one is ignored and the default used, crates/runtime/src/config.rs `mcp_config_path`),
 *   else `$CODEWHALE_HOME/mcp.json` when that is set (it must be absolute, crates/paths/src/lib.rs `codewhale_home`),
 *   else `~/.codewhale/mcp.json`, or `~/.deepseek/mcp.json` while only that file exists (crates/runtime/src/config/
 *   paths.rs `default_user_state_path_from_environment`). A `mcp_config_path` in `config.toml` is not read here. The
 *   file is one JSON object (`crates/mcp/src/config.rs` `McpConfig`): servers under `servers` (an alias `mcpServers`
 *   is also accepted on read; a file using only that spelling is edited there), a stdio entry `{ "command", "args",
 *   "env"? }` (`McpServerConfig`; the user's `env`, `disabled`, `enabled`, `enabled_tools`, `disabled_tools`, `lazy`,
 *   timeouts and the rest are kept). Plain JSON (serde_json). A global stdio server is spawned in the folder
 *   Codewhale was started in (`crates/engine/src/mcp.rs`), so no `--root`. The project `<workspace>/.codewhale/mcp.json`
 *   is loaded only after the workspace is trusted and `/mcp approve <digest>` approves its exact bytes, so this
 *   writes the global file and `setup` says how the project one works. MCP Apps: Codewhale Desktop and `codewhale
 *   web` render `ui://` resources (`_meta.ui`, legacy `_meta["ui/resourceUri"]`, `/mcp-app-host.html`,
 *   docs/MCP.md "MCP Apps"), while the terminal TUI answers in text, so the reply says the map draws there and is a
 *   link in the terminal.
 * - oh-my-pi (github.com/can1357/oh-my-pi, `omp`, a fork of pi), read at tag v19.8.8 (commit 70577af,
 *   2026-12-21) and not run here. Its user-level MCP file is `<agent dir>/mcp.json`: `~/.omp/agent/mcp.json` by
 *   default, `$PI_CODING_AGENT_DIR/mcp.json` when set, `~/.omp/profiles/<name>/agent/mcp.json` under a named
 *   profile (`OMP_PROFILE`, else `PI_PROFILE`), and `~/.omp` is `~/<PI_CONFIG_DIR>` when that is set
 *   (packages/utils/src/dirs.ts, docs/mcp-config.md). Key `mcpServers`, a stdio entry `{ "type": "stdio",
 *   "command", "args", "env"?, "cwd"? }`; `enabled`, `timeout`, `requestIdFormat`, `platforms` and `instructions`
 *   on it are the user's. oh-my-pi reads it as plain JSON; a server without `cwd` starts in the session's project
 *   directory: no `--root`. It expands `${VAR}` / `${VAR:-default}` in `command` and `args`, so a path with `${`
 *   is refused. MCP Apps: nothing in oh-my-pi reads a `ui://` resource, so the tools answer in text with the link
 *   to the map.
 * - Forge (github.com/tailcallhq/forgecode, formerly antinomyhq/forge, the Rust pair programmer), read at tag
 *   v2.14.0 (commit 6ab58df, 2026-10-01); Forge was not run here. Its base folder is `$FORGE_CONFIG` when set, else
 *   `~/forge` when that path exists (the older folder), else `~/.forge` (crates/forge_config/src/reader.rs
 *   `ConfigReader::resolve_base_path`). The user MCP file is `<base>/.mcp.json` (crates/forge_domain/src/env.rs
 *   `mcp_user_config`); a project's own `.mcp.json` takes precedence over it (`mcp_local_config`, read merged after the
 *   user file, crates/forge_services/src/mcp/manager.rs; the user file is always trusted, the project's asks once).
 *   Servers are the top-level `mcpServers` object (`McpConfig`, crates/forge_domain/src/mcp.rs; camelCase and
 *   `deny_unknown_fields`: no other top-level key), a stdio entry `{ "command", "args", "env"?, "timeout"?,
 *   "disable"? }` (`McpStdioServer`; its own `timeout` and `disable` on an entry are the user's). Forge reads the file
 *   with serde_json: plain JSON, no comments or trailing commas. Forge starts a stdio server with `Command::new(command)`
 *   and its args as they are, in Forge's own folder (crates/forge_infra/src/mcp_client.rs; no shell, no `$VAR`
 *   expansion), so the user entry has no `--root`. MCP Apps: no `ui://` resource or ext-apps handling in its terminal
 *   or elsewhere in the crate tree, so the tools answer in text with the link to the map. `forge mcp list` shows the
 *   server; Forge's README still calls the global file `~/forge/.mcp.json`, the older folder.
 * - FreeHand (github.com/microsoft/FreeHand, Microsoft's MIT agent, the `freehand` CLI and desktop app), read at
 *   commit e8dfbed (2026-12-21; no release tag yet); FreeHand was not run here. MCP servers are `mcp_servers` in one
 *   user file, `<home>/config.json` (src/freehand/mcp.py: "Servers are named under \"mcp_servers\" in
 *   ~/.freehand/config.json"), `<home>` being `$FREEHAND_HOME` taken as given (no `~`; a relative path from the
 *   current folder) or `~/.freehand` (runtime/auth.py `home`; docs/config.md "There is no project configuration").
 *   `freehand mcp add NAME -- COMMAND [ARGS...]` writes `{ "command", "args", "env"?, "persistent"? }`
 *   (cli.py `cmd_mcp`); `persistent` is the user's and is kept. FreeHand reads the file with json.loads (plain JSON,
 *   comments refused) and a file that is not valid JSON stops it, so a broken file is refused and left as it is. A
 *   stdio server starts in the folder freehand runs in (mcp.py `Stdio`: `cwd=spec.get("cwd") or None`), so the entry
 *   has no `--root`. MCP Apps: FreeHand gives the model one tool, bash, and reaches servers through `freehand mcp`
 *   commands (mcp.py, docs/usage.md); it draws no `ui://` or ext-apps views, so the tools answer in text with the
 *   link to the map.
 * - Amazon Q CLI (github.com/aws/amazon-q-developer-cli, AWS's terminal agent, the `q` command), read at tag v1.19.7
 *   (commit cf39ab6, 2025-11-17; the last code commit is from 2025-12-08 and its README now says it only gets critical
 *   security fixes, succeeded by the closed-source Kiro CLI); Amazon Q was not run here. Its user file is
 *   `~/.aws/amazonq/mcp.json` (`crates/chat-cli/src/util/paths.rs` `global::MCP_CONFIG` with `home_dir`; there is also
 *   a per-project `.amazonq/mcp.json`, `workspace::MCP_CONFIG`). One file for every project: `--global` is not taken.
 *   Servers are the top-level `mcpServers` object (`cli/agent/mcp_config.rs` `McpServerConfig`), a stdio entry
 *   `{ command, args, env?, timeout?, disabled? }` (`cli/chat/tools/custom_tool.rs` `CustomToolConfig`; `type`
 *   defaults to `stdio`). Amazon Q reads the file with `serde_json::from_slice`: plain JSON, no comments or trailing
 *   commas. It starts a stdio server in the folder `q` runs in (`mcp_client/client.rs`): no `--root`. `q mcp add
 *   --name vibe-atlas --command <command> --args <arg> ...` writes the same entry (`cli/mcp.rs` `AddArgs`; no
 *   `--scope` is the global file). MCP Apps: nothing in Amazon Q reads a `ui://` resource or the MCP Apps extension
 *   (a terminal UI), so the tools answer in text with the link to the map.
 * - Codebuff (Freebuff, github.com/CodebuffAI/freebuff), read at the public snapshot's HEAD 9d361ed (commit
 *   9d361eda4ed457c1d095e5583a1b48cf9f6245ce, 2026-12-22, no release tag); Codebuff was not run here. MCP servers are
 *   `mcpServers` in the user's own `~/.agents/mcp.json` (sdk/src/agents/load-mcp-config.ts `getDefaultMcpConfigDirs`:
 *   `{cwd}/.agents/mcp.json`, `{cwd}/../.agents/mcp.json`, then `~/.agents/mcp.json`, later ones winning; `~/.agents` is
 *   never behind the trust gate, cli/src/index.tsx `resolveTrustedAgentDirs`). A repository's `.agents/mcp.json` needs
 *   trust (`CODEBUFF_TRUST_AGENT_DIRS=1` or `--trust-agents`) and serves only that repository, so the user file is the
 *   one to write: every project, no trust. The schema is strict (common/src/types/mcp.ts): a stdio server is
 *   `{ "type"?: "stdio", "command", "args", "env"? }`; `mcp.json` is read with JSON.parse (no comments). Codebuff starts
 *   a stdio server in the folder it was started in (StdioClientTransport, no cwd set, common/src/mcp/client.ts), the
 *   project it maps: no `--root`. `$VAR` in an entry's `env` values is expanded from the environment; command and args
 *   are used as written. Codebuff has no `mcp add` command (cli/src/commands/), so `setup` prints the lines and
 *   points at `setup --write codebuff`. MCP Apps: nothing in the CLI or the rest of the repo reads a `ui://` resource
 *   or the ext-apps bridge (searched cli/, sdk/, packages/, common/, freebuff/ for `ui://`, `resourceUri`, `ext-apps`:
 *   none), so the tools answer in text with the link to the map.
 * - jcode (github.com/1jehuang/jcode, MIT, the Rust terminal, web and desktop agent), read at tag v1.11.7 (commit
 *   632b29e, 2026-12-22); jcode was not run here. Its global MCP config is `<home>/mcp.json`, `<home>` being
 *   `$JCODE_HOME` as given else `~/.jcode` (crates/jcode-storage/src/lib.rs `jcode_dir`; home from `$HOME`, or
 *   `$USERPROFILE` on Windows). `McpConfig` (crates/jcode-base/src/mcp/protocol.rs) holds servers under `servers`
 *   (serde field name; Claude Code's `mcpServers` is an alias read too, and a file using only that spelling is
 *   edited there), a stdio entry `{ command, args, env?, shared?, timeout_secs? }` (`McpServerConfig`; the user's
 *   `env`, `shared`, `type`, `url`, `headers`, `enabled`, `disabled`, `timeout_secs` are kept). Project files are
 *   read too, later overriding earlier: `.jcode/mcp.json`, `.mcp.json`, `.claude/mcp.json`, plus `~/.claude.json`
 *   and legacy `~/.claude/mcp.json` (live Claude Code sources; `load_for_dir`), so a project entry of the same name
 *   wins there. jcode expands `${VAR}` / `${VAR:-default}` in command, args, env, url and headers, so a path with
 *   `${` is refused. There is no `jcode mcp add` command (`src/cli/args/mcp.rs`: test, list, login, logout), so the
 *   file is edited directly. A global stdio server starts in the session's working folder (`ctx.working_dir`), so
 *   the entry has no `--root`. MCP Apps: jcode mounts MCP-UI `ui://` HTML resources as inline applets
 *   (`crates/jcode-base/src/applets.rs`), so the map can draw there.
 * - Qoder CLI (`@qoder-ai/qodercli` 1.2.3, published 2026-12-22, from its npm bundle `bundle/qodercli.js` and README;
 *   not installed or run here). Its user configuration root is `$QODER_CONFIG_DIR` when non-empty (resolved), else
 *   `$QODER_CLI_HOME` (when non-empty) or the home folder joined with the folder name: `$QODER_CONFIG_DIR_NAME` when
 *   valid (1-64 characters, see `qoder-session.ts`) else `.qoder` (so `~/.qoder`). The user's MCP servers are
 *   `mcpServers` in `<config>/settings.json` (`Tt.getGlobalSettingsPath()`; parsed as JSON with comments and
 *   trailing commas allowed), an entry `{ command, args, env?, cwd?, timeout?, trust?, description?, include_tools?,
 *   exclude_tools? }` (the schema in the bundle; `type` is only `sse` or `http`). A project's `.mcp.json` adds more
 *   and wins by name, but its servers are asked for approval first (`mcp.enabledProjectMcpServers` /
 *   `mcp.enableAllProjectMcpServers`); `--mcp-config` / `$QODER_MCP_CONFIG` takes a file. A stdio server starts in
 *   the folder the CLI runs in (`cwd` defaults to it), so the entry has no `--root`. `${VAR}` / `${VAR:-default}` is
 *   expanded in a server's command, env and remote URL/headers (`expandMcpEnvVars`), so a path with `${` is
 *   refused. There is no `mcp add` command (`qodercli mcp list` and `qodercli mcp get <name>` exist), so the file is
 *   edited directly. MCP Apps: 1.2.3 reads no `ui://` resource (searched the bundle for `ui://`, `mcp-ui`, `mcp-app`:
 *   none), so the tools answer in text.
 * - Qoder CLI CN (`@qodercn-ai/qoderclicn` 1.2.3, published 2026-12-22, the `qoderclicn` command; the same program as
 *   Qoder CLI 1.2.3 with its CN brand table, read from its npm bundle `bundle/qoderclicn.js`; not installed or run
 *   here). Its user configuration root is `$QODERCN_CONFIG_DIR` when non-empty (resolved), else `$QODERCN_CLI_HOME`
 *   (when non-empty) or the home folder joined with the folder name: `$QODERCN_CONFIG_DIR_NAME` when valid (1-64
 *   characters, see `qodercn-session.ts`) else `.qoder-cn` (so `~/.qoder-cn`). The user's MCP servers are
 *   `mcpServers` in `<config>/settings.json` (`Tt.getGlobalSettingsPath()`; JSONC: comments and trailing commas
 *   allowed), the same entry schema as Qoder CLI (`{ command, args, env?, cwd?, url?, http_url?, headers?, tcp?,
 *   timeout?, trust?, description?, include_tools?, exclude_tools? }`; `type` only `sse` or `http`). Its project
 *   settings folder is still `.qoder` (`BRAND_PROJECT_CONFIG_DIR_NAME`), so `.qoder/settings.json`, `.mcp.json` and
 *   `.qoder/settings.local.json` are shared with Qoder CLI; `--mcp-config` / `$QODERCN_MCP_CONFIG` takes a file. A
 *   stdio server starts in the folder the CLI runs in, so the entry has no `--root`. `${VAR}` / `${VAR:-default}`
 *   is expanded in a server's command, env and remote URL/headers, so a path with `${` is refused. There is no
 *   `mcp add` command (`qoderclicn mcp list` and `qoderclicn mcp get <name>` exist), so the file is edited
 *   directly. MCP Apps: 1.2.3 reads no `ui://` resource, so the tools answer in text.
 * - Factory Droid CLI (`@factory/cli` 1.40.0, published 2026-12-23; the `droid` command; read from its npm package
 *   and binary strings, the `@factory/droid-sdk` 0.12.0 types and docs.factory.com; not installed or run here).
 *   Its home is `~/.factory` (`%USERPROFILE%\.factory` on Windows); `$FACTORY_HOME_OVERRIDE` when non-empty replaces the
 *   user home it hangs under (`<override>/.factory`: the SDK's `droidStore` joins `.factory` under
 *   `FACTORY_HOME_OVERRIDE || HOME`). The user's MCP servers are `mcpServers` in
 *   `<home>/mcp.json` (docs "Harness MCP": user, folder `.factory/mcp.json` in an ancestor, and project
 *   `.factory/mcp.json` in the project root), parsed with `jsonc-parser` (comments and trailing commas allowed;
 *   `parseJsoncText` in the binary), an entry `{ type?: "stdio" | "http" | "sse", command, args, env?, url?, headers?,
 *   oauth?, disabled?, enabledTools?, disabledTools?, timeout?, connectTimeout? }` (a stdio entry may omit `type`).
 *   `droid mcp add` writes the user file. `${NAME}` is expanded in env values, headers values and oauth client id /
 *   secret only (not command, args or url). A stdio server starts in the folder droid runs in, so the entry has no
 *   `--root`. The binary has no `ui://`, `mcp-ui` or `ext-apps` handling, so the tools answer in text.
 * - Devin CLI (`devin` 3000.18.2, published 2026-12-23; the `devin` command; Cognition's terminal agent, formerly
 *   Windsurf's local agent; read from its npm package, bundled docs and binary strings, and run read-only in a
 *   scratch HOME to see the files it writes). Its user config folder is `~/.config/devin` (`$XDG_CONFIG_HOME/devin`
 *   when set; `%APPDATA%\devin` on Windows), and its user MCP servers are `mcpServers` in
 *   `<config>/mcp_config.json` (docs "MCP Configuration"; the changelog: dedicated files since 3000.3). A project's
 *   `.devin/mcp_config.json` and `.devin/mcp_config.local.json` add more and win by name; `devin mcp add` writes the
 *   local file by default and `-s user` the user file. An entry is `{ command, args, env?, disabled? }` for stdio
 *   (with `transport: "stdio"` as `devin mcp add` writes it) or `{ url, transport?, headers?, oauth..., disabled? }`
 *   for a URL. `${env:VAR}`, `${file:path}` and `${VAR}` are expanded in the file, so a command or argument with
 *   `${` is refused. A stdio server starts in the folder devin runs in, so the entry has no `--root`. The CLI reads
 *   no `ui://` resources (its MCP client is text), so the tools answer in text with the link to the map.
 *
 * Agents Atlas reads that have no MCP client (so there is no config file to write):
 * - Aider (`aider-chat`): read in github.com/Aider-AI/aider at tag v0.86.2 (the newest release tag on
 *   2026-12-22): no MCP option in `aider/args.py` / `aider/main.py`, no MCP module or dependency in the
 *   tree, nothing about MCP in `aider/website/docs/config/options.md` or `aider_conf.md`; its open
 *   request is issue #3314 ("MCP SUPPORT") and PR #5539 (MCP support) is open, not merged. So
 *   `setup --write aider` / `--remove aider` write nothing and say so, and point at
 *   `recap --agent aider`, which reads the repository's `.aider.chat.history.md`.
 */
import fs from "node:fs";
import path from "node:path";
import { planGooseConfig, readGooseEntry, removeGooseConfig, YamlError, GOOSE_KEEP } from "./setup-yaml.ts";
import { qoderConfigDirName } from "./qoder-session.ts";
import { qodercnConfigDirName } from "./qodercn-session.ts";
import { claudeDesktopServer, clineServer, continueYaml, cursorConfig, guiGlobalServer, launchWords, projectServer, serverArgs, shellQuote, vscodeAddMcp, type SetupInput } from "./setup.ts";

export const SERVER_NAME = "vibe-atlas";
export const WRITE_AGENTS = ["claude-code", "codex", "open-interpreter", "cursor", "gemini", "opencode", "mimocode", "copilot", "cline", "roo", "kilo", "zed", "continue", "goose", "qwen", "kimi", "crush", "openhands", "codewhale", "omp", "forge", "pi", "janus", "reasonix", "freehand", "deepcode", "vibe", "amazon-q", "codebuff", "jcode", "qoder", "qodercn", "droid", "devin", "claude-desktop", "vscode"] as const;
export type WriteAgent = (typeof WRITE_AGENTS)[number];
/** Agents Atlas reads whose own tool has no MCP client: `setup --write` names them, writes nothing and says why. */
export const NO_MCP_AGENTS = ["aider"] as const;
export type NoMcpAgent = (typeof NO_MCP_AGENTS)[number];
/** Every agent `setup --write` / `--remove` accepts: the ones it edits a file for, and the ones with no MCP client. */
export type SetupAgent = WriteAgent | NoMcpAgent;

export const AGENT_NAMES: Record<WriteAgent, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "open-interpreter": "Open Interpreter",
  cursor: "Cursor",
  gemini: "Gemini CLI",
  opencode: "OpenCode",
  mimocode: "MiMo Code",
  copilot: "GitHub Copilot CLI",
  cline: "Cline",
  roo: "Roo Code",
  kilo: "Kilo Code",
  zed: "Zed",
  continue: "Continue",
  goose: "Goose",
  qwen: "Qwen Code",
  kimi: "Kimi CLI",
  crush: "Crush",
  openhands: "OpenHands",
  deepcode: "Deep Code CLI",
  codewhale: "Codewhale",
  omp: "oh-my-pi",
  forge: "Forge",
  pi: "pi",
  janus: "Janus",
  reasonix: "Reasonix",
  freehand: "FreeHand",
  vibe: "Mistral Vibe",
  "amazon-q": "Amazon Q CLI",
  codebuff: "Codebuff",
  jcode: "jcode",
  qoder: "Qoder CLI",
  qodercn: "Qoder CLI CN",
  droid: "Factory Droid CLI",
  devin: "Devin CLI",
  "claude-desktop": "Claude Desktop",
  vscode: "VS Code",
};

/** Platforms Claude Desktop runs on (Linux as a beta). */
export const CLAUDE_DESKTOP_PLATFORMS: readonly NodeJS.Platform[] = ["darwin", "win32", "linux"];

/** A config file that does not parse, or holds the entry in a form this does not edit. */
export class ConfigError extends Error {}

export interface StdioEntry {
  /** `stdio` (Claude Code, VS Code) or `local` (Copilot CLI's own word; it accepts both). */
  type?: "stdio" | "local";
  /** Devin CLI's own word for a local server: `devin mcp add` writes `transport: "stdio"` (an entry with no transport is stdio too). */
  transport?: "stdio";
  command: string;
  args: string[];
  /** Claude Desktop through npx only: the PATH npx needs to find Node (setup.ts, claudeDesktopServer). */
  env?: Record<string, string>;
  /** Copilot CLI: the tools it may use; `["*"]` is all of them (its default). */
  tools?: string[];
}

/** OpenCode's entry (its 1.x form, which 2.x also reads): the command is one array, the server switched on. */
export interface OpenCodeEntry {
  type: "local";
  command: string[];
  enabled: true;
  environment?: Record<string, string>;
}

export interface Target {
  agent: WriteAgent;
  file: string;
  format: "json" | "toml" | "vibe-toml" | "reasonix-toml" | "yaml" | "goose-yaml";
  /** JSON with `//` and `/* *\/` comments allowed (Gemini CLI strips them; Cursor's, VS Code's and OpenCode's editors read JSONC). */
  comments: boolean;
  /** Trailing commas allowed too (OpenCode's JSONC). */
  trailingCommas: boolean;
  /** The JSON object that holds the servers: `mcpServers`, VS Code's `servers`, or OpenCode's `mcp`. */
  key: string;
  entry: StdioEntry | OpenCodeEntry;
  /** Keys of an existing entry that belong to the user (Cline's `disabled`, `autoApprove`...): ignored when comparing, kept on update. */
  keep?: readonly string[];
}

/** Where Cline 3.x kept `cline_mcp_settings.json`: that editor's user data folder. `shared` is the file Cline 4.x, its CLI and JetBrains share. */
export const CLINE_EDITORS = ["shared", "code", "insiders", "vscodium", "cursor", "windsurf"] as const;
export type ClineEditor = (typeof CLINE_EDITORS)[number];
const CLINE_USER_DATA: Record<Exclude<ClineEditor, "shared">, string> = { code: "Code", insiders: "Code - Insiders", vscodium: "VSCodium", cursor: "Cursor", windsurf: "Windsurf" };
/** The entry keys Cline's own screens and CLI write to a server: the user's, not ours. */
export const CLINE_KEEP = ["disabled", "autoApprove", "timeout", "metadata"] as const;

/** Roo Code's global file lives in an editor's storage only: Cline's editors without `shared`. */
export type RooEditor = Exclude<ClineEditor, "shared">;
/** The entry keys Roo's own screens write to a server (and `watchPaths`, `disabledTools`): the user's, not ours. */
export const ROO_KEEP = ["disabled", "alwaysAllow", "timeout", "watchPaths", "disabledTools"] as const;
/** Kilo's `timeout` on the entry is the user's. */
export const KILO_KEEP = ["timeout"] as const;
/** MiMo Code's `timeout`, `sampling` and `alwaysDirectTools` on the entry are the user's (packages/cli/src/config/mcp.ts Local). */
export const MIMOCODE_KEEP = ["timeout", "sampling", "alwaysDirectTools"] as const;
/** Zed's `enabled` (switched off in its MCP Servers screen), `remote` and `timeout` on the entry are the user's. */
export const ZED_KEEP = ["enabled", "remote", "timeout"] as const;
/** Goose's entry keys that are the user's (setup-yaml.ts). */
export const GOOSE_KEEP_KEYS = GOOSE_KEEP;

export interface TargetOptions {
  home: string;
  env: Record<string, string | undefined>;
  /** Cursor, OpenCode, MiMo Code, Roo Code, Kilo Code and Zed: the user's file instead of the project's. */
  global?: boolean;
  /** Whether a file exists (OpenCode picks the first of its file names that does). */
  exists?: (file: string) => boolean;
  /** VS Code: `root` is the workspace-root `.mcp.json` instead of `.vscode/mcp.json` (default `vscode`). */
  vscodeFile?: VscodeFile;
  /** Cline: which file (default: the shared one if it exists, else the first 3.x one that exists, else the shared one). Roo Code: which editor's storage (default: the first with a file, else VS Code's). */
  editor?: ClineEditor;
}

/** The file VS Code's entry goes in: its own `.vscode/mcp.json` (deprecated, removed February 2027) or the project's `.mcp.json`. */
export type VscodeFile = "vscode" | "root";

const isFile = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** OpenCode's global config folder: `$OPENCODE_CONFIG_DIR`, else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`. */
export function openCodeConfigDir(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  return env.OPENCODE_CONFIG_DIR || p.join(env.XDG_CONFIG_HOME || p.join(home, ".config"), "opencode");
}

/** The file `opencode mcp add` writes in a folder: the first of its names that exists, else `opencode.json`. */
export function openCodeFile(p: path.PlatformPath, folder: string, exists: (file: string) => boolean = isFile): string {
  const candidates = [p.join(folder, "opencode.json"), p.join(folder, "opencode.jsonc"), p.join(folder, ".opencode", "opencode.json"), p.join(folder, ".opencode", "opencode.jsonc")];
  return candidates.find((file) => exists(file)) ?? candidates[0]!;
}

/** What is wrong with the folders Cline's environment variables name (a relative one means its own working folder, not ours), or null. */
export function clineEnvProblem(p: path.PlatformPath, env: Record<string, string | undefined>): string | null {
  for (const name of ["CLINE_MCP_SETTINGS_PATH", "CLINE_DATA_DIR", "CLINE_DIR"]) {
    const value = env[name]?.trim();
    if (value && !p.isAbsolute(value)) return `${name} is "${value}", a relative path: Cline would read it from its own working folder. Use an absolute path.`;
  }
  return null;
}

/** The folder that holds each VS Code family editor's own folder (`Code`, `Cursor`...). */
function vsCodeUserData(p: path.PlatformPath, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): string {
  return platform === "win32"
    ? (env.APPDATA || p.join(home, "AppData", "Roaming"))
    : platform === "darwin"
      ? p.join(home, "Library", "Application Support")
      : env.XDG_CONFIG_HOME && p.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : p.join(home, ".config");
}

/** Roo Code's `mcp_settings.json` in each editor's global storage. */
export function rooFiles(p: path.PlatformPath, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): Record<RooEditor, string> {
  const userData = vsCodeUserData(p, platform, home, env);
  return Object.fromEntries(
    (Object.entries(CLINE_USER_DATA) as [RooEditor, string][]).map(([editor, folder]) => [editor, p.join(userData, folder, "User", "globalStorage", "rooveterinaryinc.roo-cline", "settings", "mcp_settings.json")]),
  ) as Record<RooEditor, string>;
}

/** Which Roo Code global file: the editor named, else the first editor whose file exists, else VS Code's. */
export function rooSettings(p: path.PlatformPath, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>, editor?: RooEditor, exists: (file: string) => boolean = isFile): { file: string; editor: RooEditor; auto: boolean } {
  const files = rooFiles(p, platform, home, env);
  if (editor) return { file: files[editor], editor, auto: false };
  for (const [name, file] of Object.entries(files)) if (exists(file)) return { file, editor: name as RooEditor, auto: true };
  return { file: files.code, editor: "code", auto: true };
}

/** Kilo's global config folder: `$KILO_CONFIG_DIR`, else `$XDG_CONFIG_HOME/kilo`, else `~/.config/kilo`. */
export function kiloConfigDir(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  return env.KILO_CONFIG_DIR || p.join(env.XDG_CONFIG_HOME || p.join(home, ".config"), "kilo");
}

/** The file `kilo mcp add` writes: the first that exists of `kilo.jsonc`, `kilo.json`, `opencode.jsonc`, `opencode.json` in `.kilo/`, `.kilocode/` and the folder itself (the folder only, for the global one), else `kilo.json`. */
export function kiloFile(p: path.PlatformPath, folder: string, global: boolean, exists: (file: string) => boolean = isFile): string {
  const names = ["kilo.jsonc", "kilo.json", "opencode.jsonc", "opencode.json"];
  const candidates = global ? names.map((n) => p.join(folder, n)) : [".kilo", ".kilocode", ""].flatMap((dir) => names.map((n) => p.join(folder, dir, n)));
  return candidates.find((file) => exists(file)) ?? p.join(folder, "kilo.json");
}

/** MiMo Code's global config folder (packages/shared/src/global.ts `resolveMimocodeHome`): `$MIMOCODE_HOME/config`, else `$XDG_CONFIG_HOME/mimocode`, else `~/.config/mimocode`. */
export function mimocodeConfigDir(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  return env.MIMOCODE_HOME ? p.join(env.MIMOCODE_HOME, "config") : p.join(env.XDG_CONFIG_HOME || p.join(home, ".config"), "mimocode");
}

/** The file `mimo mcp add` writes (cli/cmd/mcp.ts `resolveConfigPath`): the first that exists of mimocode.json, mimocode.jsonc, .mimocode/mimocode.json, .mimocode/mimocode.jsonc in the project (global: the first two only), else mimocode.json. */
export function mimocodeFile(p: path.PlatformPath, folder: string, global: boolean, exists: (file: string) => boolean = isFile): string {
  const names = ["mimocode.json", "mimocode.jsonc"];
  const candidates = global ? names.map((n) => p.join(folder, n)) : [...names.map((n) => p.join(folder, n)), ...names.map((n) => p.join(folder, ".mimocode", n))];
  return candidates.find((file) => exists(file)) ?? candidates[0]!;
}

/** Cline's settings files: the shared one (4.x, its CLI, JetBrains) and each editor's 3.x one. */
export function clineFiles(p: path.PlatformPath, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): { shared: string; editors: Record<Exclude<ClineEditor, "shared">, string> } {
  const name = "cline_mcp_settings.json";
  const given = (key: string) => env[key]?.trim() || undefined;
  const shared = given("CLINE_MCP_SETTINGS_PATH") ?? p.join(given("CLINE_DATA_DIR") ?? p.join(given("CLINE_DIR") ?? p.join(home, ".cline"), "data"), "settings", name);
  const userData = vsCodeUserData(p, platform, home, env);
  const editors = Object.fromEntries(
    (Object.entries(CLINE_USER_DATA) as [Exclude<ClineEditor, "shared">, string][]).map(([editor, folder]) => [editor, p.join(userData, folder, "User", "globalStorage", "saoudrizwan.claude-dev", "settings", name)]),
  ) as Record<Exclude<ClineEditor, "shared">, string>;
  return { shared, editors };
}

/** Which Cline file, and whether `--editor` said so (`auto` false) or the files found did. */
export function clineSettings(p: path.PlatformPath, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>, editor?: ClineEditor, exists: (file: string) => boolean = isFile): { file: string; editor: ClineEditor; auto: boolean } {
  const files = clineFiles(p, platform, home, env);
  if (editor) return { file: editor === "shared" ? files.shared : files.editors[editor], editor, auto: false };
  if (exists(files.shared)) return { file: files.shared, editor: "shared", auto: true };
  for (const [name, file] of Object.entries(files.editors)) if (exists(file)) return { file, editor: name as ClineEditor, auto: true };
  return { file: files.shared, editor: "shared", auto: true };
}

/**
 * Zed's config folder (crates/paths `config_dir()`): `~/.config/zed` on macOS, `$XDG_CONFIG_HOME/zed` on Linux
 * (`$FLATPAK_XDG_CONFIG_HOME` first; a relative one is ignored, as the XDG rule says), `%APPDATA%\Zed` on Windows.
 */
export function zedConfigDir(p: path.PlatformPath, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): string {
  if (platform === "win32") return p.join(env.APPDATA || p.join(home, "AppData", "Roaming"), "Zed");
  if (platform === "darwin") return p.join(home, ".config", "zed");
  const absolute = (dir: string | undefined) => (dir && p.isAbsolute(dir) ? dir : undefined);
  return p.join(absolute(env.FLATPAK_XDG_CONFIG_HOME) ?? absolute(env.XDG_CONFIG_HOME) ?? p.join(home, ".config"), "zed");
}

/**
 * Continue's global folder (core/util/paths.ts `CONTINUE_GLOBAL_DIR`): `$CONTINUE_GLOBAL_DIR` or `~/.continue`.
 * A relative `$CONTINUE_GLOBAL_DIR` is taken from the folder Continue was started in, which is not known here: see `continueEnvProblem`.
 */
export function continueConfigDir(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  return env.CONTINUE_GLOBAL_DIR && p.isAbsolute(env.CONTINUE_GLOBAL_DIR) ? env.CONTINUE_GLOBAL_DIR : p.join(home, ".continue");
}

/** A relative `$CONTINUE_GLOBAL_DIR` (Continue resolves it from the folder it starts in) names no one folder: the user file is refused then. */
export function continueEnvProblem(p: path.PlatformPath, env: Record<string, string | undefined>): string | null {
  const given = env.CONTINUE_GLOBAL_DIR;
  if (given && !p.isAbsolute(given)) return `CONTINUE_GLOBAL_DIR is "${given}", a relative path: Continue reads it from the folder it was started in, which this cannot know.`;
  return null;
}

/**
 * Goose's config folder (`Paths::config_dir()`): `$GOOSE_PATH_ROOT/config` when that is an absolute path,
 * else etcetera's app strategy for ("Block", "Block", "goose"): `%APPDATA%\Block\goose\config` on Windows,
 * `$XDG_CONFIG_HOME/goose` or `~/.config/goose` elsewhere (macOS too).
 */
export function gooseConfigDir(p: path.PlatformPath, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): string {
  if (env.GOOSE_PATH_ROOT && p.isAbsolute(env.GOOSE_PATH_ROOT)) return p.join(env.GOOSE_PATH_ROOT, "config");
  if (platform === "win32") return p.join(env.APPDATA || p.join(home, "AppData", "Roaming"), "Block", "goose", "config");
  return p.join(env.XDG_CONFIG_HOME && p.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : p.join(home, ".config"), "goose");
}

/**
 * Qwen Code's global folder (`Storage.getGlobalQwenDir`): `$QWEN_HOME` when set (`~` is the home folder, a relative
 * path is from `cwd`), else `~/.qwen`.
 */
export function qwenGlobalDir(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, cwd: string): string {
  const value = env.QWEN_HOME;
  if (!value) return p.join(home, ".qwen");
  const expanded = value === "~" || value.startsWith("~/") || value.startsWith("~\\") ? p.join(home, ...value.slice(2).split(/[/\\]+/).filter(Boolean)) : value;
  return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
}

/** Kimi CLI's share folder (`get_share_dir`): `$KIMI_SHARE_DIR` as given (a relative path is from `cwd`; no `~`), else `~/.kimi`. */
export function kimiShareDirFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, cwd: string): string {
  const value = env.KIMI_SHARE_DIR;
  if (!value) return p.join(home, ".kimi");
  return p.isAbsolute(value) ? value : p.resolve(cwd, value);
}

/**
 * Qoder CLI's configuration root (`si()` in `@qoder-ai/qodercli` 1.2.3; README "配置目录环境变量"): `$QODER_CONFIG_DIR` when
 * non-empty (resolved), else `$QODER_CLI_HOME` when non-empty, else the home folder, joined with the folder name
 * (`$QODER_CONFIG_DIR_NAME` when valid, else `.qoder`).
 */
export function qoderHomeFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  if (env.QODER_CONFIG_DIR) return p.resolve(env.QODER_CONFIG_DIR).normalize("NFC");
  return p.join(env.QODER_CLI_HOME || home, qoderConfigDirName(env)).normalize("NFC");
}

/**
 * Qoder CLI CN's configuration root (`si()` in `@qodercn-ai/qoderclicn` 1.2.3): `$QODERCN_CONFIG_DIR` when
 * non-empty (resolved), else `$QODERCN_CLI_HOME` when non-empty, else the home folder, joined with the folder name
 * (`$QODERCN_CONFIG_DIR_NAME` when valid, else `.qoder-cn`).
 */
export function qodercnHomeFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  if (env.QODERCN_CONFIG_DIR) return p.resolve(env.QODERCN_CONFIG_DIR).normalize("NFC");
  return p.join(env.QODERCN_CLI_HOME || home, qodercnConfigDirName(env)).normalize("NFC");
}

/**
 * Factory Droid CLI's home (`~/.factory`, `%USERPROFILE%\.factory` on Windows; docs, Droid CLI settings):
 * `$FACTORY_HOME_OVERRIDE` when non-empty replaces the user home it hangs under (`<override>/.factory`; the SDK's
 * `droidStore` reads `FACTORY_HOME_OVERRIDE || HOME` and joins `.factory` under it), else the home folder joined with
 * `.factory`. Windows environment names are case-insensitive (the SDK's `variable`).
 */
export function droidHomeFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  const override = p.sep === "\\" ? Object.keys(env).filter((k) => k.toUpperCase() === "FACTORY_HOME_OVERRIDE").sort().map((k) => env[k])[0] : env.FACTORY_HOME_OVERRIDE;
  return p.join(override ? p.resolve(override) : home, ".factory").normalize("NFC");
}

/**
 * Devin CLI's user config folder (`~/.config/devin`; docs "MCP Configuration": `%APPDATA%\devin` on Windows):
 * `$XDG_CONFIG_HOME/devin` when set, else the home folder joined with `.config` / `AppData\Roaming` (and `devin`).
 */
export function devinConfigDirFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  if (p === path.win32) return p.join(env.APPDATA || p.join(home, "AppData", "Roaming"), "devin").normalize("NFC");
  return p.join(env.XDG_CONFIG_HOME || p.join(home, ".config"), "devin").normalize("NFC");
}

/** Crush's global config folder (`GlobalConfig`): `$CRUSH_GLOBAL_CONFIG`, else `crush` in `$XDG_CONFIG_HOME` or `~/.config` (Windows too). */
export function crushConfigDirFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  return env.CRUSH_GLOBAL_CONFIG || p.join(env.XDG_CONFIG_HOME || p.join(home, ".config"), "crush");
}

/**
 * A value for Crush's `mcp` `command` / `args`, which Crush expands as a here-document word (mvdan.cc/sh v3.15.0
 * `expand.Document`): there a backslash escapes only `\`, `$` and a backquote, so escaping those three gives the value
 * back as written. Crush's own crushrc loader escapes the same three (internal/shellconfig/flags.go `templateEscaper`).
 * A value with no `$`, no backquote and no backslash before one of the three comes back unchanged anyway, and is left
 * so (a Windows path stays readable).
 */
export function crushLiteral(value: string): string {
  return /[$`]|\\[\\$`]/.test(value) ? value.replace(/[\\$`]/g, "\\$&") : value;
}

/** Mistral Vibe's home folder (`get_vibe_home`): `$VIBE_HOME` (a leading `~` expanded, a relative path from `cwd`), else `~/.vibe`. */
export function vibeHomeDirFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, cwd: string): string {
  const value = env.VIBE_HOME;
  if (!value) return p.join(home, ".vibe");
  const expanded = value === "~" ? home : value.startsWith("~/") || value.startsWith("~\\") ? p.join(home, ...value.slice(2).split(/[/\\]+/).filter(Boolean)) : value;
  return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
}

/**
 * DeepSeek Reasonix's home (`Roots.defaultHomeDir`, storage_roots.go:252-273): `$REASONIX_HOME` (a leading `~` expanded,
 * a relative path from `cwd`), else `~/.reasonix` on macOS and Linux; on Windows `%APPDATA%\\reasonix`, else
 * `<home>\\AppData\\Roaming\\reasonix`. Its user config is `<home>/config.toml` ([[plugins]]).
 */
export function reasonixHomeFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, cwd: string): string {
  const value = env.REASONIX_HOME;
  if (value) {
    const expanded = value === "~" ? home : value.startsWith("~/") || value.startsWith("~\\") ? p.join(home, ...value.slice(2).split(/[/\\]+/).filter(Boolean)) : value;
    return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
  }
  if (p === path.win32) return env.APPDATA ? p.join(env.APPDATA, "reasonix") : p.join(home, "AppData", "Roaming", "reasonix");
  return p.join(home, ".reasonix");
}

/** Crush's entry keys that are the user's (its MCP screens and docs set them). */
export const CRUSH_KEEP = ["disabled", "disabled_tools", "enabled_tools", "timeout", "sessionless"] as const;

/** Open Interpreter's home folder: `$INTERPRETER_HOME` as given, else `~/.openinterpreter` (`CODEX_HOME` is ignored). */
export function openInterpreterHomeFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string {
  return env.INTERPRETER_HOME || p.join(home, ".openinterpreter");
}

/** OpenHands CLI's persistence folder (`get_persistence_dir`): `$OPENHANDS_PERSISTENCE_DIR` as given (a relative path is from `cwd`; no `~`), else `~/.openhands`. */
export function openhandsPersistenceDir(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, cwd: string): string {
  const value = env.OPENHANDS_PERSISTENCE_DIR;
  if (!value) return p.join(home, ".openhands");
  return p.isAbsolute(value) ? value : p.resolve(cwd, value);
}

/** OpenHands CLI's entry keys that are the user's (`openhands mcp add` sets `enabled`; `transport: "stdio"` is read as the same stdio server). */
export const OPENHANDS_KEEP = ["enabled"] as const;

/**
 * Forge's user MCP file: `<base>/.mcp.json`, `<base>` being `$FORGE_CONFIG`, else `~/forge` when that path exists
 * (`crates/forge_config/src/reader.rs` `resolve_base_path`), else `~/.forge`.
 */
export function forgeConfigFile(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, exists: (file: string) => boolean = (file) => fs.existsSync(file)): string {
  if (env.FORGE_CONFIG) return p.join(env.FORGE_CONFIG, ".mcp.json");
  const legacy = p.join(home, "forge");
  return p.join(exists(legacy) ? legacy : p.join(home, ".forge"), ".mcp.json");
}

/** Forge's entry keys that are the user's (`McpStdioServer`'s own timeout and disable). */
export const FORGE_KEEP = ["timeout", "disable"] as const;

/** A leading `~` expanded against `home`, else the value as given. */
function tildePath(p: path.PlatformPath, value: string, home: string): string {
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) return p.join(home, ...value.slice(2).split(/[/\\]+/).filter(Boolean));
  return value;
}

/** pi's agent directory (`getAgentDir`, src/config.ts): `$PI_CODING_AGENT_DIR` (a leading `~` is the home folder; a relative path is from `cwd`), else `~/.pi/agent`. */
export function piAgentDirFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, cwd: string): string {
  const value = env.PI_CODING_AGENT_DIR;
  if (!value) return p.join(home, ".pi", "agent");
  const expanded = value === "~" ? home : value.startsWith("~/") || value.startsWith("~\\") ? p.join(home, value.slice(2)) : value;
  return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
}

/** pi's entry keys that are the user's (`/mcp`, `pi mcp add --exposure` / `--description`, `timeout`, `protocol`). */
export const PI_KEEP = ["enabled", "exposure", "toolExposure", "timeout", "protocol", "description"] as const;

/**
 * Janus's agent directory (lib/main.mjs:34-45 and pi's `getAgentDir`, dist/config.js): `$JANUS_CODING_AGENT_DIR`
 * (tilde expanded; relative from `cwd`), else `<home>/agent` where `<home>` is `$JANUS_HOME` (or the old
 * `$ANUS_HOME`, adopted by `adoptOldEnv`) else `~/.janus`.
 */
export function janusAgentDirFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, cwd: string): string {
  // lib/main.mjs reads JANUS_CODING_AGENT_DIR with `??`, so an empty value is kept; the pi engine's `getAgentDir`
  // (`if (envDir)`) then treats "" as unset and falls back to the OS home's ~/.janus/agent (not JANUS_HOME, not cwd).
  if (env.JANUS_CODING_AGENT_DIR !== undefined) {
    const given = env.JANUS_CODING_AGENT_DIR;
    if (given === "") return p.join(home, ".janus", "agent");
    const expanded = tildePath(p, given, home);
    return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
  }
  // JANUS_HOME (else the old ANUS_HOME, adopted by `adoptOldEnv`) is read with `??` too: "" is a home, so the
  // agent directory is the relative "agent" from the folder Janus starts in.
  const homeRaw = env.JANUS_HOME !== undefined ? env.JANUS_HOME : env.ANUS_HOME;
  if (homeRaw !== undefined) {
    const expanded = tildePath(p, homeRaw, home);
    return p.join(p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded), "agent");
  }
  return p.join(home, ".janus", "agent");
}

/** Janus's entry keys that are the user's (the pi engine's, v1.6.1: `enabled`, `exposure`, `toolExposure`, `timeout`, `protocol`, `description`). */
export const JANUS_KEEP = ["enabled", "exposure", "toolExposure", "timeout", "protocol", "description"] as const;

/** Codewhale's home for its config: `$CODEWHALE_HOME` (absolute; `~` expanded), else `~/.codewhale`. A relative override is refused by Codewhale. */
export function codewhaleHomeFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): { dir?: string; problem?: string } {
  const raw = env.CODEWHALE_HOME?.trim();
  if (!raw) return { dir: p.join(home, ".codewhale") };
  const expanded = tildePath(p, raw, home);
  if (!p.isAbsolute(expanded)) return { problem: `CODEWHALE_HOME is "${raw}", a relative path: Codewhale needs an absolute path for it.` };
  return { dir: expanded };
}

/** A reason `setup --write codewhale` cannot use the environment, or null. */
export function codewhaleEnvProblem(p: path.PlatformPath, home: string, env: Record<string, string | undefined>): string | null {
  return codewhaleHomeFor(p, home, env).problem ?? null;
}

/**
 * Codewhale's MCP config file: `$CODEWHALE_MCP_CONFIG` (or legacy `$DEEPSEEK_MCP_CONFIG`) when absolute (`~`
 * expanded), else `$CODEWHALE_HOME/mcp.json`, else `~/.codewhale/mcp.json` (or `~/.deepseek/mcp.json` while only that
 * exists). A relative `CODEWHALE_MCP_CONFIG` is ignored by Codewhale and the default is used.
 */
export function codewhaleConfigFileFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, exists: (file: string) => boolean = isFile): string {
  const override = (env.CODEWHALE_MCP_CONFIG?.trim() || env.DEEPSEEK_MCP_CONFIG?.trim()) ?? "";
  if (override) {
    const expanded = tildePath(p, override, home);
    if (p.isAbsolute(expanded)) return expanded;
  }
  const rawHome = env.CODEWHALE_HOME?.trim();
  if (rawHome) {
    const resolved = codewhaleHomeFor(p, home, env);
    return p.join(resolved.dir ?? p.join(home, ".codewhale"), "mcp.json");
  }
  const primary = p.join(home, ".codewhale", "mcp.json");
  if (exists(primary)) return primary;
  const legacy = p.join(home, ".deepseek", "mcp.json");
  return exists(legacy) ? legacy : primary;
}

/** oh-my-pi's entry keys that are the user's (docs/mcp-config.md, "Supported server fields"). */
export const OMP_KEEP = ["enabled", "timeout", "requestIdFormat", "platforms", "instructions", "env", "cwd"] as const;

/** oh-my-pi's active profile (`OMP_PROFILE`, else the legacy `PI_PROFILE`): "default" or empty is none. */
export function ompProfileFor(env: Record<string, string | undefined>): string | undefined {
  const raw = env.OMP_PROFILE !== undefined ? env.OMP_PROFILE : env.PI_PROFILE;
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || name === "default" || name === "." || name === ".." || !/^[A-Za-z0-9._-]+$/.test(name)) return undefined;
  return name;
}

/**
 * oh-my-pi's agent folder (dirs.ts `getAgentDir`): `$VIBE_ATLAS_OMP_DIR` (ours), else `$PI_CODING_AGENT_DIR`
 * when set (resolved from `cwd`, no profile), else `<config root>/profiles/<profile>/agent` or
 * `<config root>/agent`, where `<config root>` is `~/<PI_CONFIG_DIR or ".omp">`.
 */
export function ompAgentDirFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, cwd: string): string {
  if (env.VIBE_ATLAS_OMP_DIR) return env.VIBE_ATLAS_OMP_DIR;
  const root = p.join(home, env.PI_CONFIG_DIR || ".omp");
  const profile = ompProfileFor(env);
  if (profile) return p.join(root, "profiles", profile, "agent");
  if (env.PI_CODING_AGENT_DIR) return p.resolve(cwd, env.PI_CODING_AGENT_DIR);
  return p.join(root, "agent");
}

/** Codewhale's entry keys that are the user's (`McpServerConfig` switches and tuning beside command / args). */
export const CODEWHALE_KEEP = ["env", "cwd", "url", "transport", "allow_private_network", "disabled", "enabled", "required", "lazy", "enabled_tools", "disabled_tools", "always_allow_tools", "connect_timeout", "execute_timeout", "read_timeout", "headers", "env_headers", "bearer_token_env_var", "scopes", "oauth", "oauth_resource"] as const;
/** FreeHand's home (`auth.home`): `$FREEHAND_HOME` as given (a relative path is from `cwd`; no `~`), else `~/.freehand`. */
export function freehandHomeFor(p: path.PlatformPath, home: string, env: Record<string, string | undefined>, cwd: string): string {
  const value = env.FREEHAND_HOME;
  if (!value) return p.join(home, ".freehand");
  return p.isAbsolute(value) ? value : p.resolve(cwd, value);
}

/** FreeHand's entry keys that are the user's (`freehand mcp add --persistent` sets `persistent`). */
export const FREEHAND_KEEP = ["persistent"] as const;

/** jcode's entry keys that are the user's (`McpServerConfig`: env, shared, remote fields and switches beside command / args). */
export const JCODE_KEEP = ["env", "shared", "url", "headers", "enabled", "disabled", "timeout_secs"] as const;

/** Qoder CLI's entry keys that are the user's (the bundle's MCPServerConfig schema: env, cwd, remote fields, timeout, trust, description, tool filters). */
export const QODER_KEEP = ["env", "cwd", "url", "http_url", "headers", "tcp", "type", "timeout", "trust", "description", "include_tools", "exclude_tools"] as const;

/** Qoder CLI CN's entry keys that are the user's: the same MCPServerConfig schema as Qoder CLI. */
export const QODERCN_KEEP = QODER_KEEP;

/** Factory Droid CLI's entry keys that are the user's (docs "Harness MCP" schema: transport, env, remote fields, OAuth, switches and tuning). */
export const DROID_KEEP = ["type", "env", "disabled", "enabledTools", "disabledTools", "timeout", "connectTimeout", "url", "headers", "oauth"] as const;

/** Devin CLI's entry keys that are the user's (docs "MCP Configuration": env, disabled, disabledTools, remote fields and OAuth). */
export const DEVIN_KEEP = ["env", "disabled", "disabledTools", "url", "headers", "oauthClientId", "oauthClientSecret", "oauthResource", "oauthScopes"] as const;

/** Amazon Q's entry keys that are the user's (`q mcp add` itself writes `env`, `timeout` and `disabled` on every entry). */
export const AMAZONQ_KEEP = ["disabled", "env", "timeout"] as const;

/** The file each agent reads its MCP servers from, for the platform the input is for. */
export function configFile(agent: WriteAgent, input: Pick<SetupInput, "platform" | "project">, options: TargetOptions): string {
  const p = input.platform === "win32" ? path.win32 : path.posix;
  const { home, env } = options;
  switch (agent) {
    case "claude-code":
      return p.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json");
    case "codex":
      return p.join(env.CODEX_HOME || p.join(home, ".codex"), "config.toml");
    case "open-interpreter":
      return p.join(openInterpreterHomeFor(p, home, env), "config.toml");
    case "cursor":
      return options.global ? p.join(home, ".cursor", "mcp.json") : p.join(input.project, ".cursor", "mcp.json");
    case "gemini":
      return p.join(env.GEMINI_CLI_HOME || home, ".gemini", "settings.json");
    case "qwen":
      return p.join(qwenGlobalDir(p, home, env, input.project), "settings.json");
    case "kimi":
      return p.join(kimiShareDirFor(p, home, env, input.project), "mcp.json");
    case "crush":
      return p.join(crushConfigDirFor(p, home, env), "crush.json");
    case "vibe":
      return p.join(vibeHomeDirFor(p, home, env, input.project), "config.toml");
    case "reasonix":
      // Reasonix's home: $REASONIX_HOME (tilde/relative) else ~/.reasonix (%APPDATA%\reasonix on Windows); one config.toml.
      return p.join(reasonixHomeFor(p, home, env, input.project), "config.toml");
    case "openhands":
      return p.join(openhandsPersistenceDir(p, home, env, input.project), "mcp.json");
    case "deepcode":
      return p.join(home, ".deepcode", "settings.json");
    case "codewhale":
      return codewhaleConfigFileFor(p, home, env, options.exists ?? isFile);
    case "omp":
      return p.join(ompAgentDirFor(p, home, env, input.project), "mcp.json");
    case "forge":
      return forgeConfigFile(p, home, env, options.exists);
    case "pi":
      return p.join(piAgentDirFor(p, home, env, input.project), "mcp.json");
    case "janus":
      return p.join(janusAgentDirFor(p, home, env, input.project), "mcp.json");
    case "freehand":
      return p.join(freehandHomeFor(p, home, env, input.project), "config.json");
    case "amazon-q":
      return p.join(home, ".aws", "amazonq", "mcp.json");
    case "codebuff":
      // The user's own `.agents/mcp.json` (Codebuff's user scope, never behind the trust gate); no env moves it.
      return p.join(home, ".agents", "mcp.json");
    case "jcode":
      // jcode's home: $JCODE_HOME as given, else ~/.jcode (storage::jcode_dir); one file for every project.
      return p.join(env.JCODE_HOME || p.join(home, ".jcode"), "mcp.json");
    case "qoder":
      // Qoder CLI's user settings: $QODER_CONFIG_DIR, else $QODER_CLI_HOME or ~, joined with $QODER_CONFIG_DIR_NAME or .qoder.
      return p.join(qoderHomeFor(p, home, env), "settings.json");
    case "qodercn":
      // Qoder CLI CN's user settings: $QODERCN_CONFIG_DIR, else $QODERCN_CLI_HOME or ~, joined with $QODERCN_CONFIG_DIR_NAME or .qoder-cn.
      return p.join(qodercnHomeFor(p, home, env), "settings.json");
    case "droid":
      // Factory Droid CLI's user MCP file: ~/.factory/mcp.json, or $FACTORY_HOME_OVERRIDE/.factory/mcp.json when set.
      return p.join(droidHomeFor(p, home, env), "mcp.json");
    case "devin":
      // Devin CLI's user MCP file: ~/.config/devin/mcp_config.json ($XDG_CONFIG_HOME; %APPDATA%\devin on Windows).
      return p.join(devinConfigDirFor(p, home, env), "mcp_config.json");
    case "opencode":
      return openCodeFile(p, options.global ? openCodeConfigDir(p, home, env) : input.project, options.exists);
    case "mimocode":
      return mimocodeFile(p, options.global ? mimocodeConfigDir(p, home, env) : input.project, options.global === true, options.exists);
    case "copilot":
      return p.join(env.COPILOT_HOME || p.join(home, ".copilot"), "mcp-config.json");
    case "cline":
      return clineSettings(p, input.platform, home, env, options.editor, options.exists).file;
    case "roo":
      return options.global
        ? rooSettings(p, input.platform, home, env, options.editor === "shared" ? undefined : options.editor, options.exists).file
        : p.join(input.project, ".roo", "mcp.json");
    case "kilo":
      return kiloFile(p, options.global ? kiloConfigDir(p, home, env) : input.project, options.global === true, options.exists);
    case "goose":
      return p.join(gooseConfigDir(p, input.platform, home, env), "config.yaml");
    case "continue":
      return options.global ? p.join(continueConfigDir(p, home, env), "mcpServers", "vibe-atlas.yaml") : p.join(input.project, ".continue", "mcpServers", "vibe-atlas.yaml");
    case "zed":
      return options.global ? p.join(zedConfigDir(p, input.platform, home, env), "settings.json") : p.join(input.project, ".zed", "settings.json");
    case "claude-desktop": {
      const folder =
        input.platform === "win32"
          ? (env.APPDATA || p.join(home, "AppData", "Roaming"))
          : input.platform === "darwin"
            ? p.join(home, "Library", "Application Support")
            : // The XDG rule: a relative $XDG_CONFIG_HOME is ignored.
              (env.XDG_CONFIG_HOME && p.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : p.join(home, ".config"));
      return p.join(folder, "Claude", "claude_desktop_config.json");
    }
    case "vscode":
      return options.vscodeFile === "root" ? p.join(input.project, ".mcp.json") : p.join(input.project, ".vscode", "mcp.json");
  }
}

/**
 * The entry each agent gets. Claude Code, Codex and Gemini CLI start the server in the folder they
 * run in (terminal agents: `node` from PATH when it is this Node). Cursor's project entry is the
 * one `setup` prints (absolute Node, `--root` the project); its global entry has no `--root`.
 * Claude Desktop and VS Code, GUI apps, get the same project entry (VS Code's with `type`; Claude
 * Desktop's with a PATH when it starts through npx). OpenCode gets Cursor's two entries, in its own
 * shape.
 */
export function entryFor(agent: "opencode" | "mimocode" | "kilo", input: SetupInput, global?: boolean): OpenCodeEntry;
export function entryFor(agent: Exclude<WriteAgent, "opencode" | "mimocode" | "kilo">, input: SetupInput, global?: boolean): StdioEntry;
export function entryFor(agent: WriteAgent, input: SetupInput, global?: boolean): StdioEntry | OpenCodeEntry;
export function entryFor(agent: WriteAgent, input: SetupInput, global = false): StdioEntry | OpenCodeEntry {
  // oh-my-pi: starts the server in the session's project folder; its file shape writes type "stdio".
  if (agent === "omp") {
    const [command, ...args] = serverArgs(input);
    return { type: "stdio", command: command!, args };
  }
  if (agent === "opencode" || agent === "mimocode") {
    const server = entryFor("cursor", input, global);
    return { type: "local", command: [server.command, ...server.args], enabled: true };
  }
  // Kilo Code: OpenCode's entry, with the PATH npx needs (a VS Code extension may not see a shell's).
  if (agent === "kilo") {
    const server = global ? guiGlobalServer(input) : claudeDesktopServer(input);
    return { type: "local", command: [server.command, ...server.args], enabled: true, ...(server.env ? { environment: server.env } : {}) };
  }
  // Roo Code: Cline's entry for a project file; the user file serves every project, so no --root (Roo starts the server in the workspace folder).
  if (agent === "roo") return global ? { type: "stdio", ...guiGlobalServer(input) } : clineServer(input);
  if (agent === "cursor") {
    if (!global) {
      const server = cursorConfig(input).mcpServers[SERVER_NAME]!;
      return { command: server.command, args: [...server.args] };
    }
    const [command, ...args] = launchWords(input, true);
    return { command: command!, args: [...args, "--stdio", "--live"] };
  }
  // Zed: a GUI app, the Cursor entries (absolute Node, --root in the project file, none in the user file), with the PATH npx needs; no `type` key.
  if (agent === "zed") return global ? guiGlobalServer(input) : claudeDesktopServer(input);
  // Continue: starts a stdio server in the first workspace folder with the PATH of the user's shell; the project's block file names the project (`--root`), the global one does not.
  if (agent === "continue") return global ? guiGlobalServer(input) : claudeDesktopServer(input);
  // Goose: one config for every project, and it starts a stdio server in the session's folder: no --root; a GUI app's PATH, as for Zed.
  if (agent === "goose") return guiGlobalServer(input);
  if (agent === "claude-desktop") return claudeDesktopServer(input);
  // Cline: a GUI extension host, as for Claude Desktop (absolute Node, --root, PATH through npx); its own `type`.
  if (agent === "cline") return clineServer(input);
  if (agent === "vscode") return { type: "stdio", ...projectServer(input) };
  const [command, ...args] = serverArgs(input);
  if (agent === "copilot") return { type: "local", command: command!, args, tools: ["*"] };
  // Devin CLI: what `devin mcp add` writes for a local server: { command, args, transport: "stdio" }; no --root (starts in the folder devin runs in).
  if (agent === "devin") return { command: command!, args, transport: "stdio" };
  // Crush: a terminal agent that starts the server in its workspace folder; it expands $, backquotes and backslashes in both.
  if (agent === "crush") return { type: "stdio", command: crushLiteral(command!), args: args.map(crushLiteral) };
  return agent === "claude-code" ? { type: "stdio", command: command!, args } : { command: command!, args };
}

export function target(agent: WriteAgent, input: SetupInput, options: TargetOptions): Target {
  return {
    agent,
    file: configFile(agent, input, options),
    format: agent === "codex" || agent === "open-interpreter" ? "toml" : agent === "vibe" ? "vibe-toml" : agent === "reasonix" ? "reasonix-toml" : agent === "continue" ? "yaml" : agent === "goose" ? "goose-yaml" : "json",
    // The root .mcp.json is shared with Claude Code, which reads plain JSON: no comments there.
    comments: agent === "gemini" || agent === "qwen" || agent === "qoder" || agent === "qodercn" || agent === "droid" || agent === "cursor" || agent === "copilot" || (agent === "vscode" && options.vscodeFile !== "root") || agent === "opencode" || agent === "mimocode" || agent === "kilo" || agent === "zed",
    trailingCommas: agent === "opencode" || agent === "mimocode" || agent === "kilo" || agent === "zed" || agent === "qoder" || agent === "qodercn" || agent === "droid",
    key: agent === "vscode" && options.vscodeFile !== "root" ? "servers" : agent === "opencode" || agent === "mimocode" || agent === "kilo" || agent === "crush" ? "mcp" : agent === "zed" ? "context_servers" : agent === "goose" ? "extensions" : agent === "codewhale" || agent === "jcode" ? "servers" : agent === "freehand" ? "mcp_servers" : "mcpServers",
    entry: entryFor(agent, input, options.global),
    ...(agent === "cline" ? { keep: CLINE_KEEP } : agent === "roo" ? { keep: ROO_KEEP } : agent === "kilo" ? { keep: KILO_KEEP } : agent === "mimocode" ? { keep: MIMOCODE_KEEP } : agent === "zed" ? { keep: ZED_KEEP } : agent === "goose" ? { keep: GOOSE_KEEP_KEYS } : agent === "crush" ? { keep: CRUSH_KEEP } : agent === "openhands" ? { keep: OPENHANDS_KEEP } : agent === "codewhale" ? { keep: CODEWHALE_KEEP } : agent === "omp" ? { keep: OMP_KEEP } : agent === "forge" ? { keep: FORGE_KEEP } : agent === "pi" ? { keep: PI_KEEP } : agent === "janus" ? { keep: JANUS_KEEP } : agent === "freehand" ? { keep: FREEHAND_KEEP } : agent === "amazon-q" ? { keep: AMAZONQ_KEEP } : agent === "jcode" ? { keep: JCODE_KEEP } : agent === "qoder" ? { keep: QODER_KEEP } : agent === "qodercn" ? { keep: QODERCN_KEEP } : agent === "droid" ? { keep: DROID_KEEP } : agent === "devin" ? { keep: DEVIN_KEEP } : {}),
  };
}

/**
 * The same server, written either way: `type: "stdio"` and an empty `env` say nothing new (an `env`
 * the entry needs must match). OpenCode: a missing `enabled` is `true`, an empty `environment` none.
 */
export function sameEntry(existing: unknown, wanted: StdioEntry | OpenCodeEntry, keep: readonly string[] = []): boolean {
  if (!existing || typeof existing !== "object" || Array.isArray(existing)) return false;
  let record = existing as Record<string, unknown>;
  // Cline 4's CLI writes { transport: { type, command, args, env }, disabled, ... }: the same server as the flat form.
  if (keep.length > 0 && record.transport && typeof record.transport === "object" && !Array.isArray(record.transport)) {
    const { transport, ...rest } = record;
    record = { ...rest, ...(transport as Record<string, unknown>) };
  }
  if (Array.isArray(wanted.command)) {
    const want = wanted as OpenCodeEntry;
    const env = record.environment;
    for (const key of Object.keys(record)) if (!["type", "command", "enabled", "environment"].includes(key) && !keep.includes(key)) return false;
    if (record.type !== "local" || (record.enabled !== undefined && record.enabled !== true)) return false;
    if (want.environment ? !deepEqual(env, want.environment) : env !== undefined && !(env && typeof env === "object" && !Array.isArray(env) && Object.keys(env).length === 0)) return false;
    return Array.isArray(record.command) && deepEqual(record.command, want.command);
  }
  wanted = wanted as StdioEntry;
  for (const [key, value] of Object.entries(record)) {
    if (key === "command" || key === "args") continue;
    if (keep.includes(key)) continue;
    if (key === "type" && value === "stdio") continue;
    // OpenHands CLI (`openhands mcp add`) writes `transport: "stdio"` for the same stdio server.
    if (key === "transport" && value === "stdio") continue;
    if (key === "type" && value === "local" && wanted.type === "local") continue;
    // Copilot: a missing `tools` is `["*"]`.
    if (key === "tools" && wanted.tools && deepEqual(value, wanted.tools)) continue;
    if (key === "env" && (wanted.env ? deepEqual(value, wanted.env) : value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0)) continue;
    return false;
  }
  if (wanted.env && !deepEqual(record.env, wanted.env)) return false;
  return (
    record.command === wanted.command &&
    Array.isArray(record.args) &&
    record.args.length === wanted.args.length &&
    record.args.every((arg, i) => arg === wanted.args[i])
  );
}

export type EditStatus = "add" | "update" | "same" | "remove" | "absent";
export interface Edit {
  status: EditStatus;
  /** The whole new file (the old text when nothing changes). */
  text: string;
}

const newline = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");

// ---------------------------------------------------------------------------------------------
// JSON (and JSON with comments): one splice of the original text.

/** Comments replaced by spaces (line breaks kept), so offsets still point into the original. */
export function blankJsonComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      let j = i;
      while (j < text.length && text[j] !== "\n" && text[j] !== "\r") j++;
      out += " ".repeat(j - i);
      i = j;
    } else if (c === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      const j = close === -1 ? text.length : close + 2;
      out += text.slice(i, j).replace(/[^\r\n]/g, " ");
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Trailing commas (before `}` or `]`) replaced by a space, in text whose comments are already blanked. */
export function blankTrailingCommas(text: string): string {
  let out = "";
  let i = 0;
  // The last character that is not white space, to tell a trailing comma from `{,}` or `[1,,]`.
  let before = "";
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      before = '"';
      i = j + 1;
      continue;
    }
    if (c === ",") {
      const next = text[skipWs(text, i + 1)];
      const trailing = (next === "}" || next === "]") && before !== "" && !"{[,".includes(before);
      out += trailing ? " " : c;
      if (!trailing) before = c;
    } else {
      out += c;
      if (!isWs(c)) before = c;
    }
    i++;
  }
  return out;
}

interface JsonMember {
  key: string;
  keyStart: number;
  valueStart: number;
  valueEnd: number;
}
interface JsonObject {
  start: number;
  /** Index of the closing `}`. */
  end: number;
  members: JsonMember[];
}

const isWs = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r";
function skipWs(s: string, i: number): number {
  while (isWs(s[i])) i++;
  return i;
}
function stringEnd(s: string, i: number): number {
  let j = i + 1;
  while (s[j] !== '"') j += s[j] === "\\" ? 2 : 1;
  return j + 1;
}
/** End of the value at `i` in text already known to be valid JSON. */
function jsonValueEnd(s: string, i: number): number {
  const c = s[i];
  if (c === '"') return stringEnd(s, i);
  if (c === "{" || c === "[") {
    let depth = 0;
    let j = i;
    while (j < s.length) {
      const d = s[j]!;
      if (d === '"') {
        j = stringEnd(s, j);
        continue;
      }
      if (d === "{" || d === "[") depth++;
      else if (d === "}" || d === "]") {
        depth--;
        if (depth === 0) return j + 1;
      }
      j++;
    }
    return j;
  }
  let j = i;
  while (j < s.length && !isWs(s[j]) && s[j] !== "," && s[j] !== "}" && s[j] !== "]") j++;
  return j;
}
function jsonObject(s: string, start: number): JsonObject {
  const members: JsonMember[] = [];
  let i = skipWs(s, start + 1);
  while (s[i] !== "}") {
    const keyEnd = stringEnd(s, i);
    const key = JSON.parse(s.slice(i, keyEnd)) as string;
    const valueStart = skipWs(s, skipWs(s, keyEnd) + 1);
    const valueEnd = jsonValueEnd(s, valueStart);
    members.push({ key, keyStart: i, valueStart, valueEnd });
    i = skipWs(s, valueEnd);
    if (s[i] === ",") i = skipWs(s, i + 1);
  }
  return { start, end: i, members };
}

function parseJson(text: string, comments: boolean, trailingCommas = false): { blanked: string; uncommented: string; value: unknown; offset: number } {
  // A byte order mark is kept as it is and skipped.
  const offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const body = text.slice(offset);
  const uncommented = comments ? blankJsonComments(body) : body;
  const blanked = trailingCommas ? blankTrailingCommas(uncommented) : uncommented;
  try {
    return { blanked, uncommented, value: JSON.parse(blanked), offset };
  } catch (error) {
    const allowed = trailingCommas ? " (comments and trailing commas allowed)" : comments ? " (comments allowed)" : "";
    throw new ConfigError(`not valid JSON${allowed}: ${(error as Error).message}`);
  }
}

/** The indent unit the file uses (its smallest indent), or two spaces. */
function indentUnit(text: string): string {
  let best: string | null = null;
  for (const match of text.matchAll(/^([ \t]+)\S/gm)) {
    const ws = match[1]!;
    if (ws.startsWith("\t")) return "\t";
    if (best === null || ws.length < best.length) best = ws;
  }
  return best && best.length <= 8 ? best : "  ";
}
/** The whitespace that starts the line `i` is on. */
function lineIndent(s: string, i: number): string {
  let start = i;
  while (start > 0 && s[start - 1] !== "\n" && s[start - 1] !== "\r") start--;
  return /^[ \t]*/.exec(s.slice(start))![0];
}
/** True when `i` is the first non-blank character on its line. */
function startsLine(s: string, i: number): boolean {
  return /^[ \t]*$/.test(s.slice(0, i).split(/\r?\n|\r/).pop()!);
}

function formatJson(value: unknown, unit: string, indent: string, nl: string): string {
  return JSON.stringify(value, null, unit).split("\n").join(nl + indent);
}

/** The offset after a trailing comma that follows `at` (in text with its commas, `commas`), or -1. */
function trailingCommaEnd(commas: string, at: number): number {
  const i = skipWs(commas, at);
  if (commas[i] !== ",") return -1;
  const next = commas[skipWs(commas, i + 1)];
  return next === "}" || next === "]" ? i + 1 : -1;
}

/**
 * Inserts `"name": value` as the last member of `obj` (whose text is `s`, offsets into it). When
 * the last member ends with a trailing comma (`commas` is the text with its commas), the new member
 * goes on its own line after that one, with a trailing comma too, so the old line keeps its bytes.
 */
function insertMember(s: string, obj: JsonObject, name: string, value: unknown, unit: string, nl: string, commas = s, orig = s): { at: number; end: number; text: string } {
  const multiline = /[\r\n]/.test(s.slice(obj.start, obj.end));
  const objIndent = lineIndent(s, obj.start);
  if (obj.members.length === 0) {
    const inner = objIndent + unit;
    return { at: obj.start, end: obj.end + 1, text: `{${nl}${inner}${JSON.stringify(name)}: ${formatJson(value, unit, inner, nl)}${nl}${objIndent}}` };
  }
  const last = obj.members.at(-1)!;
  if (!multiline) return { at: last.valueEnd, end: last.valueEnd, text: `, ${JSON.stringify(name)}: ${JSON.stringify(value)}` };
  const indent = startsLine(s, last.keyStart) ? lineIndent(s, last.keyStart) : objIndent + unit;
  const comma = trailingCommaEnd(commas, last.valueEnd);
  if (comma !== -1) {
    // After the comma, and after the rest of its line when that is blank or one `//` comment (not
    // into a block comment that goes on to the next line).
    let at = comma;
    while (at < commas.length && commas[at] !== "\n" && commas[at] !== "\r") at++;
    if (!/^[ \t]*(?:\/\/.*)?$/.test(orig.slice(comma, at))) at = comma;
    return { at, end: at, text: `${nl}${indent}${JSON.stringify(name)}: ${formatJson(value, unit, indent, nl)},` };
  }
  return { at: last.valueEnd, end: last.valueEnd, text: `,${nl}${indent}${JSON.stringify(name)}: ${formatJson(value, unit, indent, nl)}` };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Everything in the parsed file except `<key>[name]`, to check an edit touched nothing else. */
function withoutEntry(value: unknown, name: string, key: string): unknown {
  const root = { ...(value as Record<string, unknown>) };
  const servers = root[key];
  if (servers && typeof servers === "object" && !Array.isArray(servers)) {
    const rest = { ...(servers as Record<string, unknown>) };
    delete rest[name];
    root[key] = rest;
    if (Object.keys(rest).length === 0) delete root[key];
  }
  return root;
}

interface JsonLocation {
  parsed: Record<string, unknown>;
  blanked: string;
  /** The text with comments blanked and trailing commas kept. */
  uncommented: string;
  offset: number;
  root: JsonObject;
  servers: JsonObject | null;
  member: JsonMember | null;
}
function locateJson(text: string, comments: boolean, name: string, key: string, trailingCommas = false): JsonLocation {
  const { blanked, uncommented, value, offset } = parseJson(text, comments, trailingCommas);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ConfigError("the file is not a JSON object.");
  const root = jsonObject(blanked, skipWs(blanked, 0));
  // JSON.parse keeps the last of repeated keys: so does this.
  const serversMember = root.members.filter((m) => m.key === key).at(-1);
  let servers: JsonObject | null = null;
  if (serversMember) {
    if (blanked[serversMember.valueStart] !== "{") throw new ConfigError(`"${key}" is not an object.`);
    servers = jsonObject(blanked, serversMember.valueStart);
  }
  const copies = servers?.members.filter((m) => m.key === name) ?? [];
  if (copies.length > 1) throw new ConfigError(`"${key}" names "${name}" ${copies.length} times: keep one by hand.`);
  const member = copies[0] ?? null;
  return { parsed: value as Record<string, unknown>, blanked, uncommented, offset, root, servers, member };
}

function spliceJson(text: string, loc: JsonLocation, at: number, end: number, insert: string): string {
  return text.slice(0, loc.offset + at) + insert + text.slice(loc.offset + end);
}

function checkJson(oldText: string | null, newText: string, comments: boolean, name: string, key: string, wanted: StdioEntry | OpenCodeEntry | null, trailingCommas = false, keep: readonly string[] = []): void {
  const before = oldText === null || oldText.trim() === "" ? {} : parseJson(oldText, comments, trailingCommas).value;
  const after = parseJson(newText, comments, trailingCommas).value as Record<string, unknown>;
  const entry = (after[key] as Record<string, unknown> | undefined)?.[name];
  const entryOk = wanted ? sameEntry(entry, wanted, keep) : entry === undefined;
  if (!entryOk || !deepEqual(withoutEntry(before, name, key), withoutEntry(after, name, key))) {
    throw new Error("internal check failed: the edited file would differ in more than the vibe-atlas entry. Nothing was written.");
  }
}

export interface JsonOptions {
  /** `//` and `/* *\/` comments allowed, and kept. */
  comments?: boolean;
  /** The server's name (default `vibe-atlas`). */
  name?: string;
  /** The object that holds the servers (default `mcpServers`; VS Code's is `servers`, OpenCode's `mcp`). */
  key?: string;
  /** Trailing commas allowed, and kept (OpenCode). */
  trailingCommas?: boolean;
  /** Keys of an existing entry that are the user's (Cline): not a difference, and carried into an updated entry. */
  keep?: readonly string[];
}

/** Adds or updates `<key>[name]` (`mcpServers` unless told), changing nothing else. */
export function planJson(text: string | null, entry: StdioEntry | OpenCodeEntry, options: JsonOptions = {}): Edit {
  const name = options.name ?? SERVER_NAME;
  const key = options.key ?? "mcpServers";
  const comments = options.comments ?? false;
  const trailing = options.trailingCommas ?? false;
  const keep = options.keep ?? [];
  if (text === null || text.trim() === "") {
    const created = `${JSON.stringify({ [key]: { [name]: entry } }, null, 2)}\n`;
    return { status: "add", text: created };
  }
  const loc = locateJson(text, comments, name, key, trailing);
  const nl = newline(text);
  const unit = indentUnit(loc.blanked);
  let next: string;
  let status: EditStatus;
  if (loc.member) {
    const old = JSON.parse(loc.blanked.slice(loc.member.valueStart, loc.member.valueEnd));
    if (sameEntry(old, entry, keep)) return { status: "same", text };
    const multiline = /[\r\n]/.test(loc.blanked.slice(loc.servers!.start, loc.servers!.end));
    const indent = lineIndent(loc.blanked, loc.member.keyStart);
    // The user's own settings on the entry (Cline's disabled, autoApprove...) survive the update.
    const kept = keep.length > 0 && old && typeof old === "object" && !Array.isArray(old) ? Object.fromEntries(Object.entries(old).filter(([k]) => keep.includes(k))) : {};
    const merged = { ...entry, ...kept };
    const value = multiline ? formatJson(merged, unit, indent, nl) : JSON.stringify(merged);
    next = spliceJson(text, loc, loc.member.valueStart, loc.member.valueEnd, value);
    status = "update";
  } else if (loc.servers) {
    const ins = insertMember(loc.blanked, loc.servers, name, entry, unit, nl, loc.uncommented, text.slice(loc.offset));
    next = spliceJson(text, loc, ins.at, ins.end, ins.text);
    status = "add";
  } else {
    const ins = insertMember(loc.blanked, loc.root, key, { [name]: entry }, unit, nl, loc.uncommented, text.slice(loc.offset));
    next = spliceJson(text, loc, ins.at, ins.end, ins.text);
    status = "add";
  }
  checkJson(text, next, comments, name, key, entry, trailing, keep);
  return { status, text: next };
}

/** Takes `<key>[name]` out, changing nothing else (an emptied `mcpServers` stays, as `{}`). */
export function removeJson(text: string | null, options: JsonOptions = {}): Edit {
  const name = options.name ?? SERVER_NAME;
  const key = options.key ?? "mcpServers";
  const comments = options.comments ?? false;
  const trailing = options.trailingCommas ?? false;
  if (text === null || text.trim() === "") return { status: "absent", text: text ?? "" };
  const loc = locateJson(text, comments, name, key, trailing);
  if (!loc.member || !loc.servers) return { status: "absent", text };
  const members = loc.servers.members;
  const i = members.indexOf(loc.member);
  let next: string;
  const comma = trailingCommaEnd(loc.uncommented, loc.member.valueEnd);
  if (members.length === 1) next = spliceJson(text, loc, loc.servers.start + 1, loc.servers.end, "");
  // The last member on its own line with a trailing comma (as insertMember writes it): that line goes, from the line break before it.
  else if (i === members.length - 1 && comma !== -1 && startsLine(loc.blanked, loc.member.keyStart)) {
    let from = loc.member.keyStart;
    while (from > 0 && loc.blanked[from - 1] !== "\n" && loc.blanked[from - 1] !== "\r") from--;
    if (loc.blanked[from - 1] === "\n") from--;
    if (loc.blanked[from - 1] === "\r") from--;
    next = spliceJson(text, loc, from, comma, "");
  }
  // With a member before it: from the end of that member to the end of this one (the comma
  // between them goes); else from this key to the next member's key.
  else if (i > 0) next = spliceJson(text, loc, members[i - 1]!.valueEnd, loc.member.valueEnd, "");
  else next = spliceJson(text, loc, loc.member.keyStart, members[1]!.keyStart, "");
  checkJson(text, next, comments, name, key, null, trailing);
  return { status: "remove", text: next };
}

// ---------------------------------------------------------------------------------------------
// TOML: a structural scan (enough to refuse a broken file and to find tables and keys), then one
// splice: the `[mcp_servers.vibe-atlas]` table is replaced, appended or cut.

export interface TomlStatement {
  kind: "table" | "array" | "kv";
  /** Full key path: the table's for a header, table + key for a key/value line. */
  path: string[];
  /** Offset of the statement's line start. */
  start: number;
  /** Offset after the statement's line break (or the end of the text). */
  end: number;
  /** Raw value text, for key/value lines. */
  value?: string;
}

const BARE_KEY = /[A-Za-z0-9_-]/;
const SCALAR =
  /^(?:true|false|[+-]?(?:inf|nan)|[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?|0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*|\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:\d{2})?)?|\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;

/** Scans a TOML file into its statements. Throws ConfigError with the line on anything malformed. */
export function scanToml(text: string): TomlStatement[] {
  const s = text.charCodeAt(0) === 0xfeff ? ` ${text.slice(1)}` : text;
  const statements: TomlStatement[] = [];
  let i = 0;
  const lineOf = (at: number) => s.slice(0, at).split("\n").length;
  const fail = (at: number, why: string): never => {
    throw new ConfigError(`not valid TOML (line ${lineOf(at)}: ${why}).`);
  };
  const spaces = () => {
    while (s[i] === " " || s[i] === "\t") i++;
  };
  /** Spaces, line breaks and comments (inside arrays). */
  const blank = () => {
    for (;;) {
      spaces();
      if (s[i] === "#") while (i < s.length && s[i] !== "\n") i++;
      else if (s[i] === "\n" || (s[i] === "\r" && s[i + 1] === "\n")) i += s[i] === "\r" ? 2 : 1;
      else return;
    }
  };
  const lineEnd = () => {
    spaces();
    if (s[i] === "#") while (i < s.length && s[i] !== "\n") i++;
    if (s[i] === "\r" && s[i + 1] === "\n") i += 2;
    else if (s[i] === "\n") i++;
    else if (i < s.length) fail(i, `unexpected ${JSON.stringify(s[i])}`);
  };
  const basicString = (): string => {
    const start = i++;
    while (s[i] !== '"') {
      if (i >= s.length || s[i] === "\n") fail(start, "a string is not closed");
      i += s[i] === "\\" ? 2 : 1;
    }
    i++;
    return tomlString(s.slice(start, i)) ?? fail(start, "a bad escape in a string");
  };
  const literalString = (): string => {
    const start = i++;
    while (s[i] !== "'") {
      if (i >= s.length || s[i] === "\n") fail(start, "a string is not closed");
      i++;
    }
    i++;
    return s.slice(start + 1, i - 1);
  };
  const key = (): string[] => {
    const parts: string[] = [];
    for (;;) {
      spaces();
      if (s[i] === '"') parts.push(basicString());
      else if (s[i] === "'") parts.push(literalString());
      else {
        const start = i;
        while (i < s.length && BARE_KEY.test(s[i]!)) i++;
        if (i === start) fail(i, "a key is missing");
        parts.push(s.slice(start, i));
      }
      spaces();
      if (s[i] !== ".") return parts;
      i++;
    }
  };
  const value = (): void => {
    spaces();
    const c = s[i];
    if (c === '"' || c === "'") {
      const triple = c.repeat(3);
      if (s.startsWith(triple, i)) {
        const start = i;
        i += 3;
        for (;;) {
          if (i >= s.length) fail(start, "a multi-line string is not closed");
          if (c === '"' && s[i] === "\\") i += 2;
          else if (s.startsWith(triple, i)) {
            // Up to two quotes may end the content right before the closing three.
            for (let extra = 0; extra < 2 && s[i + 3] === c; extra++) i++;
            i += 3;
            return;
          } else i++;
        }
      }
      if (c === '"') basicString();
      else literalString();
      return;
    }
    if (c === "[") {
      i++;
      blank();
      while (s[i] !== "]") {
        value();
        blank();
        if (s[i] === ",") {
          i++;
          blank();
        } else if (s[i] !== "]") fail(i, "an array is not closed");
      }
      i++;
      return;
    }
    if (c === "{") {
      i++;
      blank();
      while (s[i] !== "}") {
        key();
        if (s[i] !== "=") fail(i, "expected = in an inline table");
        i++;
        value();
        blank();
        if (s[i] === ",") {
          i++;
          blank();
        } else if (s[i] !== "}") fail(i, "an inline table is not closed");
      }
      i++;
      return;
    }
    const start = i;
    while (i < s.length && !/[\s,\]}#]/.test(s[i]!)) i++;
    // A date and a time may be separated by one space.
    if (/^\d{4}-\d{2}-\d{2}$/.test(s.slice(start, i)) && s[i] === " " && /^\d{2}:/.test(s.slice(i + 1, i + 4))) {
      i++;
      while (i < s.length && !/[\s,\]}#]/.test(s[i]!)) i++;
    }
    if (!SCALAR.test(s.slice(start, i))) fail(start, i === start ? "a value is missing" : `${JSON.stringify(s.slice(start, i))} is not a TOML value`);
  };

  let table: string[] = [];
  const tables = new Set<string>();
  let keys = new Set<string>();
  const id = (parts: string[]) => JSON.stringify(parts);
  for (;;) {
    blank();
    if (i >= s.length) break;
    const lineStart = s.lastIndexOf("\n", i - 1) + 1;
    if (s[i] === "[") {
      const array = s[i + 1] === "[";
      i += array ? 2 : 1;
      const parts = key();
      if (s[i] !== "]" || (array && s[i + 1] !== "]")) fail(i, "a table header is not closed");
      i += array ? 2 : 1;
      lineEnd();
      if (!array) {
        if (tables.has(id(parts))) fail(lineStart, `table [${parts.join(".")}] is defined twice`);
        tables.add(id(parts));
      }
      table = parts;
      keys = new Set();
      statements.push({ kind: array ? "array" : "table", path: parts, start: lineStart, end: i });
    } else {
      const parts = key();
      if (s[i] !== "=") fail(i, "expected =");
      i++;
      spaces();
      const valueStart = i;
      value();
      const raw = s.slice(valueStart, i);
      lineEnd();
      const full = [...table, ...parts];
      if (keys.has(id(full))) fail(lineStart, `key ${parts.join(".")} is defined twice`);
      keys.add(id(full));
      statements.push({ kind: "kv", path: full, start: lineStart, end: i, value: raw });
    }
  }
  return statements;
}

/** A TOML basic or literal string's value, or undefined. */
export function tomlString(raw: string): string | undefined {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'") && !raw.startsWith("'''")) return raw.slice(1, -1);
  if (!(raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) || raw.startsWith('"""')) return undefined;
  let out = "";
  for (let i = 1; i < raw.length - 1; i++) {
    const c = raw[i]!;
    if (c !== "\\") {
      out += c;
      continue;
    }
    const e = raw[++i];
    const simple: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };
    if (e !== undefined && e in simple) out += simple[e];
    else if (e === "u" || e === "U") {
      const hex = raw.slice(i + 1, i + 1 + (e === "u" ? 4 : 8));
      if (!/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== (e === "u" ? 4 : 8)) return undefined;
      const code = parseInt(hex, 16);
      if (code > 0x10ffff) return undefined;
      out += String.fromCodePoint(code);
      i += hex.length;
    } else return undefined;
  }
  return out;
}

/** A TOML array of strings (one line), or undefined. */
function tomlStringArray(raw: string): string[] | undefined {
  const body = raw.trim();
  if (!body.startsWith("[") || !body.endsWith("]")) return undefined;
  const out: string[] = [];
  const re = /\s*("(?:[^"\\\n]|\\.)*"|'[^'\n]*')\s*(,|$)/y;
  const inner = body.slice(1, -1).trim();
  if (inner === "") return out;
  re.lastIndex = 0;
  while (re.lastIndex < inner.length) {
    const match = re.exec(inner);
    if (!match) return undefined;
    const value = tomlString(match[1]!);
    if (value === undefined) return undefined;
    out.push(value);
    if (match[2] === "") break;
  }
  return out;
}

/** A TOML basic string: JSON's escaping is TOML's (`\\`, `\"`, `\n`, `\uXXXX`). */
export function tomlQuote(value: string): string {
  return JSON.stringify(value);
}

const isOurs = (p: string[], name: string) => p.length >= 2 && p[0] === "mcp_servers" && p[1] === name;

interface TomlBlock {
  start: number;
  end: number;
  statements: TomlStatement[];
}
function tomlBlock(text: string, name: string): { statements: TomlStatement[]; block: TomlBlock | null } {
  const statements = scanToml(text);
  const header = statements.findIndex((st) => st.kind === "table" && st.path.length === 2 && isOurs(st.path, name));
  let block: TomlBlock | null = null;
  if (header !== -1) {
    let last = header;
    for (let j = header + 1; j < statements.length; j++) {
      const st = statements[j]!;
      if (st.kind !== "kv" && !isOurs(st.path, name)) break;
      last = j;
    }
    block = { start: statements[header]!.start, end: statements[last]!.end, statements: statements.slice(header, last + 1) };
  }
  // The entry in a form a table splice cannot handle: dotted keys or an inline table, or an
  // array of tables.
  for (const st of statements) {
    if (block?.statements.includes(st)) continue;
    const inline = st.kind === "kv" && (isOurs(st.path, name) || (st.path.length === 1 && st.path[0] === "mcp_servers"));
    const arrays = st.kind === "array" && st.path[0] === "mcp_servers";
    if (inline || arrays || (st.kind !== "kv" && isOurs(st.path, name))) {
      throw new ConfigError(`mcp_servers is written in a form this does not edit (line ${text.slice(0, st.start).split("\n").length}): add or remove the [mcp_servers.${name}] entry by hand.`);
    }
  }
  return { statements, block };
}

function tomlTable(entry: StdioEntry, name: string, nl: string): string {
  return [`[mcp_servers.${name}]`, `command = ${tomlQuote(entry.command)}`, `args = [${entry.args.map(tomlQuote).join(", ")}]`, ""].join(nl);
}

function checkToml(oldText: string, newText: string, name: string, wanted: StdioEntry | null): void {
  const outside = (text: string) =>
    scanToml(text)
      .filter((st) => !isOurs(st.path, name))
      .map((st) => `${st.kind} ${JSON.stringify(st.path)} ${text.slice(st.start, st.end).trimEnd()}`);
  const before = outside(oldText);
  const after = outside(newText);
  const { block } = tomlBlock(newText, name);
  const ok = wanted ? block !== null && sameTomlEntry(block, wanted) : block === null;
  if (!ok || before.length !== after.length || before.some((line, i) => line !== after[i])) {
    throw new Error("internal check failed: the edited file would differ in more than the vibe-atlas entry. Nothing was written.");
  }
}

function sameTomlEntry(block: TomlBlock, entry: StdioEntry): boolean {
  const kvs = block.statements.filter((st) => st.kind === "kv");
  if (block.statements.length !== kvs.length + 1 || kvs.length !== 2) return false;
  const get = (k: string) => kvs.find((st) => st.path.length === 3 && st.path[2] === k)?.value;
  const command = get("command");
  const args = get("args");
  if (command === undefined || args === undefined) return false;
  const parsedArgs = tomlStringArray(args);
  return tomlString(command.trim()) === entry.command && parsedArgs !== undefined && parsedArgs.length === entry.args.length && parsedArgs.every((a, i) => a === entry.args[i]);
}

/** Adds or replaces the `[mcp_servers.<name>]` table, changing nothing else. */
export function planToml(text: string | null, entry: StdioEntry, name = SERVER_NAME): Edit {
  const old = text ?? "";
  const nl = newline(old);
  const { block } = tomlBlock(old, name);
  const table = tomlTable(entry, name, nl);
  let next: string;
  let status: EditStatus;
  if (block) {
    if (sameTomlEntry(block, entry)) return { status: "same", text: old };
    next = old.slice(0, block.start) + table + old.slice(block.end);
    status = "update";
  } else {
    let base = old;
    if (base.trim() !== "") {
      if (!base.endsWith("\n")) base += nl;
      if (!base.endsWith(nl + nl)) base += nl;
    } else base = "";
    next = base + table;
    status = "add";
  }
  checkToml(old, next, name, entry);
  return { status, text: next };
}

/** Takes the `[mcp_servers.<name>]` table out (with its subtables), changing nothing else. */
export function removeToml(text: string | null, name = SERVER_NAME): Edit {
  if (text === null) return { status: "absent", text: "" };
  const nl = newline(text);
  const { block } = tomlBlock(text, name);
  if (!block) return { status: "absent", text };
  let before = text.slice(0, block.start);
  let after = text.slice(block.end);
  // One blank line between what was around the table, as Codex leaves it.
  if ((before === "" || before.endsWith(nl + nl)) && after.startsWith(nl)) after = after.slice(nl.length);
  if (after.trim() === "" && before.endsWith(nl + nl)) before = before.replace(/(\r?\n)+$/, nl);
  const next = before + after;
  checkToml(text, next, name, null);
  return { status: "remove", text: next };
}

// ---------------------------------------------------------------------------------------------
// Mistral Vibe's TOML: `[[mcp_servers]]` is an array of tables, one block per server. The block named
// `vibe-atlas` gets its `command` and `args` values replaced (or is appended), and is cut on remove;
// comments and every other key stay.

interface VibeBlock {
  start: number;
  end: number;
  statements: TomlStatement[];
}
const vibeKv = (block: VibeBlock, key: string) => block.statements.find((st) => st.kind === "kv" && st.path.length === 2 && st.path[1] === key);
const vibeBlockName = (block: VibeBlock): string | undefined => {
  const st = vibeKv(block, "name");
  return st?.value === undefined ? undefined : tomlString(st.value.trim());
};

function vibeBlocks(text: string, statements: TomlStatement[]): VibeBlock[] {
  const blocks: VibeBlock[] = [];
  let current: VibeBlock | null = null;
  for (const st of statements) {
    const line = text.slice(0, st.start).split("\n").length;
    const ours = st.path[0] === "mcp_servers";
    if (st.kind === "array" && st.path.length === 1 && ours) {
      current = { start: st.start, end: st.end, statements: [st] };
      blocks.push(current);
      continue;
    }
    if (!ours) {
      current = null;
      continue;
    }
    if (st.kind === "kv" && st.path.length >= 2) {
      if (!current) throw new ConfigError(`mcp_servers is written in a form this does not edit (line ${line}): add or remove the [[mcp_servers]] vibe-atlas entry by hand.`);
      current.statements.push(st);
      current.end = st.end;
      continue;
    }
    // `[mcp_servers.env]` and other subtables of the [[mcp_servers]] entry above it belong to that entry.
    if (st.kind === "table" && st.path.length > 1) {
      if (!current) throw new ConfigError(`mcp_servers is written as [${st.path.join(".")}] (line ${line}), which Vibe refuses; use [[mcp_servers]] instead. Nothing was written.`);
      current.statements.push(st);
      current.end = st.end;
      continue;
    }
    throw new ConfigError(`mcp_servers is written as [${st.path.join(".")}] (line ${line}), which Vibe refuses; use [[mcp_servers]] instead. Nothing was written.`);
  }
  return blocks;
}

function vibeTable(entry: StdioEntry, name: string, nl: string): string {
  return [`[[mcp_servers]]`, `name = ${tomlQuote(name)}`, `transport = "stdio"`, `command = ${tomlQuote(entry.command)}`, `args = [${entry.args.map(tomlQuote).join(", ")}]`, ""].join(nl);
}

/** The `[[mcp_servers]]` block for `name` holds this server (other keys of the user's aside). */
function sameVibeEntry(block: VibeBlock, entry: StdioEntry, name: string): boolean {
  const get = (key: string) => vibeKv(block, key)?.value;
  const raw = (key: string) => {
    const st = vibeKv(block, key);
    return st ? tomlString(st.value!.trim()) : undefined;
  };
  if (get("name") === undefined || raw("name") !== name) return false;
  if (raw("transport") !== "stdio") return false;
  if (raw("command") !== entry.command) return false;
  const parsedArgs = tomlStringArray(get("args") ?? "");
  return parsedArgs !== undefined && parsedArgs.length === entry.args.length && parsedArgs.every((a, i) => a === entry.args[i]);
}

const vibeStatementRaw = (text: string, st: TomlStatement) => text.slice(st.start, st.end);
function vibeOutside(text: string, name: string): string[] {
  const statements = scanToml(text);
  const inside = new Set<TomlStatement>();
  for (const block of vibeBlocks(text, statements)) if (vibeBlockName(block) === name) for (const st of block.statements) inside.add(st);
  return statements.filter((st) => !inside.has(st)).map((st) => `${st.kind} ${JSON.stringify(st.path)} ${vibeStatementRaw(text, st).trimEnd()}`);
}

function checkVibeToml(oldText: string, newText: string, name: string, entry: StdioEntry | null): void {
  const before = vibeOutside(oldText, name);
  const after = vibeOutside(newText, name);
  const blocks = vibeBlocks(newText, scanToml(newText)).filter((b) => vibeBlockName(b) === name);
  const ok = entry ? blocks.length === 1 && sameVibeEntry(blocks[0]!, entry, name) : blocks.length === 0;
  if (!ok || before.length !== after.length || before.some((line, i) => line !== after[i])) {
    throw new Error("internal check failed: the edited file would differ in more than the vibe-atlas entry. Nothing was written.");
  }
}

/** The span of a key/value statement's raw value in the file. */
function vibeValueSpan(text: string, st: TomlStatement): { start: number; end: number } {
  const eq = text.indexOf("=", st.start);
  let i = eq + 1;
  while (text[i] === " " || text[i] === "\t") i++;
  return { start: i, end: i + (st.value?.length ?? 0) };
}

/** Adds or updates the `[[mcp_servers]]` block named `name`, changing nothing else. */
export function planVibeToml(text: string | null, entry: StdioEntry, name = SERVER_NAME): Edit {
  const old = text ?? "";
  const nl = newline(old);
  const statements = scanToml(old);
  const blocks = vibeBlocks(old, statements).filter((b) => vibeBlockName(b) === name);
  if (blocks.length > 1) throw new ConfigError(`mcp_servers has ${blocks.length} entries named ${name}: remove the extra ones by hand. Nothing was written.`);
  const block = blocks[0];
  const table = vibeTable(entry, name, nl);
  if (!block) {
    let base = old;
    if (base.trim() !== "") {
      if (!base.endsWith("\n")) base += nl;
      if (!base.endsWith(nl + nl)) base += nl;
    } else base = "";
    const next = base + table;
    checkVibeToml(old, next, name, entry);
    return { status: "add", text: next };
  }
  const cmd = vibeKv(block, "command");
  const args = vibeKv(block, "args");
  const named = vibeKv(block, "name");
  const transport = vibeKv(block, "transport");
  if (named && transport && cmd && args && sameVibeEntry(block, entry, name)) return { status: "same", text: old };
  if (named && transport && cmd && args && tomlString(named.value!.trim()) === name && tomlString(transport.value!.trim()) === "stdio") {
    // Replace only the command and args values: comments and the user's own keys stay as they were.
    const edits = [
      { st: cmd, value: tomlQuote(entry.command) },
      { st: args, value: `[${entry.args.map(tomlQuote).join(", ")}]` },
    ]
      .map((e) => ({ ...vibeValueSpan(old, e.st), value: e.value }))
      .sort((a, b) => b.start - a.start);
    let next = old;
    for (const e of edits) next = next.slice(0, e.start) + e.value + next.slice(e.end);
    checkVibeToml(old, next, name, entry);
    const afterBlock = vibeBlocks(next, scanToml(next)).find((b) => vibeBlockName(b) === name)!;
    const beforeBlock = block;
    if (afterBlock.statements.length !== beforeBlock.statements.length) throw new Error("internal check failed: the edited file would differ in more than the vibe-atlas entry. Nothing was written.");
    const ignored = new Set(["command", "args"]);
    for (let i = 0; i < beforeBlock.statements.length; i++) {
      const a = beforeBlock.statements[i]!;
      const b = afterBlock.statements[i]!;
      if (a.kind === "kv" && a.path.length === 2 && ignored.has(a.path[1]!)) continue;
      if (vibeStatementRaw(old, a) !== vibeStatementRaw(next, b)) throw new Error("internal check failed: the edited file would differ in more than the vibe-atlas entry. Nothing was written.");
    }
    return { status: "update", text: next };
  }
  const next = old.slice(0, block.start) + table + old.slice(block.end);
  checkVibeToml(old, next, name, entry);
  return { status: "update", text: next };
}

/** Takes the `[[mcp_servers]]` block named `name` out, changing nothing else. */
export function removeVibeToml(text: string | null, name = SERVER_NAME): Edit {
  if (text === null) return { status: "absent", text: "" };
  const nl = newline(text);
  const statements = scanToml(text);
  const blocks = vibeBlocks(text, statements).filter((b) => vibeBlockName(b) === name);
  if (blocks.length === 0) return { status: "absent", text };
  let next = text;
  for (const block of [...blocks].sort((a, b) => b.start - a.start)) {
    let before = next.slice(0, block.start);
    let after = next.slice(block.end);
    if ((before === "" || before.endsWith(nl + nl)) && after.startsWith(nl)) after = after.slice(nl.length);
    if (after.trim() === "" && before.endsWith(nl + nl)) before = before.replace(/(\r?\n)+$/, nl);
    next = before + after;
  }
  checkVibeToml(text, next, name, null);
  return { status: "remove", text: next };
}

// ---------------------------------------------------------------------------------------------
// DeepSeek Reasonix's TOML: `[[plugins]]` is an array of tables, one block per MCP server (config.toml). The block
// named `vibe-atlas` gets its `command` and `args` values replaced (or is appended), and is cut on remove; comments
// and every other key stay. `type` defaults to stdio, so it is not written (reasonix mcp add writes the same keys).

interface ReasonixBlock {
  start: number;
  end: number;
  statements: TomlStatement[];
}
const reasonixKv = (block: ReasonixBlock, key: string) => block.statements.find((st) => st.kind === "kv" && st.path.length === 2 && st.path[1] === key);
const reasonixBlockName = (block: ReasonixBlock): string | undefined => {
  const st = reasonixKv(block, "name");
  return st?.value === undefined ? undefined : tomlString(st.value.trim());
};

function reasonixBlocks(text: string, statements: TomlStatement[]): ReasonixBlock[] {
  const blocks: ReasonixBlock[] = [];
  let current: ReasonixBlock | null = null;
  for (const st of statements) {
    const line = text.slice(0, st.start).split("\n").length;
    const ours = st.path[0] === "plugins";
    if (st.kind === "array" && st.path.length === 1 && ours) {
      current = { start: st.start, end: st.end, statements: [st] };
      blocks.push(current);
      continue;
    }
    if (!ours) {
      current = null;
      continue;
    }
    if (st.kind === "kv" && st.path.length >= 2) {
      if (!current) throw new ConfigError(`plugins is written in a form this does not edit (line ${line}): add or remove the [[plugins]] vibe-atlas entry by hand.`);
      current.statements.push(st);
      current.end = st.end;
      continue;
    }
    // `[plugins.env]` and other subtables of the [[plugins]] entry above it belong to that entry.
    if (st.kind === "table" && st.path.length > 1) {
      if (!current) throw new ConfigError(`plugins is written as [${st.path.join(".")}] (line ${line}), which Reasonix does not read; use [[plugins]] instead. Nothing was written.`);
      current.statements.push(st);
      current.end = st.end;
      continue;
    }
    throw new ConfigError(`plugins is written as [${st.path.join(".")}] (line ${line}), which Reasonix does not read; use [[plugins]] instead. Nothing was written.`);
  }
  return blocks;
}

function reasonixTable(entry: StdioEntry, name: string, nl: string): string {
  return [`[[plugins]]`, `name = ${tomlQuote(name)}`, `command = ${tomlQuote(entry.command)}`, `args = [${entry.args.map(tomlQuote).join(", ")}]`, ""].join(nl);
}

/** The `[[plugins]]` block for `name` holds this stdio server (other keys of the user's aside). */
function sameReasonixEntry(block: ReasonixBlock, entry: StdioEntry, name: string): boolean {
  const get = (key: string) => reasonixKv(block, key)?.value;
  const raw = (key: string) => {
    const st = reasonixKv(block, key);
    return st ? tomlString(st.value!.trim()) : undefined;
  };
  if (get("name") === undefined || raw("name") !== name) return false;
  const type = raw("type");
  if (type !== undefined && type !== "stdio") return false;
  if (raw("command") !== entry.command) return false;
  const parsedArgs = tomlStringArray(get("args") ?? "");
  return parsedArgs !== undefined && parsedArgs.length === entry.args.length && parsedArgs.every((a, i) => a === entry.args[i]);
}

const reasonixStatementRaw = (text: string, st: TomlStatement) => text.slice(st.start, st.end);
function reasonixOutside(text: string, name: string): string[] {
  const statements = scanToml(text);
  const inside = new Set<TomlStatement>();
  for (const block of reasonixBlocks(text, statements)) if (reasonixBlockName(block) === name) for (const st of block.statements) inside.add(st);
  return statements.filter((st) => !inside.has(st)).map((st) => `${st.kind} ${JSON.stringify(st.path)} ${reasonixStatementRaw(text, st).trimEnd()}`);
}

function checkReasonixToml(oldText: string, newText: string, name: string, entry: StdioEntry | null): void {
  const before = reasonixOutside(oldText, name);
  const after = reasonixOutside(newText, name);
  const blocks = reasonixBlocks(newText, scanToml(newText)).filter((b) => reasonixBlockName(b) === name);
  const ok = entry ? blocks.length === 1 && sameReasonixEntry(blocks[0]!, entry, name) : blocks.length === 0;
  if (!ok || before.length !== after.length || before.some((line, i) => line !== after[i])) {
    throw new Error("internal check failed: the edited file would differ in more than the vibe-atlas entry. Nothing was written.");
  }
}

function reasonixValueSpan(text: string, st: TomlStatement): { start: number; end: number } {
  const eq = text.indexOf("=", st.start);
  let i = eq + 1;
  while (text[i] === " " || text[i] === "\t") i++;
  return { start: i, end: i + (st.value?.length ?? 0) };
}

/** Adds or updates the `[[plugins]]` block named `name`, changing nothing else. */
export function planReasonixToml(text: string | null, entry: StdioEntry, name = SERVER_NAME): Edit {
  const old = text ?? "";
  const nl = newline(old);
  const statements = scanToml(old);
  const blocks = reasonixBlocks(old, statements).filter((b) => reasonixBlockName(b) === name);
  if (blocks.length > 1) throw new ConfigError(`plugins has ${blocks.length} entries named ${name}: remove the extra ones by hand. Nothing was written.`);
  const block = blocks[0];
  const table = reasonixTable(entry, name, nl);
  if (!block) {
    let base = old;
    if (base.trim() !== "") {
      if (!base.endsWith("\n")) base += nl;
      if (!base.endsWith(nl + nl)) base += nl;
    } else base = "";
    const next = base + table;
    checkReasonixToml(old, next, name, entry);
    return { status: "add", text: next };
  }
  const cmd = reasonixKv(block, "command");
  const args = reasonixKv(block, "args");
  const named = reasonixKv(block, "name");
  const type = reasonixKv(block, "type");
  if (named && cmd && args && sameReasonixEntry(block, entry, name)) return { status: "same", text: old };
  if (named && cmd && args && tomlString(named.value!.trim()) === name && (type === undefined || tomlString(type.value!.trim()) === "stdio")) {
    // Replace only the command and args values: comments and the user's own keys stay as they were.
    const edits = [
      { st: cmd, value: tomlQuote(entry.command) },
      { st: args, value: `[${entry.args.map(tomlQuote).join(", ")}]` },
    ]
      .map((e) => ({ ...reasonixValueSpan(old, e.st), value: e.value }))
      .sort((a, b) => b.start - a.start);
    let next = old;
    for (const e of edits) next = next.slice(0, e.start) + e.value + next.slice(e.end);
    checkReasonixToml(old, next, name, entry);
    const afterBlock = reasonixBlocks(next, scanToml(next)).find((b) => reasonixBlockName(b) === name)!;
    const beforeBlock = block;
    if (afterBlock.statements.length !== beforeBlock.statements.length) throw new Error("internal check failed: the edited file would differ in more than the vibe-atlas entry. Nothing was written.");
    const ignored = new Set(["command", "args"]);
    for (let i = 0; i < beforeBlock.statements.length; i++) {
      const a = beforeBlock.statements[i]!;
      const b = afterBlock.statements[i]!;
      if (a.kind === "kv" && a.path.length === 2 && ignored.has(a.path[1]!)) continue;
      if (reasonixStatementRaw(old, a) !== reasonixStatementRaw(next, b)) throw new Error("internal check failed: the edited file would differ in more than the vibe-atlas entry. Nothing was written.");
    }
    return { status: "update", text: next };
  }
  const next = old.slice(0, block.start) + table + old.slice(block.end);
  checkReasonixToml(old, next, name, entry);
  return { status: "update", text: next };
}

/** Takes the `[[plugins]]` block named `name` out, changing nothing else. */
export function removeReasonixToml(text: string | null, name = SERVER_NAME): Edit {
  if (text === null) return { status: "absent", text: "" };
  const nl = newline(text);
  const statements = scanToml(text);
  const blocks = reasonixBlocks(text, statements).filter((b) => reasonixBlockName(b) === name);
  if (blocks.length === 0) return { status: "absent", text };
  let next = text;
  for (const block of [...blocks].sort((a, b) => b.start - a.start)) {
    let before = next.slice(0, block.start);
    let after = next.slice(block.end);
    if ((before === "" || before.endsWith(nl + nl)) && after.startsWith(nl)) after = after.slice(nl.length);
    if (after.trim() === "" && before.endsWith(nl + nl)) before = before.replace(/(\r?\n)+$/, nl);
    next = before + after;
  }
  checkReasonixToml(text, next, name, null);
  return { status: "remove", text: next };
}

// ---------------------------------------------------------------------------------------------
// The diff shown before writing.

/**
 * A unified diff of one change. Every edit here is a single splice, so the changed lines are the
 * ones between the common first and last lines: no line matching needed, even for a large
 * `~/.claude.json`.
 */
// ---------------------------------------------------------------------------------------------
// Continue's block file (YAML): a file of Vibe Atlas's own, written whole; no other file is edited.

const CONTINUE_OURS = /^name:[ \t]*["']?Vibe Atlas["']?[ \t]*$/m;
const CONTINUE_SERVER = /^[ \t]*-[ \t]*name:[ \t]*["']?vibe-atlas["']?[ \t]*$/m;
const isContinueBlock = (text: string) => CONTINUE_OURS.test(text) && CONTINUE_SERVER.test(text);

/**
 * The block file `vibe-atlas.yaml` (see `continueYaml`). A missing or blank file is made; our own is rewritten when it differs
 * (the user's `connectionTimeout` stays; anything else added by hand is replaced, and the backup has it); a file of that name that is
 * not ours is refused, not overwritten.
 */
export function planYaml(text: string | null, entry: StdioEntry): Edit {
  if (text === null || text.trim() === "") return { status: "add", text: continueYaml(entry) };
  if (!isContinueBlock(text)) throw new ConfigError('it is not the file Vibe Atlas writes (no "name: Vibe Atlas" block with a vibe-atlas server).');
  const timeout = /^[ \t]+connectionTimeout:[ \t]*([0-9.]+)[ \t]*$/m.exec(text)?.[1];
  const next = continueYaml(entry, newline(text), timeout);
  return { status: next === text ? "same" : "update", text: next };
}

/** Removes the block file when it is ours: the new text is empty, and the file is deleted. */
export function removeYaml(text: string | null): Edit {
  if (text === null || !isContinueBlock(text)) return { status: "absent", text: text ?? "" };
  return { status: "remove", text: "" };
}

export function unifiedDiff(oldText: string | null, newText: string, file: string, context = 3): string {
  const split = (text: string) => (text === "" ? [] : text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n"));
  const a = split(oldText ?? "");
  const b = split(newText);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const from = Math.max(0, head - context);
  const aEnd = a.length - tail;
  const bEnd = b.length - tail;
  const aTo = Math.min(a.length, aEnd + context);
  const bTo = Math.min(b.length, bEnd + context);
  const range = (start: number, count: number) => `${count === 0 ? start : start + 1},${count}`;
  const lines = [
    `--- ${oldText === null ? "/dev/null" : file}`,
    `+++ ${file}`,
    `@@ -${range(from, aTo - from)} +${range(from, bTo - from)} @@`,
    ...a.slice(from, head).map((l) => ` ${l}`),
    ...a.slice(head, aEnd).map((l) => `-${l}`),
    ...b.slice(head, bEnd).map((l) => `+${l}`),
    ...a.slice(aEnd, aTo).map((l) => ` ${l}`),
  ];
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------
// Running it.

export interface ClaudeCli {
  /** The `claude` executable on PATH that can be started without a shell, or null. */
  find(env: Record<string, string | undefined>, platform: NodeJS.Platform): string | null;
  run(exe: string, args: string[], env: Record<string, string | undefined>): { status: number | null; stdout: string; stderr: string };
}

export interface SetupWriteRun {
  action: "write" | "remove";
  agent: SetupAgent;
  /** Write without asking. */
  yes: boolean;
  /** Cursor, OpenCode, Roo Code, Kilo Code and Zed: the user's file instead of the project's. VS Code: print `code --add-mcp` and write nothing. */
  global: boolean;
  /** VS Code: `root` writes the project's `.mcp.json` instead of `.vscode/mcp.json` (default `vscode`). */
  vscodeFile?: VscodeFile;
  /** Cline: which settings file (`setup --write cline --editor code`); default: found by looking. Roo Code with --global: which editor's storage (`shared` is refused). */
  editor?: ClineEditor;
  input: SetupInput;
  home: string;
  env: Record<string, string | undefined>;
  /** Asks a yes/no question in the terminal; null when there is no terminal to ask in. */
  confirm: ((question: string) => Promise<boolean>) | null;
  out: (text: string) => void;
  claude: ClaudeCli;
  now?: () => Date;
}

/** Finds `claude` on PATH. On Windows only `claude.exe`: a `.cmd` shim needs cmd.exe, which mangles a JSON argument. */
export function findOnPath(name: string, env: Record<string, string | undefined>, platform: NodeJS.Platform): string | null {
  const p = platform === "win32" ? path.win32 : path.posix;
  const names = platform === "win32" ? [`${name}.exe`] : [name];
  for (const dir of (env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : ":")) {
    if (!dir) continue;
    for (const n of names) {
      const candidate = p.join(dir, n);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // not here
      }
    }
  }
  return null;
}

function readConfig(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new ConfigError(`cannot read it (${(error as Error).message}).`);
  }
}

function stamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

/** Copies the file beside itself, with the same permissions (`~/.claude.json` is private). */
export function backup(file: string, date: Date): string {
  let copy = `${file}.vibe-atlas-${stamp(date)}.bak`;
  for (let n = 2; fs.existsSync(copy); n++) copy = `${file}.vibe-atlas-${stamp(date)}-${n}.bak`;
  const mode = fs.statSync(file).mode & 0o777;
  fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(copy, mode);
  return copy;
}

/** Writes through a temporary file in the same folder and a rename, keeping the file's permissions. */
function writeAtomic(file: string, text: string, newMode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let mode: number | undefined;
  try {
    mode = fs.statSync(file).mode & 0o777;
  } catch {
    mode = newMode;
  }
  const temp = `${file}.vibe-atlas-${process.pid}.tmp`;
  fs.writeFileSync(temp, text, mode === undefined ? undefined : { mode });
  if (mode !== undefined) fs.chmodSync(temp, mode);
  fs.renameSync(temp, file);
}

/** Claude Code entries for one project (local scope), which win over the user entry there. */
function localClaudeEntries(text: string | null, name: string): string[] {
  if (!text) return [];
  try {
    const projects = (JSON.parse(text) as { projects?: Record<string, { mcpServers?: Record<string, unknown> }> }).projects ?? {};
    return Object.entries(projects)
      .filter(([, project]) => project?.mcpServers && Object.prototype.hasOwnProperty.call(project.mcpServers, name))
      .map(([folder]) => folder);
  } catch {
    return [];
  }
}

/** True when an OpenCode file (JSONC) has `mcp.servers.vibe-atlas`, OpenCode 2's own form. */
export function openCodeServersEntry(text: string, name = SERVER_NAME): boolean {
  try {
    const mcp = (parseJson(text, true, true).value as { mcp?: { servers?: unknown } }).mcp;
    const servers = mcp?.servers;
    return !!servers && typeof servers === "object" && !Array.isArray(servers) && Object.prototype.hasOwnProperty.call(servers, name);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Reading a config for `doctor`: validate the file and read the command its entry starts.

/** The command and arguments a config's `vibe-atlas` entry starts, read from the file as it is. */
export interface EntryLaunch {
  command: string;
  args: string[];
}

/**
 * Runs the planner `setup --write` uses for this file: throws ConfigError (or YamlError for Goose)
 * when the file cannot be read or edited; status "add" means the file has no `vibe-atlas` entry.
 */
export function planTargetEntry(t: Target, text: string): Edit {
  if (t.format === "toml") return planToml(text, t.entry as StdioEntry);
  if (t.format === "vibe-toml") return planVibeToml(text, t.entry as StdioEntry);
  if (t.format === "reasonix-toml") return planReasonixToml(text, t.entry as StdioEntry);
  if (t.format === "goose-yaml") return planGooseConfig(text, t.entry as StdioEntry);
  if (t.format === "yaml") return planYaml(text, t.entry as StdioEntry);
  return planJson(text, t.entry, { comments: t.comments, key: t.key, trailingCommas: t.trailingCommas, keep: t.keep });
}

function launchOf(value: unknown): EntryLaunch {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ConfigError("the vibe-atlas entry is not an object.");
  const record = value as Record<string, unknown>;
  let command: unknown = record.command;
  let args: unknown = record.args;
  if (Array.isArray(command)) {
    // OpenCode's own form: one array holding the command and its arguments.
    args = [...command.slice(1), ...(Array.isArray(args) ? args : [])];
    command = command[0];
  }
  if (typeof command !== "string" || command.trim() === "") throw new ConfigError("the vibe-atlas entry has no command (not a stdio server).");
  if (args === undefined) args = [];
  if (!Array.isArray(args) || !args.every((a): a is string => typeof a === "string")) throw new ConfigError("the vibe-atlas entry's args is not a list of strings.");
  return { command, args };
}

function readJsonLaunch(text: string, t: Target): EntryLaunch | null {
  const root = parseJson(text, t.comments, t.trailingCommas).value;
  if (!root || typeof root !== "object" || Array.isArray(root)) throw new ConfigError("the file is not a JSON object.");
  const obj = root as Record<string, unknown>;
  const container = obj[t.key];
  if (container !== undefined && (container === null || typeof container !== "object" || Array.isArray(container))) throw new ConfigError(`"${t.key}" is not an object.`);
  let entry = (container as Record<string, unknown> | undefined)?.[SERVER_NAME];
  if (entry === undefined && t.agent === "opencode") {
    // OpenCode 2 keeps its own form, mcp.servers.vibe-atlas.
    const servers = (obj.mcp as { servers?: unknown } | undefined)?.servers;
    if (servers && typeof servers === "object" && !Array.isArray(servers)) entry = (servers as Record<string, unknown>)[SERVER_NAME];
  }
  if (entry === undefined) return null;
  return launchOf(entry);
}

function readTomlLaunch(text: string, format: "toml" | "vibe-toml" | "reasonix-toml"): EntryLaunch | null {
  const statements = scanToml(text);
  if (format === "toml") {
    const header = statements.find((st) => st.kind === "table" && st.path.length === 2 && st.path[0] === "mcp_servers" && st.path[1] === SERVER_NAME);
    if (!header) return null;
    const kv = (key: string) => statements.find((st) => st.kind === "kv" && st.path.length === 3 && st.path[0] === "mcp_servers" && st.path[1] === SERVER_NAME && st.path[2] === key);
    const command = tomlString((kv("command")?.value ?? "").trim());
    if (command === undefined || command === "") throw new ConfigError("the vibe-atlas entry has no command.");
    const argsRaw = kv("args")?.value;
    const args = argsRaw === undefined ? [] : tomlStringArray(argsRaw);
    if (args === undefined) throw new ConfigError("the vibe-atlas entry's args is not a list of strings.");
    return { command, args };
  }
  const blocks = format === "vibe-toml" ? vibeBlocks(text, statements) : reasonixBlocks(text, statements);
  const nameOf = format === "vibe-toml" ? vibeBlockName : reasonixBlockName;
  const kvOf = format === "vibe-toml" ? vibeKv : reasonixKv;
  const block = blocks.find((b) => nameOf(b) === SERVER_NAME);
  if (!block) return null;
  const raw = (key: string) => {
    const st = kvOf(block, key);
    return st?.value === undefined ? undefined : tomlString(st.value.trim());
  };
  const command = raw("command");
  if (command === undefined || command === "") throw new ConfigError("the vibe-atlas entry has no command.");
  const argsRaw = kvOf(block, "args")?.value;
  const args = argsRaw === undefined ? [] : tomlStringArray(argsRaw);
  if (args === undefined) throw new ConfigError("the vibe-atlas entry's args is not a list of strings.");
  return { command, args };
}

function yamlScalar(raw: string): string | undefined {
  const value = raw.trim();
  if (value === "") return undefined;
  if (value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value) as unknown;
      return typeof parsed === "string" ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

function readContinueLaunch(text: string): EntryLaunch | null {
  if (!isContinueBlock(text)) throw new ConfigError('it is not the file Vibe Atlas writes (no "name: Vibe Atlas" block with a vibe-atlas server).');
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const at = lines.findIndex((l) => /^[ \t]*-[ \t]*name:[ \t]*["']?vibe-atlas["']?[ \t]*$/.test(l));
  let command: string | undefined;
  const args: string[] = [];
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^[ \t]*-[ \t]*name:/.test(line)) break;
    const cm = /^[ \t]+command:[ \t]*(.+?)[ \t]*$/.exec(line);
    if (cm) {
      command = yamlScalar(cm[1]!);
      continue;
    }
    const inline = /^[ \t]+args:[ \t]*(\[.*\])[ \t]*$/.exec(line);
    if (inline) {
      try {
        const parsed = JSON.parse(inline[1]!) as unknown;
        if (!Array.isArray(parsed) || !parsed.every((x): x is string => typeof x === "string")) throw new Error("bad");
        args.push(...parsed);
      } catch {
        throw new ConfigError("the vibe-atlas entry's args is not a list of strings.");
      }
      continue;
    }
    if (/^[ \t]+args:[ \t]*$/.test(line)) {
      const indent = /^[ \t]*/.exec(line)![0].length;
      for (let j = i + 1; j < lines.length; j++) {
        const item = lines[j]!;
        if (item.trim() === "" || item.trim().startsWith("#")) continue;
        const im = /^([ \t]*)-[ \t]*(.+?)[ \t]*$/.exec(item);
        if (!im || im[1]!.length < indent) break;
        const value = yamlScalar(im[2]!);
        if (value === undefined) throw new ConfigError("the vibe-atlas entry's args is not a list of strings.");
        args.push(value);
        i = j;
      }
    }
  }
  if (command === undefined || command === "") throw new ConfigError("the vibe-atlas entry has no command.");
  return { command, args };
}

/** Reads the command a config's `vibe-atlas` entry starts (null when absent); throws on a malformed file or entry. */
export function readTargetEntry(t: Target, text: string): EntryLaunch | null {
  if (t.format === "toml" || t.format === "vibe-toml" || t.format === "reasonix-toml") return readTomlLaunch(text, t.format);
  if (t.format === "goose-yaml") return readGooseEntry(text, SERVER_NAME);
  if (t.format === "yaml") return readContinueLaunch(text);
  return readJsonLaunch(text, t);
}

const AGENT_EDITOR_NAME = (editor: ClineEditor): string => (editor === "shared" ? "Cline's shared folder" : { code: "VS Code", insiders: "VS Code Insiders", vscodium: "VSCodium", cursor: "Cursor", windsurf: "Windsurf" }[editor]);

/** `setup --write` / `--remove`. Returns the exit code. */
export async function runSetupWrite(run: SetupWriteRun): Promise<number> {
  const { agent, action, out } = run;
  const say = (line = "") => out(`${line}\n`);

  if (agent === "aider") {
    // Aider has no MCP client (github.com/Aider-AI/aider v0.86.2: no MCP code, option or config file;
    // issue #3314 open, PR #5539 open and unmerged), so there is no file to edit: say so, do not guess one.
    say(`Aider has no MCP client, so there is no MCP config file to ${action === "write" ? "add Vibe Atlas to" : "take Vibe Atlas out of"}. Nothing changed.`);
    say("Checked in Aider's own source, github.com/Aider-AI/aider at v0.86.2 (the newest release): no MCP option, module or dependency, and no MCP setting in its config docs (open request: issue #3314; PR #5539 is open, not merged).");
    say("Read what an Aider session did afterwards: vibe-atlas recap --agent aider <dir> (it reads the repository's .aider.chat.history.md).");
    return 0;
  }
  const label = AGENT_NAMES[agent];

  if (agent === "vscode" && run.global) {
    // VS Code documents no file path for the user-profile mcp.json: its own command adds the entry.
    say("VS Code's docs give no file path for the user-level mcp.json (it lives in your VS Code profile),");
    say("so Vibe Atlas does not edit it. Nothing changed.");
    if (action === "write") {
      say("Add Vibe Atlas for every workspace with VS Code's own command:");
      say(`  code --add-mcp ${shellQuote(vscodeAddMcp(run.input), run.input.platform)}`);
      say("Or, for this project only: vibe-atlas setup --write vscode (writes .vscode/mcp.json).");
    } else {
      say(`To take it out, run "MCP: Open User Configuration" in VS Code and delete the "vibe-atlas" entry.`);
    }
    return 0;
  }
  if (agent === "claude-desktop" && !CLAUDE_DESKTOP_PLATFORMS.includes(run.input.platform)) {
    say(`Claude Desktop runs on macOS, Windows and Linux (beta), not on ${run.input.platform}. Nothing changed.`);
    return 1;
  }
  const platformPath = run.input.platform === "win32" ? path.win32 : path.posix;
  if (agent === "cline") {
    const problem = clineEnvProblem(platformPath, run.env);
    if (problem) {
      say(`${problem} Nothing changed.`);
      return 1;
    }
  }
  if (agent === "continue" && run.global) {
    const problem = continueEnvProblem(platformPath, run.env);
    if (problem) {
      say(`${problem} Nothing changed.`);
      return 1;
    }
  }
  if (agent === "codewhale") {
    const problem = codewhaleEnvProblem(platformPath, run.home, run.env);
    if (problem) {
      say(`${problem} Nothing changed.`);
      return 1;
    }
  }
  if (agent === "roo" && run.editor === "shared") {
    say("--editor shared is Cline's own file. Roo Code keeps its settings in the editor's storage: use --editor code, insiders, vscodium, cursor or windsurf. Nothing changed.");
    return 1;
  }
  // --remove looks for the file that has the entry; --write for the one Cline (or Roo Code's user file, or Kilo's project or user file) is read from.
  const hasEntry = (file: string) => {
    try {
      return fs.statSync(file).isFile() && fs.readFileSync(file, "utf8").includes(`"${SERVER_NAME}"`);
    } catch {
      return false;
    }
  };
  const t = target(agent, run.input, { home: run.home, env: run.env, global: run.global, vscodeFile: run.vscodeFile, editor: run.editor, ...((agent === "cline" || agent === "roo" || agent === "kilo" || agent === "mimocode") && action === "remove" ? { exists: hasEntry } : {}) });
  const rootFile = agent === "vscode" && run.vscodeFile === "root";
  // Copilot CLI and the root .mcp.json expand ${NAME} (and Copilot a bare $NAME) in the command and args.
  if (action === "write" && agent === "cline" && [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args].some((word) => word.includes("${env:"))) {
    say("Cline reads ${env:NAME} in a server's command and arguments as an environment variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.");
    say("Move or copy Vibe Atlas to a folder without that in its path, or add the entry by hand (vibe-atlas setup prints it).");
    return 1;
  }
  // Roo Code expands ${env:NAME} and ${workspaceFolder} over the whole entry; Kilo Code and MiMo Code substitute {env:NAME} and {file:path} in the config text.
  const expands = agent === "roo" ? ["${env:", "${workspaceFolder}"] : agent === "kilo" || agent === "mimocode" ? ["{env:", "{file:"] : agent === "continue" ? ["${{"] : [];
  if (action === "write" && expands.some((pattern) => JSON.stringify(t.entry).includes(pattern))) {
    say(`${agent === "roo" ? "Roo Code reads ${env:NAME} and ${workspaceFolder} in a server's entry" : agent === "continue" ? "Continue reads ${{ ... }} in a block file as a template (a secret or an input)" : agent === "mimocode" ? "MiMo Code reads {env:NAME} and {file:path} in its config" : "Kilo Code reads {env:NAME} and {file:path} in its config"} as a variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.`);
    say("Move or copy Vibe Atlas to a folder without that in its path, or add the entry by hand (vibe-atlas setup prints it).");
    return 1;
  }
  // oh-my-pi expands ${VAR} / ${VAR:-default} in a server's command and args (docs/mcp-config.md).
  if (action === "write" && agent === "omp" && [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args].some((word) => word.includes("${"))) {
    say("oh-my-pi expands ${VAR} in a server's command and arguments as an environment variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.");
    say("Move or copy Vibe Atlas to a folder without ${ in its path, or add the entry by hand (vibe-atlas setup prints it).");
    return 1;
  }
  // Reasonix expands ${VAR} / ${VAR:-default} in a server's command, args, env, url and headers (docs/GUIDE.md, MCP).
  if (action === "write" && agent === "reasonix" && [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args].some((word) => word.includes("${"))) {
    say("Reasonix expands ${VAR} in a server's command and arguments as an environment variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.");
    say("Move or copy Vibe Atlas to a folder without ${ in its path, or add the entry by hand (vibe-atlas setup prints it).");
    return 1;
  }
  // jcode expands ${VAR} / ${VAR:-default} in a server's command, args, env, url and headers (mcp/protocol.rs).
  if (action === "write" && agent === "jcode" && [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args].some((word) => word.includes("${"))) {
    say("jcode expands ${VAR} in a server's command and arguments as an environment variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.");
    say("Move or copy Vibe Atlas to a folder without ${ in its path, or add the entry by hand (vibe-atlas setup prints it).");
    return 1;
  }
  // Qoder CLI expands ${VAR} / ${VAR:-default} in a server's command, env, url and headers (expandMcpEnvVars).
  if (action === "write" && agent === "qoder" && [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args].some((word) => word.includes("${"))) {
    say("Qoder CLI expands ${VAR} in a server's command as an environment variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.");
    say("Move or copy Vibe Atlas to a folder without ${ in its path, or add the entry by hand (vibe-atlas setup prints it).");
    return 1;
  }
  // Qoder CLI CN expands ${VAR} / ${VAR:-default} in a server's command, env, url and headers too (expandMcpEnvVars).
  if (action === "write" && agent === "qodercn" && [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args].some((word) => word.includes("${"))) {
    say("Qoder CLI CN expands ${VAR} in a server's command as an environment variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.");
    say("Move or copy Vibe Atlas to a folder without ${ in its path, or add the entry by hand (vibe-atlas setup prints it).");
    return 1;
  }
  // Devin CLI expands ${env:VAR}, ${file:path} and ${VAR} in its MCP config, command and arguments included.
  if (action === "write" && agent === "devin" && [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args].some((word) => word.includes("${"))) {
    say("Devin CLI expands ${...} in its MCP config as a variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.");
    say("Move or copy Vibe Atlas to a folder without ${ in its path, or add the entry by hand (vibe-atlas setup prints it).");
    return 1;
  }
  if (action === "write" && (agent === "copilot" || rootFile) && [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args].some((word) => word.includes("$"))) {
    say(`${label} reads $ in a server's command and arguments as an environment variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.`);
    say("Move or copy Vibe Atlas to a folder without a $ in its path, or add the entry by hand (vibe-atlas setup prints it).");
    return 1;
  }
  if (agent === "codex" && run.env.CODEX_HOME && !fs.existsSync(run.env.CODEX_HOME)) {
    say(`CODEX_HOME is ${run.env.CODEX_HOME}, which does not exist (Codex refuses it too). Nothing changed.`);
    return 1;
  }
  if (agent === "open-interpreter" && run.env.INTERPRETER_HOME && !fs.existsSync(run.env.INTERPRETER_HOME)) {
    say(`INTERPRETER_HOME is ${run.env.INTERPRETER_HOME}, which does not exist (Open Interpreter refuses it too). Nothing changed.`);
    return 1;
  }
  let edit: Edit;
  let original: string | null;
  try {
    if (fs.existsSync(t.file) && !fs.statSync(t.file).isFile()) throw new ConfigError("not a file.");
    original = readConfig(t.file);
    // Codewhale and jcode accept `mcpServers` as an alias of `servers` on read: a file using only that spelling is edited there.
    if ((agent === "codewhale" || agent === "jcode") && original !== null) {
      try {
        const parsed = JSON.parse(original);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && !Object.prototype.hasOwnProperty.call(parsed, "servers") && Object.prototype.hasOwnProperty.call(parsed, "mcpServers")) t.key = "mcpServers";
      } catch {
        // planJson reports malformed JSON.
      }
    }
    if (t.format === "toml") edit = action === "write" ? planToml(original, t.entry as StdioEntry) : removeToml(original);
    else if (t.format === "vibe-toml") edit = action === "write" ? planVibeToml(original, t.entry as StdioEntry) : removeVibeToml(original);
    else if (t.format === "reasonix-toml") edit = action === "write" ? planReasonixToml(original, t.entry as StdioEntry) : removeReasonixToml(original);
    else if (t.format === "goose-yaml") {
      // Goose's first run (provider, default extensions) looks for config.yaml: a file made here with only this entry could stand in for it.
      if (action === "write" && original === null) throw new ConfigError("does not exist. Goose has not been set up on this machine: run goose configure (or start Goose Desktop) once, then run this again. This does not create the file.");
      try {
        edit = action === "write" ? planGooseConfig(original, t.entry as StdioEntry) : removeGooseConfig(original);
      } catch (error) {
        if (error instanceof YamlError) throw new ConfigError(error.message);
        throw error;
      }
    } else if (t.format === "yaml") edit = action === "write" ? planYaml(original, t.entry as StdioEntry) : removeYaml(original);
    else {
      const json = { comments: t.comments, key: t.key, trailingCommas: t.trailingCommas, keep: t.keep };
      edit = action === "write" ? planJson(original, t.entry, json) : removeJson(original, json);
    }
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    say(`${label}'s config ${t.file}: ${error.message}`);
    say(`Nothing changed. Fix the file (or move it aside) and run this again, or add the entry by hand (vibe-atlas setup prints it).`);
    return 1;
  }

  // OpenCode 2 keeps its own form, mcp.servers.vibe-atlas, over this one: not ours to edit, but said.
  const shadow = agent === "opencode" && original !== null && openCodeServersEntry(original);
  const shadowNote = () => {
    if (shadow) say(`${t.file} also has "mcp" > "servers" > "vibe-atlas" (OpenCode 2's own form), which OpenCode 2 uses instead of this entry: delete that one by hand if it is old.`);
  };
  if (edit.status === "same") {
    say(`${label} already has this Vibe Atlas entry in ${t.file}: nothing to change.`);
    shadowNote();
    return 0;
  }
  if (edit.status === "absent") {
    say(`${label}'s config ${original === null ? `(${t.file}) does not exist` : `${t.file} has no vibe-atlas entry`}: nothing to remove.`);
    return 0;
  }

  const cli = agent === "claude-code" ? run.claude.find(run.env, run.input.platform) : null;
  const json = JSON.stringify(t.entry);
  const commands: string[][] = [];
  if (cli) {
    const exists = edit.status === "update" || edit.status === "remove";
    if (exists) commands.push(["mcp", "remove", "--scope", "user", SERVER_NAME]);
    if (action === "write") commands.push(["mcp", "add-json", "--scope", "user", SERVER_NAME, json]);
  }

  const verb = { add: "Add", update: "Update", remove: "Remove" }[edit.status as "add" | "update" | "remove"];
  const rooAuto = agent === "roo" && run.global && !run.editor ? rooSettings(platformPath, run.input.platform, run.home, run.env, undefined, isFile) : null;
  say(`${verb} the vibe-atlas entry ${action === "remove" ? "from" : "in"} ${label}'s config: ${t.file}`);
  if (action === "write" && rooAuto && original === null) say(`No Roo Code settings file was found in the storage of VS Code, VS Code Insiders, VSCodium, Cursor or Windsurf, so this is VS Code's (--editor says which editor).`);
  if (cli) say(`Claude Code's own command makes the change (${commands.map((c) => `claude ${c.slice(0, 5).join(" ")}`).join(", then ")}); it may also add its own bookkeeping to the file.`);
  say();
  out(unifiedDiff(original, edit.text, t.file));
  say();

  if (!run.yes) {
    if (!run.confirm) {
      say("Nothing written: this is not a terminal, so there is no one to ask. Run it again with --yes to write the change above.");
      return 1;
    }
    if (!(await run.confirm(`Write this change to ${t.file}? [y/N] `))) {
      say("Nothing changed.");
      return 0;
    }
  }

  const copy = original === null ? null : backup(t.file, (run.now ?? (() => new Date()))());
  if (copy) say(`Backed up the original to ${copy}`);

  if (cli) {
    for (const args of commands) {
      const result = run.claude.run(cli, args, run.env);
      if (result.status !== 0) {
        say(`claude ${args.slice(0, 5).join(" ")} failed (exit ${result.status ?? "signal"}): ${(result.stderr || result.stdout).trim()}`);
        if (copy) say(`The original is in ${copy}.`);
        return 1;
      }
    }
    // Claude Code wrote the file: check it holds what was shown.
    let now: string | null = null;
    try {
      now = readConfig(t.file);
      const after = action === "write" ? planJson(now, t.entry) : removeJson(now);
      if (after.status !== (action === "write" ? "same" : "absent")) throw new ConfigError("the entry is not as expected");
    } catch {
      say(`Claude Code's command finished, but ${t.file} does not hold the change shown above.${copy ? ` The original is in ${copy}.` : ""}`);
      return 1;
    }
  } else {
    // Continue's block file is ours: removing the entry removes the file (the backup has it).
    if (agent === "continue" && action === "remove") fs.rmSync(t.file);
    // Copilot CLI keeps its file private (mode 0600); a file made here is too.
    else writeAtomic(t.file, edit.text, agent === "copilot" ? 0o600 : undefined);
  }

  const restart = "Quit Claude Desktop completely and open it again: it reads this file only when it starts.";
  if (action === "remove") {
    say(`Removed Vibe Atlas from ${label} (${t.file}).`);
    if (agent === "claude-desktop") say(restart);
    if (agent === "roo" && run.global) {
      const files = rooFiles(platformPath, run.input.platform, run.home, run.env);
      for (const [editor, file] of Object.entries(files).filter(([, file]) => file !== t.file && hasEntry(file))) say(`${file} has a vibe-atlas entry too: run this again with --editor ${editor} to take it out.`);
    }
    if (agent === "cline") {
      const files = clineFiles(platformPath, run.input.platform, run.home, run.env);
      const others = [["shared", files.shared] as const, ...Object.entries(files.editors)].filter(([, file]) => file !== t.file && hasEntry(file));
      for (const [editor, file] of others) say(`${file} has a vibe-atlas entry too: run this again with --editor ${editor} to take it out.`);
    }
    return 0;
  }
  say(`Done: ${label} starts Vibe Atlas from ${t.file}.`);
  shadowNote();
  if (agent === "claude-code") {
    const local = localClaudeEntries(cli ? readConfig(t.file) : edit.text, SERVER_NAME);
    if (local.length > 0) {
      say(`Claude Code also has a vibe-atlas entry for ${local.length === 1 ? "this folder" : "these folders"} (local scope), which wins there:`);
      for (const folder of local) say(`  ${folder}  (remove it there with: claude mcp remove --scope local vibe-atlas)`);
    }
    if (!cli) say("The claude command was not found, so the file was edited directly. If Claude Code is running, restart it.");
  }
  if (agent === "claude-desktop") {
    say(restart);
    if (run.input.platform === "linux") say("Claude Desktop for Linux is a beta (Ubuntu 22.04+ and Debian 12+).");
    say(`Then ask it to "show me the atlas": Claude Desktop draws MCP Apps, so the map of ${run.input.project} should appear in the chat.`);
    return 0;
  }
  if (rootFile) {
    say(`Open ${run.input.project} in VS Code (a trusted workspace) and ask the chat to "show me the atlas". VS Code reads an existing workspace-root .mcp.json`);
    say("(its guided setup for the file is behind the setting chat.mcp.workspaceRootConfig.enabled). The map draws in the chat when chat.mcp.apps.enabled is on (MCP Apps are experimental in VS Code).");
    say("Claude Code and Copilot CLI read this .mcp.json too, so they start Vibe Atlas for this project as well (Claude Code asks you to approve a project server once).");
    return 0;
  }
  if (agent === "vscode") {
    say(`Open ${run.input.project} in VS Code (a trusted workspace: VS Code starts no server from .vscode/mcp.json in Restricted Mode)`);
    say(`and ask the chat to "show me the atlas". The map draws in the chat when the setting chat.mcp.apps.enabled is on (MCP Apps are experimental in VS Code).`);
    say("VS Code's docs call .vscode/mcp.json the older (Local) format, read until February 2027; VS Code passes this entry to Copilot sessions and can migrate it to .mcp.json.");
    return 0;
  }
  if (agent === "cline") {
    const files = clineFiles(platformPath, run.input.platform, run.home, run.env);
    const editor = (Object.entries(files.editors).find(([, file]) => file === t.file)?.[0] ?? "shared") as ClineEditor;
    if (t.file === files.shared) {
      say("That is the settings file Cline 4.x reads (the VS Code extension, its CLI and JetBrains share it). Cline 3.x reads the extension's own file instead:");
      say(`run this again with --editor code (or insiders, vscodium, cursor, windsurf) to write ${files.editors.code}.`);
    } else {
      say(`That is Cline 3.x's file in ${AGENT_EDITOR_NAME(editor)}'s storage. Cline 4.x reads ${files.shared} instead (it copies the 3.x file's servers once, at the upgrade, and never again):`);
      say("if you are on 4.x, run this again with --editor shared.");
    }
    say(`Cline watches the file and picks the change up: open Cline's MCP Servers panel (the server icon at the top of its chat) to see vibe-atlas. The entry maps ${run.input.project};`);
    say("to map another project, run this again there and the entry is replaced. Cline asks before it runs an MCP tool unless you turned auto-approve on for it.");
    say("Cline's chat does not draw MCP Apps views (its VS Code extension never reads ui:// resources, in 3.88.1 and 4.1.30), so the map does not draw there:");
    say("the tools answer in text, with the link to open the map in your browser.");
    say("Cline users can recap too: vibe-atlas recap --agent cline reads what a Cline task there touched (tasks kept as files, which is Cline 3.x and the tasks from before an upgrade to 4.x; 4.x's own session store is not read yet).");
    return 0;
  }
  if (agent === "roo") {
    if (run.global) {
      const files = rooFiles(platformPath, run.input.platform, run.home, run.env);
      const editor = (Object.entries(files).find(([, file]) => file === t.file)?.[0] ?? "code") as RooEditor;
      say(`That is Roo Code's global settings file in ${AGENT_EDITOR_NAME(editor)}'s storage (Roo's "Edit Global MCP" button opens it); it applies to every project, which the server maps by the folder open in the workspace. A .roo/mcp.json with a vibe-atlas entry in a project wins there.`);
      const others = Object.entries(files).filter(([, file]) => file !== t.file && isFile(file));
      for (const [other, file] of others) say(`${file} exists too: run this again with --editor ${other} to write it as well.`);
      say("If you set roo-cline.customStoragePath in VS Code, Roo keeps this file under that folder's settings/ instead: this did not read that setting.");
    } else {
      say(`That is the project file Roo Code reads when ${run.input.project} is the folder it has open (its "Edit Project MCP" button opens it); it wins over the global file for a server of the same name. The entry maps ${run.input.project}.`);
    }
    say("Roo Code watches the file and picks the change up: open its MCP view (the server icon at the top of its pane) to see vibe-atlas. Roo asks before it runs an MCP tool unless you list the tool under alwaysAllow.");
    say("Roo Code's chat does not draw MCP Apps views (v3.54.0 never reads ui:// resources), so the map does not draw there: the tools answer in text, with the link to open the map in your browser.");
    say("Roo Code users can recap too: vibe-atlas recap --agent roo reads what a Roo Code task there touched.");
    return 0;
  }
  if (agent === "kilo") {
    say(`${run.global ? "Start Kilo Code in your project" : `Start Kilo Code (the extension or kilo) in ${run.input.project}`} and ask it to "show me the atlas" (kilo mcp list shows the server).`);
    say("Kilo Code does not draw MCP Apps views (v7.10.0 never reads ui:// resources into its chat), so the map does not draw there: the tools answer in text,");
    say("with the link to open the map in your browser.");
    say("Kilo Code users can recap too: vibe-atlas recap --agent kilo reads what a Kilo Code session there touched.");
    return 0;
  }
  if (agent === "copilot") {
    say(`Start copilot in your project (the server starts in the folder you run it in) and ask it to "show me the atlas": /mcp lists the servers, /mcp reload picks up a change in a running session.`);
    say("Copilot CLI is a terminal, so the map view does not draw there: the tools still answer in text,");
    say("with the link to open the map in your browser.");
    say("Copilot CLI users can recap too: vibe-atlas recap --agent copilot reads what a Copilot CLI session there touched.");
    return 0;
  }
  if (agent === "continue") {
    if (run.global) {
      say("That is the block file in Continue's global folder: it applies to every project, and Continue starts the server in the first folder open in the window, so Atlas maps that one.");
    } else {
      say(`That is the project's .continue/mcpServers/vibe-atlas.yaml, read when ${run.input.project} is the workspace folder open in the window; the entry maps ${run.input.project}.`);
    }
    say(`Continue should pick the file up by itself (its config watcher covers .yaml files under .continue); if it does not, reload the window. Switch the chat to Agent mode (MCP tools work only there) and ask it to "show me the atlas"; Continue asks before it runs a tool unless you allow it.`);
    say("Continue's chat view (v1.5.45 and the v2.1.0 extension, as read in its source; it was not run here) renders MCP Apps views in a sandboxed frame, so the map should draw in the chat.");
    say("The cn command line reads ~/.continue/config.yaml and not these folders: add the same entry under mcpServers there to use Atlas from cn (vibe-atlas setup prints it).");
    say("Continue users can recap too: vibe-atlas recap --agent continue reads what a Continue session there touched (~/.continue/sessions).");
    return 0;
  }
  if (agent === "goose") {
    say("That is Goose's user config: it applies to every project, and Goose starts the server in the folder of the session, so it maps that folder.");
    say("Goose reads config.yaml when a session starts: start a new session (goose session, or a new chat in Goose Desktop); Goose Desktop's Extensions screen and goose info -v list vibe-atlas.");
    say(`Then ask it to "show me the atlas". Goose Desktop renders MCP Apps views (since 1.19, from its source: it reads the tool's ui:// resource and shows it in the chat), so the map should draw there;`);
    say("the Goose CLI is a terminal and does not: its tools answer in text, with the link to open the map in your browser.");
    say("Goose rewrites config.yaml (without comments) whenever you change an extension in its own screens; the entry survives that.");
    say("Goose users can recap too: vibe-atlas recap --agent goose reads what a Goose session there touched (Goose's sessions.db).");
    return 0;
  }
  if (agent === "zed") {
    if (run.global) {
      say("That is Zed's user settings file: it applies to every project, which the server maps by the folder open in the window (Zed starts it there).");
    } else {
      say(`That is the project's .zed/settings.json. Zed starts no server from it until the worktree is trusted: open ${run.input.project} in Zed and trust it`);
      say("(the shield icon in the title bar, or the workspace::ToggleWorktreeSecurity action). The entry maps " + run.input.project + ".");
    }
    say(`Zed watches its settings and picks the change up: open the Agent panel's settings (agent: open settings, "MCP Servers") to see vibe-atlas, then ask the agent to "show me the atlas".`);
    say("If you use a custom agent profile, turn its tools on there (docs: a profile lists the tools of each MCP server).");
    say("Zed does not draw MCP Apps views (its MCP client, v1.33.0, never reads ui:// resources), so the map does not draw there: the tools answer in text,");
    say("with the link to open the map in your browser.");
    say("Zed users can recap too: vibe-atlas recap --agent zed reads what a Zed agent thread in this project touched (Zed's threads.db; Node 22.15+ or Bun reads its compressed threads).");
    return 0;
  }
  if (agent === "qwen") {
    say("That is Qwen Code's user settings: it applies to every project, and Qwen Code starts the server in the folder it runs in, so it maps that folder.");
    say("Start qwen in your project (a trusted folder: Qwen Code connects no MCP server in an untrusted one) and ask it to \"show me the atlas\"; /mcp or qwen mcp list shows the server.");
    say("Qwen Code's Web Shell (the browser UI of qwen serve, also in the Qwen Code desktop app) renders MCP Apps views, so the map should draw in its chat there;");
    say("the qwen terminal does not: its tools answer in text, with the link to open the map in your browser.");
    say("Qwen Code users can recap too: vibe-atlas recap --agent qwen reads what a Qwen Code session there touched.");
    return 0;
  }
  if (agent === "kimi") {
    say("That is Kimi CLI's MCP file: it applies to every project, and Kimi CLI starts the server in its work folder, so it maps that folder.");
    say("Start kimi in your project and ask it to \"show me the atlas\"; kimi mcp list shows the server (kimi mcp test vibe-atlas tries it).");
    say("No Kimi CLI front end (the terminal, kimi web, an editor over ACP) draws MCP Apps views, so the map does not draw in its chat:");
    say("the tools answer in text, with the link to open the map in your browser.");
    say("Kimi CLI users can recap too: vibe-atlas recap --agent kimi reads what a Kimi CLI session there touched.");
    return 0;
  }
  if (agent === "open-interpreter") {
    say("That is Open Interpreter's user config: it applies to every project, and Open Interpreter starts the server in its work folder, so it maps that folder.");
    say("Start interpreter in your project and ask it to \"show me the atlas\"; interpreter mcp list shows the server (interpreter mcp add writes this file too).");
    say("Open Interpreter is a distribution fork of Codex and keeps its app-server MCP Apps handling, but whether its terminal draws the map in the chat");
    say("was not checked here; without a view the tools answer in text, with the link to open the map in your browser.");
    say("Open Interpreter users can recap too: vibe-atlas recap --agent open-interpreter reads what an Open Interpreter session there touched.");
  }
  if (agent === "deepcode") {
    say("That is Deep Code CLI's settings file: it applies to every project, and Deep Code starts the server in the folder it runs in, so it maps that folder.");
    say("Your env block and other settings are kept. Start deepcode in your project and ask it to \"show me the atlas\"; /mcp shows the server and its tools.");
    say("Deep Code is a terminal and draws no MCP Apps views, so the map does not draw in its chat: the tools answer in text, with the link to open the map in your browser.");
    say("A project's .deepcode/settings.json with its own vibe-atlas entry (in mcpServers) wins over this file there.");
    say("Deep Code users can recap too: vibe-atlas recap --agent deepcode reads what a Deep Code session there touched.");
    return 0;
  }
  if (agent === "openhands") {
    say("That is OpenHands CLI's MCP file: it applies to every project, and the CLI starts the server in its work folder, so it maps that folder.");
    say("Start openhands in your project and ask it to \"show me the atlas\"; openhands mcp list shows the server.");
    say("OpenHands Agent Canvas (the GUI, agent-canvas) keeps its MCP servers in ~/.openhands/settings.json under agent_settings.mcp_config instead, which this does not edit.");
    say("Neither the OpenHands CLI terminal nor Agent Canvas draws MCP Apps views, so the map does not draw in their chat:");
    say("the tools answer in text, with the link to the map. Open it in a browser: vibe-atlas open");
    say("OpenHands users can recap too: vibe-atlas recap --agent openhands reads what an OpenHands conversation there touched.");
    return 0;
  }
  if (agent === "freehand") {
    say("That is FreeHand's config.json: it applies to every project, and FreeHand runs its bash tool in the folder you start it in, so it maps that folder.");
    say("Start freehand in your project and ask it to \"show me the atlas\" (freehand mcp lists the servers; freehand mcp tools vibe-atlas checks one).");
    say("FreeHand gives the model one tool, bash, and reaches MCP servers through freehand mcp commands; it draws no MCP Apps views, so the map does not draw in its chat:");
    say("the tools answer in text, with the link to open the map in your browser.");
    say("FreeHand users can recap too: vibe-atlas recap --agent freehand reads what a FreeHand session there touched.");
    return 0;
  }
  if (agent === "crush") {
    say("That is Crush's global JSON config: it applies to every project, and Crush starts the server in its workspace folder, so it maps that folder.");
    say("A crushrc of yours beside it still wins on any key it sets. Crush reads both when it starts: start crush in your project and ask it");
    say("to \"show me the atlas\"; its sidebar lists vibe-atlas under MCPs.");
    say("Crush is a terminal and draws no MCP Apps views, so the map does not draw in its chat: the tools answer in text,");
    say("with the link to open the map in your browser.");
    say("Crush users can recap too: vibe-atlas recap --agent crush reads what a Crush session there touched.");
    return 0;
  }
  if (agent === "pi") {
    say("That is pi's user MCP file (~/.pi/agent/mcp.json, or $PI_CODING_AGENT_DIR/mcp.json when set): it applies to every project,");
    say("and pi starts the server in the session's working folder, so it maps that folder. Start pi in your project and ask it to \"show me the atlas\";");
    say("pi mcp list (or /mcp in a session) shows the server.");
    say("pi reaches MCP servers through its codemode tool by default; to have the five tools declared to the model directly, set");
    say("\"exposure\": \"direct\" on the entry (or run pi mcp add with --exposure direct). pi draws no MCP Apps views (ui:// resources are left out),");
    say("so the map does not draw in its chat: the tools answer in text, with the link to open the map in your browser.");
    say("pi users can recap too: vibe-atlas recap --agent pi reads what a pi session there touched.");
    return 0;
  }
  if (agent === "janus") {
    say("That is Janus's user MCP file (~/.janus/agent/mcp.json, or $JANUS_CODING_AGENT_DIR/mcp.json when set, $JANUS_HOME/agent/mcp.json when JANUS_HOME is set): it applies to every project,");
    say("and Janus starts the server in the session's working folder, so it maps that folder. Start janus in your project and ask it to \"show me the atlas\";");
    say("janus mcp list (or /mcp in a session) shows the server.");
    say("Janus runs the pi engine: it reaches MCP servers through codemode by default; to have the five tools declared to the model directly, set");
    say("\"exposure\": \"direct\" on the entry (or run janus mcp add with --exposure direct). Janus draws no MCP Apps views (ui:// resources are left out),");
    say("so the map does not draw in its chat: the tools answer in text, with the link to open the map in your browser.");
    say("Janus users can recap too: vibe-atlas recap --agent janus reads what a Janus session there touched (its JSONL sessions under ~/.janus/agent/sessions).");
    return 0;
  }
  if (agent === "codebuff") {
    say("That is Codebuff's user MCP file (~/.agents/mcp.json): it applies to every project, is loaded without the project trust prompt, and Codebuff starts the server in its project folder, so it maps that folder.");
    say("Start codebuff (or freebuff) in your project and ask it to \"show me the atlas\". A project's own .agents/mcp.json overrides this file for that project (and needs trust: CODEBUFF_TRUST_AGENT_DIRS=1 or --trust-agents).");
    say("Codebuff draws no MCP Apps views, so the map does not draw in its chat: the tools answer in text, with the link to open the map in your browser.");
    say("Codebuff users can recap too: vibe-atlas recap --agent codebuff reads what a Codebuff chat there touched (its chat-messages.json and run-state.json under ~/.config/manicode, or $FREEBUFF_CONFIG_DIR).");
    return 0;
  }
  if (agent === "jcode") {
    say("That is jcode's user MCP file (~/.jcode/mcp.json, or $JCODE_HOME/mcp.json when set): it applies to every project, and jcode starts the server in the session's working folder, so it maps that folder.");
    say("Start jcode in your project and ask it to \"show me the atlas\"; jcode mcp list shows the server (jcode mcp test vibe-atlas tries it).");
    say("jcode mounts MCP-UI ui:// HTML resources as inline applets, so the map can draw in its app; the terminal's tools also answer in text with the link to the map.");
    say("jcode also reads a project's .jcode/mcp.json, .mcp.json and .claude/mcp.json (later files override earlier ones), plus ~/.claude.json and ~/.claude/mcp.json; a project entry of the same name wins there.");
    say("jcode users can recap too: vibe-atlas recap --agent jcode reads what a jcode session there touched (its snapshot and journal under ~/.jcode/sessions).");
    return 0;
  }
  if (agent === "codewhale") {
    say("That is Codewhale's global MCP config: it applies to every project, and Codewhale starts a global stdio server in the folder it is started in, so it maps that folder.");
    say("Start codewhale in your project and ask it to \"show me the atlas\"; codewhale mcp list (or /mcp in the TUI) shows the server.");
    say("Codewhale Desktop and codewhale web render MCP Apps views (ui://), so the map can draw in their chat; the terminal TUI does not, and its tools answer in text with the link to the map.");
    say("A project's .codewhale/mcp.json is read only after the workspace is trusted and /mcp approve <digest> approves that exact file; this writes the global one.");
    say("Codewhale users can recap too: vibe-atlas recap --agent codewhale reads what a Codewhale session there touched.");
    return 0;
  }
  if (agent === "omp") {
    say("That is oh-my-pi's user MCP file: it applies to every project, and oh-my-pi starts the server in the session's project folder, so it maps that folder.");
    say("Start omp in your project (or run /mcp reload in a running session) and ask it to \"show me the atlas\"; /mcp lists the server.");
    say("oh-my-pi draws no MCP Apps views (its terminal and ACP hosts read no ui:// resources), so the map does not draw in its chat:");
    say("the tools answer in text, with the link to open the map in your browser.");
    say("oh-my-pi users can recap too: vibe-atlas recap --agent omp reads what an oh-my-pi session there touched.");
    return 0;
  }
  if (agent === "forge") {
    say("That is Forge's user MCP config: it applies to every project, and Forge starts the server in the folder it runs in, so it maps that folder.");
    say("A project's own .mcp.json takes precedence over it (and Forge asks you to trust that one once). Start forge in your project and ask it");
    say("to \"show me the atlas\"; forge mcp list shows the server.");
    say("Forge is a terminal and draws no MCP Apps views, so the map does not draw in its chat: the tools answer in text,");
    say("with the link to open the map in your browser.");
    say("Forge users can recap too: vibe-atlas recap --agent forge reads what a Forge session there touched (Forge's .forge.db).");
    return 0;
  }
  if (agent === "vibe") {
    say("That is Mistral Vibe's user config: it applies to every project, and Vibe starts a stdio server in its session folder, so it maps that folder.");
    say("A project's trusted .vibe/config.toml can add more servers there (Vibe merges the two by name); this user entry applies everywhere.");
    say("Start vibe in your project and ask it to \"show me the atlas\"; vibe mcp list shows the server.");
    say("The Vibe CLI draws no MCP Apps views (its app server sends _meta.ui apps only to a client that asks for them), so the map does not draw in its chat:");
    say("the tools answer in text, with the link to open the map in your browser.");
    say("Mistral Vibe users can recap too: vibe-atlas recap --agent vibe reads what a Mistral Vibe session there touched.");
    return 0;
  }
  if (agent === "reasonix") {
    say("That is DeepSeek Reasonix's user config (~/.reasonix/config.toml, or $REASONIX_HOME/config.toml when set; %APPDATA%\\reasonix\\config.toml on Windows): it applies to every project,");
    say("and Reasonix starts a stdio server in the session's working folder, so it maps that folder. Start reasonix in your project and ask it to \"show me the atlas\";");
    say("reasonix mcp list (or /mcp in a session) shows the server.");
    say("A project's reasonix.toml [[plugins]] or .mcp.json entry of the same name overrides this user entry there (reasonix.toml wins among the two).");
    say("Reasonix draws no MCP Apps views (it reads no ui:// resources), so the map does not draw in its chat: the tools answer in text, with the link to open the map in your browser.");
    say("Reasonix users can recap too: vibe-atlas recap --agent reasonix reads what a Reasonix session there touched (its session files under ~/.reasonix/projects/<workspace>/sessions).");
    return 0;
  }
  if (agent === "qoder") {
    say("That is Qoder CLI's user settings (~/.qoder/settings.json; $QODER_CONFIG_DIR/settings.json when set, $QODER_CLI_HOME/.qoder/settings.json when QODER_CLI_HOME is set): it applies to every project,");
    say("and Qoder CLI starts a stdio server in the folder it runs in, so it maps that folder. Start qodercli in your project and ask it to \"show me the atlas\";");
    say("qodercli mcp list (or /mcp in a session) shows the server.");
    say("A project's .mcp.json entry of the same name overrides this one there and is asked for approval first (mcp.enabledProjectMcpServers or mcp.enableAllProjectMcpServers).");
    say("Qoder CLI draws no MCP Apps views (1.2.3 reads no ui:// resources), so the map does not draw in its chat: the tools answer in text, with the link to open the map in your browser.");
    say("Qoder CLI users can recap too: vibe-atlas recap --agent qoder reads what a Qoder CLI session there touched (its JSONL transcripts under ~/.qoder/projects).");
    return 0;
  }
  if (agent === "qodercn") {
    say("That is Qoder CLI CN's user settings (~/.qoder-cn/settings.json; $QODERCN_CONFIG_DIR/settings.json when set, $QODERCN_CLI_HOME/.qoder-cn/settings.json when QODERCN_CLI_HOME is set): it applies to every project,");
    say("and Qoder CLI CN starts a stdio server in the folder it runs in, so it maps that folder. Start qoderclicn in your project and ask it to \"show me the atlas\";");
    say("qoderclicn mcp list (or /mcp in a session) shows the server.");
    say("A project's .mcp.json entry of the same name overrides this one there and is asked for approval first (mcp.enabledProjectMcpServers or mcp.enableAllProjectMcpServers).");
    say("Qoder CLI CN draws no MCP Apps views (1.2.3 reads no ui:// resources), so the map does not draw in its chat: the tools answer in text, with the link to open the map in your browser.");
    say("Qoder CLI CN users can recap too: vibe-atlas recap --agent qodercn reads what a Qoder CLI CN session there touched (its JSONL transcripts under ~/.qoder-cn/projects).");
    return 0;
  }
  if (agent === "droid") {
    say("That is Factory Droid CLI's user MCP file (~/.factory/mcp.json, or $FACTORY_HOME_OVERRIDE/.factory/mcp.json when set): it applies to every project,");
    say("and Factory Droid starts a stdio server in the folder droid runs in, so it maps that folder. Start droid in your project and ask it to \"show me the atlas\";");
    say("droid mcp list (or /mcp in a session) shows the server.");
    say("A project's (or an ancestor folder's) .factory/mcp.json entry of the same name wins there; droid mcp remove only removes user-level servers, so edit the project file to take that one out.");
    say("Factory Droid draws no MCP Apps views (the binary reads no ui:// resources), so the map does not draw in its chat: the tools answer in text, with the link to open the map in your browser.");
    say("Factory Droid users can recap too: vibe-atlas recap --agent droid reads what a Factory Droid session there touched (its JSONL transcripts under ~/.factory/sessions).");
    return 0;
  }
  if (agent === "devin") {
    say("That is Devin CLI's user MCP file (~/.config/devin/mcp_config.json; $XDG_CONFIG_HOME/devin/mcp_config.json when set, %APPDATA%\\devin\\mcp_config.json on Windows): it applies to every project,");
    say("and Devin CLI starts a stdio server in the folder devin runs in, so it maps that folder. Start devin in your project and ask it to \"show me the atlas\";");
    say("devin mcp list (or /mcp in a session) shows the server.");
    say("A project's .devin/mcp_config.json or .devin/mcp_config.local.json entry of the same name wins there; devin mcp add writes the local file by default (add -s user to write this user file).");
    say("Devin CLI draws no MCP Apps views (it reads no ui:// resources), so the map does not draw in its chat: the tools answer in text, with the link to open the map in your browser.");
    say("Devin CLI users can recap too: vibe-atlas recap --agent devin reads what a Devin CLI session there touched (its sessions.db, or its file store under ~/.local/share/devin/cli/sessions).");
    return 0;
  }
  if (agent === "amazon-q") {
    say("That is Amazon Q CLI's user MCP file: it applies to every project, and Amazon Q starts the server in the folder q runs in, so it maps that folder.");
    say("Start q in your project (q chat) and ask it to \"show me the atlas\"; q mcp list shows vibe-atlas (a project's .amazonq/mcp.json can hold its own).");
    say("Amazon Q is a terminal and draws no MCP Apps views, so the map does not draw in its chat: the tools answer in text,");
    say("with the link to open the map in your browser.");
    say("Amazon Q users can recap too: vibe-atlas recap --agent amazon-q reads what an Amazon Q conversation there touched (its data.sqlite3).");
    return 0;
  }
  if (agent === "opencode") {
    say(`${run.global ? "Start opencode in your project" : `Start opencode in ${run.input.project}`} and ask it to "show me the atlas" (opencode mcp list shows the server).`);
    say("OpenCode's terminal does not draw MCP Apps views, so the map does not draw there: the tools still answer in text,");
    say("with the link to open the map in your browser. (OpenCode 2's desktop app draws MCP Apps behind its experimental");
    say("mcp_apps flag; not tried with Vibe Atlas.)");
    say("OpenCode users can recap too: vibe-atlas recap --agent opencode reads what an OpenCode session there touched.");
    return 0;
  }
  if (agent === "mimocode") {
    say(`${run.global ? "Start mimo in your project" : `Start mimo in ${run.input.project}`} and ask it to "show me the atlas" (mimo mcp lists the server).`);
    say("MiMo Code does not draw MCP Apps views (v0.1.18 never reads ui:// resources), so the map does not draw there: the tools answer in text,");
    say("with the link to open the map in your browser.");
    say("MiMo Code users can recap too: vibe-atlas recap --agent mimocode reads what a MiMo Code session there touched.");
    return 0;
  }
  const where = agent === "cursor" && !run.global ? `Open ${run.input.project} in Cursor (or run cursor-agent there)` : `Start ${label} in your project`;
  say(`${where} and ask it to "show me the atlas".`);
  return 0;
}
