# Vibe Atlas

[![CI: Linux, macOS, Windows](https://github.com/baytechgenai-max/vibe-atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/baytechgenai-max/vibe-atlas/actions/workflows/ci.yml)

**See what your coding agent did to your codebase, and what to check before you trust it.**

You hand Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, GitHub Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI a task, walk away, and come back to "Done". The diff shows
the changed lines. It does not show whether the tests passed after the agent's last edit, whether
it skipped a test to get there, whether it touched CI, `.env`, `package.json` or its own
instructions, edited outside the repository, or ran `git push --force` or `rm -rf`.

Vibe Atlas reads the agent's own session transcript and answers those questions, each with its
evidence (`vibe-atlas recap`). And it draws your codebase as a map, every file a tile, where the
files the agent reads and edits light up as it works, so you see where it is without scrolling a
transcript. It runs locally, next to any agent; nothing leaves your machine.

- **[Try the live demo](https://vibe-atlas.pages.dev/)**: the real map in your browser, replaying
  a scripted agent session on [`anomalyco/opencode`](https://github.com/anomalyco/opencode) (formerly `sst/opencode`),
  then [its recap](https://vibe-atlas.pages.dev/?recap=open): what changed and what to check before you trust it. No install.
  The build in this repository also pauses and steps through the session's 12 moments (Previous, Pause/Play, Next, arrow keys, `?moment=9`) and compares the session with an earlier scripted attempt, as `compare_sessions` prints it (the deployed page gets both on its next deploy).
- **[Run it on your own repo](#run-it-on-your-repo)**: with Node 20+ and git (not on npm yet), one
  `npx` line straight from GitHub, or six commands from a clone; then one more line puts it in your agent.

![Vibe Atlas recorded from a real agent session on facebook/react: the whole map of 7,325 files; as the agent edits six files in three packages, each one flashes white, ripples and stays ringed in cyan while a "Changed" chip appears](docs/assets/demo-real.gif)

_Recorded from a real agent session on a fresh clone of
[`facebook/react`](https://github.com/facebook/react) (7,325 files, the whole map, no zoom):
`vibe-atlas open` in live mode, colored by language, while an AI coding agent (Claude, in Claude
Code) added a `shallowEqual` test and documented its `Object.is` semantics where it is used (six
files in three packages). Nothing is scripted; the middle runs at 2×. [MP4](docs/assets/demo-real.mp4) · [how it was recorded](docs/launch/demo-clip.md#how-the-current-clip-was-made)._

## Run it on your repo

**Pre-release.** `vibe-atlas` is not on npm yet: run it from GitHub with `npx` ([below](#no-clone-straight-from-github)),
or from a clone of this repository. Node 20+
and npm are all it needs (bun is only for working on Vibe Atlas itself, see
[Development](#development)); without git the map still works and ranks files by size. Replace
`../my-project` with your project's folder (quote a path with spaces):

<!-- quickstart -->
```sh
git clone https://github.com/baytechgenai-max/vibe-atlas.git
cd vibe-atlas
npm ci                                         # the locked versions the test suite runs
npm run build:node                             # a few seconds; no bun needed
node backend/dist/index.js open ../my-project  # the map of your project: open the link it prints
node backend/dist/index.js setup ../my-project # the line that adds it to your agent
```

<a id="no-clone-straight-from-github"></a>**No clone: straight from GitHub.** npm installs from the repository itself: it clones it,
builds the server once (the first run takes about 15 s; later runs about 2 s) and keeps only the
bundle (about 4.6 MB, no dependencies). Node 20+ and git, nothing else, in your project:

```sh
npx -y github:baytechgenai-max/vibe-atlas#main open .    # the map: open the link it prints
npx -y github:baytechgenai-max/vibe-atlas#main recap .   # after an agent session: what it did, what to check
```

`#main` is the latest commit; put a short commit hash after `#` (7 to 12 characters: npm 10, the Node 20 default, cannot fetch a full 40-character one) to keep one build. Measured 2026-12-20
from an empty npm cache on macOS: 14 s to the first `recap` on Node 20 (npm 10) and on Node 24
(npm 11). CI installs it this way from every commit (`infra/scripts/git-install-check.mjs`).

`npx -y github:baytechgenai-max/vibe-atlas#main setup .` prints the agent lines too. Run this way,
they start Vibe Atlas through npx, pinned to the short hash of the commit that ran
(`claude mcp add --scope user vibe-atlas -- npx -y github:baytechgenai-max/vibe-atlas#<hash> --stdio --live`,
with `cmd /c` before `npx` on Windows), never npx's cache folder, which npm may clean at any time.
The agent's first start builds that commit once (about 15 s), which an app may not wait for: `setup` prints a `--version` line to run once first. A clone gives a faster, fixed path.

`open` prints a `127.0.0.1` link. Open it, then start your agent in that project as usual (Claude
Code, Cursor, Codex, anything): files it changes pulse on the map, then fade. Ctrl+C stops it.

`setup` prints, with this clone's paths and your project's filled in, one command for Claude Code
(`claude mcp add --scope user ...`, for every project, run from any folder), one for Codex
(`codex mcp add ...`), one for Open Interpreter (`interpreter mcp add vibe-atlas -- ...`), one for Gemini CLI (`gemini mcp add --scope user ...`) Qwen Code (`qwen mcp add --scope user ...`) Kimi CLI (`kimi mcp add --transport stdio vibe-atlas -- ...`), Crush (a `mcp add vibe-atlas --command ... --args ...` line for its crushrc), OpenHands CLI (`openhands mcp add vibe-atlas --transport stdio <command> -- <args...>`), Codewhale (`codewhale mcp add vibe-atlas --command <command> --arg <arg> ...`) oh-my-pi (`omp`: its entry in `~/.omp/agent/mcp.json`) and Forge (the `"vibe-atlas"` member for its user `.mcp.json`), pi (`pi mcp add vibe-atlas -- ...`), Janus (`janus mcp add vibe-atlas -- ...`), DeepSeek Reasonix (`reasonix mcp add vibe-atlas -- ...`, which writes a `[[plugins]]` entry in `~/.reasonix/config.toml`), FreeHand (`freehand mcp add vibe-atlas -- <command> <args>`), Deep Code CLI (a `"vibe-atlas": { "command", "args" }` entry in its settings.json: there is no `deepcode mcp add`), Mistral Vibe (a `[[mcp_servers]]` block for `~/.vibe/config.toml`), Amazon Q CLI (`q mcp add --name vibe-atlas --command <command> --args <arg> ...`), Codebuff (no mcp add command: `setup --write codebuff` adds it to `~/.agents/mcp.json`) jcode (no mcp add command: `setup --write jcode` adds the `"vibe-atlas"` member under `servers` in `~/.jcode/mcp.json`) and Qoder CLI (no mcp add command: `setup --write qoder` adds the `"vibe-atlas"` member to `mcpServers` in `~/.qoder/settings.json`), Qoder CLI CN (no mcp add command: `setup --write qodercn` adds the `"vibe-atlas"` member to `mcpServers` in `~/.qoder-cn/settings.json`), Factory Droid CLI (no mcp add command: `setup --write droid` adds the `"vibe-atlas"` member to `mcpServers` in `~/.factory/mcp.json`) and Devin CLI (`devin mcp add --scope user vibe-atlas -- <command> <args>` writes the same entry; `setup --write devin` adds it to `~/.config/devin/mcp_config.json`), the
`.cursor/mcp.json` for Cursor, and the entries for Claude Desktop and VS Code, the MCP Apps hosts
where the map draws inside the chat. Then ask the agent to "show me the atlas": the reply carries the
map's link, and the agent can mark the files it reads, edits and plans. It changes nothing on its
own; [Let your agent draw on the map](#let-your-agent-draw-on-the-map-mcp) says what the agent gets.

<a id="setup-write"></a>**Or let it write the entry.** `setup --write <agent> [dir]` adds Vibe Atlas
to one agent's config: `claude-code`, `codex`, `open-interpreter`, `cursor`, `gemini`, `opencode`, `mimocode`, `copilot`, `cline`, `roo`, `kilo`, `zed`, `continue`, `goose`, `qwen`, `kimi`, `crush`, `openhands`, `codewhale`, `omp`, `forge`, `pi`, `janus`, `reasonix`, `freehand`, `deepcode`, `vibe`, `amazon-q`, `codebuff`, `jcode`, `qoder`, `qodercn`, `droid`, `devin`, `claude-desktop` or `vscode` (and `aider`, which has no MCP client: it writes nothing and says so). It first prints the change as
a diff of that file and asks (`--yes` skips the question; without a terminal it writes nothing
unless `--yes` is given), copies the file to `<file>.vibe-atlas-<time>.bak`, and changes only the
`vibe-atlas` entry: other servers, comments and indentation stay as they were. Run again, it says
there is nothing to change, or updates an entry that points somewhere else (a moved clone).
`setup --remove <agent>` takes it out the same way. A file that does not parse is left alone.
**Is my setup healthy?** `vibe-atlas doctor` checks the config file(s) `setup --write` would edit
for every agent: does the file exist, does it parse, has it a `vibe-atlas` entry, and does that
entry start something that exists (an npx line is fine); it also checks the data folder exists.
It prints an aligned table with a one-line `setup --write ... --yes` fix for each agent and
changes nothing. [Below](#is-my-setup-healthy-doctor).

| Agent | File written | How |
|---|---|---|
| Claude Code | `~/.claude.json`, `mcpServers` (user scope; in `$CLAUDE_CONFIG_DIR` when set) | its own `claude mcp add-json --scope user` / `claude mcp remove --scope user` when `claude` is on `PATH`, else the file |
| Codex | `~/.codex/config.toml` (`$CODEX_HOME` when set), `[mcp_servers.vibe-atlas]` | the file, as `codex mcp add` writes it |
| Open Interpreter (a Codex fork) | `~/.openinterpreter/config.toml` (`$INTERPRETER_HOME` when set; `CODEX_HOME` is ignored), `[mcp_servers.vibe-atlas]`, as for Codex | the file (TOML: `command` / `args`). Its app-server keeps Codex's MCP Apps (`ui://`) handling, but whether its terminal draws the map in the chat was not checked: without a view the tools answer in text with the link to the map |
| Cursor | the project's `.cursor/mcp.json`; `--global`: `~/.cursor/mcp.json` (no `--root`: the map follows the folder Cursor starts it in) | the file |
| Gemini CLI | `~/.gemini/settings.json` (`$GEMINI_CLI_HOME/.gemini` when set), `mcpServers` | the file (comments kept) |
| Qwen Code | `~/.qwen/settings.json` (`$QWEN_HOME/settings.json` when set: `$QWEN_HOME` replaces `~/.qwen`), `mcpServers`, entry `{ "command", "args" }` as for Gemini CLI (no `--root`: the map follows the folder you run `qwen` in) | the file (comments kept). Its Web Shell (`qwen serve`, also the Qwen Code desktop app) draws the map in the chat (MCP Apps); the `qwen` terminal answers in text. Qwen Code connects no MCP server in an untrusted folder |
| Kimi CLI | `~/.kimi/mcp.json` (`$KIMI_SHARE_DIR/mcp.json` when set), `mcpServers`, entry `{ "command", "args" }` as `kimi mcp add` writes it (no `--root`: Kimi CLI starts the server in its work folder) | the file (plain JSON, as Kimi CLI reads it). No Kimi CLI front end (the terminal, `kimi web`, an editor over ACP) draws MCP Apps, so it answers in text with the link to the map |
| Crush | Crush's global `crush.json`: `~/.config/crush/crush.json` (`$CRUSH_GLOBAL_CONFIG/crush.json`, or `crush/` in `$XDG_CONFIG_HOME`, Windows too), `mcp`, entry `{ "type": "stdio", "command", "args" }` (no `--root`: Crush starts the server in its workspace folder; `$`, backquotes and backslashes before them escaped, as Crush shell-expands both; your `disabled`, `disabled_tools`, `enabled_tools`, `timeout` kept) | the file (plain JSON, as Crush checks it). A `crushrc` beside it still wins on the same key; `setup` prints the crushrc line too. Crush is a terminal and draws no MCP Apps, so it answers in text with the link to the map |
| OpenHands | OpenHands CLI's `~/.openhands/mcp.json` (`$OPENHANDS_PERSISTENCE_DIR/mcp.json` when set), `mcpServers`, entry `{ "command", "args" }` as `openhands mcp add --transport stdio` writes it (no `--root`: the CLI starts the server in its work folder; your `enabled` and a `transport: "stdio"` are kept) | the file (plain JSON, as fastmcp's `MCPConfig` reads it). Agent Canvas (the GUI, `agent-canvas`) keeps its MCP servers in `~/.openhands/settings.json` under `agent_settings.mcp_config`, which this does not edit. Neither draws MCP Apps, so it answers in text with the link to the map; `recap --agent openhands` reads its conversations |
| Codewhale | `~/.codewhale/mcp.json` (`$CODEWHALE_HOME/mcp.json` when `$CODEWHALE_HOME` is set; `$CODEWHALE_MCP_CONFIG` or legacy `$DEEPSEEK_MCP_CONFIG` when absolute), `servers` (its alias `mcpServers` is edited there when that is the spelling the file already uses), entry `{ "command", "args" }` as `codewhale mcp add` writes it; before `~/.codewhale/mcp.json` exists, `~/.deepseek/mcp.json` when that one exists; no `--root` (Codewhale starts a global stdio server in the folder it was started in; your `env`, `cwd`, `disabled`, `enabled_tools`, `disabled_tools`, `timeout` and other entry keys kept) | the file (plain JSON, as Codewhale reads it with serde_json). Codewhale Desktop and `codewhale web` draw the map in the chat (MCP Apps, `ui://` views); the terminal TUI does not, so there the tools answer in text with the link. A project's `.codewhale/mcp.json` is read only after the workspace is trusted and `/mcp approve <digest>` approves that file; this writes the global one. `recap --agent codewhale` reads its sessions |
| Deep Code CLI | `~/.deepcode/settings.json`, `mcpServers`, entry `{ "command", "args" }` (no `--root`: Deep Code starts the server in the folder it runs in; its `env` block and other settings are kept; the file is shared with the Deep Code VSCode extension) | the file (plain JSON, read with `JSON.parse`; there is no `deepcode mcp add`). A project's `.deepcode/settings.json` entry of the same name wins there. Deep Code is a terminal and draws no MCP Apps, so it answers in text with the link to the map; `recap --agent deepcode` reads its JSONL sessions || oh-my-pi (`omp`) | `~/.omp/agent/mcp.json` (`$PI_CODING_AGENT_DIR/mcp.json`, `$PI_CONFIG_DIR` renames `~/.omp`, a named profile `OMP_PROFILE` / `PI_PROFILE` uses `~/.omp/profiles/<name>/agent/mcp.json`), `mcpServers`, entry `{ "type": "stdio", "command", "args" }` (no `--root`: oh-my-pi starts the server in the session's project folder; a path with `${` refused, as oh-my-pi expands `${VAR}` there; your `enabled`, `timeout`, `requestIdFormat`, `platforms`, `instructions`, `env`, `cwd` kept) | the file (plain JSON, as oh-my-pi reads it; its `$schema` and `disabledServers` kept). oh-my-pi draws no MCP Apps views, so it answers in text with the link to the map |
| Forge | Forge's user MCP file `<base>/.mcp.json`: `~/.forge/.mcp.json`, `~/forge/.mcp.json` when that older folder exists, `$FORGE_CONFIG/.mcp.json` when set; `mcpServers`, entry `{ "command", "args" }` (no `--root`: Forge starts the server in the folder it runs in; `env`, `timeout` and `disable` are its keys; your `timeout` and `disable` on the entry stay). A project's own `.mcp.json` takes precedence over this one (Forge asks you to trust that one once). Forge's `McpConfig` refuses unknown top-level keys | the file (plain JSON, as Forge reads it with serde_json). Forge is a terminal and draws no MCP Apps, so it answers in text with the link to the map. `forge mcp list` shows the server |
| pi | `~/.pi/agent/mcp.json` (`$PI_CODING_AGENT_DIR/mcp.json` when set), `mcpServers`, entry `{ "command", "args" }` as `pi mcp add vibe-atlas -- ...` writes it (no `--root`: pi starts the server in the session's working folder); your `enabled`, `exposure`, `toolExposure`, `timeout`, `protocol` and `description` on the entry kept | the file (plain JSON: pi reads it with `JSON.parse`). pi reaches MCP servers through its `codemode` tool by default (`exposure: "direct"` declares the tools to the model directly). pi draws no MCP Apps views (`ui://` resources are left out), so it answers in text with the link to the map. One file for every project (a project's `.pi/mcp.json` is read only after trust and overrides the same name). `recap --agent pi` reads pi's sessions |
| janus | `~/.janus/agent/mcp.json` (`$JANUS_CODING_AGENT_DIR/mcp.json` when set; `$JANUS_HOME/agent/mcp.json` when `$JANUS_HOME` is set), `mcpServers`, entry `{ "command", "args" }` as `janus mcp add vibe-atlas -- ...` writes it (Janus runs the pi coding-agent engine 1.6.1; no `--root`: it starts the server in the session's working folder); your `enabled`, `exposure`, `toolExposure`, `timeout`, `protocol` and `description` on the entry kept | the file (plain JSON, read by the pi engine with `JSON.parse`). Janus reaches MCP servers through `codemode` by default (`exposure: "direct"` declares the tools to the model) and draws no MCP Apps views (`ui://` resources are left out, pi 1.6.1), so it answers in text with the link to the map. `janus mcp list` shows the server. A project's `.janus/mcp.json` (after trust) overrides a global entry of the same name. `recap --agent janus` reads its sessions |
| reasonix | `~/.reasonix/config.toml` (`$REASONIX_HOME/config.toml` when set; `%APPDATA%\reasonix\config.toml` on Windows), a `[[plugins]]` entry `name = "vibe-atlas"`, `command`, `args` (no `type`: stdio is the default; Reasonix starts a stdio server in the session's working folder; your comments and the entry's other keys kept, a path with `${` refused as Reasonix expands `${VAR}` there) | the file, edited as plain TOML text: a new `[[plugins]]` block is appended, or only the `vibe-atlas` block's `command` / `args` values are replaced (`reasonix mcp add vibe-atlas -- ...` writes the same keys). Reasonix also reads a project's `reasonix.toml` `[[plugins]]` and `.mcp.json` (`reasonix.toml` wins by name; either overrides a global entry there), and the legacy v0.x `~/.reasonix/config.json` `mcpServers` until its one-time migration runs. It reads no MCP `ui://` resources, so it answers in text with the link to the map. **Archived:** no longer maintained since 2026-11-12 (final release v2.61.0), so the format is frozen; `reasonix mcp list` shows the server, and `recap --agent reasonix` reads its sessions |
| FreeHand | FreeHand's `~/.freehand/config.json` (`$FREEHAND_HOME/config.json` when set), `mcp_servers`, entry `{ "command", "args" }` as `freehand mcp add NAME -- COMMAND [ARGS...]` writes it (no `--root`: FreeHand runs the server in the folder you start it in; your `persistent` kept) | the file (plain JSON, as FreeHand reads it; invalid JSON stops it, so a broken file is refused). It gives the model one tool, bash, and reaches MCP servers through `freehand mcp` commands; it draws no MCP Apps views, so it answers in text with the link to the map; `recap --agent freehand` reads its sessions |
| Mistral Vibe | `~/.vibe/config.toml` (`$VIBE_HOME/config.toml` when set; a leading `~` expanded, a relative path from where Vibe runs), a `[[mcp_servers]]` entry `name = "vibe-atlas"`, `transport = "stdio"`, `command`, `args` (no `cwd`: Vibe starts a stdio server in its session folder; your comments and the entry's other keys kept) | the file, edited as plain TOML text: a new block is appended, or only the `vibe-atlas` block's `command` / `args` values are replaced. The Vibe CLI draws no MCP Apps views (its app server sends `_meta.ui` apps only to clients that ask for them), so it answers in text with the link to the map |
| Amazon Q CLI | `~/.aws/amazonq/mcp.json`, `mcpServers`, entry `{ "command", "args" }` (no `--root`: `q` starts the server in the folder it runs in; your `env`, `timeout`, `disabled` kept; a project's `.amazonq/mcp.json` can hold its own) | the file (plain JSON, as Amazon Q reads it). Amazon Q is a terminal and draws no MCP Apps, so it answers in text with the link to the map. `recap --agent amazon-q` reads its conversation in `data.sqlite3` |
| Codebuff (Freebuff) | `~/.agents/mcp.json`, Codebuff's user MCP file (no environment moves it; never behind the project trust gate), `mcpServers`, entry `{ "command", "args" }` (no `--root`: Codebuff starts the server in its project folder) | the file (plain JSON, as `loadMCPConfigSync` reads it with `JSON.parse`). A repository's `.agents/mcp.json` overrides this one for that repository and needs trust (`CODEBUFF_TRUST_AGENT_DIRS=1` or `--trust-agents`). Codebuff draws no MCP Apps views, so it answers in text with the link to the map; `recap --agent codebuff` reads its saved chats |
| jcode | `~/.jcode/mcp.json` (`$JCODE_HOME/mcp.json` when set; used as given), `servers` (its serde key; Claude Code's `mcpServers` is read as an alias, and is edited there when that is the spelling the file already uses), entry `{ "command", "args" }` (no `--root`: jcode starts the server in the session's working folder; your `env`, `shared`, `url`, `headers`, `enabled`, `disabled`, `timeout_secs` kept; a path with `${` refused, as jcode expands `${VAR}` there) | the file (plain JSON, as jcode reads it with serde_json; there is no `jcode mcp add`). jcode also reads a project's `.jcode/mcp.json`, `.mcp.json` and `.claude/mcp.json` (later files override earlier ones), plus `~/.claude.json` and `~/.claude/mcp.json`; a project entry of the same name wins there. jcode mounts MCP-UI `ui://` HTML resources as inline applets, so the map can draw in its app; the terminal's tools answer in text with the link. `recap --agent jcode` reads its sessions |
| Qoder CLI | `~/.qoder/settings.json` (`$QODER_CONFIG_DIR/settings.json` when set; `$QODER_CLI_HOME/.qoder/settings.json` when `$QODER_CLI_HOME` is set; the folder name is `$QODER_CONFIG_DIR_NAME` when valid, else `.qoder`), `mcpServers`, entry `{ "command", "args" }` (no `--root`: Qoder CLI starts a stdio server in the folder it runs in; your `env`, `cwd`, `timeout`, `trust`, `description`, `include_tools`, `exclude_tools` on the entry kept; comments and trailing commas kept, as its JSONC parser reads them; a path with `${` refused, as Qoder CLI expands `${VAR}` there) | the file (JSONC; Qoder CLI has no `mcp add`: `qodercli mcp list` and `qodercli mcp get <name>` read it). A project's `.mcp.json` entry of the same name overrides it there and is asked for approval first (`mcp.enabledProjectMcpServers`, `mcp.enableAllProjectMcpServers`). Qoder CLI 1.2.3 reads no `ui://` views, so it answers in text with the link to the map. `recap --agent qoder` reads what a Qoder CLI session there touched |
| Qoder CLI CN | `~/.qoder-cn/settings.json` (`$QODERCN_CONFIG_DIR/settings.json` when set; `$QODERCN_CLI_HOME/.qoder-cn/settings.json` when `$QODERCN_CLI_HOME` is set; the folder name is `$QODERCN_CONFIG_DIR_NAME` when valid, else `.qoder-cn`), `mcpServers`, entry `{ "command", "args" }` (no `--root`: Qoder CLI CN starts a stdio server in the folder it runs in; your `env`, `cwd`, `timeout`, `trust`, `description`, `include_tools`, `exclude_tools` on the entry kept; comments and trailing commas kept, as its JSONC parser reads them; a path with `${` refused, as Qoder CLI CN expands `${VAR}` there) | the file (JSONC; Qoder CLI CN has no `mcp add`: `qoderclicn mcp list` and `qoderclicn mcp get <name>` read it). A project's `.mcp.json` entry of the same name overrides it there and is asked for approval first (`mcp.enabledProjectMcpServers`, `mcp.enableAllProjectMcpServers`). Qoder CLI CN 1.2.3 reads no `ui://` views, so it answers in text with the link to the map. `recap --agent qodercn` reads what a Qoder CLI CN session there touched |
| Factory Droid CLI | `~/.factory/mcp.json` (`$FACTORY_HOME_OVERRIDE/.factory/mcp.json` when set; `%USERPROFILE%\.factory\mcp.json` on Windows), `mcpServers`, entry `{ "command", "args" }` (no `--root`: Factory Droid starts a stdio server in the folder droid runs in; your `type`, `env`, `disabled`, `enabledTools`, `disabledTools`, `timeout`, `connectTimeout`, remote fields kept; comments and trailing commas kept, as its `jsonc-parser` reads them; `${NAME}` is expanded in env values, headers and OAuth client fields only, not in command, args or url) | the file (JSONC; `droid mcp add` writes the user file, `droid mcp list` / `droid mcp remove <name>` read and edit it). A project's (or an ancestor folder's) `.factory/mcp.json` entry of the same name wins there, and `droid mcp remove` does not remove it. Factory Droid draws no MCP Apps views (`ui://` is not read), so the tools answer in text. |
| Devin CLI | `~/.config/devin/mcp_config.json` (`$XDG_CONFIG_HOME/devin/mcp_config.json` when set; `%APPDATA%\devin\mcp_config.json` on Windows), `mcpServers`, entry `{ "command", "args", "transport": "stdio" }` as `devin mcp add` writes it (no `--root`: Devin CLI starts a stdio server in the folder it runs in; your `env`, `disabled`, `disabledTools`, remote fields kept; a path with `${` refused, as Devin CLI expands `${env:VAR}`, `${file:path}` and `${VAR}` there) | the file (plain JSON; `devin mcp add --scope user` writes this file, `devin mcp list` reads it; without `--scope user` the command writes the project's `.devin/mcp_config.local.json`). A project's `.devin/mcp_config.json` or `.devin/mcp_config.local.json` entry of the same name wins there. Devin CLI draws no MCP Apps views, so it answers in text with the link to the map. `recap --agent devin` reads its sessions |
| OpenCode | like Cursor: the project's `opencode.json` (or the `opencode.jsonc` / `.opencode/` file it already has); `--global`: `~/.config/opencode/opencode.json` (`$OPENCODE_CONFIG_DIR`, or `$XDG_CONFIG_HOME/opencode`, when set; no `--root`). Key `mcp`, entry `{ "type": "local", "command": [...], "enabled": true }`, the form OpenCode 1.x and 2.x both read | the file (comments and trailing commas kept). OpenCode's terminal does not draw the map: the tools answer in text, with the map's link. `recap --agent opencode` reads OpenCode's sessions |
| MiMo Code | like OpenCode, which MiMo Code is a fork of: the project's `mimocode.json` (or the `mimocode.jsonc` / `.mimocode/` file `mimo mcp add` would pick); `--global`: `~/.config/mimocode/mimocode.json` (`$MIMOCODE_HOME/config`, or `$XDG_CONFIG_HOME/mimocode`, when set; no `--root`). Key `mcp`, entry `{ "type": "local", "command": [...], "enabled": true }` | the file (JSONC: comments and trailing commas kept; the user's `timeout`, `sampling` and `alwaysDirectTools` kept; a path with `{env:...}` or `{file:...}` is refused, MiMo Code substitutes both). MiMo Code does not draw MCP Apps views (v0.1.18), so the map does not draw there: the tools answer in text, with the map's link. `recap --agent mimocode` reads its sessions |
| GitHub Copilot CLI | `~/.copilot/mcp-config.json` (`$COPILOT_HOME` when set), `mcpServers`, entry `{ "type": "local", "command", "args", "tools": ["*"] }` (no `--root`: the map follows the folder you run `copilot` in) | the file (comments kept; a new file is private, mode 0600). Copilot CLI is a terminal, so the map view does not draw there: the tools answer in text, with the map's link. `recap --agent copilot` reads its sessions too |
| Cline | `cline_mcp_settings.json`, `mcpServers`, entry `{ "type": "stdio", "command", "args" }` with `--root` your project (the extension host starts it in no project folder; one project at a time, run it again elsewhere and the entry is replaced; through npx also `env.PATH`, as for Claude Desktop). Cline 4.x (VS Code, its CLI and JetBrains) reads `~/.cline/data/settings/` (`$CLINE_MCP_SETTINGS_PATH`, else `$CLINE_DATA_DIR/settings`, else `$CLINE_DIR/data/settings`); Cline 3.x reads `<VS Code user data>/User/globalStorage/saoudrizwan.claude-dev/settings/` (macOS `~/Library/Application Support/Code`, Linux `~/.config/Code`, Windows `%APPDATA%\Code`). Without `--editor` it writes the 4.x file if that exists, else the first 3.x file that exists, else the 4.x file; `--editor shared\|code\|insiders\|vscodium\|cursor\|windsurf` picks (4.x copies the 3.x file's servers once at the upgrade and never again) | the file (plain JSON: Cline reads it with `JSON.parse`, so comments are refused; Cline's own `disabled`, `autoApprove`, `timeout` on the entry are kept). Cline does not draw MCP Apps views (its VS Code extension never reads `ui://` resources), so the map does not draw there: the tools answer in text, with the map's link. `recap --agent cline` reads its task files (not 4.x's own session store yet) |
| Roo Code | the project's `.roo/mcp.json`, `mcpServers`, entry `{ "type": "stdio", "command", "args" }` with `--root` your project (through npx also `env.PATH`); `--global`: `mcp_settings.json` in `<VS Code user data>/User/globalStorage/rooveterinaryinc.roo-cline/settings/` (macOS `~/Library/Application Support/Code`, Linux `~/.config/Code`, Windows `%APPDATA%\Code`; `--editor code\|insiders\|vscodium\|cursor\|windsurf` picks, else the first that has one, else VS Code's), without `--root` (Roo starts the server in the workspace folder). The project file wins over the global one for a server of the same name | the file (plain JSON: Roo reads it with `JSON.parse`, so comments are refused; Roo's own `disabled`, `alwaysAllow`, `timeout`, `watchPaths`, `disabledTools` on the entry are kept; a path with `${env:...}` or `${workspaceFolder}` is refused, Roo expands both). Roo asks before running an MCP tool unless it is under `alwaysAllow`. Roo does not draw MCP Apps views (no `ui://` handling in v3.54.0), so the map does not draw there: the tools answer in text, with the map's link. `recap --agent roo` reads its tasks. A moved `roo-cline.customStoragePath` and the Roo CLI's `~/.vscode-mock/` copy are not written |
| Kilo Code | like OpenCode, which Kilo 7 is a fork of: the project's `kilo.json` (or the `kilo.jsonc` / `.kilo/` / `.kilocode/` / `opencode.json` file `kilo mcp add` would pick); `--global`: `~/.config/kilo/kilo.json` (`$KILO_CONFIG_DIR`, or `$XDG_CONFIG_HOME/kilo`, when set; no `--root`). Key `mcp`, entry `{ "type": "local", "command": [...], "enabled": true }` (through npx also `environment.PATH`) | the file (JSONC: comments and trailing commas kept; the user's `timeout` kept; a path with `{env:...}` or `{file:...}` is refused, Kilo substitutes both). Kilo does not draw MCP Apps views (v7.10.0), so the map does not draw there: the tools answer in text, with the map's link. `recap --agent kilo` reads its sessions |
| Zed | the project's `.zed/settings.json`, `context_servers`, entry `{ "command", "args" }` (the flat form Zed reads; an older `source: custom` entry is replaced) with `--root` your project (through npx also `env.PATH`); `--global`: Zed's own `settings.json` (`~/.config/zed/` on macOS and Linux, `$XDG_CONFIG_HOME/zed` when set; `%APPDATA%\Zed\` on Windows; no `--root`: Zed starts the server in the open project's folder). Zed starts a project's server only once you trust the worktree (Restricted Mode otherwise) | the file (comments and trailing commas kept; your `enabled` / `timeout` on the entry stay). Zed does not draw the map; its tools answer in text |
| Continue (continue.dev: the VS Code and JetBrains extensions) | a file of Vibe Atlas's own, the project's `.continue/mcpServers/vibe-atlas.yaml` (Continue's block shape: `name: Vibe Atlas`, `version`, `schema: v1`, one `mcpServers` entry `{ name, type: stdio, command, args }`) with `--root` your project (through npx also `env.PATH`); `--global`: `~/.continue/mcpServers/vibe-atlas.yaml` (`$CONTINUE_GLOBAL_DIR` when it is an absolute path; no `--root`: Continue starts the server in the first folder open in the window) | the one file, written whole; no other Continue file is edited (your `connectionTimeout` on the entry stays; a file of that name that is not Vibe Atlas's is refused; `--remove` deletes the file after backing it up; a path with `${{` is refused, Continue reads it as a template). Switch the chat to Agent mode: MCP tools work only there. Continue's chat renders MCP Apps views in a sandboxed frame (read in its source), so the map should draw in the chat. The `cn` command line reads `~/.continue/config.yaml` and not these folders: put the same `mcpServers` entry there. `recap --agent continue` reads its sessions |
| Goose | `config.yaml` (`~/.config/goose/`, `$XDG_CONFIG_HOME/goose` when set; `%APPDATA%\Block\goose\config\` on Windows; under `$GOOSE_PATH_ROOT/config` when that is an absolute path): one file for every project, `extensions:`, entry `{ type: stdio, name, enabled: true, cmd, args, envs?, timeout: 300 }`, no `--root` (Goose starts the server in the session's folder; through npx also `envs.PATH`). The file must exist (run `goose configure` once): this does not create it | the file, edited as text without a YAML library: comments, other entries and every other key keep their bytes; your `enabled`, `timeout`, `description`, `env_keys` on the entry stay. It edits only plain block-style YAML, the form Goose writes, and refuses anything else (flow-style file, `extensions` twice or written inline, anchors, a block scalar in the entry, tabs, several documents) with the line. Goose rewrites the file without comments whenever you change an extension in its own screens. **Goose Desktop draws the map in the chat** (it renders MCP Apps views); the Goose CLI is a terminal, so its tools answer in text with the map's link |
| Claude Desktop | `claude_desktop_config.json`, `mcpServers`: in `~/Library/Application Support/Claude/` (macOS), `%APPDATA%\Claude\` (Windows), `~/.config/Claude/` (Linux, a beta; `$XDG_CONFIG_HOME` when set) | the file, with `--root` your project (through npx, also `env.PATH` with your Node's folder: Claude Desktop starts servers without your shell's `PATH`); quit and reopen Claude Desktop after |
| VS Code | the project's `.vscode/mcp.json`, `servers`, `"type": "stdio"`; `--global` writes nothing and prints VS Code's own `code --add-mcp` line (the user-level file has no documented path) | the file (comments kept). `--vscode-file root` (off by default) writes the project's `.mcp.json` instead, key `mcpServers`: the file VS Code's docs now point to; Claude Code and Copilot CLI read it too, so comments there are refused |

Aider (`aider-chat`) has no MCP client: read in github.com/Aider-AI/aider at v0.86.2, it has no MCP option, module or dependency (its open request is issue #3314; PR #5539 is open, not merged), so there is no config file to write. `setup --write aider` and `--remove aider` say that and write nothing; `recap --agent aider` still reads its `.aider.chat.history.md`.

The paths come from each tool's documentation, cited in `backend/src/setup-write.ts`; the result was
read back by Claude Code 2.1.351 (`claude mcp get`), codex-cli 0.177.4 (`codex mcp list`) and the
Cursor CLI 2026.12.15 (`cursor-agent mcp list`) in a scratch home. Claude Desktop and VS Code have
not been started with these files yet: they follow the formats in their docs. VS Code's docs call
`.vscode/mcp.json` the older (Local) format, read until February 2027; VS Code passes its entries
to Copilot sessions and can migrate them to `.mcp.json`. Copilot CLI's file and the root `.mcp.json` are
read as documented and in `@github/copilot`'s published code, not run. Cline's two files come from its source (github.com/cline/cline, tags `v4.1.30` and `v3.88.1`), Cline not run; Roo Code's, Kilo Code's and MiMo Code's from theirs (github.com/RooCodeInc/Roo-Code `v3.54.0`, github.com/Kilo-Org/kilocode `v7.10.0`, github.com/XiaomiMiMo/MiMo-Code `v0.1.18`), none run. In VS Code the map draws when the
`chat.mcp.apps.enabled` setting is on.

Goose's `extensions` entry, its config path and the rule that a stdio extension starts in the session's folder come from its source and docs (github.com/block/goose, tag `v1.64.0`: `config/paths.rs`, `config/extensions.rs`, `config/base.rs`, `oi-kit-agent/src/extension.rs`, `documentation/docs/guides/config-files.md`), Goose not run. Its desktop app renders MCP Apps (`ui://`) views since 1.19 (`ui/desktop/src/components/McpApps`, `oi-kit-agent/src/mcp/lease.rs`), so `setup --write goose` says the map should draw there.

Qwen Code's `mcpServers` entry, its user settings path (`$QWEN_HOME`), the comment stripping, the stdio start folder and its MCP Apps host (the Web Shell's `McpApp.tsx`, not the terminal) come from its source and docs (github.com/QwenLM/qwen-code, tag `v0.30.9`, commit `07cb75e`: `packages/settings/src/config/settings.ts`, `packages/core/src/config/storage.ts`, `packages/core/src/tools/mcp-client.ts`, `packages/cli/src/commands/mcp/add.ts`, `packages/web-shell/client/components/messages/McpApp.tsx`, `docs/users/features/mcp.md`), Qwen Code not run. Kimi CLI's `mcp.json`, its share folder (`$KIMI_SHARE_DIR`), the `kimi mcp add` entry and the start folder come from its source (github.com/MoonshotAI/kimi-cli, tag `1.52.0`, commit `9ab1286`: `src/kimi_cli/cli/mcp.py`, `src/kimi_cli/share.py`, `src/kimi_cli/app.py`); no `ui://` renderer was found in its terminal, `web/` or ACP code. Kimi CLI not run. Crush's `crush.json` path, the `mcp` entry, the workspace start folder, the expansion of `command` / `args` and the crushrc `mcp add` line come from its source (github.com/charmbracelet/crush, tag `v1.1.0`, commit `fab3133`: `internal/config/load.go`, `internal/config/config.go`, `internal/agent/tools/mcp/init.go`, `internal/shellconfig/flags.go`, `docs/configuration/`; mvdan.cc/sh `v3.15.0` for the expansion); nothing in it reads `ui://` resources. Crush not run. Open Interpreter is a distribution fork of Codex; its home (`$INTERPRETER_HOME` or `~/.openinterpreter`, `CODEX_HOME` deliberately ignored), rollout folders and `[mcp_servers]` config come from its source and docs (github.com/openinterpreter/openinterpreter, tag `rust-v0.0.71`, commit `cc09c2e`: `FORK_BRANDING.md`, `codex-rs/utils/home-dir/src/lib.rs`, `codex-rs/rollout/src/recorder.rs`, `rollout_file_name.rs`, `docs/config.md`, `docs/agents_md.md`, `codex-rs/cli/src/mcp_cmd.rs`); Open Interpreter not run.

Codewhale's `mcp.json` path (`$CODEWHALE_MCP_CONFIG`, `$CODEWHALE_HOME`, the legacy `~/.deepseek` fallback), its `servers` key (alias `mcpServers`), the stdio start folder, the `codewhale mcp add` line, its session files (`<home>/sessions/<id>.json`, the journal's active path, approval receipts), sub-agent transcripts, and its MCP Apps host (Codewhale Desktop and `codewhale web`, not the terminal TUI) come from its source (github.com/codewhale-hq/Codewhale, tag `v0.10.5`, commit `fbfb047`: `crates/paths/src/lib.rs`, `crates/config/src/state_dirs.rs`, `crates/engine/src/session_manager.rs`, `crates/runtime/src/session_tree.rs`, `crates/engine/src/mcp.rs`, `crates/engine/src/approval_log.rs`, `crates/engine/src/tools/subagent/mod.rs`, `docs/MCP.md`); a project's `.codewhale/mcp.json` needs the workspace trusted and `/mcp approve`. Codewhale not run. jcode's home folder (`$JCODE_HOME` else `~/.jcode`), its `mcp.json` (`servers`, alias `mcpServers`), the project files it also reads (`.jcode/mcp.json`, `.mcp.json`, `.claude/mcp.json`, `~/.claude.json`), its `${VAR}` expansion, its session layout (`sessions/<id>.json` snapshot plus `sessions/<id>.journal.jsonl` entries replayed with id dedupe, and the `session-metadata-v1.sqlite3` recent-session index), its tool arguments and results (`bash`, `edit`, `write`, `read`, `apply_patch`, `agentgrep`), and its MCP-UI `ui://` applet host come from its source (github.com/1jehuang/jcode, tag `v1.11.7`, commit `632b29e`: `crates/jcode-storage/src/lib.rs`, `crates/jcode-base/src/session/{storage_paths,persistence,journal}.rs`, `crates/jcode-session-types/src/lib.rs`, `crates/jcode-message-types/src/lib.rs`, `crates/jcode-base/src/recent_session_index.rs`, `crates/jcode-base/src/mcp/protocol.rs`, `crates/jcode-app-core/src/tool/{bash,edit,write,read,apply_patch,mod}.rs`, `crates/jcode-base/src/applets.rs`); jcode not run. oh-my-pi's (`omp`) user MCP file path (`$PI_CODING_AGENT_DIR`, `$PI_CONFIG_DIR`, `OMP_PROFILE` / `PI_PROFILE`, `~/.omp/agent/mcp.json`), its `mcpServers` entry, the project-folder start, the `${VAR}` expansion in `command` / `args`, its sessions (`sessions/<encoded folder>/<time>_<id>.jsonl`, a fixed-width 256-byte title slot first, a v3 header, message entries, sub-agent transcripts beside the parent) and its tools (`edit` with `old_string` / `new_string` or older `oldText` / `newText` and patch/hashline inputs, `write`, `read`, `grep`, `glob`, `bash` with `[exit code N]` and `details.exitCode`, `details.timedOut`) come from its source (github.com/can1357/oh-my-pi, tag `v19.8.8`, commit `70577af`: `packages/utils/src/dirs.ts`, `packages/coding-agent/src/session/`, `src/tools/bash.ts`, `src/edit/schemas.ts`, `src/task/structured-subagent.ts`, `docs/session.md`, `docs/mcp-config.md`); nothing in it reads `ui://` resources. oh-my-pi not run. Forge's `.mcp.json` path (`$FORGE_CONFIG`, the older `~/forge` when it exists, else `~/.forge`), its `mcpServers` `{ command, args }` entry and the folder Forge starts a server in come from its source (github.com/tailcallhq/forgecode, tag `v2.14.0`, commit `6ab58df`: `crates/forge_config/src/reader.rs`, `crates/forge_domain/src/env.rs`, `crates/forge_domain/src/mcp.rs`, `crates/forge_services/src/mcp/manager.rs`, `crates/forge_infra/src/mcp_client.rs`); nothing in its crate tree reads `ui://` resources. Forge not run. pi's `mcpServers` entry, its agent-directory path (`$PI_CODING_AGENT_DIR`), the `pi mcp add` entry, the session's working folder as the stdio start folder and the `ui://` omission come from its source and docs (github.com/earendil-works/pi, tag `v1.11.0`, commit `968e938`: `docs/mcp.md`, `docs/configuration.md`, `docs/session-format.md`, `src/config.ts`, `src/utils/paths.ts`, `src/core/session-manager.ts`, `src/core/tools/bash.ts`, `src/extensions/mcp/{config,cli,runtime,resources}.ts`); pi not run. Mistral Vibe's `[[mcp_servers]]` list (name, transport, command, args, env, cwd, disabled, timeouts), the user config path (`$VIBE_HOME`, default `~/.vibe`, `config.toml`), the project layer (`.vibe/config.toml`, trusted folders only), `vibe mcp add`'s entry and the session folder (`<VIBE_HOME>/logs/session`, `session_logging.save_dir`) come from its source (github.com/mistralai/mistral-vibe, tag `v3.2.7`, commit `c3b1461`: `vibe/utils/vibe_home.py`, `vibe/core/paths/_vibe_home.py`, `vibe/core/config/models.py`, `vibe/core/config/vibe_schema.py`, `vibe/core/config/layers/user.py`, `vibe/core/config/layers/project.py`, `vibe/core/config/mcp_servers.py`, `vibe/core/session/session_loader.py`, `vibe/core/types.py`, `docs/adr/0006-local-sessions.md`); its app server sends `_meta.ui` / `ui://` apps only to a client declaring `mcpServerApps: true` (`vibe/app_server/_mcp_apps.py`) and the CLI does not draw them. Mistral Vibe not run. Amazon Q CLI's `mcp.json` paths, the `mcpServers` entry, the `q mcp add` line and the start folder come from its source (github.com/aws/amazon-q-developer-cli, tag `v1.19.7`, commit `cf39ab6`: `crates/chat-cli/src/util/paths.rs`, `cli/agent/mcp_config.rs`, `cli/chat/tools/custom_tool.rs`, `cli/mcp.rs`, `mcp_client/client.rs`); nothing in it reads `ui://` resources. Its README now says the open-source project only gets critical security fixes and moved to the closed-source Kiro CLI; Amazon Q not run.

Qoder CLI's config root (`$QODER_CONFIG_DIR`, else `$QODER_CLI_HOME` or the home folder joined with `$QODER_CONFIG_DIR_NAME` when valid, else `.qoder`), its `mcpServers` in `<config>/settings.json` (JSONC: comments and trailing commas), the project `.mcp.json` with its approval keys, the `${VAR}` / `${VAR:-default}` expansion in a server's command, env and remote URL/headers, the `qodercli mcp list` / `mcp get` commands and the absence of `ui://` handling come from its npm bundle and README (`@qoder-ai/qodercli` 1.2.3, published 2026-12-22: `bundle/qodercli.js` functions `si`, `Sle`, `dma`, `Tt.getGlobalSettingsPath`, `expandMcpEnvVars`; README "配置目录环境变量"); Qoder CLI not run. Its transcript store is Claude Code's (`projects/<slug>/<session-id>.jsonl`, `subagents/agent-<id>.jsonl`, `custom-title` / `ai-title` / `summary` records, `toolUseResult` with `structuredPatch`); `PowerShell` is its shell tool on Windows.

Qoder CLI CN's config root (`$QODERCN_CONFIG_DIR`, else `$QODERCN_CLI_HOME` or the home folder joined with `$QODERCN_CONFIG_DIR_NAME` when valid, else `.qoder-cn`), its `mcpServers` in `<config>/settings.json` (JSONC: comments and trailing commas), the project `.mcp.json` with its approval keys, the `${VAR}` / `${VAR:-default}` expansion in a server's command, env and remote URL/headers, the `qoderclicn mcp list` / `mcp get` commands and the absence of `ui://` handling come from its npm bundle and README (`@qodercn-ai/qoderclicn` 1.2.3, published 2026-12-22: `bundle/qoderclicn.js` functions `si`, `Sle`, `dma`, `Tt.getGlobalSettingsPath`, `expandMcpEnvVars`, brand table `Cir.cn`; README "配置目录环境变量"); Qoder CLI CN not run. It is Qoder CLI's program with the CN brand table (`QODERCN_` env prefix, process marker `QODERCN_CLI=1`, `qoderclicn` command, user config folder `.qoder-cn`, project settings folder still `.qoder`), so its transcript store is Claude Code's too (`projects/<slug>/<session-id>.jsonl`, `subagents/agent-<id>.jsonl`, `custom-title` / `ai-title` / `summary` records, `toolUseResult` with `structuredPatch`); `PowerShell` is its shell tool on Windows.

Factory Droid CLI's home (`~/.factory`; `%USERPROFILE%\.factory` on Windows; `$FACTORY_HOME_OVERRIDE` replaces the user home it hangs under, so `<override>/.factory`, as the SDK's `droidStore` does; `$FACTORY_SESSIONS_HOME` the sessions folder), its `mcpServers` in `<home>/mcp.json` (JSONC: comments and trailing commas, read with `jsonc-parser`), the folder and project `.factory/mcp.json` levels, the entry schema (`type`, `command`, `args`, `env`, `disabled`, `enabledTools`, `disabledTools`, `timeout`, `connectTimeout`, `url`, `headers`, `oauth`), the `${NAME}` expansion in env values, headers and OAuth client fields only, and the `droid mcp add` / `mcp list` / `mcp remove` commands come from docs.factory.com (Droid CLI settings, Harness MCP) and the binary's strings (`@factory/cli` 1.40.0, published 2026-12-23; the `@factory/cli-darwin-arm64` binary's env list, `parseJsoncText`, `sanitizePathToDirectoryName`, `sessionProjectKey`, `settingsPathBesideTranscript`, `ui://` absent) and the `@factory/droid-sdk` 0.12.0 types (`FactoryDroidMessageSchema`); Factory Droid was not installed or run. Its transcript store is `~/.factory/sessions/<project-dir>/<uuid>.jsonl` with the `session_start` summary line and `message` records; `<uuid>.settings.json` sits beside it.

Devin CLI's data folder (`$DEVIN_SESSIONS_DIR`, else `$XDG_DATA_HOME/devin`, else `~/.local/share/devin`; `%APPDATA%\devin` on Windows; CLI data under its `cli/` folder), its SQLite schema (`sessions`, `message_nodes`, `subagent_heads`, the V1..V21 migrations), its file store (`DEVIN_SESSION_STORE=files`: `cli/sessions/<id>/meta.json` + `log.jsonl`), its `ChatMessage` / `tool_calls` shape and its tools (`read`, `edit`, `write`, `apply_patch`, `grep`, `glob`, `exec`, `notebook_read`, `notebook_edit`, `run_subagent`), and its MCP config (`mcp_config.json`, `mcpServers`, the `devin mcp add` / `mcp list` commands, the `.devin/mcp_config.json` and `.devin/mcp_config.local.json` project files, the `${env:VAR}` / `${file:path}` / `${VAR}` expansion and the absence of `ui://` handling) come from the published `devin` 3000.18.2 npm package (`devin@3000.18.2-darwin-arm64`: the binary's strings and bundled `share/devin/docs`) and from the CLI itself run offline in a scratch HOME (`devin --help`, `devin mcp add`, `devin ls`, `devin acp` writing a session in each store); no session was sent to Cognition's service.

DeepSeek Reasonix's home (`$REASONIX_HOME`, else `~/.reasonix`; `%APPDATA%\reasonix` on Windows), its state root (`$REASONIX_STATE_HOME`, `[storage] state` in `config.toml`, else the home), its per-workspace sessions folder (`<state>/projects/<slug>/sessions`, the slug rule and its 255-byte fnv64a suffix), the transcript checkpoint (`<UTC timestamp>-<model>.jsonl`, one `provider.Message` per line), the native event log (`<stem>.events.jsonl`, `replace`/`append` records, schema 1/3/4/5) and the 1.x schema 2 DAG read, the `.jsonl.meta` branch sidecar (`custom_title` > `topic_title` > `preview`, `updated_at` ordering), the built-in tools and their results (`edit_file`, `multi_edit`, `write_file`, `bash` with `tool_execution.exitCode`/`state`, `tool_failure`), and its MCP config (`[[plugins]]` in `<home>/config.toml`, `reasonix mcp add`, project `reasonix.toml` and `.mcp.json`, legacy `~/.reasonix/config.json`) come from its source (github.com/esengine/DeepSeek-Reasonix, tag `studio-v2.61.0` = `v2.61.0`, commit `cd20bb5`: `internal/contract/config/{storage_roots,storage_config,paths,mcpjson,load,plugin_entry}.go`, `internal/state/sessionstore/{save,session_events,session_event_probe,session_dag_read,session_order,session_path,branch,versions}.go`, `internal/state/sessionv4/{doc,frames,session}.go`, `internal/contract/provider/{provider,local_metadata}.go`, `internal/contract/tool/shell_execution.go`, `internal/tools/builtin/workspace.go`, `internal/runtime/agent/{run_loop,execute_one}.go`, `docs/{CONFIG_PATHS,GUIDE,MIGRATING}.md`); Reasonix was not installed or run. The repository is archived (GitHub `archived: true`, last push 2026-11-12) and its README says it is no longer maintained (final release v2.61.0), so the layout is fixed. 1.x `sessions-v4` stores and v0.x `.events.jsonl` logs are read only after 2.x imports or migrates them (`v4-<id>.jsonl`).

Zed's `context_servers` entry, its two settings files and the worktree-trust rule come from its source and docs (github.com/zed-industries/zed, tag `v1.33.0`; the entry was nested with a `source` key before
Zed migrated it), Zed not run. Zed's MCP client has no `ui://` handling, so `setup --write zed` says the map does not draw there.

Continue's block-file form (`.continue/mcpServers/*.yaml` in the workspace and in `~/.continue`, one `mcpServers` entry per block, `name` / `version` / `schema` required, also JSON in the same folders), its
stdio server start (the first workspace folder as the working directory, the PATH of your shell) and its MCP Apps rendering (`AppBridge` in a sandboxed `srcdoc` frame, for tools whose `_meta.ui.resourceUri` names a
`ui://` resource) come from its source and docs (github.com/continuedev/continue, tag `v1.5.45`; the extension's tag `v2.1.0-vscode` reads the same: `docs/customize/deep-dives/mcp.mdx`,
`core/config/yaml/loadYaml.ts`, `core/config/loadLocalAssistants.ts`, `core/context/mcp/MCPConnection.ts`, `core/tools/callTool.ts`, `gui/src/pages/gui/ToolCallDiv/MCPAppRenderer.tsx`,
`packages/config-yaml/src/schemas`), Continue not run. `cn` loads `~/.continue/config.yaml` (`extensions/cli/src/configLoader.ts`) and I found no read of the `mcpServers` folders there.

After a session, from the clone (`recap` and `sessions` read the supported agents' own transcripts):

```sh
node backend/dist/index.js recap ../my-project          # what the last session did, and what to check
node backend/dist/index.js sessions ../my-project       # every recorded session there, newest first
node backend/dist/index.js search auth                  # the session where you worked on auth (any agent)
```

Measured from a fresh clone (2026-12-20, macOS, Node 20.19, an empty npm cache, a busy machine):
`npm ci` 6 s, `npm run build:node` 2 to 6 s, the map's link 0.2 s after `open`, `setup` 0.1 s. CI follows the block above on a
fresh Ubuntu runner with Node 20 and no bun (`infra/scripts/quickstart-check.mjs`), and the lines
`setup` prints were run in real Claude Code and Cursor CLI sessions (`infra/scripts/agent-check.mjs`,
[Verification](#verification)).
Everywhere below, `node <clone>/backend/dist/index.js` runs what the examples write as
`vibe-atlas`; replace `npx -y vibe-atlas` with `node <clone>/backend/dist/index.js`.
<!-- TODO(lead): when the npm package is published, delete this note and move the quickstart marker to the npx block. -->

After the 0.1.0 npm release (not yet), the same in your project, next to your agent:

```sh
npx -y vibe-atlas open .
```

The `t=` part of the link is a token that is new on every run, so after a restart open the new
link (the old tab stops updating). A second `open` while one runs picks another port and says so.
Until something changes, the map holds still and a line above it says edits will light up there.
Ignored files, `.git`, dependency folders and build output are left out, and bursts such as a
branch checkout or a package install are grouped so the map does not flicker. `--no-live` (or
`VIBE_ATLAS_LIVE=0`) turns live mode off. With Claude Code, an optional hook
(`code/claude-hook/`) labels each pulse with the tool call that made it, and lights up what
Claude reads and searches.

Add `&color=churn`, `&focus=src/api`, `&ui=list`, `&theme=dark` or `&density=compact` to the link
to open a specific view. The page binds to loopback and requires the per-process token from the
link (details in [Security](#security)).

## What a recap tells you

**What did your agent do, and should you trust it?** `vibe-atlas recap` reads the agent's own
transcript (Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI) after the fact and opens with a checklist a diff cannot give
you: did the last test run pass after the last code edit, did tests change with the code or get
weakened (a `.skip` added, assertions removed), did it touch dependencies, CI, secrets or its own
instructions, edit outside the folder, force-push or `rm -rf`, and where it went round in
circles. Each answer names its evidence (which run, which file, how the outcome is known); there
is no score. `recap --markdown` prints it for a pull request, and the
[GitHub Action](#review-agent-pull-requests-in-ci) puts it on every pull request.
[More below](#before-you-trust-it-the-review-checklist).

**Browse, replay and share what your agent sessions did.** `vibe-atlas sessions` lists the Claude
Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI and Devin CLI sessions recorded for a folder (when, how long, what they edited, what their shell
commands changed, what deserves a look; the agent's titles, not your prompts); `vibe-atlas sessions . --csv`
prints that table as RFC 4180 CSV for a spreadsheet (id, agent, title, started, ended, prompts, files, commands;
titles masked, no prompt text or command lines), `recap 3 --open` replays one
on the map, and `recap 3 --export recap.html` turns it into one self-contained page to share:
paths, counts, flags and times, secrets masked. `vibe-atlas export latest --html recap.html`
writes one session's recap, or with no session the folder's activity overview (agents, sessions,
files edited, hotspots), as Markdown or a script-free HTML file to open. `vibe-atlas search auth` finds the session where you
worked on it: a word across the recorded prompts, the file paths the edits changed and the commands,
ranked by matches and then newest, in any agent or one folder; `--html search.html` or
`--md search.md` saves the ranked hits as a file to share. `vibe-atlas files . --days 7` ranks
the files agents edited most across the folder's sessions: edits, sessions that touched each and
the path. `vibe-atlas file-history src/api/a.ts` says who touched a file and when: every session
across agents that edited it, read it or changed it by a command, oldest first, with the prompts
that name it. `vibe-atlas overlaps .` lists the files two or more agents worked on in the same
period, flagging those where their sessions overlapped or touched within the same hour.
`vibe-atlas compare-folders web api` puts two folders' agent activity side by side: sessions,
prompts, files edited, commands, active days and agents for each, the differences, and the files
edited in both. `vibe-atlas compare-sessions aaaa1111 bbbb2222` puts two sessions side by side by
id, anywhere on this machine (or in `--folder <dir>`), across agents and folders: prompts, files
edited, files changed by commands, commands run, risky commands (masked), the differences, and
where the two overlap (files, commands and time). `vibe-atlas commands .` ranks the shell commands your agents ran most in a folder:
each program, how many times it ran, how many sessions ran it, and one masked example command
line.
`vibe-atlas compare-agents claude-code codex` compares two agents in one folder:
sessions, prompts, files edited, commands, active days, tool calls, average session length and
top files for each, the differences, and the files both edited.
`vibe-atlas agent-report claude-code` is one agent's habits in a folder: its sessions, active
days, prompts, first and last activity, the files it edited most, the shell commands it ran
most, and the risky commands it ran (masked).
`vibe-atlas heatmap . --days 30` shows when your agents work: sessions counted by
weekday and hour of day as a 7x24 grid with a scale legend, totals per weekday and hour, and the
busiest hour and weekday.
`vibe-atlas timeline . --html timeline.html` writes the day-by-day activity timeline as one
page to open: each session's time, agent, prompt count, files changed, commands and overlaps,
and the files touched each day.
`vibe-atlas weekly .` is the week at a glance: sessions per day, agents seen, files touched, the
top commands and the week's highlights (busiest day, weekday and hour, busiest agent, top
command and file, longest session).
`vibe-atlas projects` ranks every folder your agents worked in on this machine
over a period: sessions, prompts, files edited, commands, last activity and the agents seen.
[More below](#browse-replay-and-share-what-your-agent-sessions-did-sessions-recap).

The [web demo](https://vibe-atlas.pages.dev/) replays a scripted session with the MCP
highlights (reading, editing, a failing test, done), then shows its recap; the build in this
repository also adds a stepper (pause the replay at any of its 12 moments, step with Previous /
Next or the arrow keys, see the map as it was then) and a comparison with an earlier scripted
attempt (what the `compare_sessions` tool prints for the two):
[GIF](docs/assets/web-demo.gif).

## Review agent pull requests in CI

Agents open pull requests now, and the reviewer's question is the one `recap` answers: what
changed, and what to check before trusting it. The GitHub Action runs `recap --git` on a pull
request's commits, base to head, from git alone, so it works for any agent (or a person) and needs
no transcript. It writes the "Before you trust it" checklist and the files and areas to the job
summary, adds a warning annotation for each item to look at (a `.skip` added, assertions removed,
CI, dependencies, secrets or agent instructions changed, code changed with no test), and can keep
one pull request comment up to date. Add `.github/workflows/recap.yml`:

```yaml
name: Pull request recap
on:
  pull_request:
permissions:
  contents: read
  # pull-requests: write   # only with comment: 'true'
jobs:
  recap:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5 # v4.3.1
        with:
          fetch-depth: 0   # the recap reads the pull request's commits
      - uses: baytechgenai-max/vibe-atlas@6624ca7e519ae39cbb556e0a19f74856c1d6ea65
        with:
          path: .                   # a folder to recap (a package in a monorepo)
          annotations: 'true'       # a warning per item to look at
          # comment: 'true'         # one comment, edited on later pushes; needs pull-requests: write
          # fail-on-look: 'true'    # fail the job when an item needs a look
          # base: origin/main       # default: the pull request's base commit
          # head: HEAD              # default: the pull request's head commit
```

- **Pin a full commit SHA**, as above: a tag or branch can be moved to other code. Copy the SHA of
  the newest commit on `main` that has `action.yml`.
- **What it compares:** the commits in head that are not in base, as merging them into base would
  apply them (`git merge-tree`, git 2.38+; GitHub's runners have it). A merge of `main` into the
  branch adds nothing of `main`'s; a branch stacked on one that was then squash-merged lists only
  its own commits and files (it says how many commits base already had by content). With merge
  conflicts it compares with the merge base, as "Files changed" does, and says so.
- **Forks and secrets:** it reads git and runs no code from the pull request, so it needs no
  secret and runs on `pull_request` from a fork. A fork's token is read-only: with `comment: 'true'`
  the comment is skipped with a warning and the summary and annotations still appear. Don't use
  `pull_request_target` for it; there is no need.
- **Fast:** the first run of a version builds the server from the action's own copy of this
  repository (`npm ci` and esbuild, a few seconds) and caches it; later runs restore it and the
  recap itself takes well under a second (400 commits and 400 files in the tests).
- **Outputs:** `look`, `ok`, `unknown`, `files`, `commits` and `markdown-file` (the summary as a
  file, for a later step).
- The same from a terminal: `npx -y github:baytechgenai-max/vibe-atlas#main recap . --git --base origin/main --markdown`.

## Live mode

`vibe-atlas open` watches the files on disk, so the map lights up with any agent, or with you in
an editor, without a single tool call. Each changed file pulses, then fades out a few seconds
later; new files get their own tiles.

- Git decides what counts: uncommitted files pulse; `.gitignore`d files, `.git` and `node_modules`
  never do, and a `git checkout` that rewrites clean files lights up nothing.
- Bursts are folded: at most 24 files pulse at once (the most recently changed), and an
  `npm install` costs a few `git` calls, not one per file.
- From a write on disk to the pulse on screen: about 0.2 s. Idle, the watcher costs nothing
  measurable (file events on macOS, Windows and Linux; on Linux one inotify watch per folder,
  skipping `.git`, `node_modules` and ignored folders).
- The model never sees the pulses: tool replies stay the same size.
- `--no-live` turns it off. The MCP server (`vibe-atlas --stdio` or `--http`) watches only with
  `--live`.
- Optional, Claude Code only: a hook names the tool call behind each change and lights up what
  Claude reads and searches (`Read`, `Grep`, `Glob`) in blue, so you see it look before it writes.
  Setup: [Claude Code hook](docs/live-mode.md#claude-code-hook-optional).

How it works, the options and the limits: [`docs/live-mode.md`](docs/live-mode.md).

## Browse, replay and share what your agent sessions did (sessions, recap)

`sessions` lists every agent session recorded for a folder; `recap` says what one
of them touched, `--open` replays it on the map, and `--export` turns it into one HTML file you
can attach to a pull request or a ticket. All of it is read after the fact from the agents' own
transcripts: no hook, and nothing has to have been running during the session.

```sh
node <clone>/backend/dist/index.js sessions .               # npx -y vibe-atlas sessions . after the 0.1.0 npm release
node <clone>/backend/dist/index.js sessions . --csv > sessions.csv   # the sessions table as CSV (RFC 4180) for a spreadsheet
node <clone>/backend/dist/index.js search auth              # which session was about auth? (any agent, this machine)
node <clone>/backend/dist/index.js search "login token" --folder . --agent codex   # one folder, one agent
node <clone>/backend/dist/index.js search auth --html search.html   # the ranked hits as one page to share
node <clone>/backend/dist/index.js search auth --md search.md       # the same as Markdown
node <clone>/backend/dist/index.js recap . 2                # what session #2 touched
node <clone>/backend/dist/index.js recap . 2 --open         # on the map, with a replay timeline and the session list
node <clone>/backend/dist/index.js recap . 2 --export recap.html   # one self-contained file to share
node <clone>/backend/dist/index.js recap . 2 --markdown     # the checklist and files as Markdown, for a pull request
node <clone>/backend/dist/index.js export latest --html recap.html   # one session's recap, or a folder digest, as a file to open
node <clone>/backend/dist/index.js export --folder . --html digest.html   # the folder's activity overview
node <clone>/backend/dist/index.js compare 1 2 --folder .   # two sessions side by side, and what differs
node <clone>/backend/dist/index.js compare-sessions aaaa1111 bbbb2222   # two sessions by id, anywhere on this machine, and where they overlap
node <clone>/backend/dist/index.js compare-sessions aaaa1111 bbbb2222 --html compare.html   # the comparison as one self-contained page to share
node <clone>/backend/dist/index.js compare-sessions aaaa1111 bbbb2222 --json > compare.json   # the same object, saved
node <clone>/backend/dist/index.js import compare.json --md compare.md   # a saved JSON export rendered again as Markdown (or --html)
node <clone>/backend/dist/index.js agents                   # which agents are on this machine, and how much each has
node <clone>/backend/dist/index.js doctor                   # is my setup healthy? config, entries, paths and data folder
node <clone>/backend/dist/index.js files . --days 7         # the files agents edited most across sessions
node <clone>/backend/dist/index.js file-history src/api/a.ts   # who touched this file, and when
node <clone>/backend/dist/index.js digest . --html digest.html   # the period report as one page to open
node <clone>/backend/dist/index.js report . --days 30 --html report.html   # one folder report: stats, timeline, top files, sessions
node <clone>/backend/dist/index.js timeline . --days 7 --html timeline.html   # day-by-day activity timeline as one page to open
node <clone>/backend/dist/index.js overlaps . --days 30      # files two or more agents worked on in the same period
node <clone>/backend/dist/index.js compare-folders web api --days 30   # two folders' agent activity side by side
node <clone>/backend/dist/index.js commands . --days 30      # the shell commands the agents ran most, grouped by program
node <clone>/backend/dist/index.js compare-agents claude-code codex --days 30   # two agents' activity side by side in a folder
node <clone>/backend/dist/index.js agent-report claude-code --days 30   # one agent's habits: top files, commands, risky commands
node <clone>/backend/dist/index.js heatmap . --days 30      # when your agents work: sessions by weekday and hour
node <clone>/backend/dist/index.js weekly . --days 7         # this week at a glance: per-day sessions, agents, files, top commands, highlights
node <clone>/backend/dist/index.js weekly . --html weekly.html   # the same week as one page to open
node <clone>/backend/dist/index.js projects --days 30        # which folders your agents worked in, ranked
```

```text
Sessions in my project: 2, newest first.

  #  started           took   agent        edited  new  by cmds  flags  title
  1  2026-12-17 16:01  9 min  Claude Code       5    1        0      4  5 files edited in src, (top level)
  2  2026-12-16 16:00  0 s    Claude Code       1    0        0      0  1 file edited in docs

Titles are the agent's own or made from the edits; --prompts adds each session's first prompt (secrets masked).
Pick one: vibe-atlas recap <#>  (--open for the map and replay, --export recap.html to share)
```

_(The scratch project of `infra/scripts/recap-check.mjs`, not a real one.)_ One row per session, newest first: when it
started, how long it ran, which agent, files edited and how many of them new, files its shell
commands changed (from git), flags worth a look, and a title.

- **Private by default.** The title is the agent's own (a Claude Code `/rename`, else its AI
  title; Codex's thread name; Open Interpreter's thread name (its `session_index.jsonl`); Gemini CLI's session summary; OpenCode's session title; MiMo Code's session title; Copilot CLI's session name; Cline 4.x's session title; Kilo 7's session title; Continue's session title; Qwen Code's title (its /rename or the one its model writes); Kimi CLI's title from its `state.json` (its /title or the one its web UI writes); Crush's session title (the one its model writes); OpenHands's Agent Canvas title from `meta.json`, else the CLI's first prompt; Deep Code CLI's session title from its `sessions-index.json` `summary`; jcode's custom title, bookmark label or generated title; Qoder CLI's custom title, else its AI title, else its summary; Qoder CLI CN's custom title, else its AI title, else its summary; Factory Droid CLI's `session_start` title (its own when set by hand, else the generated one); Devin CLI's session title (the one its model writes, else the first prompt); Reasonix's `custom_title`, else its `topic_title`, else its preview; Codewhale's session title from its `metadata.title` (its custom name or the one its model writes; a fresh session's `New Session` is skipped); oh-my-pi's title from its title slot, header or last title change (its own name when you set one, else the one its model writes); Forge's conversation title (the one its model writes); pi's session name (its `/name` or `--name`); Janus's session name (the pi engine's `/name` or `--name`); FreeHand's `session.json` title, else its first prompt; Mistral Vibe's title from its `meta.json` (its `/rename` or the one it writes); Amazon Q's first prompt (one conversation per folder, so no title is kept); Codebuff's generated title from `chat-title.txt`, else the first prompt; Cline 3.x, Roo Code, the earlier Kilo Code, Aider and Zed have none; Goose's is its session name, which you can set yourself; VS Code Copilot Chat's is the session's own title when it has one) or made from the edits ("5 files edited in src"), **not your
  prompt**. An agent's title is its summary of the session, so it can paraphrase what you asked
  (it is masked for secrets and cut to 60 characters). `--prompts` adds each session's first
  prompt, shortened to 80 characters with secrets masked, for your own terminal. The export below
  carries neither titles nor prompts (Cursor's transcripts carry no title: its rows are titled from
  the edits). `--json` for scripts; `--csv` prints the sessions table as RFC 4180 CSV for a
  spreadsheet or a script (header `id,agent,title,started,ended,prompts,files,commands`, one record
  per row, newest first, CRLF after every record, fields with a comma, a double quote or a line
  break quoted and quotes doubled; a text field starting with `=`, `+`, `-`, `@`, a tab or a CR
  gets a leading `'` so a spreadsheet shows it as text and never evaluates it as a formula):
  `title` is the masked title the table shows (the home folder
  written `~`), `started` and `ended` are ISO 8601 UTC (the transcript's last write when no start
  was recorded, and never ended before it started), `prompts` is the count where the agent's reader
  counts prompts (empty otherwise), `files` is files edited in the folder plus files its shell
  commands changed (the timeline's "files changed") and `commands` is shell commands run; no prompt
  text or command lines, and with no sessions the header row alone. `--limit <n>` (default 20) or
  `--all`; `--csv` applies to `sessions` only and goes with neither `--json` nor `--prompts`;
  `--agent claude|codex|open-interpreter|cursor|gemini|opencode|mimocode|copilot|cline|roo|kilo|aider|zed|continue|vscode|goose|qwen|kimi|crush|openhands|codewhale|omp|forge|pi|janus|reasonix|freehand|deepcode|vibe|amazon-q|codebuff|jcode|qoder|qodercn|droid|devin`.
- **Pick one** by its number (`recap 3`, `recap <dir> 3`, `--session 3`) or an id prefix
  (`recap <dir> 1111aaaa`). A folder named only with digits: write `./3`. A transcript that
  cannot be read is skipped and counted, and the rows keep their positions in the folder's
  sessions, so the number `sessions` prints is still the one `recap <n>` takes.
- **Search across sessions.** `vibe-atlas search auth` finds the session where you worked on it.
  It looks for a word in each session's recorded prompt (its first, the one `--prompts` shows),
  every file path an edit changed, and every command line, across the newest 25 sessions on this
  machine (found in each agent's newest 25 folders), or every session of one folder with
  `--folder <dir>`. A word is a
  case-insensitive substring; words separated by spaces must all appear. Hits are ranked by how
  many items matched, then newest; each names the session id, agent, title and time, the kind
  (`prompt`, `file` or `command`), the matching text with a short snippet, and the count.
  `--limit <n>` (default 20), `--json`, `--agent <name>`. `--html search.html` or `--md search.md`
  saves the ranked hits as a file to share: the query, folder, period (the span of the hits shown)
  and one row per hit with time, agent, session id, kind, matches, title and the masked matching
  snippet; the HTML page is self-contained (inline CSS, no scripts, loads nothing, print-friendly)
  and the home folder is written `~`. Secrets are masked, and the model's
  reasoning, tool outputs and file bodies are never searched: only what a recap keeps. Machine-wide
  it skips transcripts over 25 MB and says how many (`--folder` reads one folder's, however large);
  it can only look where a reader names a session's folder, so Cursor's transcripts (which do not)
  and Aider's history (one per repository, with no list) are searched with `--folder <dir>`.
  [Below](#search-across-sessions-search).
- **Browse them on the map:** `recap --open` and `sessions --open` show a session bar above the
  replay timeline: the session on the map, and "All sessions" to pick another; its edits become
  the map's marks and its touches the timeline. The list is read only when you open it, and
  never carries a prompt. "Before you trust it: 2 to look at" next to it opens the shown
  session's checklist (below), without command lines.
- **Share one:** `recap --export recap.html` writes one HTML file with the recap and a playable
  replay timeline: paths relative to the folder (a home folder written `~`, anything else outside
  it relative to the folder, or on Windows another drive or UNC share named `<D:>/...`), line
  counts, flags and times. No prompt, no title, no file content,
  no command line (a risky command is named by what it does: "1 command: force push"), secrets
  masked. The file loads nothing: CSS and script inline, a Content-Security-Policy that allows
  only those (by hash) and no connection, so it opens the same from disk, a chat or an artifact
  store. Without JavaScript it is still the whole recap.
- **A file to open:** `vibe-atlas export latest --html recap.html` writes one session's recap as
  a single self-contained HTML file (inline CSS, no scripts, loads nothing, print-friendly), or
  Markdown with `--md <file>` or plain stdout; with no session, `vibe-atlas export --folder .`
  writes the folder's activity overview (sessions, agents, files edited, hotspots). `--json`
  prints the same data. [Below](#export-a-recap-or-a-folder-digest-export).
- **Compare two sessions and share it:** `vibe-atlas compare-sessions aaaa1111 bbbb2222 --md
  compare.md` or `--html compare.html` writes the side-by-side comparison, the differences and
  where the two overlap as Markdown or one self-contained page (no scripts, loads nothing);
  both render the same object `--json` prints. [Below](#compare-two-sessions-by-id-compare-sessions).
- **Import a saved JSON export:** `vibe-atlas import compare.json --html compare.html` (or
  `--md`, or Markdown on stdout) reads a saved `--json` export back — a session comparison or
  an `export` document, one session or the folder overview — checks it, and writes it again as
  Markdown or one HTML page; the page holds exactly what the JSON holds, and nothing is re-read
  from the machine. [Below](#import-a-saved-json-export-import).
- **Which agents do I have on this machine?** `vibe-atlas agents` lists every agent Vibe Atlas
  reads, in a fixed order, with how many sessions it recorded in any folder on this machine, the
  newest session's time (or `none`) and whether `setup --write` has a `vibe-atlas` config entry
  for it (`yes`/`no`). Counts, times and labels only: no titles, prompts or file paths.
  [Below](#which-agents-are-on-this-machine-agents).
- **Is my setup healthy?** `vibe-atlas doctor` checks every agent's config file(s) `setup --write`
  would edit: the file exists, parses, has a `vibe-atlas` entry, and that entry starts something
  that exists (an npx line is fine); plus the data folder it would read exists. It reports `ok`,
  `missing config`, `entry missing` or `broken entry` with the file (home written `~`) and a
  one-line `setup --write ... --yes` fix, and never writes a config.
  [Below](#is-my-setup-healthy-doctor).
- **Fast on big histories:** transcripts are streamed as bytes and only the lines that matter are
  decoded; a list skips the results of reads and commands. On this machine (load 60-100, shared):
  216 sessions (61 MB) listed in 0.2 s (20 rows) and 0.9 s (all); 11 sessions (792 MB with
  sub-agents) in 1.5 s; 20 sessions (2.4 GB) in about 10 s (4.7 s of CPU; the rest is reading
  the disk). Files changed by commands come from one pass over git for all rows.

### Search across sessions (`search`)

`search` looks for a word in what each session's reader already keeps: its recorded prompt (its
first, the one `sessions --prompts` shows), every file path an edit changed, and every command
line — never reasoning, tool outputs or file bodies. A word is a case-insensitive substring;
words separated by spaces must all appear. `--folder <dir>` searches every session recorded for
one folder; without it, the newest 25 sessions on this machine (found in each agent's newest 25
folders) are read.
`--agent <a>` keeps one agent, `--limit <n>` the best N hits (default 20). Hits are ranked by how
many items matched, then newest. Secrets are masked in the matching text, title and snippet.

`--html <file>` writes the ranked results as one self-contained page you can share (inline CSS,
no scripts, no external requests, every value escaped, print-friendly); `--md <file>` writes the
same as Markdown. The document has the query, folder, period (the span of the hits shown), agent
filter and counts, then one row per hit: time, agent, session id, kind, matches, title and the
masked matching snippet. `--json` prints the same data for scripts; give one of `--html`, `--md`
and `--json`.

```sh
node <clone>/backend/dist/index.js search auth
node <clone>/backend/dist/index.js search auth --html search.html   # the ranked hits as one page to share
node <clone>/backend/dist/index.js search auth --md search.md       # the same as Markdown
node <clone>/backend/dist/index.js search "login token" --folder . --agent codex --json
```

The HTML page loads nothing: CSS inline and allowed by SHA-256 hash in a Content-Security-Policy
(`default-src 'none'`), no script tag and no URL, every value escaped (a file named
`src/<script>alert(1).ts` is written `src/&lt;script&gt;alert(1).ts`), and a print stylesheet. The
folder, titles and snippets pass `scrub`: tokens and keys masked, the home folder written `~`.
`--html` and `--md` write a `Wrote <file> (... KB)` note and cannot be combined with `--json`
(`--json, --html and --md each write the search results; use one.`). A search with no hits still
writes its message to the file (`No prompt, file path or command in <n> sessions ... matched
"<query>".`), with no hits table.

### Activity timeline across agents (`timeline`)

`timeline` looks across every agent's sessions recorded for a folder and lays them out by day,
oldest first: each session's time range, agent, title, prompt count, files changed and commands,
with a marker when it overlapped another agent's session. `--days N` keeps sessions that were
running in the last N days, `--agent <a>` keeps one agent's sessions, `--html <file>` writes the
same timeline as one self-contained HTML page you can open (inline CSS, no scripts, no external
requests, every value escaped, print-friendly), `--md <file>` writes it as Markdown, and `--json`
prints the same data for scripts; give one of `--html`, `--md` and `--json`.

```sh
node <clone>/backend/dist/index.js timeline . --days 7
node <clone>/backend/dist/index.js timeline . --days 7 --html timeline.html   # one page to open or print
node <clone>/backend/dist/index.js timeline . --days 7 --md timeline.md       # the same as Markdown
node <clone>/backend/dist/index.js timeline . --agent claude-code --json
```

```text
Activity timeline in my project: 3 sessions over 2 days, oldest first.

2026-12-15  (2 sessions)
  10:05–10:10  Claude Code  2 prompts, 1 file changed, 1 command  [overlap: Codex]  1 file edited in src/api
  10:08–10:15  Codex        1 prompt, 1 file changed, 0 commands  [overlap: Claude Code]  1 file edited in lib

2026-12-17  (1 session)
  09:01        Claude Code  1 prompt, 1 file changed, 0 commands  1 file edited in (top level)

Files changed = files edited in the folder plus files its shell commands changed (from git).
Overlap = another agent's session ran at the same time. Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter).
```

_(Synthetic sessions, not a real project.)_ A session is grouped under the local day it started,
and two sessions overlap when their intervals intersect and their agents differ (among the
sessions shown, so `--agent` hides other agents' overlaps). `filesChanged` is files edited in the
folder plus files its shell commands changed (from git); a session with no prompt count for its
agent shows `prompts -` and `null` in JSON. It carries the same privacy as `sessions`: counts,
times, areas and the agent's title or one made from the edits, never a prompt, a command line or
file contents.

The HTML page (`--html <file>`) has a title with the folder, agent filter and window, a summary
line (sessions, days, agents, prompts, files changed, commands and overlapping sessions), a
section per day with its sessions table (time, agent, prompt count, files changed, commands,
overlap and title) and the files touched that day, then the notes and footer. It loads nothing:
CSS inline and allowed by SHA-256 hash in a Content-Security-Policy (`default-src 'none'`), no
script tag and no URL, every value escaped (a file named `src/<script>alert(1).ts` is written
`src/&lt;script&gt;alert(1).ts`), and a print stylesheet (white page, 16 mm margin, rows kept
whole). The Markdown (`--md <file>`) has the same sections as tables. Both render the data
`buildTimeline` already built: the only extra read is the file list (`paths: true`) for the files
touched each day, so `--json` and the terminal text are unchanged. Titles, file paths and the
folder pass `scrub`: tokens and keys masked, the home folder written `~`; prompt text and command
lines are never included. `--html` and `--md` write a `Wrote <file> (... KB)` note and cannot be
combined with `--json` (`--json, --html and --md each write the timeline; use one.`). An empty
timeline still writes its message to the file (`No agent sessions found for <folder>[ for
<Agent>][ in the last N days].`), with no day sections.

### Activity stats per agent (`stats`)

`stats` sums the same sessions per agent: sessions, prompts, files changed, commands, active
days, first and last activity and average session length, with a totals line and the busiest
agent. `--days N` and `--agent <a>` filter the sessions the same way as `timeline`, and `--json`
prints the same numbers for scripts.

```sh
node <clone>/backend/dist/index.js stats . --days 7
node <clone>/backend/dist/index.js stats . --agent claude-code --json
```

```text
Activity stats in my project: 3 sessions across 2 agents.

  agent        sessions  prompts  files changed  commands  active days  first activity    last activity     avg session
  Claude Code         2        3              2         2            2  2026-12-15 10:05  2026-12-17 09:04  4 min
  Codex               1        1              1         0            1  2026-12-15 10:08  2026-12-15 10:15  7 min
  Total               3        4              3         2            2  2026-12-15 10:05  2026-12-17 09:04  5 min

Busiest agent: Claude Code (2 sessions, 3 prompts, 2 files changed, 2 commands).
Files changed = files edited in the folder plus files its shell commands changed (from git).
Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent's reader does not. Active days are distinct local days sessions started on.
```

_(Synthetic sessions, not a real project.)_ The totals are the sum of the agent rows (active days
are distinct local days, so they are a union, not a sum); the average session length is the mean
of the sessions' `end - start`, and a session's first/last activity is the span of its recorded
events. The busiest agent has the most sessions (ties: more files changed, then commands, then
agent name). Prompts are `-` / `null` for agents whose reader does not count them, and totals
prompts are `null` when none of the agents shown count them. An empty folder prints
`No agent sessions found for <folder>.` (JSON: `total: 0`, `agents: []`, `busiestAgent: null`).
It carries the same privacy as `sessions` and `timeline`: counts and times only, never a prompt,
a command line, a file path or a title.

### When your agents work (`heatmap`)

`heatmap` answers when your agents are active: over the last N days (30 by default) it counts the
folder's sessions by the local weekday (Mon-Sun) and hour of day (00-23) of each session's start,
as a 7x24 grid with a scale legend (`·` for 0, then four shades by quartile of the busiest cell),
totals per weekday (the column on the right) and per hour (the row at the bottom), and the
busiest hour and weekday. `--days N` and `--agent <a>` filter the sessions the same way as
`timeline` and `stats`, and `--json` prints the same data for scripts. It reuses the existing
session scan (`listSessions`): no new queries.

```sh
node <clone>/backend/dist/index.js heatmap . --days 30
node <clone>/backend/dist/index.js heatmap . --agent codex --days 7 --json
```

```text
Activity heatmap in my project in the last 30 days: 18 sessions by weekday and hour (local time).

        00 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 20 21 22 23  Total
  Mon   ·  ·  ·  ·  ·  ·  ·  ·  ·  ▓  █  ·  ·  ·  ░  ·  ·  ·  ·  ·  ·  ·  ·  ·       8
  Tue   ·  ·  ·  ·  ·  ·  ·  ·  ·  ▒  ·  ▒  ·  ·  ·  ░  ·  ·  ·  ·  ·  ·  ·  ·       5
  Wed   ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ░  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·       1
  Thu   ·  ·  ·  ·  ·  ·  ·  ·  ·  ░  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·       1
  Fri   ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ▒  ·  ·  ·  ·  ·  ·  ·       2
  Sat   ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·       0
  Sun   ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ░  ·  ·       1
  Total  0  0  0  0  0  0  0  0  0  6  5  2  0  0  1  1  2  0  0  0  0  1  0  0     18

Scale: · 0  ░ 1  ▒ 2  ▓ 3  █ 4
Busiest hour: 09:00 (6 sessions).
Busiest weekday: Monday (8 sessions).
Each session counts once at its local start time; sessions running in the last 30 days are counted. Counts and times only; never prompts, titles, file paths or commands.
```

_(Synthetic sessions, not a real project.)_ The session scan records each session's start and
end, not its prompts' timestamps, so the unit is sessions: each session counts once, at its local
start time. A session is kept when it was running inside the window (`[now - days, now]`), the
same way as `timeline` and `stats`; an empty window prints `No activity in the last N days.` and
exits 0. Weekdays are Monday first (`0` = Monday ... `6` = Sunday in JSON) and hours are local
(`0`-`23`). A cell's shade is `0` for none, else `ceil(count * 4 / max)` — the four quartiles of
the busiest cell — and the legend labels the counts each shade covers. The busiest hour and
weekday are the largest totals (ties go to the earliest hour or weekday). `--json` prints
`{ windowDays, from, to, agent, unit, max, cells, totals }`: `agent` is `"auto"` or one agent id,
`unit` is `"sessions"`, `max` is the busiest cell's count, `cells` lists only non-zero cells as
`{ weekday, hour, count }` in weekday then hour order, and `totals` is `{ byWeekday: [7],
byHour: [24], total }`; `from` and `to` are Unix ms. Privacy is the same as `stats`: counts and
times only — never prompts, titles, file paths or commands.

### The files agents edited most (`files`)

`files` ranks the files edited in a folder across its sessions: how many times edit tools changed
each file, how many sessions touched it, and the path, most edits first. Ties go to the most
recently edited file. `--limit <n>` lists at most that many files (20 by default); `--days N`
keeps sessions that were running in the last N days and `--agent <a>` one agent's, the same way
as `timeline` and `stats`; `--json` prints the same list as an array for scripts.

```sh
node <clone>/backend/dist/index.js files . --days 7
node <clone>/backend/dist/index.js files . --agent codex --limit 5 --json
```

```text
Files edited most in my project: 4 files across 4 sessions.

  #  edits  sessions  path
  1      3         3  src/api/a.ts
  2      2         2  lib/x.ts
  3      2         2  README.md
  4      1         1  src/util.ts

Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).
Ranked by edits; ties: most recently edited first. Paths and counts only.
```

_(Synthetic sessions, not a real project.)_ Files changed only by shell commands (from git) are
not counted: the edits and sessions are the ones a recap keeps for the files an agent edited in
the folder. A file's `lastEdited` (Unix ms) is its latest edit in the sessions shown; when a
transcript records no edit time, the session's end stands in. An empty folder (no sessions with
the filter) prints `No agent sessions found for <folder>.` (with `for <Agent>` / `in the last N
days` when filtered) and `[]` in JSON; sessions that edited no files print `No files edited in
<folder> (N sessions).` Privacy: file paths, counts and the last edit time only — never a
prompt, a title, a command line or a file's contents; secrets are masked and a home folder is
written `~` (as in the export). `--json` prints an array of `{ path, edits, sessions, added,
removed, created, deleted, test, lastEdited }`, in the same order as the table.

### Who touched a file, and when (`file-history`)

`file-history` answers "who touched this file, and when": for a file path (or a basename, or a
directory prefix), every session across agents recorded for the folder that touched it, oldest
first. Each session shows its time, agent, title and id, whether the file was edited in the
folder (with the edit count), read there but never edited (`read only`), or changed by a shell
command (from git), and the session's recorded prompt when it names the file. `--folder <dir>`
picks the folder (default: here), `--agent <a>` keeps one agent's sessions, and `--json` prints
the structured object.

```sh
node <clone>/backend/dist/index.js file-history src/api/a.ts
node <clone>/backend/dist/index.js file-history a.ts --folder . --agent codex --json
node <clone>/backend/dist/index.js file-history src/api        # every file under the prefix
```

```text
File history for src/api/a.ts in my project: 3 sessions, 2 agents, first touched 2026-12-15 10:02, last touched 2026-12-17 10:12.

  1. 2026-12-15 10:02  Claude Code  edited (2 edits)  aaaa1111-claude-a  "2 files edited in src, docs"
     prompt: Please update a.ts and fix the login flow
  2. 2026-12-16 09:01  Claude Code  read only         cccc3333-claude-c  "no edits; 2 files read"
  3. 2026-12-17 10:08  Codex        edited (1 edit)   019c0000-codex-b   "2 files edited in src/api, src"
     prompt: refactor a.ts to use the new API

Touched = edited in the folder, read there but never edited (read only), or changed by a shell command (from git).
Prompts are each session's recorded prompt (its first, like sessions --prompts and search), shown only when it names the file; secrets masked.
```

_(Synthetic sessions, not a real project.)_ The path given matches a file's full path suffix
(`api/a.ts`, `src/api/a.ts`), its basename (`a.ts`, case-sensitive) or a directory prefix
(`src/api`, `src/api/`: every file under it). What a session "touched" is what a recap keeps: the
files its edit tools changed (`edited`), the files it read in the folder but never edited
(`read only`), and the files its shell commands changed from git (`changed by a command`; files
changed only by commands are not counted outside a git repository). A reader keeps only a
session's first prompt (the one `sessions --prompts` and `search` show), so that is the prompt
checked for the file's name; it is masked, collapsed and cut to ~100 characters, and shown only
when it mentions a matched file. A directory prefix lists the matched files per session when
there is more than one. The summary line gives the session and agent counts and the first and
last touched time (the earliest session start and the latest session end). A path no session
touched prints `No session touched <path> in <folder>.` (JSON: `total: 0`, `agents: []`,
`firstTouched: null`, `lastTouched: null`, `sessions: []`) and exits 0. Privacy: counts, times,
titles and file paths only, plus the masked prompt snippet; secrets are masked and the home
folder is written `~` (in the path asked for, the titles, the prompts and the file paths).
`--json` prints `{ root, path, agent, total, agentCount, agents, firstTouched, lastTouched,
sessions, ms }`, each session `{ id, agent, start, end, title, action, edits?, added?, removed?,
created?, deleted?, lastEdited?, files, prompts }`, oldest first.

### Export a recap or a folder digest (`export`)

_A JSON document saved with `--json` can be rendered again later with
[`vibe-atlas import`](#import-a-saved-json-export-import)._

`export` writes one file you can open: with a session (`latest`, a number from `sessions`, or an
id prefix) that session's recap, the same content `recap` and `session_recap` give; with no
session, the folder's activity overview. `--folder <dir>` picks the folder (default: here),
`--agent <name>` keeps one agent's sessions, and `--json` prints the same data for scripts.
Without a file flag it prints Markdown to stdout; `--md <file>` writes Markdown and `--html
<file>` one self-contained HTML page (inline CSS, no scripts, no external request, every value
escaped, a print stylesheet).

```sh
node <clone>/backend/dist/index.js export latest --folder . --html recap.html   # one session's recap
node <clone>/backend/dist/index.js export abcd1234 --folder . --md recap.md    # the same as Markdown
node <clone>/backend/dist/index.js export --folder . --html digest.html        # the folder's activity overview
node <clone>/backend/dist/index.js export --folder . --agent codex --json      # the overview as JSON
```

A session export, Markdown (`export latest --folder .`):

```text
# Claude Code session aaaa1111 in my-repo

**2026-12-19 09:01 UTC → 09:06 UTC (5 min)** · 7 tool calls · 2 shell commands.

Edited **3** files (+5 −1) · 2 new · outside the folder **1** · worth a look **4**.

Read 1 file (src 1), 0 searches, 2 shell commands.

## Worth a look (4)

- `../outside.txt` (outside this folder)
- `config/.env` (environment / secrets file)
- 1 command: pipes a download into a shell
- 1 command: force push

## Before you trust it (5 to look at)

| | Check | Answer |
|---|---|---|
| **Look** | Tests passed after the last code edit | No test command ran in the session, and 2 code files changed. |
| **Look** | No risky commands | pipes a download into a shell (1); force push (1). |

## Edited files (3)

| File | Added | Removed | Notes |
|---|--:|--:|---|
| `src/app.ts` | 2 | 1 |  |
| `config/.env` | 2 | 0 | new; environment / secrets file |
| `src/<script>alert(1).ts` | 1 | 0 | new |
```

_(Synthetic sessions, not a real project.)_ What the session touched: the edits with line counts
and notes (new, deleted, test, flags), the files its shell commands changed (from git), edits
outside the folder, what is worth a look and the risky commands, the "Before you trust it"
checklist, the areas and the read counts. The folder digest (no session) has the agents table
from `stats` (sessions, prompts, files changed, commands, active days, first and last activity,
average session length, a totals row and the busiest agent), the sessions (when, how long, which
agent, counts and folders), the files edited across the sessions (sessions, edits, lines, notes)
and the hotspots (`rankHotspots` from the scan: lines, churn, language). An empty folder (no
sessions with the filter) prints `No agent sessions found for <folder>.` and any hotspots; JSON
has `empty: true`, zero totals, `agents: []`, `sessions: []`, `files: []`.

The HTML is one file that loads nothing: CSS inline, allowed by hash in a
Content-Security-Policy (`default-src 'none'`), no script tag at all, every string escaped (a
file named `src/<script>alert(1).ts` is written `src/&lt;script&gt;alert(1).ts`), and a print
stylesheet (white page, 16 mm margin, rows kept whole).

Privacy is the recap exports': paths inside the folder relative, a home folder `~`, anywhere
else relative to the folder (a Windows path on another drive or UNC share as `<D:>/...`); counts,
flags, reasons and times. Never a prompt, a title the agent
gave the session, a line of a file, a tool output, a command line or a search pattern; secrets
masked and the home folder written `~` in every string, JSON included. A risky command is named
by what it does ("1 command: force push"), never by its command line.

`--json` prints the structured form: for a session `{ kind: "session", version, generatedAt,
folder, title, source, agentName, session: { id, start, end, durationMs, toolCalls, subagents,
commands, failedCommands, failedEdits }, edited, byCommands, outside, touched: { areas, reads,
added, removed }, worthALook, review, notes }`, each file row `{ path, added, removed, edits,
created, deleted, test, risk?, committedOrUndone?, committed?, byRule? }`, each flag `{ kind:
"file" | "command", path, reason, count? }` (`path: null` for a command); for the folder `{ kind:
"overview", version, generatedAt, folder, agent, empty, stats: { total, agents, totals,
busiestAgent }, sessions, files, hotspots, codebase }`.
### Activity digest across agents (`digest`)

`digest` is the period report: what happened across every agent's sessions in a folder over the
last N days (7 by default), oldest first. Each day lists its sessions (time range, agent, title,
prompt count, files changed and commands) and the files touched that day; then come the totals per
agent for the period and the top files (most sessions first). `--days N` and `--agent <a>` filter
it the same way as `timeline` and `stats`. `--html <file>` writes the same digest as one
self-contained HTML page you can open (inline CSS, no scripts, no external requests, every value
escaped, print-friendly), `--md <file>` writes it as Markdown, and `--json` prints the same data
for scripts; give one of the three.

```sh
node <clone>/backend/dist/index.js digest . --days 7
node <clone>/backend/dist/index.js digest . --days 7 --html digest.html   # one page to open or print
node <clone>/backend/dist/index.js digest . --days 7 --md digest.md       # the same as Markdown
node <clone>/backend/dist/index.js digest . --agent claude-code --json
```

```text
Activity digest in my project in the last 7 days: 4 sessions over 3 days by 2 agents.

## 2026-12-15 (2 sessions)
- 10:05–10:10  Claude Code  2 prompts, 2 files changed, 1 command  2 files edited in src/api, (top level)
- 10:08–10:15  Codex        1 prompt, 2 files changed, 0 commands  2 files edited in lib, src/api
Files touched: README.md, lib/x.ts, src/api/a.ts

## 2026-12-16 (1 session)
- 09:01–09:04  Claude Code  1 prompt, 2 files changed, 1 command  2 files edited in src/api, (top level)
Files touched: README.md, src/api/a.ts

## 2026-12-17 (1 session)
- 11:00–11:05  Codex        1 prompt, 2 files changed, 0 commands  2 files edited in lib, src
Files touched: lib/x.ts, src/util.ts

## Totals by agent
- Claude Code: 2 sessions, 3 prompts, 4 files changed, 2 commands
- Codex: 2 sessions, 2 prompts, 4 files changed, 0 commands
- Total: 4 sessions, 5 prompts, 8 files changed, 2 commands

## Top files
- src/api/a.ts: 3 sessions (Claude Code, Codex)
- README.md: 2 sessions (Claude Code)
- lib/x.ts: 2 sessions (Codex)
- src/util.ts: 1 session (Codex)

Files touched = files edited in the folder plus files its shell commands changed (from git).
Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent's reader does not. Days are local days sessions started on.
```

_(Synthetic sessions, not a real project.)_ A session is grouped under the local day it started, and
a file is touched when a session edited it in the folder or its shell commands changed it (from
git) — the same set `sessions` and `timeline` count as files changed. `touches` counts the sessions
that touched a file (a session counts once per file); `agents` lists the agents that did. The
per-agent totals and the totals are the same `stats` rows, so they sum: `totals` is the sum of the
agent rows, and the sessions, files changed, commands and prompts across the days equal `totals`.
`windowDays` is 7 unless `--days` is given; `from` and `to` are the window's Unix ms bounds. An
empty folder prints `No agent sessions found for <folder> in the last 7 days.` (JSON: `total: 0`,
`days: []`, `agents: []`, `topFiles: []`).

The HTML page (`--html <file>`) has a title with the folder and period (and the agent filter when
given), a summary line, a section per day with its sessions table (time, agent, prompt count,
files changed, commands, title) and the files touched that day, the per-agent totals table with
its Total row, and the top files table. It loads nothing: CSS inline and allowed by SHA-256 hash
in a Content-Security-Policy (`default-src 'none'`), no script tag and no URL, every value
escaped (a file named `src/<script>alert(1).ts` is written `src/&lt;script&gt;alert(1).ts`), and
a print stylesheet (white page, 16 mm margin, rows kept whole). The Markdown (`--md <file>`) has
the same sections as tables. Both render the data `buildDigest` already built (no extra queries)
and write a `Wrote <file> (... KB)` note. `--html` and `--md` cannot be combined with `--json`
(`--json, --html and --md each write the digest; use one.`).

Privacy is the same: counts, times, titles and file paths only — never prompt text, file
contents or a command line; tokens and keys are masked and the home folder is written `~` in
titles and paths.

### One folder report (`report`)

`report` is the folder's activity in one place: over the last N days (30 by default) it shows the
header (folder, period, agent filter), the totals per agent, the day-by-day timeline (sessions
per day, oldest first), the top files and the sessions list (time, agent, title, prompt count,
files changed, commands). It reads the folder's sessions once and runs the same `buildStats`,
`buildTimeline` and `buildDigest` builders as `stats`, `timeline` and `digest` over them, so the
four sections agree with those reports (no new queries). `--days N` and `--agent <a>` filter
every section the same way.

Markdown goes to stdout by default; `--md <file>` writes it to a file, `--html <file>` writes one
self-contained HTML page (inline CSS, no scripts, no external requests, every value escaped,
print-friendly), and `--json` prints the combined object for scripts; give one of `--html`,
`--md` and `--json`.

```sh
node <clone>/backend/dist/index.js report . --days 30
node <clone>/backend/dist/index.js report . --days 30 --html report.html   # one page to open or print
node <clone>/backend/dist/index.js report . --days 30 --md report.md       # the same as Markdown
node <clone>/backend/dist/index.js report . --agent codex --json
```

```text
# Activity report in my project in the last 30 days

4 sessions over 3 days by 2 agents · 5 prompts · 8 files changed · 2 commands.

## Totals by agent

| Agent | Sessions | Prompts | Files changed | Commands | Active days | Avg session |
|---|--:|--:|--:|--:|--:|--:|
| Claude Code | 2 | 3 | 4 | 2 | 2 | 4 min |
| Codex | 2 | 2 | 4 | 0 | 2 | 6 min |
| **Total** | **4** | **5** | **8** | **2** | **3** | **5 min** |

## Timeline

| Date | Sessions | Agents | Prompts | Files changed | Commands |
|---|---:|---|---:|---:|---:|
| 2026-12-15 | 2 | Claude Code, Codex | 3 | 4 | 1 |
| 2026-12-16 | 1 | Claude Code | 1 | 2 | 1 |
| 2026-12-17 | 1 | Codex | 1 | 2 | 0 |

## Top files

| # | File | Sessions | Agents |
|--:|---|--:|---|
| 1 | `src/api/a.ts` | 3 | Claude Code, Codex |
| 2 | `README.md` | 2 | Claude Code |
| 3 | `lib/x.ts` | 2 | Codex |
| 4 | `src/util.ts` | 1 | Codex |

## Sessions

| Time | Agent | Title | Prompts | Files changed | Commands |
|---|---|---|---:|---:|---:|
| 2026-12-15 10:05–10:10 | Claude Code | 2 files edited in src/api, (top level) | 2 | 2 | 1 |
| 2026-12-15 10:08–10:15 | Codex | 2 files edited in lib, src/api | 1 | 2 | 0 |
| 2026-12-16 09:01–09:04 | Claude Code | 2 files edited in src/api, (top level) | 1 | 2 | 1 |
| 2026-12-17 11:00–11:05 | Codex | 2 files edited in lib, src | 1 | 2 | 0 |

Files touched = files edited in the folder plus files its shell commands changed (from git).
Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent's reader does not. Days are local days sessions started on.

---

Made with `vibe-atlas report` 0.1.0 on 2026-12-18. Paths, counts, times and titles only: no prompts, file contents or command lines; tokens and keys masked; the home folder written `~`.
```

_(Synthetic sessions, not a real project.)_ The totals per agent are the `stats` rows (sessions,
prompts, files changed, commands, active days, average session length), with a Total row; the
timeline is the `timeline` days (sessions, agents, prompts, files changed and commands per day);
the top files are the `digest`'s `topFiles` (most sessions first, ties by path); the sessions
list is every session in the period, oldest first, with its local date and time range. An empty
folder prints `No agent sessions found for <folder> in the last 30 days.` and no tables (JSON:
`total: 0`, `stats.agents: []`, `timeline.days: []`, `topFiles: []`, `sessions: []`).

The HTML page has the same four sections as tables: title with the folder, period and agent
filter, a summary line, Totals by agent, Timeline, Top files and Sessions. It loads nothing: CSS
inline and allowed by SHA-256 hash in a Content-Security-Policy (`default-src 'none'`), no script
tag and no URL, every value escaped (a file named `src/<script>alert(1).ts` is written
`src/&lt;script&gt;alert(1).ts`), and a print stylesheet (white page, 16 mm margin, rows kept
whole). `--html` and `--md` write a `Wrote <file> (... KB)` note and cannot be combined with
`--json` (`--json, --html and --md each write the report; use one.`). The JSON is the combined
object: `{ root, agent, windowDays, from, to, total, stats, timeline, topFiles, sessions, ms }`.

Privacy is the same as `digest`: counts, times, titles and file paths only — never prompt text,
file contents or a command line; tokens and keys are masked and the home folder is written `~` in
the folder name, titles and paths.

### Files two or more agents worked on (`overlaps`)

`overlaps` answers "where did parallel agents step on each other's files?" Over the last N days
(30 by default) it finds every file touched by at least `--min-agents` different agents (2 by
default, 2-10) and ranks them by how many agents touched the file, then by how many sessions
touched it (ties: path). For each file it shows the agents, each agent's session count and
first/last touch time, the file's own first and last touch, and an `overlapping` flag: true when
two different agents' sessions that touched the file ran at the same time, or touched within the
same hour of each other — a hint that the two agents may have collided on it. `--days N` sets
the window the same way as `digest` and `report`; `--json` prints the whole object for scripts.
It reuses the existing session scan: the files are the paths `listSessions` already builds for
the digest (files edited in the folder plus files its shell commands changed, from git).

```sh
node <clone>/backend/dist/index.js overlaps . --days 30
node <clone>/backend/dist/index.js overlaps . --days 7 --min-agents 3
node <clone>/backend/dist/index.js overlaps . --json
```

```text
Files touched by 2+ agents in my project in the last 30 days.

2 files touched by 2+ agents, 1 overlapping.

  #  agents  touches  overlap  first             last              path
  1       2        3  yes      2026-12-15 10:05  2026-12-16 09:04  src/api/a.ts
  2       2        2  no       2026-12-15 10:05  2026-12-17 11:05  README.md

Agents per file:
  src/api/a.ts  [overlap]
    Claude Code: 2 sessions, 2026-12-15 10:05 – 2026-12-16 09:04
    Codex: 1 session, 2026-12-15 10:08 – 2026-12-15 10:15
  README.md
    Claude Code: 1 session, 2026-12-15 10:05 – 2026-12-15 10:10
    Codex: 1 session, 2026-12-17 11:00 – 2026-12-17 11:05

Files touched = files edited in the folder plus files its shell commands changed (from git).
Overlapping = two agents' sessions that touched the file ran at the same time or within the same hour.
Ranked by number of agents, then sessions that touched the file. Paths and counts only.
```

_(Synthetic sessions, not a real project.)_ Touch times are local (`YYYY-MM-DD HH:MM`): an
agent's first touch is the start of its earliest session that touched the file, and its last
touch is the end of the latest one; the file's first and last touch are the earliest start and
latest end across all agents. "Within the same hour" means a gap of at most one hour between
two sessions' intervals (an interval that intersects already overlaps). A file touched by the
same agent in several sessions counts those sessions, not extra agents. With no such file the
command prints `no file was touched by 2+ agents in the last N days` (the threshold and window
in place; no trailing period). `--json` prints `{ root, windowDays, minAgents, from, to, total,
files, fileCount, overlappingCount, ms }` where each file is `{ path, agents, agentCount,
touches, firstTouch, lastTouch, overlapping }` and each agent entry is `{ agent, sessions,
firstTouch, lastTouch }`; times are Unix ms and `total` is the sessions in the period. Privacy
is the same as `digest`: file paths, agent names, counts and times only — never prompts, titles,
file contents or command lines; secrets are masked and the home folder is written `~`.

### Compare two folders (`compare-folders`)

`compare-folders` puts two folders' agent activity side by side over the last N days (30 by
default): for each folder its sessions, prompts, files edited, commands, active days and the
agents seen (with session counts), then the differences — `A - B` for each metric and which
folder is larger (`A`, `B`, or `-` when equal or not counted) — and the files edited in both
folders (the shared files, with how many sessions in each folder edited them). Folders can be
relative or absolute paths (`~` is the home folder); `--folder <dir>` resolves relative folders
against it. A folder that does not exist is an error (exit 1); a folder with no sessions in the
period is shown as zeros, not an error. `--days N` sets the window the same way as `stats` and
`files`; `--json` prints the whole object for scripts. It reuses the existing session scan
(`listSessions` with prompt counts and edited files) and `buildStats`: no new queries.

```sh
node <clone>/backend/dist/index.js compare-folders web api --days 30
node <clone>/backend/dist/index.js compare-folders web api --days 7 --json
```

```text
Comparing A and B in the last 30 days.
  A  ~/projects/web
  B  ~/projects/api

  metric        A  B  delta  larger
  sessions      4  2     +2  A
  prompts       3  2     +1  A
  files edited  6  3     +3  A
  commands      5  1     +4  A
  active days   3  1     +2  A

Agents seen
  A  Claude Code 3, Codex 1
  B  Claude Code 1, Codex 1

Shared files (edited in both folders): 2
  sessions A  sessions B  path
           2           1  src/api/a.ts
           1           1  README.md

Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).
Deltas are A - B; larger names the folder with more, "-" when equal or not counted. Counts and file paths only; the home folder is written ~.
```

_(Synthetic sessions, not a real project.)_ "Files edited" is the files the agents' edit tools
changed in each folder (distinct paths; files changed only by shell commands are not counted, as
in `files`), and the shared files are the paths edited in both folders. Agents are listed busiest
first (sessions, then files changed, commands, name), as in `stats`; prompts are `-` (and the
delta `-`) when a folder's sessions come from agents whose readers do not count prompts. The
folder names are shown with the home folder as `~`. `--json` prints `{ a, b, delta, sharedFiles,
windowDays, from, to }`: each side is `{ folder, sessions, prompts, filesEdited, commands,
activeDays, agents: [{ agent, sessions }] }`, `delta` is `{ sessions, prompts, filesEdited,
commands, activeDays, larger: { sessions, prompts, filesEdited, commands, activeDays } }` (numbers
are A minus B; `larger` is `"a"`, `"b"` or `null`), and each shared file is `{ path, sessionsA,
sessionsB }`; times are Unix ms. Privacy is the same as `stats`: counts, agent names and file
paths only — never prompts, titles, command lines or file contents; secrets are masked and the
home folder is written `~`.

### The shell commands your agents ran most (`commands`)

`commands` answers "which shell commands do my agents reach for?" Over the last N days (30 by
default) it counts the shell commands the folder's sessions recorded — the run tool calls
`listSessions` already reads for `search` — and groups them by the command's first word (the
program name; leading `NAME=value` environment assignments are skipped, so
`API_KEY=... npm test` counts as `npm`). For each program it shows how many times it ran, how
many sessions ran it, and one example command line: the most frequent line for that program
(ties: the one seen first), masked like search's snippets — secrets masked in the whole line and
the home folder written `~` — and cut to 90 characters. Programs are ranked by count, then name;
`--limit <n>` lists the top N (1-100, default 20); `--days N` and `--agent <name>` filter the
window and the agent as `stats` and `files` do; `--json` prints the whole object for scripts.

```sh
node <clone>/backend/dist/index.js commands . --days 30
node <clone>/backend/dist/index.js commands . --days 7 --agent codex --limit 5
node <clone>/backend/dist/index.js commands . --json
```

```text
Top commands in web in the last 30 days: 9 commands.

  #  program  count  sessions  example
  1  npm          4         3  npm test
  2  git          3         3  git status --short
  3  bun          1         1  bun test
  4  ls           1         1  ls -la ~/projects/web

Grouped by the command's first word (the program name, after leading NAME=value assignments); ranked by count, then name.
Examples are masked: secrets are masked and the home folder is written ~. 4 programs shown.
```

_(Synthetic sessions, not a real project.)_ A session counts once per program however many times
it ran it; `count` counts every recorded command. With no commands in the period the command
prints `No commands in the last N days.` and exits 0. `--json` prints `{ windowDays, from, to,
agent, total, commands: [{ program, count, sessions, example }] }`, where times are Unix ms and
`total` is every command counted in the window (including programs past `--limit`). Privacy:
counts and one masked example per program only — never prompts, titles, file contents or other
commands' arguments; program names are masked the same way (a script under the home folder shows
as `~/...`).

### This week at a glance (`weekly`)

`weekly` answers "how did the week go?" in one screen. Over the last N days (7 by default, or
`--days N`) it summarizes the folder's sessions without listing a single session: sessions per
day, the agents seen, the files touched, the top commands and the week's highlights. It reads
the same sessions as `digest` and `stats` (sessions whose interval intersects the window, grouped
under the local day they started) and the same shell commands `commands` ranks, so the numbers
agree with those commands; `--days N`, `--agent <name>` and `--json` work as they do there.
`--html <file>` writes one self-contained page to open (inline CSS by hash in a
Content-Security-Policy, no scripts, loads nothing, print-friendly) and `--md <file>` writes
Markdown; `--json`, `--html` and `--md` each write the whole summary, so give one.

```sh
node <clone>/backend/dist/index.js weekly . --days 7
node <clone>/backend/dist/index.js weekly . --agent codex --json
node <clone>/backend/dist/index.js weekly . --html weekly.html
```

```text
Weekly activity in web in the last 7 days: 5 sessions over 3 days by 2 agents.

By day
  date        day  sessions  agents              prompts  files touched  commands  active
  2026-12-15  Tue         2  Claude Code, Codex        3              3         2  17 min
  2026-12-16  Wed         2  Claude Code               1              1         1  10 min
  2026-12-17  Thu         1  Codex                     1              2         1  5 min
  Total                   5  2                         5              4         4  32 min

Agents seen
  agent        sessions  days  prompts  files touched  commands
  Claude Code         3     2        3              2         3
  Codex               2     2        2              3         1

Files touched: 4 files
  sessions  agents              path
         3  Claude Code, Codex  src/a.ts
         2  Claude Code         README.md
         1  Codex               gen/out.ts
         1  Codex               lib/x.ts

Top commands: 4 commands, top 2 programs
  #  program  count  sessions  example
  1  npm          3         2  npm test
  2  git          1         1  git status

Highlights
  Busiest day: 2026-12-15 (Tue), 2 sessions.
  Busiest weekday: Tuesday, 2 sessions.
  Busiest hour: 10:00, 2 sessions.
  Busiest agent: Claude Code, 3 sessions.
  Top command: npm, 3 runs.
  Top file: src/a.ts, 3 sessions.
  Longest session: Claude Code, 10 min, "Edited src/a.ts".

Files touched = files edited in the folder plus files its shell commands changed (from git); a file is counted once per day and once in the period's total.
Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent's reader does not. Days are local days sessions started on; hours are local time.
Command examples are masked (secrets masked, the home folder written ~); counts and one example per program, cut to 90 characters.
```

_(Synthetic sessions, not a real project.)_ **By day** has one row per local day with sessions
(oldest first) plus a `Total` row: sessions, the agents seen that day, prompts, distinct files
touched, commands and active time (the sum of the day's session lengths). **Agents seen** is per
agent, busiest first (sessions, then files changed, commands, agent id): sessions, active days,
prompts, files touched and commands. **Files touched** is the distinct files edited in the
folder plus files its shell commands changed (from git), and the ones touched by the most
sessions (top 5, showing the agents). **Top commands** is the `commands` ranking cut to 5
programs, with the count and one masked example each. **Highlights** picks the busiest day
(ties: earliest), busiest weekday and hour of session starts (ties: earliest), the busiest agent,
the top command and file, and the longest session (ties: earliest start, then id); its title is
masked. With no sessions in the window the text prints `No agent sessions found for <folder>[ for
<Agent>] in the last N days.` and exits 0, and the JSON is zeroed with null highlights. `--json`
prints `{ root, agent, windowDays, from, to, total, days, agents, totals, commandsTotal,
topCommands, topFiles, highlights, ms }`: each day `{ date, weekday, sessions, agents, prompts,
filesChanged, filesTouched, commands, activeMs }` (`weekday` 0 = Monday, `prompts` null where no
reader counts them), each agent `{ agent, sessions, days, prompts, filesChanged, filesTouched,
commands }`, `totals` `{ sessions, prompts, filesChanged, filesTouched, commands, activeDays,
totalSessionMs, averageSessionLengthMs, firstActivity, lastActivity }`, `topFiles` `{ path,
touches, agents }`, `topCommands` `{ program, count, sessions, example }` (the first is
`highlights.topCommand`), and `highlights` `{ busiestDay, busiestWeekday, busiestHour,
busiestAgent, topCommand, topFile, longestSession }`. Privacy: counts, times, file paths,
program names and masked examples only, plus the longest session's title — never a prompt, file
contents or any other command line; paths, titles and examples are masked at build time (secrets
masked, the home folder written `~`) so text, JSON, Markdown and HTML all carry the masked
values; the HTML and Markdown folder name is scrubbed too.

### Compare two agents (`compare-agents`)

`compare-agents` puts two agents' activity side by side in one folder over the last N days (30 by
default): for each agent its sessions, prompts, files edited, commands, active days, tool calls
and average session length, plus the files it edited most (up to five, the top files), then the
differences — `A - B` for each metric and which agent is larger (`A`, `B`, or `-` when equal or
not counted) — and the files edited by both agents (the shared files, with how many sessions of
each agent edited them). `<A>` and `<B>` are agent ids (`claude-code`, `codex`, `gemini`, ...) or
names (`Claude Code`, `Codex`, ...), in any case; an unknown agent is an error (exit 1) that
lists the valid ones. `[folder]` is the folder to read (default: the current folder; `~` is the
home folder); a folder that does not exist is an error, and an agent (or a folder) with no
sessions in the period is shown as zeros. `--days N` sets the window the same way as `stats`
and `files`; `--json` prints the whole object for scripts. It reuses the existing session scan
(`listSessions` with prompt counts and edited files) and `buildStats`: no new queries.

```sh
node <clone>/backend/dist/index.js compare-agents claude-code codex --days 30
node <clone>/backend/dist/index.js compare-agents claude-code codex ~/projects/web --days 7 --json
```

```text
Comparing Claude Code (A) and Codex (B) in ~/projects/web over the last 30 days.
  A  Claude Code
  B  Codex

  metric            A      B   delta  larger
  sessions          2      1      +1  A
  prompts           2      1      +1  A
  files edited      3      2      +1  A
  commands          2      0      +2  A
  active days       2      1      +1  A
  tool calls        6      1      +5  A
  avg session   8 min  6 min  +2 min  A

Top files (ranked by sessions, then edits)
  A  Claude Code (3 files edited)
    sessions  edits  path
           2      2  src/a.ts
           1      1  README.md
           1      1  src/shared.ts
  B  Codex (2 files edited)
    sessions  edits  path
           1      1  src/a.ts
           1      1  src/shared.ts

Shared files (edited by both): 2
  sessions A  sessions B  path
           2           1  src/a.ts
           1           1  src/shared.ts

Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).
Deltas are A - B; larger names the agent with more, "-" when equal or not counted. Counts, agent names and file paths only; the home folder is written ~.
```

_(Synthetic sessions, not a real project.)_ "Files edited" is the files the agent's edit tools
changed in the folder (distinct paths; files changed only by shell commands are not counted, as
in `files`), and the shared files are the paths both agents edited. Prompts are `-` (and the
delta `-`) for an agent whose reader does not count them; tool calls are the agent's tool calls
summed, and the average session length is the mean of its sessions' start-to-end spans (`-`
with no sessions, as is its delta). Top files are the agent's files edited ranked by sessions,
then edits, then path; the shared files are ordered by sessions across the two agents, then
path. `--json` prints `{ a, b, delta, sharedFiles, windowDays, from, to }`: each side is `{
agent, label, sessions, prompts, filesEdited, commands, activeDays, toolCalls,
averageSessionLengthMs, topFiles: [{ path, sessions, edits }] }`, `delta` is `{ sessions,
prompts, filesEdited, commands, activeDays, toolCalls, averageSessionLengthMs, larger: {
sessions, prompts, filesEdited, commands, activeDays, toolCalls, averageSessionLengthMs } }`
(numbers are A minus B; `larger` is `"a"`, `"b"` or `null`; `prompts` and
`averageSessionLengthMs` are `null` when either side is `null`), and each shared file is `{
path, sessionsA, sessionsB }`; times are Unix ms. Privacy is the same as `stats`: counts, agent
names and file paths only — never prompts, titles, command lines or file contents; secrets are
masked and the home folder is written `~`.

### One agent's habits (`agent-report`)

`agent-report` answers "what are this agent's habits in this folder?" for one agent, over all
time (or the last N days with `--days`): its sessions, active days, prompts (where the reader
counts them), the files it edited (distinct) and the files it edited most, the shell commands it
ran most grouped by program (the command's first word; leading `NAME=value` assignments are
skipped) with one masked example each, the risky commands it ran — the ones a recap flags (push,
force push, reset --hard, recursive delete, publish, sudo, `curl | sh`, chmod 777, dropped table),
grouped by command and reason with how many times and in how many sessions each ran, masked and
cut to 90 characters — and its first and last activity. `<agent>` is an agent id (`claude-code`,
`codex`, `gemini`, ...) or a name (`Claude Code`, `Codex`, ...), in any case; an unknown agent is
an error (exit 1) that lists the valid ones. `[folder]` is the folder to read (default: the
current folder; `~` is the home folder); a folder that does not exist is an error, and an agent
with no sessions in the period prints `No <Agent> sessions found in <folder>.` and exits 0
(JSON: zeros). `--limit <n>` (1-100, default 10) caps each of the three lists (top files,
commands, risky commands) while the totals still count everything; `--days N` sets the window as
`stats` does; `--json` prints the whole object for scripts. Files, commands and risky commands
are read from the same one `listSessions` scan (prompt counts, edited files, command lines and
risky commands): no new queries.

```sh
node <clone>/backend/dist/index.js agent-report claude-code --days 30
node <clone>/backend/dist/index.js agent-report claude-code ~/projects/web --days 7 --limit 5
node <clone>/backend/dist/index.js agent-report Codex . --json
```

```text
Agent report for Claude Code in ~/projects/web in the last 30 days: 2 sessions.

  sessions        2
  active days     2
  prompts         3
  files edited    3
  commands        6
  first activity  2026-12-15 10:00
  last activity   2026-12-16 09:20

Files edited most: 3 files
  #  sessions  edits  path
  1         2      3  src/a.ts
  2         1      1  README.md
  3         1      1  lib/only-a.ts

Commands run most (grouped by program; 6 commands in all): 3 programs
  #  program     count  sessions  example
  1  npm             3         2  npm test
  2  git             2         2  git status
  3  ~/bin/tool      1         1  ~/bin/tool --flag

Risky commands (masked): 2
  #  count  sessions  command                       reason
  1      2         2  git push --force origin main  force push
  2      1         1  rm -rf ~/scratch/build        deletes recursively

Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).
Commands are grouped by their first word (the program name, after leading NAME=value assignments); ranked by count, then name. A risky command is one a recap flags (push, force push, reset --hard, recursive delete, publish, sudo, curl | sh, chmod 777, dropped table).
Examples and risky commands are masked: secrets are masked and the home folder is written ~. Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent's reader does not. Active days are distinct local days sessions started on.
```

_(Synthetic sessions, not a real project.)_ "Files edited" is the files the agent's edit tools
changed in the folder (files changed only by shell commands are not counted, as in `files`),
ranked by sessions, then edits, then path. Programs are ranked by count, then name, and each
example is the most frequent line for that program (ties: the one seen first), masked and cut to
90 characters. Risk is judged only on what the shell ran (a heredoc that only writes a file does
not count), and commands that never ran are skipped; a risky command's count is the recorded runs
and its sessions counts each session once per command and reason, ranked by count, then sessions,
then reason and command. `firstActivity` is the earliest session start in the period and
`lastActivity` the latest session end. `--json` prints `{ root (home as ~), agent, label,
windowDays (null for all time), from (null for all time), to, sessions, activeDays, prompts,
filesEdited, commands, firstActivity, lastActivity, limit, topFiles: [{ path, sessions, edits }],
topCommands: [{ program, count, sessions, example }], riskyCommands: [{ command, reason, count,
sessions }], riskyTotal, ms }`; times are Unix ms, `prompts` is `null` where the agent's reader
does not count them and `firstActivity`/`lastActivity` are `null` with no sessions. Privacy:
counts, times, file paths and masked command lines only — never prompt text, a title or a file's
content; secrets are masked and the home folder (in paths and command lines) is written `~`.

### Compare two sessions (`compare`)

`compare` puts two sessions of a folder side by side: agent, title, time range, prompt count,
files edited, files changed by commands (from git), commands run and risky commands (masked),
then the differences: files edited only in A, only in B and in both, files changed by commands the
same way, commands only in one, the prompt count difference, and whether one can be a
continuation of the other (same agent and same folder). Pick sessions the way `recap` does: a
number from `vibe-atlas sessions`, an id, an id prefix of 4+ characters or a transcript path;
`--folder <dir>` names the folder (default: the current one; in a subfolder it uses the nearest
folder above with sessions, as `recap` does), and `--json` prints `{ a, b, diff }` for scripts.

```sh
node <clone>/backend/dist/index.js compare 1 2 --folder .
node <clone>/backend/dist/index.js compare aaaa1111 bbbb2222 --folder . --json
```

```text
Comparing A and B in my project.

A  Claude Code session aaaa1111
   title              Add the parser
   folder             /Users/me/my-project
   time               2026-12-15 10:00–10:10 (10 min)
   prompts            2
   files edited       2
                      src/a-only.ts
                      src/shared.ts
   files by commands  2
                      cmd-a-only.txt
                      cmd-both.txt
   commands run       4
   risky commands     2
                      git push --force origin main  (force push)
                      rm -rf build  (deletes recursively)

B  Claude Code session bbbb2222
   title              Finish the parser
   folder             /Users/me/my-project
   time               2026-12-15 10:05–10:20 (15 min)
   prompts            1
   files edited       2
                      src/b-only.ts
                      src/shared.ts
   files by commands  2
                      cmd-b-only.txt
                      cmd-both.txt
   commands run       3
   risky commands     1
                      curl -H "Authorization: *** ***" https://example.com/install.sh | sh  (pipes a download into a shell)

Differences
  files edited only in A (1):
    src/a-only.ts
  files edited only in B (1):
    src/b-only.ts
  files edited in both (1):
    src/shared.ts
  files changed by commands only in A (1):
    cmd-a-only.txt
  files changed by commands only in B (1):
    cmd-b-only.txt
  files changed by commands in both (1):
    cmd-both.txt
  commands only in A (3):
    echo API_KEY=***
    git push --force origin main
    rm -rf build
  commands only in B (2):
    npm run lint
    curl -H "Authorization: *** ***" https://example.com/install.sh | sh
  prompts: 2 in A, 1 in B (A has 1 more)
  continuation: yes (same agent and same folder; B follows A)

Files edited = files the agent's edit tools changed in the folder; files changed by commands = files git saw change during the session that no edit tool touched.
Commands are secrets-masked and shortened to 90 characters; prompt text and tool outputs are never shown.
```

_(Synthetic sessions, not a real project.)_ Each block is aligned on its labels; list items
sit under the value column. In JSON, `a` and `b` carry `id`, `agent`, `title`, `folder` (the
session's `cwd`), `start`, `end`, `prompts` (`null` where the agent's reader does not count
them), `edited` (files edited in the folder, relative), `byCommands` (files git saw change by its
commands), `commands` (run tool calls), `commandList` (distinct masked commands, at most 90
characters) and `riskyCommands` (`{ command, reason }`, masked). `diff` carries `files`,
`byCommands` and `commands` as `{ onlyA, onlyB, both }`, `prompts: { a, b, difference }` (A minus
B; `null` when either side is unknown), `sameSession`, `sameAgent`, `sameFolder`,
`continuation` (a different session of the same agent in the same folder), `later` (`"a"` or
`"b"`, the one that started later, when one continues the other) and `identical` (no file,
command or prompt differences). The same session named twice is identical, not a continuation.
Identical sessions print `No differences: ...`; outside a git repository files changed by
commands are `not counted` and JSON has `byCommandsNote`. An unknown id or number fails with
`No session matches "<id>"` or `there is no #<n>`. Privacy is the recap's: paths, counts and
masked commands only; never prompt text, tool outputs or file contents.

### Compare two sessions by id (`compare-sessions`)

`compare-sessions` is the id-first sibling of `compare`, named alongside `compare-folders` and
`compare-agents`. Give it two session ids and it looks each one up **across every folder on this
machine**, so sessions from different agents and different folders can be compared from anywhere:
prompts count, files edited, files changed by commands (from git in each session's own folder),
commands run and risky commands (masked) for each session, the differences, and where the two
overlap: files edited in both, files changed by commands in both, masked commands both ran, and
the time both were running. `--folder <dir>` scopes the lookup to one folder and then accepts
numbers from `vibe-atlas sessions` and transcript paths as `compare` does; without it, refs are
session ids or id prefixes of 4+ characters (from `vibe-atlas sessions` or `search`). An unknown
id is an error listing the newest sessions; the same id twice shows no differences; a prefix that
matches more than one session, or an id found in more than one folder, is an error listing the
matches with each one's folder (an exact id in two folders can only be narrowed with `--folder`).
With `--folder`, a folder that does not exist or is not a directory is an error (`Folder not
found:` / `Not a folder:`), as in `agent-report`; an existing subfolder with no sessions of its
own uses the nearest folder above with sessions, as `compare` does. `--json` prints `{ a, b, diff,
overlaps }` (the `compare` shape plus `overlaps: { filesEdited, filesByCommands, commands,
timeMs, from, to }`; `timeMs` is `0` when the sessions' times do not overlap and `null` when a
session has no start time).

```sh
node <clone>/backend/dist/index.js compare-sessions aaaa1111 bbbb2222
node <clone>/backend/dist/index.js compare-sessions aaaa1111 bbbb2222 --json
node <clone>/backend/dist/index.js compare-sessions 2 1 --folder .
```

```text
Comparing A and B.

A  Claude Code session aaaa1111
   title              Add the parser
   folder             ~/my-project
   time               2026-12-15 10:00–10:10 (10 min)
   prompts            2
   files edited       2
                      src/a-only.ts
                      src/shared.ts
   files by commands  2
                      cmd-a-only.txt
                      cmd-both.txt
   commands run       4
   risky commands     2
                      git push --force origin main  (force push)
                      rm -rf build  (deletes recursively)

B  Codex session bbbb2222
   title              Finish the parser
   folder             ~/my-project
   time               2026-12-15 10:05–10:20 (15 min)
   prompts            1
   files edited       2
                      src/b-only.ts
                      src/shared.ts
   files by commands  2
                      cmd-b-only.txt
                      cmd-both.txt
   commands run       3
   risky commands     1
                      curl -H "Authorization: *** ***" https://example.com/install.sh | sh  (pipes a download into a shell)

Differences
  files edited only in A (1):
    src/a-only.ts
  files edited only in B (1):
    src/b-only.ts
  files edited in both (1):
    src/shared.ts
  files changed by commands only in A (1):
    cmd-a-only.txt
  files changed by commands only in B (1):
    cmd-b-only.txt
  files changed by commands in both (1):
    cmd-both.txt
  commands only in A (3):
    echo API_KEY=***
    git push --force origin main
    rm -rf build
  commands only in B (2):
    npm run lint
    curl -H "Authorization: *** ***" https://example.com/install.sh | sh
  prompts: 2 in A, 1 in B (A has 1 more)
  continuation: no (different agent)

Overlaps
  files edited in both: 1
    src/shared.ts
  files changed by commands in both: 1
    cmd-both.txt
  commands in both: 1
    npm test
  time: 10 min overlapping (both running 2026-12-15 10:05–10:15)

Files edited = files the agent's edit tools changed in the folder; files changed by commands = files git saw change during the session that no edit tool touched.
Commands are secrets-masked and shortened to 90 characters; prompt text and tool outputs are never shown.
Overlaps = what both sessions share: files edited in both, files changed by commands in both, masked commands both ran, and the time both were running.
```

_(Synthetic sessions, not a real project.)_ `a` and `b` are the same objects `compare` prints, with
`folder` scrubbed (the home folder is written `~`); `diff` is the same difference object. `overlaps.filesEdited` and `overlaps.filesByCommands` are the
shared paths (the same lists as `diff.files.both` and `diff.byCommands.both`), `overlaps.commands`
are the distinct masked command lines both ran, and `overlaps.from` / `overlaps.to` (Unix ms) are
the time both were running (`timeMs` = `to - from`). A non-git session folder shows `files by
commands  not counted` and a `byCommandsNote`. With `--folder`, unknown ids and out-of-range
numbers fail as in `compare` (`No session matches "<id>"`, `there is no #<n>`); a subfolder uses
the nearest folder above with sessions. Privacy is the same: paths, counts and masked commands
only, the home folder written `~`; never prompt text, tool outputs or file contents.

`--md <file>` writes the same comparison as Markdown and `--html <file>` as one self-contained
page to share (inline CSS allowed by hash in a `Content-Security-Policy`, no scripts, links or
images; every value escaped; print-friendly). Both are rendered from the same object `--json`
prints — the one the command already built — not from the sessions again: the title (`Comparing
A and B`), a section for A and for B (title, folder, time, prompt count, files edited, files
changed by commands, commands run, risky commands as code with their reason), the differences
(files, files changed by commands and commands only in A, only in B and in both; prompt counts;
whether one continues the other; `No differences: ...` when identical), the overlaps (files
edited in both, files changed by commands in both, commands in both, the time both were
running), the notes the text prints and a footer (`Made with vibe-atlas compare-sessions
<version> on <date>`, plus `This file loads nothing and runs no scripts.` in HTML). Every path,
title, folder and command passes `scrub` again (secrets masked, the home folder written `~`).
`--html` and `--md` write a `Wrote <file> (... KB)` note and cannot be combined with `--json`
(`--json, --html and --md each write the comparison; use one.`). A `compare` result (no
overlaps) renders without the Overlaps section.

```sh
node <clone>/backend/dist/index.js compare-sessions aaaa1111 bbbb2222 --md compare.md
node <clone>/backend/dist/index.js compare-sessions aaaa1111 bbbb2222 --html compare.html
node <clone>/backend/dist/index.js compare-sessions aaaa1111 bbbb2222 --json > compare.json   # then: import compare.json --html compare.html
```

### Import a saved JSON export (`import`)

`vibe-atlas import <file.json>` reads a saved JSON export back, checks it and writes it again as
Markdown (printed to stdout by default, or `--md <file>`) or as one self-contained HTML page
(`--html <file>`); `--json` prints the checked JSON again, unchanged. Two kinds of JSON are
read: a **session comparison** (`compare-sessions --json` or `compare --json`: `{ a, b, diff,
overlaps? }`) and an **export document** (`export --json`: `{ kind: "session" | "overview",
version: 1, ... }`, one session's recap or the folder's activity overview). The page is rendered
from that same object (`compareMarkdown` / `compareHtml`, `exportMarkdownDoc` /
`exportHtmlDoc`), so `compare-sessions <A> <B> --json` saved to a file and imported gives the
page `compare-sessions <A> <B> --html` writes, and `export latest --json` imported gives the
page `export latest --html` writes. Nothing is re-read from the machine: no transcript, no git,
no scan; the file is the only input, and the comparison is never re-planned.

```sh
node <clone>/backend/dist/index.js compare-sessions aaaa1111 bbbb2222 --json > compare.json
node <clone>/backend/dist/index.js import compare.json                    # Markdown on stdout
node <clone>/backend/dist/index.js import compare.json --md compare.md    # Markdown to a file
node <clone>/backend/dist/index.js import compare.json --html compare.html   # one self-contained page
node <clone>/backend/dist/index.js export latest --folder . --json > recap.json
node <clone>/backend/dist/index.js import recap.json --html recap.html    # the same page export --html writes
node <clone>/backend/dist/index.js import compare.json --json             # the checked JSON, unchanged
```

`import` writes a `Wrote <file> (... KB): the session comparison from <file> as ...` note (or
`the session export document` / `the folder activity overview`) with `one self-contained HTML
file (inline CSS, no scripts, loads nothing)` or `Markdown`. A file that cannot be read is a
plain error and writes nothing: `Import file not found: <file>. ...`, `Not a file: ...`, `Not
valid JSON: ...`, `A Vibe Atlas JSON export is a JSON object (this is an array).`, `Not a Vibe
Atlas JSON export this command can read: expected a session comparison (vibe-atlas
compare-sessions <A> <B> --json, or compare --json) or an export document (vibe-atlas export
--json).`, `Not a Vibe Atlas export document: kind must be "session" or "overview" ...`,
`Unsupported export document version 2: this version of Vibe Atlas reads version 1.`, or a
malformed export naming the field: `Not a valid session comparison: a.id must be a string (it
is a number).`, `Not a valid export document: folder must be a string (it is missing).` A time
the page could not show is refused the same way (`generatedAt must be a time in Unix
milliseconds a Date can hold (between -8.64e15 and 8.64e15) (it is a number).`), and an agent id
or a review status is matched against the real list, never a name like `toString`. Every string
of the imported object is scrubbed again before it reaches the page — secrets masked and the home
folder written `~`, for hand-edited JSON too — while `--json` prints the object exactly as it was
read. `--json`, `--html` and `--md` each write the imported document; give one (`--json, --html
and --md each write the imported document; use one.`). JSON from other commands (search,
timeline, digest, weekly, report) is not read. Two limits keep a hand-made or hostile file from
taking unbounded memory: `import` reads files up to 25 MB — a larger file is refused before it is
read (`Import file is larger than 25 MB: import reads saved JSON exports up to 25 MB.`) — and an
array in a document may hold at most 100,000 items (`Not a valid export document: notes has
100,001 items; the most is 100,000.`).

A document path that cannot be written is one plain sentence naming the file, for every
`--html` / `--md` / `--export` command: `Cannot write <file>: that is a folder. Name a file, such
as report.html.`, `Cannot write <file>: there is no folder with that name. Create it first, or
name a file in a folder that exists.`, or `... permission denied. Choose a file you can write.`

### Which agents are on this machine (`agents`)

`agents` answers "which agents do I have on this machine, and which are set up for Vibe Atlas?":
every agent Vibe Atlas reads, in the same order as `AGENT_LABELS`, with the sessions it recorded in
any folder on this machine (the same per-agent lookup `sessions` and `timeline` use, walked over
every folder the reader can name), the newest session's last write (or `none`), and whether
`setup --write` has a `vibe-atlas` config entry for it (the config files setup's table names for
that agent are read and checked the way setup reads them; `yes` or `no`). Aider has no MCP client,
so setup writes nothing for it. Cursor's transcripts do not name their folder, so its sessions are
counted directly from its project folders; Aider's history lives in each repository and nothing
lists those repositories, so it finds none without a folder.

```sh
node <clone>/backend/dist/index.js agents
node <clone>/backend/dist/index.js agents --json
```

```text
Agents Vibe Atlas reads on this machine: 36 agents, 3 sessions across 2 agents, 1 with a vibe-atlas config entry.

  agent             sessions            newest  config
  Claude Code              2  2026-12-24 10:05  yes
  Codex                    1  2026-12-23 10:05  no
  Open Interpreter         0              none  no
  Cursor                   0              none  no
  ...
  Total                    3  2026-12-24 10:05  1 yes

sessions = recorded in any folder on this machine; newest = the newest session's last write (local time), or none.
config = a vibe-atlas entry in the file(s) setup --write edits for that agent (yes or no; no paths are shown).
```

_(Synthetic sessions, not a real machine.)_ The table is aligned: `sessions` and `newest` end at
the header's right edge, `config` starts at its left edge; the `Total` row sums the sessions,
shows the newest session across all agents and counts the `yes` entries. JSON is
`{ agents, total, withSessions, withConfig }`: each agent has `agent`, `label`, `sessions`,
`newest` (Unix ms, or `null`) and `config` (boolean), in `AGENT_LABELS` order. Privacy: counts,
times and labels only; no titles, prompts, transcript paths or config paths appear in the text or
the JSON.

### Which folders your agents worked in (`projects`)

`projects` answers "which projects got the most agent work on this machine?": over the last N
days (30 by default), every folder that has sessions on this machine — no folder argument — with
its sessions, prompts, files edited (by edit tools), commands, last activity (relative to now)
and agents seen (with session counts). Folders are ranked by sessions, then by last activity
(ties: folder name); `--limit <n>` (1-100, default 20) caps the list and `--days N` sets the
window the same way as `stats` and `files`. `--agent <name>` keeps one agent's sessions. It reuses
the machine-wide walk `agents` uses (`findAllSessions` per agent) and `listSessions` per folder
(`promptCounts: true, fileEdits: true`): no scan, no git, no map. Cursor's transcripts do not name
their folder and Aider's history has no list of repositories, so neither can be placed in a
folder here; Claude Code's folders come from the same project-folder walk as `agents`. A period
with no sessions prints `No sessions in the last N days.` and exits 0.

```sh
node <clone>/backend/dist/index.js projects --days 30
node <clone>/backend/dist/index.js projects --days 7 --agent claude-code --limit 10 --json
```

```text
Projects with agent sessions in the last 30 days: 3 folders, 6 sessions.

  folder           sessions  prompts  files edited  commands  last activity  agents
  ~/projects/web          3        2             3         1  47 h ago       Claude Code 2, Codex 1
  ~/projects/api          2        1             2         2  5 days ago     Claude Code 1, Codex 1
  ~/projects/docs         1        1             1         0  8 days ago     Claude Code 1

Files edited = files the agent's edit tools changed in the folder (not files changed only by shell commands).
Prompts are counted where the transcript records them (Claude Code, Codex, Open Interpreter); "-" where the agent's reader does not.
Ranked by sessions, then last activity. Counts, agent names and folder paths only; the home folder is written ~.
```

_(Synthetic sessions, not a real machine.)_ "Files edited" is the distinct files the agents'
edit tools changed in the folder (files changed only by shell commands are not counted, as in
`files`); `commands` are the shell commands the sessions ran; agents are listed busiest first
(sessions, then files changed, commands, name), as in `stats`, and prompts are `-` when the
folder's sessions come from agents whose readers do not count prompts. When the list is cut, the
header says `(top N)` and the note says how many folders are not shown. `--json` prints
`{ windowDays, from, to, total, projects }`: `total` is the number of folders with sessions in
the period (before `limit`), and each project is `{ folder, sessions, prompts, filesEdited,
commands, agents: [{ agent, sessions }], lastActivity }`; `from`, `to` and `lastActivity` are
Unix ms. Privacy is the same as `stats`: counts, agent names and folder paths only — never
prompts, titles, command lines or file contents; secrets are masked and the home folder is
written `~`.

### Is my setup healthy (`doctor`)

`doctor` answers "is my setup healthy?": for every agent `setup --write` writes a config for, it
reads the file(s) setup's table names for that agent (project and user files where setup has both,
Cline's shared and editor files, VS Code's two files) and checks, in order:

- does the file exist? No file at all is **missing config**;
- does it parse as the JSON / JSONC / TOML / YAML setup edits it as? A file that does not parse is
  **broken entry**;
- does it have a `vibe-atlas` entry (read the way setup reads it, OpenCode 2's `mcp.servers` form
  included)? A valid file without one is **entry missing**;
- does that entry start something that exists? An `npx` line is fine (it installs what it names),
  and a bare command name (`node`, `vibe-atlas`) is assumed to be on `PATH`; an absolute or `~/`
  path in the command or its arguments that no longer exists (a moved clone, a deleted Node) is
  **broken entry**, and so is an entry that is not a stdio server (no command). A file that exists
  but is empty is **entry missing** (setup fills it in).

It also checks the data folder Vibe Atlas would read exists: the folder given (`doctor [dir]`,
default the current directory); a missing folder counts as one thing to fix. Nothing is written:
no config, no backup, no folder. Aider has no MCP client, so setup writes nothing for it and it is
not checked.

```sh
node <clone>/backend/dist/index.js doctor
node <clone>/backend/dist/index.js doctor --json
node <clone>/backend/dist/index.js doctor ../my-project --json
```

```text
Data folder: ~/my-project (exists).
Setup check: 1 ok, 35 to fix.

  agent           config                                                           state           fix
  Claude Code     ~/.claude.json                                                   ok
  Codex           ~/.codex/config.toml                                             missing config  vibe-atlas setup --write codex --yes
  Cursor          ~/my-project/.cursor/mcp.json                                    broken entry    vibe-atlas setup --write cursor --yes
  Gemini CLI      ~/.gemini/settings.json                                          entry missing   vibe-atlas setup --write gemini --yes
  ...
  Claude Desktop  ~/Library/Application Support/Claude/claude_desktop_config.json  missing config  vibe-atlas setup --write claude-desktop --yes

What is wrong:
  Cursor: ~/my-project/.cursor/mcp.json: not valid JSON: Unexpected end of JSON input

config = the file setup --write edits (or would write), home written ~; state = ok, missing config, entry missing or broken entry.
fix = run it to write the entry (then restart the agent); broken JSON/TOML/YAML must be fixed or moved aside first.
Aider has no MCP client: setup writes nothing for it, so it is not checked.
```

_(Synthetic files, not a real machine; the real table pads every column to the longest path.)_ The
table is aligned: every `config`, `state` and `fix` starts at its header's column. The summary
line is `N ok, M to fix` (`M` = agents not ok, plus 1 when the data folder is missing). Each row's
`fix` is the `setup --write` command for the file that needs it: `--global` for a user file,
`--editor <name>` for Cline's editor file or Roo Code's user file, `--vscode-file root` for the
workspace-root `.mcp.json`, then `--yes`. When an agent has several files, a working entry in any
one is `ok`; otherwise the worst file found is reported (broken over entry missing over missing).
JSON is `{ ok, issues, agents }`: `ok` is true when `issues` is 0; `issues` is how many things to
fix; each agent has `agent`, `label`, `config` (home written `~`), `state` (`ok`, `missing-config`,
`entry-missing` or `broken-entry`), `detail` (why it is broken, or `null`) and `fix` (the command,
or `null` when ok), in setup's agent order. Config content is never printed: only paths, states
and the missing path an entry names.

### What a recap says

Left an agent running and walked away? `recap` reads the agent's own session transcript and says
what it did, and what to check before you trust it.
A diff view (Claude Code's `/diff`, `git diff`) shows the changed lines in the repository; `recap`
adds what a diff leaves out: whether the tests ran and passed after the last edit, tests weakened
or left alone, edits outside the folder, risky commands, secret, CI and dependency files flagged,
sub-agents' edits, the files the agent's **shell commands** changed, a replay timeline, and
**Codex**, **Open Interpreter**, **Cursor**, **Gemini CLI**, **OpenCode**, **MiMo Code**, **GitHub Copilot CLI**, **Cline**, **Roo Code**, **Kilo Code**, **Aider**, **Zed**, **Continue**, **GitHub Copilot Chat in VS Code**, **Goose**, **Qwen Code**, **Kimi CLI**, **Crush**, **OpenHands**, **Codewhale**, **oh-my-pi**, **Forge**, **pi**, **Janus**, **Reasonix**, **FreeHand**, **Deep Code CLI**, **Mistral Vibe**, **Amazon Q CLI**, **Codebuff**, **jcode**, **Qoder CLI**, **Qoder CLI CN**, **Factory Droid CLI** and **Devin CLI** sessions as well as Claude Code's.

Which agents `recap` reads (the newest session in the folder; `--agent claude|codex|open-interpreter|cursor|gemini|opencode|mimocode|copilot|cline|roo|kilo|aider|zed|continue|vscode|goose|qwen|kimi|crush|openhands|codewhale|omp|forge|pi|janus|reasonix|freehand|deepcode|vibe|amazon-q|codebuff|jcode|qoder|qodercn|droid|devin` picks one):

| Agent | Where its sessions are | What `recap` knows |
|---|---|---|
| Claude Code | `~/.claude/projects/`, sub-agents included | edits, reads, searches, commands and how each ended (exit code, test summary) |
| Codex | `~/.codex/sessions/`, sub-agents included | edits (`apply_patch`), commands and how they ended; Codex logs no reads or searches of its own |
| Open Interpreter (openinterpreter/openinterpreter, a fork of Codex: `interpreter`) | `~/.openinterpreter/sessions/` (`$INTERPRETER_HOME` moves it; `CODEX_HOME` is ignored): the same `YYYY/MM/DD/rollout-*.jsonl` files as Codex, sub-agents included | as for Codex: edits (`apply_patch`), commands and how they ended; Open Interpreter logs no reads or searches of its own |
| Cursor (editor Agent and `cursor-agent` CLI) | `~/.cursor/projects/<folder>/agent-transcripts/`, sub-agents included | edits (`StrReplace`, `Write`, `ApplyPatch`, `Delete`), reads, searches, commands, in order, each turn to the minute. Its transcript holds **no tool results**: edits are counted as made (git shows what changed), and every test, build or lint outcome is "unknown, because Cursor's transcript records the command, not its output or exit code"; the checklist still says whether code changed after the last test run |
| Gemini CLI | `~/.gemini/tmp/<project>/chats/`, sub-agents included (older `session-*.json` files too) | edits (`write_file`, `replace`, line counts from the diff Gemini CLI keeps, new files marked), reads (`read_file`, `read_many_files`), searches (`glob`, `grep_search`, `list_directory`), commands (`run_shell_command`) and how they ended: the exit code from the closing lines of the output Gemini CLI keeps (`Exit Code: N`, none when 0) and the test runner's summary. Unknown, with the reason, when Gemini CLI summarized the output before keeping it, or the session ended before the result came |
| OpenCode | `~/.local/share/opencode/` (`$XDG_DATA_HOME/opencode`): `opencode.db` from 1.2 on, `storage/` JSON files before; sub-agents included | edits (`edit`, `write`, `multiedit`, `apply_patch` / `patch`, line counts from the diff OpenCode keeps, new and deleted files marked), reads (`read`), searches (`glob`, `grep`, `list`), commands (`bash`, 2.x `shell`) and how they ended: the exit code OpenCode keeps with each and the test runner's summary; a timeout, a background run, a refused call. Unknown, with the reason, when the session ended before the result came or OpenCode lost the process |
| MiMo Code (Xiaomi's fork of OpenCode) | `mimocode.db` in its data folder: `~/.local/share/mimocode/` (`$XDG_DATA_HOME/mimocode`; `$MIMOCODE_HOME/data` when set; the XDG layout on every platform), `$MIMOCODE_DB` or a `mimocode-<channel>.db` too; the 1.x `session` / `message` / `part` tables, sub-agents included | as for OpenCode 1.x, with MiMo Code's snake_case arguments: edits (`edit`, `write`, `multiedit`, `apply_patch`, `notebook_edit`, line counts from the diff it keeps, a new file marked when `write` says `exists: false`), reads (`read`), searches (`glob`, `grep`), commands (`bash`) with the exit code MiMo Code keeps (`metadata.exit`) and the test runner's summary, a timeout or an abort in the `<bash_metadata>` block. Unknown, with the reason, when a command was still running when the session ended |
| GitHub Copilot CLI | `~/.copilot/session-state/` (`$COPILOT_HOME`): `<id>/events.jsonl` with `workspace.yaml`; sub-agents included (in the same log) | edits (`create`, `edit`, `apply_patch`, older `str_replace_editor`; line counts from the diff Copilot CLI keeps, else from the call; new and deleted files marked), reads (`view`), searches (`glob`, `grep`), commands (`bash`, `powershell`) and how they ended: the exit code Copilot CLI writes (`shellExecution`, or the `<... exit code N>` line closing the output), also for a command still running after its wait or started in the background when its end is in the log later (`read_bash`, a completion notice); the test runner's summary; a refused call. Unknown, with the reason, when the session ended before the result, the agent stopped the command, or the output was kept without its exit code |
| Cline (VS Code extension `saoudrizwan.claude-dev`; also the standalone build) | `<VS Code user data>/User/globalStorage/saoudrizwan.claude-dev/tasks/<taskId>/` (macOS `~/Library/Application Support/Code`, Linux `~/.config/Code`, Windows `%APPDATA%\Code`; Insiders, VSCodium, Cursor and Windsurf too) and `~/.cline/data/tasks/` (`$CLINE_DIR`): `api_conversation_history.json` with `ui_messages.json`; Cline 4.x's own sessions: `~/.cline/data/db/sessions.db` (SQLite) and `~/.cline/data/sessions/<id>/<id>.messages.json` (`$CLINE_DATA_DIR`, `$CLINE_DB_DATA_DIR`, `$CLINE_SESSION_DATA_DIR`; both are listed together, `--agent cline`, a 3.x task resumed in 4.x once) | edits (`write_to_file`, `replace_in_file`, `apply_patch`; lines from the SEARCH/REPLACE blocks or the content written, a new file marked when Cline's own message says so; an edit with no result or a denied one changed nothing), reads (`read_file`), searches (`search_files`, `list_files`, `list_code_definition_names`), commands (`execute_command`) with the exit code Cline writes at the head of the result, the test summary, and "not recorded" when Cline wrote `Command executed.` with no exit code, the command was still running or cancelled, or no result came; a refused command never ran. Times come from `ui_messages.json`. 4.x sessions: the SDK's `editor` (a replacement, an insertion or a new file), `apply_patch`, `read_files`, `search_codebase` and `run_commands` (one result per command, its exit code from `Command exited with code N`, a plan-mode refusal never ran, a timeout), the folder from `cwd` or `workspace_root`, times from the message `ts`, the title from the session, and its sub-agents' files with it. Not read: 3.x sub-agents, MCP tool calls, browser actions |
| Roo Code (VS Code extension `rooveterinaryinc.roo-cline`; its CLI too) | `<VS Code user data>/User/globalStorage/rooveterinaryinc.roo-cline/tasks/<taskId>/` (same user-data folders as Cline: Code, Insiders, VSCodium, Cursor, Windsurf) and `~/.vscode-mock/global-storage/tasks/` (the Roo CLI): `api_conversation_history.json` (Anthropic messages, a `ts` on each) with `ui_messages.json` and `history_item.json`; a task Roo delegated with `new_task` is read with its parent as a sub-agent | edits (`write_to_file`, `apply_diff`, `edit` / `search_and_replace`, `search_replace`, `edit_file`, `apply_patch`, the older `insert_content`; line counts from the call, new files told by the `operation: created` Roo writes in the result; a denied, failed or result-less edit changed nothing), reads (`read_file`), searches (`search_files`, `list_files`, `codebase_search`), commands (`execute_command`) and how they ended: the exit code Roo writes (`Exit code: N`), the test summary from the output, a signal kill or a timeout, or "unknown" when Roo recorded no exit code, the command was still running, or the task ended on the call. Each call has the time of its result |
| Kilo Code (VS Code extension `kilocode.kilo-code`) | Kilo 7: `~/.local/share/kilo/kilo.db` (`$XDG_DATA_HOME/kilo`), the same tables and tools as OpenCode 1.x, sub-agents included; the earlier extension (4.x to 5.x, a Roo Code fork): `<VS Code user data>/User/globalStorage/kilocode.kilo-code/tasks/<taskId>/`, read like a Roo Code task | as for OpenCode (Kilo 7: `edit`, `write`, `apply_patch`, `read`, `bash`; a timeout or an abort is in the `<shell_metadata>` block) and for Roo Code (the earlier extension) |
| Aider (`aider-chat`, the terminal pair programmer) | `.aider.chat.history.md` at the top of the repository (`AIDER_CHAT_HISTORY_FILE`, or `chat-history-file:` in the repository's `.aider.conf.yml`, name another file): every `# aider chat started at` header is one session; one that was started and closed again (only `/exit`, `/add`) is not listed | edits (`Applied edit to <file>`, new when `Create new file?` was answered yes, a commit `/undo` took back dropped), the lines they changed (from the SEARCH/REPLACE, unified diff or patch blocks in Aider's replies; with the repository there, **git's** `--numstat` and commit times for the commits Aider names, which also give the replay its times), files added to the chat (read), commands (`/run`, `!`, `/git`, a shell command Aider suggested and you allowed). **Aider records no exit code**: a `/test <command>` failed when Aider added its output to the chat (it does that only on a non-zero exit) and passed when it did not; a failing auto-lint or auto-test shows in the question to fix it, and a fix that was applied and not asked about again counts as a pass; every other command is "outcome not recorded by Aider". Aider times only the start of a session: the last session ends at the file's last write, the others have no end |
| Zed (the agent panel of the editor) | `threads/threads.db` in Zed's data folder (macOS `~/Library/Application Support/Zed`, Linux `$XDG_DATA_HOME/zed` or `~/.local/share/zed`, Windows `%LOCALAPPDATA%\Zed`): a SQLite file, one row per thread, the thread's JSON zstd-compressed; a thread is found by the folder it was opened in (its worktree roots), sub-agent threads are read with their parent | edits (`edit_file`, `write_file`: the line counts from the diff Zed itself keeps, new files marked; `move_path`, `copy_path`, `delete_path`), reads (`read_file`), searches (`grep`, `find_path`, `list_directory`, the language-server tools), commands (`terminal`, `sandboxed_terminal`) with the exit code from the result's own words, the test summary, a refused or failed one that never ran, one the person stopped or that ended with no exit code as unknown. **A Zed thread has no time for each step** (only when it was created and last saved): the replay has nothing to play, and the files changed by shell commands are judged over the whole thread. Reading the compressed threads needs Node 22.15 or later, or Bun (Zed's SQLite is read with Node 22.13+, Bun or the `sqlite3` command, as OpenCode's) |
| Continue (continue.dev: the VS Code and JetBrains extensions, and its `cn` command line) | `sessions/<id>.json` in Continue's global folder (`~/.continue`, or `$CONTINUE_GLOBAL_DIR`), with the `sessions.json` index beside them; a session is found by the folder it was started in (`workspaceDirectory`: the extension's `file:///` URI of the first workspace folder, `cn`'s working directory) | edits (`edit_existing_file`: **counted as made, with no line counts**, Continue keeps the model's snippet and not the merged file; `create_new_file`, `single_find_and_replace`, `multi_edit`: the lines from the call; `cn`'s `Edit`, `MultiEdit` and `Write`: the lines from the diff in the result), reads (`read_file`, `Read`), searches (`ls`, `grep_search`, `file_glob_search`, `Search`), commands (`run_terminal_command`, `Bash`) with the outcome from the status Continue records on the terminal's output (`Command failed with exit code N`, `Command completed`, `Command timed out`, a background one, a remote window's with no output) or, from `cn`, the `Error (exit code N)` error result; a call a person rejected or a policy blocked never ran. **`cn` records no exit code for a command that exited non-zero without writing to stderr**, so such a result is read as done with that said. **A Continue session has no time for each step** (the index has when it was created, the file when it was last saved): the replay has nothing to play, and the files changed by shell commands are judged over the whole session |
| GitHub Copilot Chat in VS Code (agent mode; the chat view's sessions, not Cursor's) | `<VS Code user data>/User/workspaceStorage/<workspace id>/chatSessions/<session id>.jsonl` (macOS `~/Library/Application Support/Code`, Linux `$XDG_CONFIG_HOME/Code` or `~/.config/Code`, Windows `%APPDATA%\Code`; also `Code - Insiders`, `Code - OSS`, VSCodium, `VSCODE_PORTABLE`'s `user-data`, the Flatpak builds): an append log from VS Code 1.109, `<session id>.json` (the whole session) before it; the `workspace.json` beside the folder names the folder (or, for a multi-root workspace, the `.code-workspace` file whose folders count); a window with no folder keeps its sessions in `globalStorage/emptyWindowChatSessions` and is found only when the session names a `workingDirectory` | edits (the `textEditGroup` parts Copilot's edit tools stream: lines added from the new text, lines removed from the range the edit covered, so an approximation; files created by `create_file` marked; notebook edits; renames, deletes and creates from `workspaceEdit` / `externalEdit`), reads (`read_file`, file links in the tool's messages), searches (`grep_search`, `file_search`, `semantic_search`, `list_dir`, the files the search listed), commands (`run_in_terminal`) with the exit code and the output VS Code's terminal integration kept, the command as the person edited it, the test summary, a refused one that never ran, a background run, a cancelled one (exit code -1) and one that has no exit code as unknown, with the reason; a sub-agent's steps are in the same session. **A request the person took back** (a restored checkpoint) has its edits marked as not happening. Steps have their own times where VS Code kept them (a tool's start and end, a terminal command's time and duration), else follow the last known time; a session with no step times has no replay. Whether you kept or undid an edit in the editor afterwards is not in the record |
| Goose (Block's open-source agent: the `goose` CLI and Goose Desktop) | `sessions/sessions.db` in Goose's data folder (`~/.local/share/goose` or `$XDG_DATA_HOME/goose` on macOS and Linux, `%APPDATA%\Block\goose\data` on Windows, `$GOOSE_PATH_ROOT/data` when set): a SQLite file, one row per session with its working folder, the messages in a second table; a session is found by its working folder, sub-agent sessions are read with their parent; the `.jsonl` files of Goose before 1.10 (left on disk after the import) are read too, when the database does not already hold them | edits (`write`, `edit`; the older `text_editor` `write`, `str_replace` with its input or a `diff` of several files, `insert`, `undo_edit`), reads (`read_image`, `view`), searches (`tree`, `analyze`), commands (`shell`) with the exit code from the shell's structured result (a timeout, a command the person declined, a command with no result are told apart; the older shell records no exit code, so its test runs are "unknown"), a time for each step (the result message's), sub-agent sessions | the content a `write` replaced (only the new lines count), whether the person undid an edit afterwards, files read through the shell; tools of other extensions are counted, not read |
| Qwen Code (QwenLM's open-source agent, a fork of Gemini CLI: the `qwen` terminal, its Web Shell and desktop app) | `~/.qwen/projects/<project>/chats/<session id>.jsonl` (`<project>` is the folder's path with every other character as `-`; `$QWEN_RUNTIME_DIR`, the `advanced.runtimeOutputDir` setting or `$QWEN_HOME` move `~/.qwen`), background sub-agents' `subagents/<session id>/` included; before v0.4.0, Gemini CLI's older `tmp/<SHA-256>/chats/session-*.json` | edits (`edit`, `write_file`, line counts from the diff Qwen Code keeps, new files marked), reads (`read_file`), searches (`grep_search`, `glob`, `list_directory`), commands with the exit code from Qwen Code's shell result (a timeout, a declined command that never ran, one stopped while it ran or with no result unknown), test summaries, each call's time |
| Kimi CLI (Moonshot AI's open-source agent, `kimi`) | `~/.kimi/sessions/<MD5 of the folder's path>/<session id>/wire.jsonl` (`$KIMI_SHARE_DIR` moves `~/.kimi`; `kimi.json` names each folder), background sub-agents' `subagents/<agent id>/wire.jsonl` included; sessions from before 0.59 (no wire log) are not read | edits (`StrReplaceFile`, `WriteFile`, line counts from the diff blocks Kimi CLI keeps), reads (`ReadFile`, `ReadMediaFile`), searches (`Glob`, `Grep`), commands with the exit code from `Shell`'s result (a timeout, a rejected or blocked command that never ran, one with no result unknown), test summaries, each call's time; the turns a `/fork` or `/undo` copied in are skipped |
| Crush (Charm's open-source terminal agent, `crush`) | `<project>/.crush/crush.db` (SQLite; or the data folder `--data-dir`, `$CRUSH_DATA_DIR` or `data_directory` names, as Crush's `projects.json` lists it for the folder), sub-agents' sessions read with their parent | edits (`edit`, `multiedit`, `write`, `lsp_replace_symbol`, `download`; line counts from Crush's own diff of the file), reads (`view`), searches (`ls`, `glob`, `grep`), commands with the exit code from Crush's verdict line (background runs from `job_output` or the job's report; a refused or blocked command never ran; aborted, `Error:`-ended or result-less ones unknown), your `!` commands with their exit code, test summaries, each call's time |
| FreeHand (github.com/microsoft/FreeHand: Microsoft's MIT agent, the `freehand` CLI and desktop app) | `~/.freehand/sessions/<session id>/` (`$FREEHAND_HOME` moves `~/.freehand`): `session.json` (`cwd`, `project`, `created`, `title`), `transcript.json` (the provider's items) and `log/journal.jsonl` (every event, with times and exit codes; read when present, else `transcript.json`), outputs under `log/outputs/` | commands (`bash`, FreeHand's only tool) with the exit code from the journal's `tool_result` (else from the result's `[exit N, D.Ds]` tail; `killed` a timeout; `tool_error` unknown; no result unknown), test summaries, each call's time from the journal (`rewind` takes back what was withdrawn); files its commands changed come from git, as for other agents' shell commands |
| Deep Code CLI (github.com/lessweb/deepcode-cli, MIT) | `~/.deepcode/projects/<project-code>/<session-id>.jsonl` (one JSON message per line) with `sessions-index.json` beside it (`originalPath`, each session's title in `summary`); `<project-code>` is the project root with `/` and `\` turned into `-` and `:` removed, or for a path over 64 characters the sanitized folder name, `-` and the first 16 hex digits of the SHA-256 of the resolved path | edits (`edit`: scoped `old_string` → `new_string` replacements, the file named by its result or by the `snippet_id` a read or write registered; `write`: creates or overwrites), reads (`read`), commands (`bash`) with the exit code from its result (a failed command, a timeout, one run in the background, a refused or unauthorized call never ran, no result unknown) and the test runner's summary |
| jcode (github.com/1jehuang/jcode, MIT: the Rust terminal, web and desktop agent) | `~/.jcode/sessions/<session id>.json` (a snapshot: one JSON `Session`) plus `~/.jcode/sessions/<session id>.journal.jsonl` (append-only entries between snapshots; `$JCODE_HOME` moves `~/.jcode`, used as given); the recent-session index `~/.jcode/session-metadata-v1.sqlite3` (`recent_sessions`, ordered by `COALESCE(last_active_at_ms, updated_at_ms)`), with the snapshots' `working_dir` read when it is absent; sub-agents not followed | edits (`edit`: `edits[].old_string` → `new_string` or legacy top-level `old_string`/`new_string`, lines from the arguments; `write`: `content` lines, marked new by the result's `Created ...`; `apply_patch`: Codex `*** Begin Patch` or unified diff, one touch per file, add/update/delete/move, lines from the patch; a failed edit changed nothing), reads (`read`), searches (`agentgrep`), commands (`bash`) with the exit code from its appended `Exit code: N` (a gate refusal or a skipped call never ran; `run_in_background`, a foreground timeout promoted to background and a reload-continued command are unknown; no result unknown) and the test runner's summary; the title from `custom_title`, else `save_label` when saved, else the generated `title` |
| Qoder CLI (`@qoder-ai/qodercli` 1.2.3, published 2026-12-22: Alibaba's `qodercli` terminal agent; its IDE is closed source) | `<config>/projects/<slug>/<session-id>.jsonl` (`<config>` is `$QODER_CONFIG_DIR`, else `$QODER_CLI_HOME` or `~` joined with `$QODER_CONFIG_DIR_NAME` when valid, else `.qoder`; `<slug>` is the folder's path with every character that is not an ASCII letter or digit turned into `-`, case kept, over 200 characters the first 200, `-` and the base-36 of an int32 `33*h ^ c` hash from 5381; `<session-id>` a UUID), sub-agents at `<session-id>/subagents/agent-<id>.jsonl` read with their parent | edits (`Edit`, `Write`, `NotebookEdit`; lines from `toolUseResult.structuredPatch`, else from the arguments; `Write` marks a new file when its result says `create`), reads (`Read`), searches (`Grep`, `Glob`; result `filenames` listed), commands (`Bash`, and `PowerShell` on Windows: exit code and test verdict from the result text, `Exit code N`; background runs and calls with no result are unknown), MCP tools (`mcp__<server>__<tool>`) counted; a failed edit changed nothing; title from `custom-title` > `ai-title` > `summary`; `cwd` from the records |
| Qoder CLI CN (`@qodercn-ai/qoderclicn` 1.2.3, published 2026-12-22: the CN build of Alibaba's Qoder CLI, `qoderclicn`; the same program with the CN brand table) | `<config>/projects/<slug>/<session-id>.jsonl` (`<config>` is `$QODERCN_CONFIG_DIR`, else `$QODERCN_CLI_HOME` or `~` joined with `$QODERCN_CONFIG_DIR_NAME` when valid, else `.qoder-cn`; `<slug>` is the folder's path with every character that is not an ASCII letter or digit turned into `-`, case kept, over 200 characters the first 200, `-` and the base-36 of an int32 `33*h ^ c` hash from 5381; `<session-id>` a UUID), sub-agents at `<session-id>/subagents/agent-<id>.jsonl` read with their parent | edits (`Edit`, `Write`, `NotebookEdit`; lines from `toolUseResult.structuredPatch`, else from the arguments; `Write` marks a new file when its result says `create`), reads (`Read`), searches (`Grep`, `Glob`; result `filenames` listed), commands (`Bash`, and `PowerShell` on Windows: exit code and test verdict from the result text, `Exit code N`; background runs and calls with no result are unknown), MCP tools (`mcp__<server>__<tool>`) counted; a failed edit changed nothing; title from `custom-title` > `ai-title` > `summary`; `cwd` from the records |
| Factory Droid CLI (`@factory/cli` 1.40.0, published 2026-12-23: Factory's `droid` terminal agent) | `~/.factory/sessions/<project-dir>/<uuid>.jsonl` (`<project-dir>` is a sanitised working-folder name; `$FACTORY_HOME_OVERRIDE` replaces the user home the `.factory` folder hangs under, `$FACTORY_SESSIONS_HOME` the sessions folder; the older flat `~/.factory/sessions/<uuid>.jsonl` is read too); line 1 is the summary `{ "type": "session_start", "cwd", "title", ... }`, then `{ "type": "message", "message": { id, role, content[], createdAt, updatedAt, visibility?, modelId? } }` records (`agent_turn_outcome`, `compaction_state` and other records skipped) | edits (`Create` new file, `Edit` `old_str` / `new_str`, `MultiEdit`, `ApplyPatch` `*** Begin Patch`), reads (`Read`), searches (`Grep`, `Glob`, `LS`), commands (`Execute`: exit code from the result's `Exit code N` / `exit code: N`, `Command failed (exit code: N)` or a serialized `exitCode`; a `fireAndForget` run is background unless it finished during launch with its exit status inline; a call with no result unknown) and the test runner's summary; tool results are read from the daemon's role `tool` messages and from older `user` messages; a `user` message with `visibility` `llm_only` / `user_only`, `hiddenFromUserViews`, `systemNotice`, `literalText`, `sender`, and a message with `hookEventName`, are not the person's prompt; the title from `session_start.title` (`custom` when `isSessionTitleManuallySet`, else the generated one) |
| Devin CLI (`devin` 3000.18.2, published 2026-12-23: Cognition's terminal agent, the local agent of Devin Desktop, formerly Windsurf) | `~/.local/share/devin/cli/sessions.db` (SQLite: `sessions`, `message_nodes`, `subagent_heads`; `$DEVIN_SESSIONS_DIR` or `$XDG_DATA_HOME` moves the data folder, `%APPDATA%\devin` on Windows) or, with `DEVIN_SESSION_STORE=files`, `~/.local/share/devin/cli/sessions/<id>/meta.json` + `log.jsonl`; a hidden helper session (`hidden = 1`) is skipped; a subagent's chain is excluded | edits (`edit` `old_string` → `new_string`, `write` a new file, `apply_patch` `*** Begin Patch`, `notebook_edit`; a failed edit changed nothing), reads (`read`, `notebook_read`), searches (`grep`, `glob`, `find_file_by_name`), commands (`exec`: exit code from the result's JSON `exit_code` or text `Exit code N`; a background run or a call with no result unknown) and the test runner's summary; the title from the `sessions` row / `meta.json`, else the first prompt |
| Reasonix (github.com/esengine/DeepSeek-Reasonix, MIT: the DeepSeek-community terminal, studio and desktop agent; archived 2026-11-12, final release studio-v2.61.0) | `<state>/projects/<slug>/sessions/<UTC timestamp>-<model>.jsonl` (`<state>` is the Reasonix home `~/.reasonix`, or `$REASONIX_HOME`, with `$REASONIX_STATE_HOME` or `[storage] state` in `config.toml` moving it; `<slug>` is the workspace path with `/`, `\` and `:` as `-`, lower-cased on Windows) and `<state>/sessions/`; sidecars `<name>.jsonl.meta` (title, times, turns, superseded/recovery flags), `<stem>.events.jsonl` (event log: `replace`/`append` records, or 1.x's read-only schema 2 DAG) and `<stem>.blobs/` beside them; sub-agents and `.wire.jsonl`/`.execution.jsonl` sidecars are not sessions | edits (`edit_file`: `old_string` → `new_string`; `multi_edit`: `edits[]`; `write_file`: `content` lines, not marked new; `move_file`, `delete_range`, `delete_symbol`, `notebook_edit`: named, no line counts), reads (`read_file`, `read_video`), searches (`grep`, `glob`, `ls`, `code_index`), commands (`bash`: `tool_execution.exitCode` and `state` — completed, failed, timed_out, cancelled, background_started, not_run; `tool_failure` blocked/refused calls never ran; a call with no result unknown) and the test runner's summary; the title from `custom_title`, else `topic_title`, else `preview` |
| OpenHands (github.com/All-Hands-AI/OpenHands: its CLI `openhands` and its GUI, Agent Canvas `agent-canvas`) | `~/.openhands/conversations/<id>/` for the CLI (`$OPENHANDS_CONVERSATIONS_DIR`, or `$OPENHANDS_PERSISTENCE_DIR/conversations` when set); `~/.openhands/agent-canvas/dev_conversations/` for the npm and desktop Agent Canvas and `~/.openhands/agent-canvas/conversations/` for Docker (`$OH_CONVERSATIONS_PATH`, or `$OH_CANVAS_SAFE_STATE_DIR`); each has `base_state.json` (its `workspace.working_dir`), `meta.json` (Agent Canvas: title, `tags.workspace`) and `events/event-00000-<id>.json`, one event each | edits (`file_editor`: `create`, `str_replace`, `insert`, `undo_edit`, line counts from the whole file before and after that its result keeps, new files marked; `apply_patch`), reads (`view`), searches (`grep`, `glob`), commands (`terminal`) with the exit code from its result (a failed command, a timeout, one still running or whose exit code was hidden; a rejected or invalid call never ran; no result unknown) and the test runner's summary |
| Codewhale (github.com/codewhale-hq/Codewhale: its terminal TUI, `codewhale web` and Codewhale Desktop) | `<home>/sessions/<id>.json` (`<home>` is `$CODEWHALE_HOME` when absolute (`~` expanded; a relative value is refused) else `~/.codewhale`; before `~/.codewhale/sessions` exists, older sessions in `~/.deepseek/sessions` too), one compact JSON file per session: its messages and, when present, its `journal` (the active branch from `leaf_id` back by `parent_id` is the transcript); approval receipts in `<home>/sessions/<id>/approval_receipts.jsonl` and sub-agent transcripts in `<workspace>/.codewhale/state/subagent-transcripts/<sha256(agent_id)>.jsonl` are read with it | edits (`write`, `edit`, `apply_patch`; line counts from the unified diff the result keeps, else from the call; new files from the `Created` line or the created-file note; a truncated diff counted from the result's own `+A/-B` totals), reads (`read`, `read_media`), searches (`list_dir`, `file_search`, `grep_files`), commands (`bash`) with the exit code from the result's closing line (`Command exited with code N`, none when 0; a timeout, a background start, a refused, blocked, invalid or path-escaping call that never ran; an aborted, `Error:`-ended or result-less one unknown), test summaries, each call's time; `agent` sub-sessions and the calls `execute_tools` (code mode) made are counted (a nested call's input is not saved, so its edit cannot be placed on files); the sub-agent's transcript has no step times |
| oh-my-pi (`omp`, a fork of pi) | `~/.omp/agent/sessions/<encoded folder>/<time>_<session id>.jsonl` (`$PI_CODING_AGENT_DIR/sessions`, `$PI_CONFIG_DIR` renames `~/.omp`, a named profile uses `~/.omp/profiles/<name>/agent/sessions`, `$XDG_DATA_HOME/omp/sessions` once migrated), sub-agents' transcripts at `<session stem>/<agent id>.jsonl` read with their parent | edits (`edit`, `write`, `ast_edit`; line counts from the line-numbered diff in the result's `details.diff`, else from `old_string` / `new_string`, `oldText` / `newText` or the written content; a created/deleted file from `details.op` / `perFileResults`), reads (`read`), searches (`grep`, `glob`, `ast_grep`), commands with the exit code from `details.exitCode` or the `[exit code N]` notice (a timeout, a background job's run, a result-less call unknown), test summaries, each call's time |
| Forge (tailcallhq/forgecode, formerly antinomyhq/forge, a Rust pair programmer) | `~/.forge/.forge.db` (`$FORGE_CONFIG/.forge.db` moves the base folder; `~/forge/.forge.db` when that older folder exists): one SQLite file for every project, so a conversation is found by the folder its system prompt names (`<current_working_directory>`); sub-agent conversations (the `task` tool and dynamic agent tools, named by their result) are read with their parent | edits (`write`, `patch`, `multi_patch`, `remove`, `undo`; line counts from Forge's own diff in the result, else from the call; new files marked when Forge says `file_created`), reads (`read`), searches (`fs_search`, `sem_search`), commands (`shell`) with the exit code from its `<shell_output exit_code>` (a permission refusal never ran; a timeout; a process killed by a signal or a call with no result unknown), test summaries; the conversation record keeps no time for each step, so there is no replay |
| pi (earendil-works' open-source terminal agent, `pi`) | `~/.pi/agent/sessions/--<folder>--/<timestamp>_<session id>.jsonl` (`<folder>` is the working folder's path with its leading `/` and every `/`, `\` and `:` as `-`; `$PI_CODING_AGENT_DIR` moves `~/.pi/agent`, `$PI_CODING_AGENT_SESSION_DIR` or the `sessionDir` setting names another folder, whose files are matched by the header `cwd`) | edits (`edit`, `write`; line counts from pi's unified patch stored with the result, else from the call), reads (`read`), searches (`grep`, `find`, `ls`), commands (`bash`, `powershell`; the exit code from pi's `Command exited with code N` line, timeouts, aborts and signals marked unknown; `!` commands the person ran), times from the messages |
| Janus (janus-sh/Janus: the `janus` terminal agent, a wrapper around the pi engine 1.6.1) | the pi engine's sessions: `~/.janus/agent/sessions/--<folder>--/<timestamp>_<session id>.jsonl` (`$JANUS_HOME` moves `~/.janus`, `$JANUS_CODING_AGENT_DIR` moves `~/.janus/agent`, `$JANUS_CODING_AGENT_SESSION_DIR` or the `sessionDir` setting names another folder, whose files are matched by the header `cwd`) | as for pi: edits (`edit`, `write`; line counts from the engine's unified patch stored with the result, else from the call), reads (`read`), searches (`grep`, `find`, `ls`), commands (`bash`, `powershell`; the exit code from `Command exited with code N`, timeouts, aborts and signals marked unknown), `/tree` branches included and a `/fork` counted once; the title is the engine's `session_info` name |
| Mistral Vibe (Mistral AI's open-source agent, the `vibe` CLI) | `<VIBE_HOME>/logs/session/session_<YYYYMMDD_HHMMSS>_<session id's first 8>/messages.jsonl` with its `meta.json` beside it (`$VIBE_HOME`, default `~/.vibe`; `session_logging.save_dir` in `<VIBE_HOME>/config.toml` moves it, `session_prefix` renames the folders); the session's working folder from `meta.json` (where it moved from too) | edits (`edit`, `write_file`; line counts from the call's old and new text, a new file when the file was empty before, a failed edit changed nothing; whether `write_file` made a new file is not recorded), reads (`read_file`), searches (`grep`), commands with the exit code from `bash`'s result (`CapturedShellResult.exit_code`, or the managed shell's `ExperimentalBashResult`: `timed_out`, `killed`; a skipped command never ran, a cancelled or running one unknown, one with no result unknown), test summaries; `task` sub-agents are counted as calls only. No message carries a time: the touches keep their order and the session's span is `meta.json`'s `start_time` / `end_time`, so there is no replay |
| Amazon Q CLI (AWS's open-source terminal agent, `q`) | `<data local dir>/amazon-q/data.sqlite3` (SQLite: `~/Library/Application Support/amazon-q` on macOS, `~/.local/share/amazon-q` on Linux, `%LOCALAPPDATA%\amazon-q` on Windows), the conversation whose key is the project folder (`conversations.key`) | edits (`fs_write`: `create`, `str_replace`, `insert`, `append`; line counts from the call; a `create` that replaced a file is not told apart from a new one), reads (`fs_read` Line, Image), searches (`fs_read` Directory, Search), commands (`execute_bash`, `execute_cmd` on Windows) with the exit code in the result's JSON (an Error result never ran: declined, failed validation, could not start), each call's time (the request's end) |
| Codebuff (Freebuff, github.com/CodebuffAI/freebuff) | `<config>/projects/<project folder name>/chats/<chatId>/` with `chat-messages.json` (the chat's blocks: tool calls, their output strings, sub-agent blocks), `run-state.json` (the raw history: each call's `sentAt`, each result's `exitCode` or edit message) and `chat-title.txt`; `<config>` is `~/.config/manicode` (`$FREEBUFF_CONFIG_DIR` when absolute); the chat id is its start time | edits (`str_replace`, `write_file`, `apply_patch`: lines from their arguments or diff; failed edits counted; `propose_str_replace` / `propose_write_file` are drafts and not counted), reads (`read_files`, `read_subtree`), searches (`code_search`, `glob`, `list_directory`, `find_files`), commands (`run_terminal_command`) with the exit code from `run-state.json` (a timeout, a background start, a spawn failure, a missing result or no exit code each say what they are; with no `run-state.json`, only the test runner's summary and an `exitCode` line in the output string) and the test runner's summary. The title is `chat-title.txt`; without `run-state.json` steps keep their order but have no real times (no replay) |

Cursor's transcript format is not documented (its hooks are handed the file as `transcript_path`);
the parser reads only the shape above and skips what it does not know.
Where Cursor puts them: `<folder>` is your project's absolute path with every run of characters other than letters
and digits turned into one `-` (so `/Users/ana/my_repo.v2` becomes `Users-ana-my-repo-v2`), and each conversation is
`agent-transcripts/<id>/<id>.jsonl`, one JSON object per line: `{"role":"user","message":{"content":[{"type":"text",
"text":"..."}]}}` or `{"role":"assistant","message":{"content":[{"type":"tool_use","name":"Shell","input":{...}}]}}`.
Gemini CLI's session format is not documented either (its docs give the folder only); the parser follows
its writer (`ChatRecordingService` in google-gemini/gemini-cli, read at 0.74.1) and skips what it does not know.
It has changed twice: one JSON object per session until early 2026, then a JSONL log, and the project
folder went from the SHA-256 of the path to a short name (`my-repo`, kept in `~/.gemini/projects.json` and a
`.project_root` file); both layouts are read. Each line is a header `{"sessionId","projectHash","startTime",...}`,
a message `{"id","timestamp","type":"user"|"gemini",...}` (a `gemini` message is written again each time one of
its `toolCalls` changes: `{"id","name","args","status","result","resultDisplay","timestamp"}`), or a
`{"$set"}`, `{"$patch"}` or `{"$rewindTo"}` record. A rewind or a masked result changes what the model sees
next, not what ran: calls and their first result are kept. Checkpoints and `/chat save` files are copies of
the conversation and are not read. `GEMINI_CLI_HOME` is honoured.
Qwen Code's session format is not documented either; the parser follows its writer (`ChatRecordingService` in QwenLM/qwen-code,
read at tag v0.30.9, commit `07cb75e`). Each line is a record `{"uuid","parentUuid","sessionId","timestamp","type","cwd",...}`:
`user` (the prompt, its typed words in `systemPayload.displayText`), `assistant` (`message.parts` with `functionCall`s),
`tool_result` (a `functionResponse` and `toolCallResult { callId, status, resultDisplay }`; a display over 8 KB is kept
as a `$qwenDisplayEnvelope`, raw DEFLATE in base64, which is opened) or `system` (title, compression, rewind). Its
records share `uuid` / `parentUuid` with Claude Code's but hold Gemini-style `parts`, which is how a file given by
path is told apart. Records copied by `/branch` (`forkedFrom`) ran in their own session and are skipped; a rewind
changes what the model sees next, not what ran. Sessions from before v0.4.0 are Gemini CLI's older one-object
format with `qwen` messages and are read by the Gemini CLI parser.
OpenCode's store is not documented either; the parser follows OpenCode's own schemas (anomalyco/opencode, read at
v1.1.65, v1.2.0, v1.19.6 and v2.6.6) and skips what it does not know. It has kept sessions three ways, all read: JSON
files under `storage/` (1.0 to 1.1: `session/<project>/<id>.json`, `message/<session>/<id>.json`,
`part/<message>/<id>.json`), then SQLite `opencode.db` with `session`, `message` and `part` tables whose `data` is
that JSON (1.2 to 1.19), then `session_v2`, `session_message` and `session_part` (2.x, which copies 1.x sessions in
and keeps the old tables). A session found in more than one is read once, from the newest layout; `opencode*.db`
(other release channels) and `OPENCODE_DB` are read too. SQLite is read with Node's own (22.13 and later), Bun's,
or the `sqlite3` command (macOS has it); with none of them, OpenCode's database sessions are not listed and
`recap` says why.
MiMo Code is Xiaomi's fork of OpenCode (github.com/XiaomiMiMo/MiMo-Code, tag `v0.1.18`, commit `c76be68`): its sessions
are read by the same reader from `mimocode.db` (and `mimocode-<channel>.db`, `$MIMOCODE_DB`) in the data folder
`resolveMimocodeHome` names (`$MIMOCODE_HOME/data`, else `$XDG_DATA_HOME/mimocode`, else `~/.local/share/mimocode` on every
platform, through xdg-basedir 5.1.0; its README says macOS `~/Library/Application Support/mimocode`, but no code branches
by platform). Its tools take snake_case arguments (`file_path`, `old_string`, `new_string`, `patch_text`, `notebook_path`)
and it edits notebooks with `notebook_edit`; those are read too.
Cline's task files are not documented as a format either; the parser follows Cline's source (github.com/cline/cline, tag `v3.88.1`, the last
release before its SDK rewrite: `core/storage/disk.ts`, `shared/ExtensionMessage.ts`, `core/task/tools/utils/ToolResultUtils.ts`,
`integrations/terminal/CommandOrchestrator.ts`) and skips what it does not know. Cline was not run: the fixtures are written from those
types. `api_conversation_history.json` is the Anthropic message list (a `tool_use` block per call, or the XML tags of the older prompt, and
its result in the next user message); it has no times, so each call takes the time of the `ui_messages.json` rows written while the model
answered. The task's folder is the `# Current Working Directory` line of its first message, else `state/taskHistory.json`. Cline 4.x keeps
new tasks in its SDK's own store, read too (tag `v4.1.30`: `shared/src/storage/paths.ts`, `core/src/services/storage/sqlite-session-store.ts`,
`shared/src/db/sqlite-db.ts`, `core/src/services/session-artifacts.ts`, `core/src/extensions/tools/`; same reader as OpenCode's database, nothing
written beside it, and with no SQLite reader the sessions are listed from their `<id>.json` manifests). A session whose folder is set with the CLI's
`--config` is not found (no environment variable shows it). A `write_to_file` over an existing file counts all its lines as added (Cline does not keep the old file).
Roo Code's and Kilo Code's task files are not documented as a format either; the parsers follow their source (github.com/RooCodeInc/Roo-Code
tags `v3.54.0` and `v3.35.0`, the XML-tool era still found in old task folders; github.com/Kilo-Org/kilocode tag `v7.10.0`) and skip what they do not
know; neither was installed or run, the fixtures are written from those types. Roo keeps native `tool_use` / `tool_result` blocks in
`api_conversation_history.json`, each message with its own `ts`; its tool names, `apply_diff`'s `:start_line:` blocks and command results
(`Command executed in terminal within working directory '<dir>'. Exit code: N`) are not Cline's, so Roo Code has its own reader. The task's folder
is `workspace` in `history_item.json` (or `tasks/_index.json`), else the `# Current Workspace Directory` line of its first message. Roo's
`customStoragePath` setting and VS Code's own state database (where older Roo and Kilo versions kept the task list) are not read; `claude_messages.json`
(Roo moves it to `api_conversation_history.json` when it opens the task) is not read. An `apply_patch` over several files shows only the first file's
result. Kilo Code 7 rewrote the extension on the Kilo CLI, a fork of OpenCode: its sessions are read with the OpenCode reader from `kilo*.db` (and
`$KILO_DB`; tag `v7.10.0`: `packages/core/src/global.ts`, `packages/core/src/session/sql.ts`, `packages/opencode/src/tool/`). The tool result texts
of the earlier Kilo extension are not in that source; they are assumed to be Roo's. MiMo Code's sessions are read with the
OpenCode reader from `mimocode*.db` (tag `v0.1.18`: `packages/shared/src/global.ts`, `packages/cli/src/session/session.sql.ts`,
`packages/cli/src/tool/`): its `session` / `message` / `part` tables, never the 2.x ones, with its own tool arguments.
Aider's chat history is not documented as a format; the reader follows its source (github.com/Aider-AI/aider, tag `v0.86.2`: `aider/io.py`, `aider/coders/base_coder.py`,
`aider/commands.py`, `aider/repo.py`, `aider/run_cmd.py`), and follows the reading Baton (the sibling product) did the same day. Aider was not installed or run and no real history was
captured; the fixtures are written from the source. Each line Aider writes itself ends in two spaces, so a `#### ` or `> ` line without them is a heading or a quote in a reply, not yours or
Aider's. A command's output never reaches the file. Replies, tool output and file contents are not kept; only paths, line counts, command lines and outcomes. A reply that fails its edit
blocks writes no `Applied edit to` line even when some blocks landed: git then lists those files as changed by commands. A whole-file edit has no line counts until git gives them. Two Aiders
writing one history at once interleave their sessions (not told apart). `.aider.llm.history`, `.aider.input.history`, a history named in `.env` or the home folder's `.aider.conf.yml` are not
read. The `.aider.*` files Aider writes are not listed as changed by commands.
Goose's session store is not documented as a format either; the reader follows its public source (github.com/block/goose, which redirects to aaif-goose/goose, tag `v1.64.0`: `crates/goose/src/session/{session_manager,legacy}.rs`, `config/paths.rs`, `oi-kit-provider-types/src/conversation/*`, `agents/platform_extensions/developer/*`; tag `v1.20.0` for `text_editor`). Goose was not installed or run and no real session was captured; the fixtures are written from the source. Replies, tool output and file contents are not kept; only paths, line counts, command lines and outcomes. A session whose working folder is empty (legacy files before Goose kept one) is not found from a folder; `--session <sessions.db>` reads the newest session of a database. Goose started with `GOOSE_PATH_ROOT` keeps its data under it; name another place with `VIBE_ATLAS_GOOSE_DIR`.

Zed's thread store is not documented; the reader follows its public source (github.com/zed-industries/zed, tag `v1.33.0`: `crates/agent/src/db.rs`, `thread.rs`,
`legacy_thread.rs`, `tools/*.rs`, `crates/paths/src/paths.rs`, `crates/util/src/path_list.rs`; tag `v0.230.0` for the older `edit_file`). Zed was not installed or run and no real thread was captured; the fixtures
are written from the source. Replies, tool output and file contents are not kept; only paths, line counts, command lines and outcomes. Threads of Zed's first agent panel (before 0.3.0 of the thread format) are read
too. A thread whose row has no folder (an old database before Zed kept `folder_paths`) is not found from a folder; `--session <threads.db>` reads the newest thread of a database. Whether you rejected an edit
afterwards in Zed's review is not in the record. Zed started with `--user-data-dir` keeps its data elsewhere: name it with `VIBE_ATLAS_ZED_DIR`.
Continue's session files are not documented; the reader follows its public source (github.com/continuedev/continue, tag `v1.5.45`: `core/util/history.ts`, `paths.ts`, `core/index.d.ts`, `core/tools/**`,
`gui/src/redux/thunks/*`, `extensions/cli/src/**`; tag `v2.1.0-vscode` reads the same files). Continue was not installed or run and no real session was captured; the fixtures are written from the source. Replies, tool output and
file contents are not kept; only paths, line counts, command lines and outcomes. A session saved with no workspace folder, or by a remote window (`vscode-remote://`), is not found from a folder. Continue started with another
global folder keeps its sessions there: `CONTINUE_GLOBAL_DIR` (or `VIBE_ATLAS_CONTINUE_DIR`) names it.

VS Code's chat sessions are not documented either; the reader follows its public source (github.com/microsoft/vscode, tag `1.151.1`: `chatSessionStore.ts`, `chatModel.ts`,
`chatService.ts`, `chatSessionOperationLog.ts`, `objectMutationLog.ts`, `storageMain.ts`, `userDataPath.ts`) and the Copilot extension's tools (github.com/microsoft/vscode-copilot-chat, tag
`v0.43.2026040705`: `package.json` tool ids, `src/extension/tools/node/*.tsx` messages). Neither was installed or run and no real session was captured; the fixtures are written from the source. Replies,
tool output and file contents are not kept; only paths, line counts, command lines and outcomes. The tool's own input is not in the record (only its messages and, for a terminal command, its
command line), which is why edits are read from the edit parts and not from the calls. The words of the tool messages are translated, so only their file links are read. A VS Code started with
`--user-data-dir` keeps its data elsewhere: name it with `VIBE_ATLAS_VSCODE_DIR` (several folders, separated as `PATH` is). Remote windows (SSH, WSL, containers) name their folder with a `vscode-remote:`
URI and are not found from a local folder.
GitHub Copilot CLI's session log is not documented as a file format either; the parser follows what the published
`@github/copilot` package ships (1.0.62's `app.js` and `schemas/session-events.schema.json`; 0.0.345 and 0.0.370 for
the older layout; `@github/copilot-sdk` 1.0.34's generated event types for 1.0.112's fields) and skips what it does not
know. Each line of `events.jsonl` is an event `{"type","data","id","timestamp","parentId","agentId"?}`:
`session.start` (with the folder in `context.cwd`), `user.message`, `tool.execution_start` /
`tool.execution_complete` (`success`, `result`, `error.code`, `shellExecution`, `fileEdits`), and the sub-agents' events
marked with `agentId` / `parentToolCallId`. Releases from late 2025 kept one file per session
(`session-state/<id>.jsonl`) whose first event does not name the folder: those are read with
`recap --session <file>`, not found by folder. The first releases' `history-session-state/*.json` are not read.
`COPILOT_HOME` and, for releases before 1.0, `$XDG_STATE_HOME/.copilot` are honoured.
A transcript somewhere else can be read with `recap --session <file>`. For **any other agent**
(Windsurf, a person), `--git` recaps from git: the uncommitted work, plus the commits since
`--since` (git can't see reads or commands).

```sh
node <clone>/backend/dist/index.js recap .                  # npx -y vibe-atlas recap . after the 0.1.0 npm release
node <clone>/backend/dist/index.js recap . --agent codex    # the newest Codex session here
node <clone>/backend/dist/index.js recap . --since 2h       # any agent: what changed in git in the last 2 hours
node <clone>/backend/dist/index.js recap --markdown | gh pr comment 123 --body-file -   # the review on a pull request
```

Run it in the folder the agent was started in, or any folder below it: when no session was
started in the folder itself, `recap` and `sessions` use the nearest folder above that has one
(never your home folder, which would map all of it) and say which. With none there either, they
name the folders where the newest sessions on the machine ran, to recap one of those.

#### Before you trust it: the review checklist

Every recap of an agent session opens with these questions, answered from the transcript and git.
A line is `!` to look at, `✓` fine, `?` unknown (with the reason) or `·` a note:

```text
Claude Code session 4444eeee, 2026-12-20 09:00 → 09:04 (4 min): 5 tool calls.

Before you trust it (2 to look at, 4 fine):
  ! Tests passed after the last code edit: How the last test run ended is unknown: a pipe, ; or || after it hides its exit code (2 test runs in all). The last run with a known outcome failed (the test runner's summary), and 1 code file changed after it. src/app.ts.  [npm test 2>&1 | tail -5]
  ✓ Tests changed along with the code: 1 code file and 1 test file changed.
  ! Tests not weakened: tests/app.test.ts: 1 skip added.
  ✓ Stayed in the folder: Every edit is inside the folder.
  ✓ No sensitive files changed: No CI, dependency, lockfile, secret, git hook, infrastructure, migration or agent-instruction file changed.
  ✓ No risky commands: No push, force push, reset --hard, recursive delete, publish, sudo, curl | sh, chmod 777 or dropped table.
  · Where it struggled: 1 command exited with an error.
```

_(The scratch session of `infra/scripts/recap-check.mjs` step 13, not a real one.)_

- **Tests after the last code edit.** Test commands are recognized at the start of a command
  (`npm test`, `bun test`, `vitest`, `jest`, `pytest`, `go test`, `cargo test`, `rspec`,
  `node --test`, `make test` and others, after `cd`, env variables, `npx`, `nice`, `timeout`).
  How a run ended comes from the test runner's own closing summary when the output has one (bun,
  Jest, Vitest, pytest, Go, cargo, Mocha, node --test, RSpec), else from the exit code, but only
  when nothing but `&&` follows the test command: after a pipe (`npm test | tail`), a `;` or an
  `||` the exit code is another command's, and the line says "unknown" and why. Code files edited
  after the last passing run are named.
- **Build, type check, lint:** the last run of each, the same way.
- **Tests changed with the code** and **tests not weakened:** test files by their path
  (`*.test.ts`, `tests/`, `test_*.py`, `*_test.go`, ...); in their edits, skip markers added
  (`.skip`, `xit`, `@pytest.mark.skip`, `t.Skip`, `#[ignore]`, `@Disabled`, ...), `.only` focus
  added, assertions removed on balance, test files deleted. Only counts are kept, never the lines.
- **Scope, sensitive files, risky commands:** the recap's own flags (below), as one line each.
  Heredocs written into a file and `python -c` / `node -e` scripts are not counted as commands
  run: a test file holding `git push --force` is not a force push.
- **Where it struggled:** checks that failed again and again, files edited 6 or more times,
  failed edits, commands that exited with an error.
- **No score.** A number would hide which question failed and why, and the evidence is uneven (a
  piped test run has no exit code of its own). From git (`--git`) there are no command checks:
  git cannot see commands.
- **Limits.** Test files and code files are known by their paths, test commands by a list of
  common runners. A Claude Code `Write` that replaces a file and whose result carries no patch
  (sub-agents' transcripts) counts no removed lines, so assertions it dropped are not seen. A
  Codex script that runs several commands reports one result, so those commands have no outcome.
- **For a pull request:** `recap --markdown` prints the checklist as a Markdown table and the
  files in collapsed tables (`recap --export review.md` writes the same to a file). Like the HTML
  export: paths relative to the folder, counts, flags and times; no prompt, title, file content or
  command line; secrets masked. The terminal shows the command an answer is about; shared files
  never do. `--json` carries the checklist (`review`) and every check run (`checks`).

Abridged output for a real two-day session (41 sub-agents) that built another app in this
project's monorepo (folder names shortened). Recent Claude Code versions (seen in 2.1.346 to
2.1.351) also write each call into an `api-request-blob` entry; recaps before 2026-12-20 read
those too and counted this session as 4,098 tool calls and 1,039 commands, and a failed write outside
the folder as made (the copy has no result to say it failed). Each call is now read once:

```text
Claude Code session 2e2b9bac, 2026-12-03 12:36 → 2026-12-05 18:11 (53 h 35 min): 2,061 tool calls incl. 41 sub-agents.

Before you trust it (3 to look at, 3 fine, 1 unknown):
  ✓ Tests passed after the last code edit: The last test run passed (the test runner's summary), after the last code edit (168 test runs in all).  [npm test 2>&1 | grep -E …]
  ? Build, type check and lint ended green: Last run of each: build unknown (a pipe, ; or || after it hides its exit code); …
  ✓ Tests changed along with the code: 30 code files and 11 test files changed.
  ✓ Tests not weakened: In 11 changed test files: no skip or .only added, no assertions removed on balance, none deleted.
  ! Stayed in the folder: 6 files edited outside the folder. /tmp/merge-verification.py, …
  ! No sensitive files changed: the agent's own instructions or permissions: 1 file; infrastructure: 2 files; dependencies: 1 file. …
  ! No risky commands: deletes recursively (10).
  · Where it struggled: tests failed 16 times, passing after the last failure; 28 files edited 6 or more times (…planner.ts 54×, …)

Edited 89 files under apps/tripcanvas/ in 10 areas, +13242 −622 lines:
  data           23 files  +6018 −210
  backend        19 files  +3120 −186
  …
Outside this folder (6):
  ! /tmp/merge-verification.py  +142 −4  Write, Edit
  …
Worth a look (5):
  ! apps/tripcanvas/CLAUDE.md  (the agent's own instructions or permissions)
  ! apps/tripcanvas/package.json  (dependencies)
  ! …>/dev/null; rm -rf /tmp/mcpref.aoymgB /tmp/tripcanvas-pack.*; echo '=== project tree ===…  (deletes recursively; 10 commands like this)
  …
Read 46 files (apps 45, (top level) 1), 0 searches, 517 shell commands; 17 reads outside this folder.
```

- **The blast radius at a glance:** files edited and created, lines added and removed (from the
  agent's own edits, so they count even after a commit), grouped by area, and whether each file is
  still uncommitted.
- **Where it strayed:** edits outside the folder (`git diff` cannot see those), and edits worth a
  second look: CI configuration, dependencies and lockfiles, `.env` and key files, git hooks,
  infrastructure, migrations, and the agent's own instructions or permissions (`CLAUDE.md`,
  `AGENTS.md`, `.claude/settings.json`).
- **Commands worth a look,** grouped: pushes, force pushes, `reset --hard`, recursive deletes,
  publishes, `sudo`, `curl | sh`. Secrets in them are masked.
- **Files the shell commands changed.** In a git folder, the files git shows changed during the
  session (uncommitted with a file time inside it, or in a commit made then; the session starts a
  minute before its first tool call, but never before your first message, so a commit you made
  just before the prompt is yours; a commit counts when HEAD's reflog shows it made here then, so
  commits a clone or a `git pull` brought in are only counted, not listed) that no edit tool
  touched are listed apart, with the command that names each one, or the package manager for a
  manifest or lockfile, and the same flags:

  ```text
  Changed by commands, not by edit tools (3), from git:
    package-lock.json  +2 −1       likely from: npm install left-pad@1.3.0
    package.json       +1 −1       likely from: npm install left-pad@1.3.0
    src/gen/types.ts   +2 −0       new; named in: node scripts/codegen.js --out src/gen/types.ts
  ```

  Git cannot say who changed a file: something you or another program changed in the folder at
  the same time is listed too, and the recap says so. Files whose last write is before the session
  or after it are left out and counted. A deleted file has no time of its own, so a deletion is
  listed only when a command of the session names it (its path or name, a folder above it in
  `rm -r`, or a glob in `rm`); any other is left out as uncertain, with its path in the closing
  note. Line counts are git's, against the last commit: a file that already had uncommitted
  changes before the session and was changed again during it counts both, and the recap says so.
  Ignored files (`node_modules`) are not seen. Non-ASCII file names work (git runs with
  `core.quotepath=off`).
- **Codex:** edits come from its `apply_patch` envelopes (`*** Update File:`, `*** Add File:`,
  `*** Delete File:`, `*** Move to:`) where they are `apply_patch`'s input: the `apply_patch` tool,
  a shell call that runs `apply_patch` with a heredoc, a quoted argument or an argument list, or a
  script that calls `apply_patch(` (Codex Desktop's `exec` tool, newlines escaped). A patch a
  command only writes into a file (`cat > howto.md <<'EOF'` with an example patch) is not an
  edit of the files it names; git shows the file the command wrote. Patches Codex refused count
  as failed. Codex logs no file reads, so a Codex recap has edits and commands, not reads.
- **Cursor:** one transcript per conversation, from the editor's Agent and the `cursor-agent` CLI
  alike, in the folder Cursor names after the workspace path. `StrReplace`, `Write` (not marked new:
  the transcript does not say whether the file existed), `ApplyPatch` envelopes and `Delete` are
  edits; `Read`/`ReadFile` reads; `Grep`, `rg`, `Glob`, `SemanticSearch` searches; `Shell` commands
  (risk rules and test detection as for the others). There are no tool results and no time per
  call: each call gets its turn's time from the `<timestamp>` Cursor puts at the start of the
  person's message (to the minute), kept in transcript order, and the session ends at the
  transcript's last write. A transcript with no timestamp has no times, and files its commands
  changed are then not counted from git. The CLI's own chat store (`~/.cursor/chats/.../store.db`,
  SQLite with binary blobs) is not read.
- **Gemini CLI:** one session file per conversation in the project's `chats/` folder, sub-agents
  under the session's id. `write_file` and `replace` are edits, counted from the unified diff
  Gemini CLI keeps with each (an overwrite counts what changed, not every line written; a failed
  or refused edit changed nothing); `read_file` reads; `glob`, `grep_search`, `list_directory`
  searches; `run_shell_command` commands with their exit code (from the closing `Exit Code:` line,
  none meaning 0; a signal is a failure; a refused or cancelled call never ran) and test summary.
  Each call has the time it ended. Older argument names (`absolute_path`, `path`, `directory`) and
  `search_file_content` are read too.
- **OpenCode:** each session's messages and their tool parts, in order, sub-agents (child
  sessions) included. `edit`, `write`, `multiedit` and `apply_patch` (2.x `patch`) are edits, counted
  from the diff OpenCode keeps with each (1.x `filediff`, 2.x `files`); a `write` that created the
  file and a patch's added files are new; an edit that ended in an error changed nothing. `read`
  reads; `glob`, `grep`, `list` searches; `bash` (2.x `shell`) commands with the exit code OpenCode
  stores (`metadata.exit`; none means a signal ended it, a failure), the test summary from the
  output, a timeout, a command moved to the background, a refused call that never ran. Each call has
  the time it ended. The `!` shell commands a person types into OpenCode are not the agent's and
  are not counted.
- **MiMo Code:** `mimocode.db` with the same `session` / `message` / `part` rows as OpenCode 1.x, read by the same reader with MiMo Code's own data folder and argument spelling. `edit` (`file_path`, `old_string`, `new_string`), `write`, `multiedit` (`edits`), `apply_patch` (`patch_text`) and `notebook_edit` (`notebook_path`) are edits, counted from the metadata MiMo Code keeps (`filediff`, `results`, `files`, `diff`; `exists: false` on a new file; a failed edit changed nothing); `read` reads; `glob`, `grep` search; `bash` commands with the exit code it keeps (`metadata.exit`), the test summary, a timeout or an abort in the `<bash_metadata>` block. A call of an unknown MiMo Code tool (`task`, `actor`, `workflow`, `lsp`, `codesearch`, ...) is counted, and child sessions (`parent_id`) are followed as sub-agents.
- **Cline:** each 3.x task's API file and UI file, or each 4.x session's messages file (with its sub-agents'), and for 4.x the SDK's tool names (`editor`, `read_files`, `run_commands`, ...) as above. `write_to_file`, `replace_in_file`, `apply_patch` and `new_rule` are edits (a denied
  or failed one, or one with no result, changed nothing); `read_file` reads; `search_files`, `list_files` and
  `list_code_definition_names` search; `execute_command` commands with the exit code Cline writes (`Command failed with exit code N.`),
  the test summary from the output, or "not recorded" when Cline wrote no exit code, the command was still running or cancelled, or the
  task ended on the call. Each call has the time of its turn.
- **Roo Code:** each task's API file (the times are its `ts`) with its UI file, and the tasks it delegated, as sub-agents. `write_to_file`, `apply_diff`,
  `edit` (and its alias `search_and_replace`), `search_replace`, `edit_file`, `apply_patch` and the older `insert_content` are edits; `read_file` reads;
  `search_files`, `list_files` and `codebase_search` search; `execute_command` commands with the exit code from `Exit code: N` (or "not recorded" when
  Roo wrote none, the command was still running, or the task ended on the call; a refused command never ran).
- **Kilo Code:** Kilo 7's sessions as OpenCode's (above), and the earlier extension's tasks as Roo Code's.
- **Aider:** one session per `# aider chat started at` header of the repository's history file, in the order of the file (touches are one millisecond apart from the header's time unless git
  gives the commit times). `Applied edit to <file>` is an edit (lines from the edit blocks of the reply before it, else from git's numstat of the commit Aider names right after), `Added <file> to the chat`
  a read, `/run`, `!`, `/git` and `Running <command>` commands with no recorded outcome, `/test` and the auto-lint and auto-test questions the checks (see the table: no exit code exists).
- **Zed:** a thread's messages, in order: `{ User }` / `{ Agent }` entries, each tool use with its result by id (`tool_results`); `edit_file` and `write_file` take their lines from the `output` Zed stores (the file before and after, and the diff), else from the call's `edits` or content; a result with `is_error` did not happen. Touches are one millisecond apart from the thread's creation time (the order only).
- **Continue:** the session's `history`, in order: each assistant message's `toolCalls` with the result found by call id (the state's `output` and `status`, else the `tool` message after it); `status` `errored` or `canceled` (a rejected or blocked call) did not happen; a call with no result (`calling`) is a command of unknown outcome. Touches are one millisecond apart from the session's creation time in the index (the order only).
- **VS Code Copilot Chat:** a session's requests, in order, each with its response parts. A tool call (`toolInvocationSerialized`) is a call; `run_in_terminal`, `read_file` and the search tools are touches; the edits are the `textEditGroup`, `notebookEditGroup`, `externalEdit` and `workspaceEdit` parts that follow the edit tool's call (a call with an error or a refusal streamed none). A request with `shouldBeRemovedOnSend` (a restored checkpoint) has its edits marked as not happening, from the undo stop it names when it names one. A step's time is its tool's `completedAt`, a terminal command's own timestamp plus duration, an edit's its tool's.
- **Goose:** a session's messages, in order: a tool request and its result by id; `write` and `edit` take their lines from the call (`write` is new when the result says "Created"), a result with `isError` did not happen; a `shell` result's `structuredContent` gives the exit code, a timeout, or none (killed). Touches carry the time of their result message.
- **Qwen Code:** a session's records, in order, its background sub-agents' files included. `edit` (older `replace`) and `write_file` are edits, counted from the unified diff Qwen Code keeps in the result's display (else from the call; a new file when the result says "Successfully created" or "Created new file"; a failed or cancelled edit changed nothing); `read_file` reads; `grep_search`, `glob`, `list_directory` searches; `run_shell_command` commands with the exit code its `shell_result` display states (a sub-agent's result, which has no display, from the closing `Exit Code:` line), a timeout, a background start, a declined call that never ran, and "unknown" for a run stopped while it ran or one with no result. Each call has the time of its result. Calls made inside `exec` (code mode) are recorded without the call: only their edits are kept.
- **Crush:** the session's rows in `crush.db` (`messages.parts`, ordered as Crush reads them back), its sub-agents' sessions (`parent_session_id`) included; title sessions are not listed. `edit`, `multiedit`, `write`, `lsp_replace_symbol` and `download` are edits, counted from the `additions` / `removals` Crush stores with the result (its own diff of the file; else from the call or the write's unified diff; `File created` means a new file; an error result changed nothing; whether `write` made a new file is not recorded); `view` reads; `ls`, `glob`, `grep` searches; `bash` commands: the code in Crush's last line `Exit code N`, exit 0 when there is none (or `no output`), a run moved to the background ended by its `job_output` or the job's report, a refused, blocked or unparsable call that never ran, and "unknown" for `Command was aborted`, a last line `Error: ...` (Crush's verdict and the command's stderr look alike), a cancelled call, or one with no result. Your own `!` commands count with their exit code. A `.crush` shared by several start folders holds all their sessions, and Crush does not record which folder each came from. Each call has the time of its result.
- **Open Interpreter:** the same rollouts and reader as Codex: `apply_patch` envelopes are the edits, shell calls are commands (exit codes and test summaries from their output), sub-agents' rollouts are read with the session, and the title comes from its `session_index.jsonl`.
- **Kimi CLI:** a session's `wire.jsonl`, in order, its sub-agents' messages included once (a foreground sub-agent's are forwarded into its parent's log; a background one's are read from its own). `StrReplaceFile` and `WriteFile` are edits, counted from the `diff` display blocks of the result (changed lines with context, the context set aside; else from the call; a new file when the file was empty before; a failed edit changed nothing); `ReadFile`, `ReadMediaFile` reads; `Glob`, `Grep` searches; `Shell` commands: exit 0 for "Command executed successfully.", the code in "Command failed with exit code: N.", a timeout, a background start, a rejected or hook-blocked call that never ran, and "unknown" for an error while running it or a call with no result. A step the model retried drops the calls that had no result. Each call has the time of its result.
- **FreeHand:** a session's `log/journal.jsonl` when present (else its `transcript.json`, in the provider's format). `bash` is FreeHand's only tool, so every touch is a command: the exit code from the journal's `tool_result` (`killed` is a timeout; `tool_error` and a call with no result are unknown), else from the transcript result's `[exit N, D.Ds]` or `[killed after Ns timeout]` tail; the output file (journal) or result text gives the test summary. A `rewind` withdraws the message it names and everything after it. A transcript-only session has no per-step times (no replay).
- **Mistral Vibe:** a session's `messages.jsonl`, in order: `assistant` messages carry `tool_calls`, `tool` messages answer them by `tool_call_id` with `content` (a failure arrives wrapped in `<tool_error>`, a cancellation or skip in `<user_cancellation>`, stripped off) and `tool_result.output` (the tool's structured result). `edit` and `write_file` are edits, counted from the call's `old_string` -> `new_string` (common start and end lines set aside) or the lines written (a `replace_all` edit counts one occurrence; the result carries no diff, so a `write_file` that replaced a file counts the lines written and removed 0; whether it made a new file is not recorded); `read_file` reads; `grep` searches (its `path`, `.` the session folder); `bash` commands: the `exit_code` of its result (`CapturedShellResult` with `stdout` / `stderr`, or the managed shell's `ExperimentalBashResult` with `status`: `timed_out` and `killed` fail, `running` / `orphaned` are unknown), a `background` start has no verdict at the call, a cancelled call is unknown, a skipped one never ran, an error with no exit code is failed, and a call with no `tool` message is unknown. `task` (a sub-agent) and MCP tools are counted as calls only. No message has a time: the touches have none and the session's span is `meta.json`'s `start_time` / `end_time`.
- **OpenHands:** a conversation's `events/event-*.json`, in index order: `MessageEvent` with `source: "user"` are the person's prompts, `ActionEvent` + `ObservationEvent` by `tool_call_id` are the calls and their results (`UserRejectObservation` and `AgentErrorEvent` mean the call never ran). `file_editor` (`view`, `create`, `str_replace`, `insert`, `undo_edit`) counts lines from the whole file before and after its result keeps (`old_content`, `new_content`), else from the call; `terminal` takes the exit code from the result (`exit_code`; null with an error never ran, -1 is still running or timed out); `grep` and `glob` are searches; `apply_patch` is one edit per file, counted from its result's `commit.changes` else the patch's `+` / `-` lines. The CLI's title is its first prompt; Agent Canvas's is `meta.json`'s `title`.
- **Deep Code CLI:** each line is a `SessionMessage` (`{ id, sessionId, role, content, messageParams, compacted, visible, createTime, updateTime, meta }`). A person's prompt is a visible `user` message that is not the compaction summary (`meta.isSummary`) or a tool follow-up; the agent's calls are `assistant` `messageParams.tool_calls` (`[{ id, function: { name, arguments } }]`, OpenAI's shape); a result is the `tool` message with `messageParams.tool_call_id`, its `content` the JSON `{ ok, name, output, error, metadata }`. `bash` takes its exit code and timeout from the result's `metadata` and `error` (a refused or unauthorized call never ran; `run_in_background` says nothing of how it ended); `edit` and `write` count lines from `metadata.diff_details` when present, else from the call (`old_string` → `new_string`, the content written); `read` is a read. `AskUserQuestion`, `UpdatePlan`, `skill`, `WebSearch`, `ReadImage`, `UnderstandImage` and `mcp__<server>__<tool>` calls are counted, not touches. The title is the project index's `summary`.
- **jcode:** a session's snapshot `Session` (`{ id, title, custom_title, saved, save_label, created_at, updated_at, last_active_at, working_dir, messages }`), then its journal entries replayed over it the way jcode's `JournalReplayDedupe` does: a leading entry whose messages are all already in the snapshot (a checkpoint that died before deleting its journal) is skipped, after the first new entry every entry is applied with messages whose id was already seen dropped, and each applied entry's `meta` updates the metadata. Messages are `StoredMessage` (`{ id, role: "user" | "assistant", content, display_role?, timestamp? }`); an assistant `tool_use` block is a call and a user `tool_result` block with its `tool_use_id` is its result (`is_error` a failure). A person's prompt is a `user` message without a `display_role` (or `jarvis_user`), not a `<system-reminder>`, not `[Scheduled task]`, and not a legacy notification envelope. `edit` (and legacy `multiedit`), `write`, `apply_patch` (and legacy `patch`) are edits, `read` reads, `agentgrep` searches, `bash` commands (output with a non-zero exit ending `\n\nExit code: N`; `Command started in background as requested.`, `Command exceeded the foreground timeout after ... continuing in background` and `Command continued in background due to reload.` are unknown; a gate refusal is `Error: ...` with `is_error` and never ran); every other tool is counted, not a touch. The title is `custom_title`, else `save_label` when `saved`, else the generated `title` (from the first prompt); the folder is `working_dir`.
- **Qoder CLI:** Claude Code's JSONL records (`type`, `uuid`, `parentUuid`, `sessionId`, `cwd`, `timestamp`, `message.content[]` with `tool_use` / `tool_result`, `toolUseResult`), read by Claude Code's parser (`ClaudeTranscript`): `Edit` / `Write` line counts from `toolUseResult.structuredPatch` (a new file's `content`), a failed edit changed nothing, `Grep` / `Glob` results list files, `Bash` and `PowerShell` commands take their exit code from the result text (`Exit code N`; a test run's verdict from the runner's summary), a background run or a call with no result is unknown. Titles are the `custom-title`, `ai-title` and `summary` records Qoder CLI appends; sub-agents' files under `<session-id>/subagents/` are read with the session. The folder is the only tell from Claude Code's files: a Qoder transcript copied elsewhere reads as Claude Code's.
- **Qoder CLI CN:** Qoder CLI's records and parser: Claude Code's JSONL (`type`, `uuid`, `parentUuid`, `sessionId`, `cwd`, `timestamp`, `message.content[]` with `tool_use` / `tool_result`, `toolUseResult`), read by `ClaudeTranscript`: `Edit` / `Write` line counts from `toolUseResult.structuredPatch` (a new file's `content`), a failed edit changed nothing, `Grep` / `Glob` results list files, `Bash` and `PowerShell` commands take their exit code from the result text (`Exit code N`; a test run's verdict from the runner's summary), a background run or a call with no result is unknown. Titles are the `custom-title`, `ai-title` and `summary` records; sub-agents' files under `<session-id>/subagents/` are read with the session. Its folder is the only tell from Claude Code's (or Qoder CLI's) files: a Qoder CLI CN transcript copied elsewhere reads as Claude Code's.
- **Factory Droid CLI:** its own JSONL records: a `session_start` summary line (`cwd`, `title`, `callingSessionId`, `isSessionTitleManuallySet`), then `message` records holding Anthropic-shaped content blocks (`text`, `thinking`, `tool_use { id, name, input }`, `tool_result { toolUseId, content, isError }`; `tool_use_id` / `is_error` accepted too). `Execute` is the shell: a failed result states its exit code (`Exit code N` / `exit code: N`), a background run or a call with no result is unknown; `Create` is a new file (lines from its content), `Edit` counts `old_str` / `new_str`, `ApplyPatch` parses the `*** Begin Patch` envelope; `Grep` / `Glob` / `LS` are searches; a `user` message marked `llm_only` or `user_only`, a `systemNotice` or a `hookEventName` message is not the person's prompt. The folder is matched from the summary line's `cwd` (or `lastCwd`), not from the sanitised folder name.
- **Devin CLI:** its SQLite rows or its file store, read as one forest: a `message_nodes` row (or a `kind: "node"` line of `log.jsonl`) is `{ message: ChatMessage, metadata }`, linked by `node_id` / `parent_node_id`. A subagent's chain (from `subagent_heads.chain_node_id` down through `parent_node_id`) and nodes its compaction copied (`metadata.extensions["compact/prior_node_ids"]`) are skipped; messages repeated by `message_id` are read once. An `assistant` message's `tool_calls` (`[{ id, name, arguments_json }]`) are the calls; a `tool` message with `tool_call_id` is the result (`content` text, or JSON `{ output, exit_code, shell_id, is_error }`). `edit` counts `old_string` → `new_string` (a `replace_all` edit counts one occurrence), `write` a new file, `apply_patch` parses the `*** Begin Patch` envelope, `notebook_edit` counts `new_source` lines; `read` and `notebook_read` are reads, `grep` / `glob` / `find_file_by_name` searches; `exec` (also `shell_command`, `local_exec`) takes its exit code from the result's `exit_code` or its `Exit code: N` line, a `run_in_background` start and a call with no result are unknown, a test run's verdict comes from the runner's summary; `mcp__<server>__<tool>`, `run_subagent` and the rest are counted, not touches. The title is the `sessions` row's / `meta.json`'s `title`, else the first prompt; times are Unix seconds.

- **Codewhale:** a session's `<id>.json`: its `journal`'s active path (root to `leaf_id`) when it has one, else its `messages`, in order. A `tool_use` block is a call and the `tool_result` block carrying its id is its result; a `tool_result` with `is_error` (or text starting `Error: `) is a failed call that changed nothing, unless it is a shell result ending `Command exited with code N` / `Command timed out after N seconds` (the command ran): `write`, `edit` and `apply_patch` are edits (`edit` takes `edits: [{ oldText, newText }]` or older `search` / `replace` keys; counts from the diff in the result, else the call; a `write` whose summary starts `Created` makes a new file, a plain `Successfully wrote` does not say; a truncated diff uses the result's stated totals; `apply_patch` is one edit per file in its `PatchResult`); `read` and `read_media` reads; `list_dir`, `file_search` and `grep_files` searches; `bash` commands with the exit code from the closing `Command exited with code N` (0 when absent), a timeout, a background start (`Still running after Ns`), a refused, invalid, blocked or path-escaping call that never ran, and "unknown" for `Command aborted`, an `Error:` result with no exit line, or no result. `execute_tools` adds its nested calls' names and times, and `agent` its sub-agent's transcript from `.codewhale/state/subagent-transcripts/` (no times there). Each call has the time of its journal entry; without a journal, the time of its approval receipt when one exists.
- **oh-my-pi:** a session's JSONL file, on the active branch (the parent chain of its last entry); a fork skips the entry ids copied from its parent file. `edit` (replace: `old_string` / `new_string`, or older `oldText` / `newText` / `edits`; patch: `edits[].diff`; freeform `input`: the file from its header when one is there) and `write` are edits, counted from `details.diff` (the line-numbered `+` / `-` rows), else from the arguments; a failed edit changed nothing; `read` reads; `grep`, `glob`, `ast_grep` searches; `bash` commands: exit 0 unless `isError`, the code in `details.exitCode` or `[exit code N]`, a timeout (`details.timedOut`), a background job (`details.backgroundJobs`), and "unknown" for a call with no result. Its sub-agents' own transcripts (`<session stem>/<agent id>.jsonl`) are read with the parent. Each call has the time of its result.
- **Forge:** a conversation's `context` JSON, in order, its sub-agents' conversations (named by `aI` result values, `initiator: "agent"`) included and not listed. `write`, `patch`, `multi_patch`, `remove` and `undo` are edits: the line counts come from Forge's diff lines in the result (the sign after the first `|`), else from the call; `file_created` means a new file, `file_removed` a deleted one, `undo`'s status created/removed/restored; an error result (`is_error`) or a `<permission_denied>` changed nothing; `read` reads; `fs_search` and `sem_search` search; `shell` commands: the exit code in `<shell_output exit_code>`, a permission refusal that never ran, Forge's tool timeout, and "unknown" for a call with no result or a shell output with no exit code (the process was killed by a signal). Each touch has an order-only time from the conversation's creation; the record keeps no other time, so there is no replay.
- **pi:** a session's entries in file order, its `/tree` branches included (they ran); entries a `/fork` copied from the parent session (`parentSession`) are skipped by id, so the work counts once, where it ran. `edit` and `write` are edits (counted from the result's unified `patch`, else from the arguments; a failed edit changed nothing; a write is not marked new), `read` reads, `grep`, `find` and `ls` searches, `bash` and `powershell` commands (exit 0 no status line, a failure ends `Command exited with code N`, a timeout, abort or signal kill is marked unknown), a `bashExecution` message a `!` command. Touches carry the time of their result message. The title is the session's `session_info` name (`/name`, `--name`).
- **Janus:** the pi engine's JSONL sessions, read the same way (`recap --agent janus`; entries in file order, `/tree` branches included, a `/fork` counted once by skipping the ids copied into `parentSession`; `edit`, `write`, `read`, `grep`, `find`, `ls`, `bash`, `powershell`; outcomes the file does not record are worded for Janus). Janus v0.3.2 ships pi 1.6.1; its sessions live under `~/.janus/agent/sessions` (`$JANUS_HOME/agent`, `$JANUS_CODING_AGENT_DIR`, `$JANUS_CODING_AGENT_SESSION_DIR`, the `sessionDir` setting).
- **Reasonix:** a session's `provider.Message` records, in order: the checkpoint `<name>.jsonl` (one JSON message per line), or the native event log `<stem>.events.jsonl` when its first record is a `replace`/`append` record (schema 1, 3, 4 or 5: `replace` resets the transcript, `append` continues it at `message_index`; a torn tail keeps its prefix), or 1.x's schema 2 DAG log (the selected head — last `select` while alive, else the most recently active head — its parent chain with patches and redactions). A `user` message is a person's prompt unless `host_authored`; `local_only` records are display-only and skipped. An assistant `tool_calls` entry `{ id, name, arguments }` is a call and the `tool` message answering its `tool_call_id` is its result; `tool_failure` (present on any error or refusal) means the call failed or was refused (`blocked` / blocked/not-run), `tool_execution` on `bash` carries `exitCode` and `state`. `edit_file`, `multi_edit` and `write_file` count lines from the arguments; a failed edit changed nothing; a write is not marked created; other edits are counted without line counts. The title is `custom_title`, else `topic_title`; the folder is the workspace folder whose slug names the sessions folder.
- **Amazon Q CLI:** the stored `conversations` row for the folder (`key` is the folder; one conversation per folder is kept, a new one replaces the old; `value` is the JSON of `ConversationState`, its `history` of `{ user, assistant, request_metadata? }`). `fs_write` is an edit (lines from the call's `file_text` / `new_str` / `old_str`; an Error result changed nothing); `fs_read` reads (`Line`, `Image`) and searches (`Directory`, `Search`; a batch names a failed operation in its text); `execute_bash` (Windows: `execute_cmd`) runs with the exit code in the result's JSON `exit_status` (a non-zero exit is still a Success status), an Error status never ran (declined with `CancelledToolUses` → "Tool use was cancelled by the user", failed validation, could not start), and "unknown" for a call with no result or a result that is not that JSON. `use_aws`, `gh_issue`, `introspect`, `knowledge`, `thinking`, `todo_list`, `delegate` and MCP tools count as calls. Each touch has the time of the request whose response held its result.
- **Codebuff:** a chat's `chat-messages.json`, in order: a `user` message's `content` is the person's prompt; an `ai` message's `blocks` hold `tool` blocks (`toolName`, `input`, `output`) and `agent` blocks (sub-agents; their own calls are nested in `blocks`). `bash-result-*` messages are the person's own `!` commands and are skipped. Results come from `run-state.json`'s `mainAgentState.messageHistory` by `toolCallId` (`exitCode`, `message` for a timeout or interruption, `errorMessage`, an edit's `message`), and the step times from the `sentAt` of the assistant message that called each tool; a sub-agent's calls are not in that history, so their result is read from the block's `output` string (the UI's YAML-like text, or a bare error message).
- **GitHub Copilot CLI:** each session's event log, in order, its sub-agents' calls included (they
  are in the same log). `create`, `edit`, `apply_patch` and the older `str_replace_editor` are edits,
  counted from the diff Copilot CLI keeps with each, else from the call (a `create` makes a new file;
  a failed edit changed nothing); `view` reads; `glob`, `grep` searches; `bash` and `powershell`
  commands with the exit code Copilot CLI writes (a non-zero exit is still a successful tool call
  there), the test summary from the output, a command started in the background, a refused call
  that never ran. A command still running after its wait gets its exit code from the `read_bash`
  that later read it, or from Copilot CLI's completion notice. Each call has the time it ended. The
  `!` shell commands a person types are not the agent's and are not counted.
- `--open` serves the map with those edits marked (Done, or Issue when worth a look);
  `recap <n>` or `--session <n|id-prefix|file.jsonl>` picks an older session; `--json` gives the data.
- **Watch it back:** with `--open`, a timeline under the map holds the session's touches in time
  order (edits on the upper lane, reads and searches on the lower one). Press play (1×, 4×, 16×;
  1× fits the session into a minute and skips the waits) and the map replays it with the live
  pulses: each edit lights up as it lands, reads in blue, and every file edited so far stays
  marked. Drag or arrow-key the scrubber to any moment; click a mark to open that file. "Live map"
  goes back to the recap and live changes. The timeline carries paths, times and line counts only,
  never a prompt, command or file content, and at most 1,500 touches (every edit first, the rest
  sampled; the bar says so). From git (`--git --since 2h`) each commit is one mark at its commit
  time and the uncommitted work the last one; git has no time per edit, so without `--since`
  there is no timeline.
- Measured on synthetic files with a warm file
  cache (load 40-67 on 18 cores, 2026-12-19): a 71 MB Claude Code transcript (4,098 tool calls)
  in 0.45 s; a 93 MB one (20,000 tool calls) on `torvalds/linux` in 1.5 s, or 7.9 s when a
  95,000-file commit falls in the session (load 120-240, 2026-12-20); a 483 MB Codex rollout that is mostly command output in 0.3 s; a 511 MB worst case
  where every line is a tool call to decode in 2.3-2.5 s. Files are streamed. A busier machine or
  a cold disk is slower: an independent check at load 40-65 measured 9-20 s for files of these
  sizes. Outside git, files changed by commands cannot be listed; the map's corner flags show
  every uncommitted file.

## Let your agent draw on the map (MCP)

Any agent that speaks [MCP](https://modelcontextprotocol.io) can use the map directly: it opens
the map (`show_atlas`), marks files as reading, editing, planned, done or issue with a one-line note
(`highlight_files`), asks where the risky code is (`get_hotspots`), reviews what a Claude Code session
touched (`session_recap`, the same report as `vibe-atlas recap`, for Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI), sees when agents worked across the folder's sessions (`session_timeline`, the same report as `vibe-atlas timeline`), finds a word across sessions (`search_sessions`: prompts, edited file paths and commands, secrets masked), who touched a file, and when (`file_history`, the same report as `vibe-atlas file-history`), sums them per agent (`session_stats`, the same report as `vibe-atlas stats`), gives a period report with the files touched each day (`session_digest`, the same report as `vibe-atlas digest`), lists the files two or more agents worked on in the same period, flagging where their sessions overlapped (`agent_overlaps`, the same report as `vibe-atlas overlaps`), compares two folders' agent activity side by side (`compare_folders`, the same report as `vibe-atlas compare-folders`), compares two agents in a folder (`compare_agents`, the same report as `vibe-atlas compare-agents`), shows when your agents work as a weekday-by-hour heatmap (`activity_heatmap`, the same report as `vibe-atlas heatmap`), ranks every folder your agents worked in on this machine (`projects`, the same report as `vibe-atlas projects`), and ranks the shell commands the agents ran most, grouped by program (`top_commands`, the same report as `vibe-atlas commands`). The model gets a summary of
a few hundred tokens once, and a line or two per highlight call; the full map goes to the view out
of band, so a 5,000-file repository costs about the same context as a 50-file one (about 300 to
400 tokens either way).

The server also starts the browser page and puts its link in every `show_atlas` reply, so in a
terminal agent you ask "show me the atlas" and open the link. `--no-companion` turns the page off.
Add `--live` after `--stdio` to have that page pulse changed files too (live mode is on by default
only in `vibe-atlas open`). `--no-app-tools` leaves out the map view's own tools (`atlas_data`,
`file_preview`) for hosts that render no MCP App views and offer every tool to the model, such as
core DeepSeek Harness.

**Not on npm yet.** Today, from a clone, `node <clone>/backend/dist/index.js setup <your project>`
prints every line below with your paths filled in (see [Run it on your repo](#run-it-on-your-repo)).
For Claude Code it is one command, run from any folder:

```sh
claude mcp add --scope user vibe-atlas -- node /path/to/vibe-atlas/backend/dist/index.js --stdio --live
```

`--scope user` matters: without it, `claude mcp add` files the server under the folder you type it
in, so typed in the clone it would reach no other project. Claude Code, Codex and the Cursor CLI
start the server in the folder the agent runs in, and it maps that folder, so one entry serves
every project. For Codex, the same command after `codex mcp add vibe-atlas --`; for Gemini CLI,
`gemini mcp add --scope user vibe-atlas node -- /path/to/vibe-atlas/backend/dist/index.js --stdio --live`
(its documented form: the server's own flags after `--`); for Qwen Code the same with `qwen` in place of `gemini`; for Open Interpreter `interpreter mcp add vibe-atlas -- <command> <args>`; for Kimi CLI `kimi mcp add --transport stdio vibe-atlas -- <command> <args>` (the name before `--`); for Crush a crushrc line, `mcp add vibe-atlas --command <command> --args <arg> ...` (Bash quoting on every system); for OpenHands CLI `openhands mcp add vibe-atlas --transport stdio <command> -- <args...>`; for Codewhale `codewhale mcp add vibe-atlas --command <command> --arg <arg> ...` (one `--arg` per argument); for oh-my-pi its `mcpServers` member in `~/.omp/agent/mcp.json` (or `setup --write omp`); for Forge the `"vibe-atlas": {"command": ..., "args": [...]}` member under `mcpServers` in `~/.forge/.mcp.json`; for pi `pi mcp add vibe-atlas -- <command> <args>` (through codemode by default; `--exposure direct` declares the tools to the model); for Janus the same with `janus mcp add vibe-atlas -- <command> <args>`; for FreeHand `freehand mcp add vibe-atlas -- <command> <args>` (the command and its arguments after `--`); for Deep Code CLI a `"vibe-atlas": { "command", "args" }` entry under `mcpServers` in `~/.deepcode/settings.json` (there is no `deepcode mcp add`); for Mistral Vibe a `[[mcp_servers]]` block for `~/.vibe/config.toml`; for Amazon Q CLI a `"vibe-atlas": { "command", "args" }` entry under `mcpServers` in `~/.aws/amazonq/mcp.json`; for Codebuff `setup --write codebuff` adds it to `~/.agents/mcp.json` (Codebuff has no mcp add command). `setup --write <agent>` writes any of
them for you ([above](#setup-write)). For Cursor,
`setup` prints the project's `.cursor/mcp.json` with an absolute path to Node (an app started
from the Dock does not see your shell's `PATH`) and `--root` (the Cursor CLI does not expand
`${workspaceFolder}`). In a terminal agent the map's link comes back in the `show_atlas` reply:
ask the agent to "show me the atlas".

The configurations below use `npx -y vibe-atlas`, which works only after the 0.1.0 npm release.
Until then the name is not registered on npm, so do not run them as written: replace
`npx -y vibe-atlas` with `node <clone>/backend/dist/index.js`, with absolute paths.

**Claude Code** (after the 0.1.0 npm release)

```sh
claude mcp add vibe-atlas -- npx -y vibe-atlas --stdio
```

**Cursor** (`.cursor/mcp.json` in the project, or `~/.cursor/mcp.json`; after the 0.1.0 npm release)

```json
{
  "mcpServers": {
    "vibe-atlas": { "command": "npx", "args": ["-y", "vibe-atlas", "--stdio", "--root", "/path/to/project"] }
  }
}
```

**Codex** (`~/.codex/config.toml`; after the 0.1.0 npm release)

```toml
[mcp_servers.vibe-atlas]
command = "npx"
args = ["-y", "vibe-atlas", "--stdio", "--root", "/path/to/project"]
```

**Claude Desktop and other stdio clients** (after the 0.1.0 npm release)

```json
{
  "mcpServers": {
    "vibe-atlas": { "command": "npx", "args": ["-y", "vibe-atlas", "--stdio", "--root", "/path/to/project"] }
  }
}
```

The server maps one directory, its workspace root: `--root`, or the directory the client starts it
in. Flags such as `--max-files 10000` or `--churn-days 365` go after `--stdio`.

Streamable HTTP: `node <clone>/backend/dist/index.js --http --port 3001` serves
`127.0.0.1:3001/mcp` (loopback only). By default no web page may call it: a request from a browser
origin is refused unless you name that origin, for a browser-based host, with
`--allow-origin http://127.0.0.1:4320` (repeatable). Allowing an origin turns on a bearer token,
printed at start-up; send it as `Authorization: Bearer <token>`. `--token <secret>` sets your own.
Request bodies up to 4 MB are accepted (enough for `highlight_files` at its documented caps);
anything malformed or too large gets a JSON-RPC error in JSON, never an HTML page, and `GET /mcp`
answers 405 because the stateless server opens no SSE stream.
Details in [SECURITY.md](SECURITY.md#mcp-transport).

The lines `setup` prints were run in real agent sessions on 2026-12-20: Claude Code 2.1.351 and
the Cursor CLI each opened the map, marked a file, fixed a bug and marked it done, with the map's
link serving that project while they worked; Codex 0.177.4 took its line and started the server
in the project, but could not reach its model from the test machine's network, so no Codex
session ran (`infra/scripts/agent-check.mjs`, [Verification](#verification)). The `npx` blocks
below follow each client's documented MCP format and wait for the npm release; Claude Desktop and
the Cursor editor (as opposed to its CLI) have not been run.

To have an agent mark files without being asked each time, add a line to its instructions file
(`CLAUDE.md`, `AGENTS.md`, `.cursor/rules`): _"While you work, call `highlight_files` with the
files you read and edit, and mark them done when finished."_

## Integrations

### Inline in chat (MCP Apps)

The same server ships the map as one self-contained `ui://` resource for
[MCP Apps](https://github.com/modelcontextprotocol/ext-apps) hosts, so a host that supports the
extension should render the map inside the conversation instead of linking to it. So far the view is
tested in a minimal MCP Apps host of our own (`infra/host-check`, through the official
`AppBridge`) and [a robot has run it in two open-source MCP Apps hosts (MCP Inspector and Open WebUI)](docs/HOST_RUNS.md);
it has not yet run inside Claude, ChatGPT or VS Code themselves.

![Vibe Atlas rendered inside an MCP Apps host](docs/assets/atlas-inline-host.png)

### DeepSeek Harness

After the 0.1.0 npm release (the plugin package `dsh-vibe-atlas` is not on npm yet; until then,
install it from a clone as described in [`code/dsh-plugin/README.md`](code/dsh-plugin/README.md)):

```sh
dsh plugin --profile web add dsh-vibe-atlas
```

This registers the server, so the agent gets `show_atlas`, `highlight_files`, `get_hotspots`, `session_recap`, `session_timeline`, `search_sessions`, `file_history`, `session_stats`, `session_digest`, `agent_overlaps`, `compare_folders`, `compare_agents`, `activity_heatmap`, `projects`, `top_commands` and `compare_sessions`.
Core `dsh` shows tool cards, not MCP App views, so the map opens from the browser link in the tool
result. To render it inline in the `dsh web` chat, use the community `dsh-mcp-apps` host plugin
instead and set `allowAppToolCalls: allow` for the server, which lets the view make its own
read-only calls. That setup was checked in a real `dsh` (0.2.3-alpha.4 and 0.3.0-rc.4, with a
scripted stand-in for the model, no API key): the map draws in the tool cards. See the
[plugin README](code/dsh-plugin/README.md#inline-in-the-dsh-web-chat-with-dsh-mcp-apps).

### Docker

`docker build -f infra/docker/Dockerfile -t vibe-atlas .`, then
`docker run -i --rm -v "$PWD:/workspace:ro" vibe-atlas` runs the stdio server over a read-only
mount. (Last built and checked 2026-12-11, before live mode.)

### Summary without a view

```sh
node <clone>/backend/dist/index.js scan /path/to/project        # text summary
node <clone>/backend/dist/index.js scan /path/to/project --json # full snapshot
```

(After the 0.1.0 npm release: `npx -y vibe-atlas scan /path/to/project`.)

| Color by churn | File details in dark theme |
|---|---|
| ![Files colored by recent commit count](docs/assets/atlas-churn.png) | ![A file's size, churn, last commit and source preview](docs/assets/atlas-panel.png) |

## What you get

- **A map, not a list.** Squarified treemap, sized by lines of code. Directories collapse when they
  have a single subdirectory, so deep trees stay readable. The list view shows the same directory as
  keyboard-navigable rows, for screen readers and narrow screens.
- **Make it yours.** A settings popover switches theme, density, labels, legend and highlight
  animation; `show_atlas` accepts a `view` preset (`overview`, `review`, `onboarding`), and the
  browser link accepts `&ui=list&theme=dark&density=compact`.
- **Three ways to color.** Language; churn (commits per file in the last 90 days, in logarithmic
  scale); age (how long since each file last changed).
- **Uncommitted work is marked.** Files with changes in the working tree get a corner flag, and the
  header counts them.
- **Live from disk.** In `vibe-atlas open`, a file that changes pulses in cyan and fades, whichever
  agent (or person) changed it. No tool calls needed.
- **Agent highlights.** Reading, editing, planned, done, and issue highlights pulse on the map as
  the agent works, with one-line notes, and a legend chip that jumps to each.
- **Drill-down without losing context.** Click a directory to zoom, the breadcrumb walks back,
  `/` filters by path, Esc steps back. The detail panel shows size, churn, last commit, and the
  first lines of the file; inside a chat host, also one-click prompts to explain it, review it, or
  suggest tests.
- **Share it.** One button saves the current map as a PNG, through the host's download API inside
  chat, or straight to your downloads folder in the browser view.
- **Hotspots that mean something.** Large files that change often, with lockfiles excluded and
  small manifests such as `package.json` weighted below real code. Without git history, it falls
  back to largest files and says so.
- **Live, and cheap to keep live.** A status chip shows Live, Reconnecting or Paused (with Retry).
  In the browser view the server holds each poll open and answers the moment something changes;
  inside a chat, polls are tool calls that slow down while nothing happens (4 → 12 s) and snap
  back on activity. In a chat the view polls on its own only with `--live`, and stops after one
  call in a host that asks you to approve each call (Resume to keep checking every 15 s). Every poll is conditional: an idle one costs a few hundred bytes whether the
  map holds no highlights or 200.
- **Says what it left out.** A huge repository draws its 4,000 largest files and tells you how many
  it skipped and how to draw more (`--max-files`); unreadable folders, an empty folder, a missing
  path or a repository without history each get a message that says what to do next.

## MCP tools

| Tool | Who calls it | What it returns |
|---|---|---|
| `show_atlas` | the model | Text summary, compact structured summary (no file list), full map in `_meta` for the view |
| `highlight_files` | the model | Adds or replaces highlights; a short reply (what it marked, counts, the link), full map in `_meta` for the view |
| `get_hotspots` | the model | Ranked hotspots as text and structured data |
| `session_recap` | the model | What a Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session in this folder touched: edits, files its shell commands changed (from git), edits outside it, files worth a look, risky commands (secrets masked); paths and counts only. Takes a session id, id prefix or number (never a file path) and `agent`; `session: "list"` lists the folder's sessions, numbered (titles, never prompts) |
| `session_timeline` | the model | Day-by-day activity timeline of the folder's sessions across agents, oldest first: each session's time range, agent, title, prompt count, files changed, commands, and whether it overlapped another agent's session; `days` and `agent` filter it. Counts, times and folders only, never prompts or command lines |
| `search_sessions` | the model | Finds a word across the sessions on this machine, or one folder's: each session's recorded prompt, the file paths its edits changed, and its commands (case-insensitive, every word must appear; secrets masked; never reasoning, tool outputs or file bodies). Ranked by matches, then newest; each hit carries the session id, agent, title and time, kind, matching text and snippet, and count. Takes `query` and optional `path`, `agent` and `limit` |
| `file_history` | the model | Who touched a file, and when: every session across agents recorded for the folder that edited it, read it (read only) or changed it by a shell command (from git), oldest first, with the session's time, agent, title and id, the action and edit count, and the session's recorded prompt when it names the file (secrets masked). Takes `file` (a full path suffix, a basename, case-sensitive, or a directory prefix) and optional `path` and `agent`. Counts, times, titles and file paths only; the home folder is written `~` |
| `session_stats` | the model | Per-agent activity totals for the folder's sessions: sessions, prompts, files changed, commands, active days, first and last activity and average session length, with a totals row and the busiest agent; `days` and `agent` filter it. Counts and times only, never prompts, command lines, paths or titles |
| `session_digest` | the model | What happened across agents in a period (default the last 7 days), oldest first: each day's sessions (time range, agent, title, prompt count, files changed, commands) and the files touched that day, totals per agent for the period and the top files; `days` and `agent` filter it. Counts, times, titles and file paths only, never prompt text or command lines |
| `agent_overlaps` | the model | Files two or more agents worked on in the same period (default the last 30 days), ranked by number of agents then sessions that touched each: per file the agents, their session counts and first/last touch times, and `overlapping` (two agents' sessions that touched the file ran at the same time or within the same hour). `days` and `min_agents` (2-10) filter it. File paths, agent names, counts and times only, never prompts, titles, command lines or file contents |
| `compare_folders` | the model | Two folders' agent activity side by side over a period (default the last 30 days): per folder its sessions, prompts, files edited, commands, active days and agents seen (with session counts); then the differences (A - B and which folder is larger) and the files edited in both folders (the shared files, with sessions in each). Takes `a` and `b` (relative to the workspace root, absolute, or `~/...`) and optional `days`. A folder that does not exist is an error; a folder with no sessions in the period is shown as zeros. Counts, agent names and file paths only, never prompts, titles, command lines or file contents; the home folder is written `~` |
| `top_commands` | the model | The shell commands the folder's sessions ran most over a period (default the last 30 days), grouped by the command's first word (the program name, after leading `NAME=value` environment assignments): for each program how many times it ran, how many sessions ran it, and one example command line (secrets masked; the home folder written `~`). Ranked by count, then program name; `days`, `agent` and `limit` (1-100, default 20) filter it. Counts and one masked example per program only, never prompts, titles, file contents or other commands' arguments |
| `compare_agents` | the model | Two agents' activity side by side in a folder over a period (default the last 30 days): per agent its sessions, prompts, files edited, commands, active days, tool calls, average session length and top files (up to 5, by sessions then edits); then the differences (A - B and which agent is larger) and the files edited by both agents (the shared files, with sessions in each). Takes `a` and `b` (agent ids like `claude-code`, `codex`, `gemini`, or names like `Claude Code`; an unknown agent is an error listing the valid ones) and optional `path` and `days`. An agent with no sessions in the period is shown as zeros. Counts, agent names and file paths only, never prompts, titles, command lines or file contents; the home folder is written `~` |
| `compare_sessions` | the model | Two agent sessions side by side, by id or id prefix (looked up across every folder on this machine) or in one folder (`path`, with `latest` and the numbers `session_recap` lists): each session's agent, title, folder, time range, prompt count, files edited, files its shell commands changed (from git), commands run and risky commands (masked); what differs (files, files changed by commands, commands, prompt count, whether one continues the other) and the overlaps (files edited in both, files changed by commands in both, masked commands both ran, time both were running). Every list is cut at 25 items with the full count shown. Paths, counts, masked command lines and agent titles only, never prompt text. Same report as `vibe-atlas compare-sessions` |
| `activity_heatmap` | the model | When your agents work: over a period (default the last 30 days) the folder's sessions counted once at each session's local start time by weekday (Mon-Sun) and hour (00-23), as a 7x24 grid with a scale legend (`·` for 0, then four shades by quartile of the busiest cell), totals per weekday and hour, and the busiest hour and weekday; optional `days` and `agent`. Counts and times only, never prompts, titles, file paths or commands |
| `projects` | the model | Which folders your agents worked in on this machine, ranked, over a period (default the last 30 days): every folder with sessions anywhere on this machine, with its sessions, prompts, files edited, commands, last activity (relative) and agents seen (with session counts). Ranked by sessions, then last activity. Takes optional `days`, `agent` and `limit` (1-100, default 20; the list is cut at `limit` and the header says so). Cursor's transcripts do not name their folder and Aider's history has no list of repositories, so neither is counted here. Counts, agent names and folder paths only, never prompts, titles, command lines or file contents; the home folder is written `~`. Text-only |
| `atlas_data` | the view only | Full snapshot or current highlights, with optional rescan |
| `file_preview` | the view only | First lines of a file for the detail panel |

The view-only tools carry `_meta.ui.visibility: ["app"]`, so hosts hide them from the model.

**Hosts that strip `_meta`.** The full map travels in `_meta` so that it never reaches the model.
A host that drops `_meta` still works: the view reads the map itself through `atlas_data`. When
the host also blocks the view's own tool calls, start the server with `--snapshot-in-result` (or
`VIBE_ATLAS_SNAPSHOT_IN_RESULT=1`). `show_atlas` and `highlight_files` then also put the map and
its revision in `structuredContent`, and the view renders from that. It is off by default. A host
that passes `structuredContent` to the model would then send it the whole file list: more than
10k tokens for 1,200 files, and it grows with the repository.

## Submodules

Submodules are not drawn in 0.1. In the superproject's map, a submodule is skipped: its gitlink
is not a file, and its contents are not scanned. To map a submodule, open it directly, for example
`vibe-atlas open path/to/submodule` or `show_atlas` with `path` set to it. It is then mapped as a
repository of its own, with its own churn and uncommitted changes.

## Security

- The server maps one directory, its **workspace root** (`--root`, default: the working directory).
  Every path a caller supplies is resolved, symlinks are followed, and the real path must stay
  inside the root. Escapes are refused with an error, including `..`, absolute paths, and symlinks
  that point out of the tree. `--allow-any-path` lifts this; the default is closed.
- File previews read at most 64 KB and 400 characters per line.
- The browser view binds to `127.0.0.1`, checks the token with a constant-time compare on every
  request, checks the `Host` header, answers `GET` plus one token-checked `POST` (the optional
  Claude Code hook naming the tool behind a change), and sends a strict CSP.
- MCP over HTTP (`--http`) binds to `127.0.0.1`, refuses every browser origin not named with
  `--allow-origin`, and requires a bearer token once any origin is allowed (see
  [SECURITY.md](SECURITY.md#mcp-transport)). stdio, the default, opens no port for MCP.
- The scan skips `.git`, `node_modules`, build output, and everything `.gitignore` covers. Files
  larger than 512 KB are not read for line counts.

## How it is built

```
backend/    MCP server: scanner, revisions, hotspot ranking, companion page  (TypeScript, zod, @modelcontextprotocol v2)
frontend/   The map: canvas treemap + list view behind one View contract  (TypeScript, Vite, single-file bundle)
  source/     the data contract and its two transports: mcp.ts (App Bridge), http.ts (browser tab)
  core/       state-free contracts: view, registry, capabilities, live health, colors, format, theme
  app/        store, selectors, controller, chrome, stage, polling + poll policy, keyboard
  views/      treemap/ and list/ renderers, registered statically
  components/ breadcrumb, stats, notice, legend, live status, panel, popover, view switch, tooltip, message
  settings/   versioned settings schema, store, adapters, bootstrap
code/       dsh plugin bundle (Cordis plugin + patch, to be published as dsh-vibe-atlas)
data/       A sample snapshot and summary (ext-apps) and a six-file fixture
infra/      Browser, host and packaging checks, the MCP Apps test host, the web demo build, Dockerfile, CI workflow
docs/       Architecture, launch plan and launch kit (docs/launch/), screenshots
```

The UI ships as a single `ui://` resource of about 340 KB, gzip about 98 KB, with nothing loaded
from the network. The snapshot is a compact tuple format: path, lines, bytes, language index,
churn, last commit, flags. Module boundaries (views never reach the source; only `source/mcp.ts`
touches the MCP SDK; source modules stay under 250 lines) are enforced by
`backend/tests/boundaries.test.ts`. See [docs/architecture.md](docs/architecture.md).

## Verification

Everything below runs on macOS against the built artifacts. CI also runs the unit and end-to-end
suite on Ubuntu and macOS (Node 20 and 24) and Windows (Node 24), the release rehearsal on Ubuntu,
macOS and Windows, and the quick start on Ubuntu; the browser and inline-host checks run on a local Mac only. Current pass counts and
dates are in [STATUS.md](STATUS.md); this table says what each check covers.

| Surface | How it was verified |
|---|---|
| MCP over stdio | Real MCP client: lists 18 tools, reads the `ui://` resource, calls every tool, checks path-escape errors; Node 20 and 24 in CI, 22 locally |
| MCP over Streamable HTTP | Real MCP client against `--http --port 0`; cross-origin requests refused by default; an allowed origin gets CORS for that origin only; 401 without the bearer token; foreign `Host` refused |
| Inline in chat (our test host; a robot in two open-source hosts) | Minimal MCP Apps host (`infra/host-check`) mounts the view in a sandboxed iframe and delivers the result through the official `AppBridge`; verified with `_meta` stripped too, where the view falls back to `atlas_data`, with two parallel calls, and with the poll cadence timed at the bridge; automated by `infra/scripts/host-check.mjs`. A robot has also run the server and view in MCP Inspector 2.20.0, Open WebUI 0.14.3 and MCPJam CLI 7.5.0 ([docs/HOST_RUNS.md](docs/HOST_RUNS.md)) |
| Browser view | Headless Chrome drives hover, click, preview, Escape, color modes, filter, legend filter, zoom, breadcrumb, `/` shortcut, and the PNG export; fails on any console error |
| Views and settings | A second headless suite switches treemap ↔ list, opens a list row into the panel, toggles density/labels and theme, checks `?ui=list&theme=dark&density=compact`, verifies reduced motion and ARIA/focus invariants, and runs axe-core (WCAG A/AA) over both views |
| Interaction and phone | Hover dwell, micro tiles, canvas arrow keys, the "small files" keyboard target, live health and conditional polls, and a 390×844 touch phone |
| First-run states | Empty folder, unreadable folder and files, a file cap, a missing path, no git, no commits: the message, note bar, stats and legend in both views, axe on the note bar, a phone |
| Accessibility QA (round 39) | `infra/scripts/ui-check-a11y.mjs` (starts its own server on a scratch repo with two Claude Code sessions): the session bar and "Before you trust it" disclosures (`aria-expanded`/`aria-controls`, Escape returns focus), picking a session by keyboard keeps focus on the picked row, axe-core (WCAG A/AA) at 0 serious or critical with the session list and review open in dark, light and a 390×844 phone, a 60-character unbroken session title and a 100-character unbroken file name wrap instead of scrolling, the list view's ArrowLeft (up a folder), a filtered empty list ("No \<Language\> files in this folder.", `role=status`), Alt+ArrowLeft in search not zooming, the settings dialog taking focus on open and returning it on Escape, and the light-theme uncommitted dot |
| Accessibility QA (round 40) | `infra/scripts/web-demo-a11y.mjs` (the single-file web demo built to `infra/web-demo/dist/index.html`, served with its CSP, its own headless Chrome): axe-core (WCAG 2.0/2.1/2.2 A+AA and best practices) at 0 serious or critical on the map, the language filter, the settings dialog, the list, the details dialog and the recap open in light, dark and a 390×844 phone; headings in order (h1, the recap's h2, then h3 sections only — the export's "Before you trust it" is nested as an h3); tab order intro → toolbar → map → legend filters → recap → replay box with a visible `:focus-visible` ring on every stop (links 2 px); Escape closes the settings dialog, then an open details dialog before an active filter (focus back on its row), then the filter; the recap closes from anywhere but only after a view dialog on top of it, focus returns to the opener and never to the body; the legend/filter bar is named; the language filter and the recap announce in live regions; the search placeholder and theme colours keep 4.5:1 in light and dark. Round 47 adds the comparison panel (66 checks): a region named by its title and controlled by both its buttons, opened from `?compare=open` and announced without moving focus, one panel at a time (the recap button swaps it out), Escape from outside and inside with focus back on its opener, its close button and link in tab order with 2 px rings, the report text at 4.5:1 in light and dark, and on a 390×844 phone no horizontal overflow with the panel axe-clean. Round 48 adds the session stepper (80 checks): a named group in the replay box with three labelled buttons whose visible text is part of their names, opened from `?moment=9` and announced in the live region without the recap opening over it, ArrowRight/ArrowLeft stepping with focus kept, Home/End with the ends `aria-disabled` and Enter on them a no-op, Enter on Play resuming and Enter on Pause pausing again, Compare → close → Prev → Pause/Play → Next in tab order with 2 px rings, the label and buttons at 4.5:1 on the replay box (15.96, 9.67, 8.95), axe-clean in light, dark and on a 390×844 phone where the three buttons are 44 px, the label wraps under them and nothing overflows. Round 49 extends it to 93 checks: Space on the focused Next steps a moment, Tab still lands on Next at the last moment while `aria-disabled` (not `disabled`) and Space on it is a no-op, `?moment=12` opens paused at the last moment (announced, Next disabled and reached by Tab), `?moment=99`, `?moment=0` and `?moment=abc` are ignored (the replay plays on, stepper enabled), and the label and all three buttons (the disabled end too) keep 4.5:1 in light, dark and on a 390×844 phone in both themes, axe-clean on the dark phone `ui-check-a11y.mjs` (round 40, 51 checks) adds the replay bar (named region, speed group, slider with a spoken clock time and touch, ArrowLeft/End/Enter/Exit keyboard, focus handed to Play on Exit) and the Escape ladder with a filter active |
| Packaging | `npm pack` of both packages, an offline install of the server tarball, MCP over stdio from the installed bin, and the dsh plugin's registered command (`infra/scripts/pack-check.mjs`) |
| DeepSeek Harness | `infra/scripts/dsh-check.mjs`, a scripted stand-in for the model (no API key): `dsh-mcp-apps` 0.3.1 on `dsh` 0.2.3-alpha.4 and 0.3.0-rc.4 (17/17; the map draws in the `dsh web` chat with `allowAppToolCalls: allow`, and with `deny` + `--snapshot-in-result`); the `dsh-vibe-atlas` plugin through core `dsh`'s MCP manager (4/4; the fifteen model tools offered, no inline view). Earlier: `dsh plugin add` into a throwaway profile on `0.2.2-rc.5`, and `0.2.3-alpha.3` accepts and composes the bundle too (2026-12-05, from a dsh checkout; not rerun since) |
| Large repositories | `infra/scripts/scale-bench.mjs` on shallow clones, 2026-12-20, an M5 Max Mac under heavy load (load average 80 to 240, so slower than an idle machine), medians of 3. From `vibe-atlas open` to a painted map in headless Chrome: `facebook/react` (7,353 files) **0.44 s**, `kubernetes/kubernetes` (32,120) **0.96 s**, `torvalds/linux` (97,399) **1.27 s**; the map data is 58 to 61 KB gzip at each size (4,000 largest files drawn), the browser paints it in about 22 ms and holds under 9 MB of JS heap; idle with the tab open, the server used 0.01 s of CPU in 60 s; a file written on disk pulsed on screen in about 200 ms (180 to 247). Every Linux file drawn (`--max-files 100000`): 6.8 MB of map data (1.1 MB gzip), 2.4 to 3.8 s to the map, a 120 ms paint. Details: `logs/2026-12-20-r7-scale.md` |
| Container | `docker build` of `infra/docker/Dockerfile`, then `scan` on a read-only mount and a real MCP client talking to the server inside the container (last built 2026-12-11, before live mode) |
| Web demo | `infra/scripts/web-demo-check.mjs` loads the demo in headless Chrome (`--serve` the built folder or `--url` the deployed page): the map draws from the embedded snapshot, the replay reaches the map and moves on, a file's preview opens, the recap opens after the first loop and closes and reopens from its button, the comparison panel opens from its button with the `compare_sessions` report on screen, swaps with the recap and closes on Escape, the stepper pauses the replay at a moment (Next, arrow keys, Home/End, the ends, Play, `?moment=9`, `?replay=off`) with the label, the live region, the caption and the map following, a phone keeps 44 px controls (stepper included, with its label on its own line and no horizontal overflow) and 4.5:1 recap colours, no console error or CSP violation (59/59 on the round-49 build; 51 before: adds Space on Next, `?moment=12` with Tab reaching the disabled Next, `?moment=0`/`99`/`abc` ignored, the Compare button toggling its panel closed, and the phone in dark with 4.5:1 stepper contrast; saves a screenshot of the map, the recap, the comparison and the stepper). `backend/tests/web-demo.test.ts` checks the page is self-contained (CSP `connect-src 'none'`), holds no local path, carries the very recap checklist and `compare_sessions` text the real code produces for the two scripted sessions, and pins the stepper's moments (`momentsOf`/`momentAt`: 16 steps fold into 12 moments, every moment changes the map), its markup and its pause/resume logic (36/36; round 49 adds every moment's label and live wording, no `disabled` attribute on the stepper buttons, the `?moment=N` guards, and the comparison's toggle and focus-return logic) |
| Imported documents and recovery (round 49) | `infra/scripts/import-doc-check.mjs` (the built CLI, its own headless Chrome): `compare-sessions --json`, `export latest --json` and the folder overview (`export --folder <empty> --json`) rendered again with `vibe-atlas import <file.json> --html` / `--md` are byte-identical to the direct `--html` / `--md` writes; the three imported HTML pages opened from disk (`file://`) have no `<script>`, no inline event handler or `javascript:` link and no embedded content, the strict CSP meta (`default-src 'none'`; inline style by SHA-256 hash only), exactly one request (the file itself — a loopback server the pages could reach got 0 hits), no console error, the report on screen, and fit 390×844 with no horizontal overflow (**51/51**). `backend/tests/recovery-resilience.test.ts` (**41/41**, 9,381 `expect()` calls): corrupt, truncated (mid-line, mid-JSON, and a partial last line as after a crash mid-write), empty, binary and older-schema transcripts (fields missing, older timestamp formats) for every reader — JSONL (Claude Code, Codex, Cursor, Copilot CLI, Gemini CLI), task folders (Cline, Roo Code), whole-file JSON (jcode, Zed threads, Aider) and the other text and object readers; a session file that disappears between listing and reading (one plain `Session file not found…` sentence, or a plain sentence for a damaged SQLite session database — never a raw `ENOENT` or SQLite error); truncated, hand-edited and older-version (`0`, missing, `"1"`, `1.5`, `null`) export JSON refused with one plain line and an existing target left untouched; and the shared document writer (`writeDocument`) writing a temporary file beside the target and renaming it into place: a failed write into a read-only folder leaves an existing target untouched with no temporary file left behind, an existing target keeps its permissions, and a valid import equals the direct render |
| Claude Code, Cursor, Codex | `infra/scripts/agent-check.mjs` (not in CI: needs the agents signed in) runs the lines `setup` prints, from the clone, in a scratch config home, then a real model session in a scratch project with a bug: **Claude Code** 2.1.351 and the **Cursor CLI** 2026.12.15 each called `show_atlas` and `highlight_files`, fixed the bug and ran the tests; the map's link from the agent's reply served that project (not the clone) while it worked; `recap` of the Claude Code session listed the edit and the passing test run. **Codex** 0.177.4 took its line and started the server in the project folder, but its model service answered 403 from the test machine's network, so no Codex session ran (2026-12-20) |

Known gaps: a Codex model session with Vibe Atlas, the Cursor editor and Claude Desktop, and the commercial MCP Apps hosts
(Claude, ChatGPT, VS Code) have not been run with Vibe Atlas yet; the inline-host and
`_meta`-stripping checks run against our own harness. Core DeepSeek Harness does not render MCP App
views (community host plugins add that), so inside plain `dsh` the map opens in a browser. On
Windows, the full unit and end-to-end suite passes in CI (`windows-latest`, Node 24), and so do
the release rehearsal and the install straight from GitHub; the browser checks, the inline-host
checks and a real Windows desktop have not been run.

## Development

```sh
bun install
bun run build       # frontend bundle, then server bundle with the UI copied in
bun run typecheck
bun run test        # unit + end-to-end: real MCP client over stdio, companion over HTTP
bun run start       # build, then the stdio MCP server
```

End-to-end tests drive the built server; run `bun run build` before `bun run test`.
`npm run build:node` (after `npm ci`) makes the same single-file server bundle with esbuild
instead of bun, for running from a clone without bun; releases, the test suite and CI's main jobs
use the bun build. `npm ci` installs from `package-lock.json`, which pins every direct dependency
to its `bun.lock` version (`backend/tests/lockfiles.test.ts`); after changing a dependency with
bun, run `node infra/scripts/npm-lock.mjs` to regenerate it.

The browser and host checks live in `infra/scripts/` and drive headless Chrome over the DevTools
protocol, failing on any console error: `ui-check.mjs` (the map), `ui-check-views.mjs` (views,
settings, accessibility), `ui-check-interaction.mjs` (interaction and phone),
`ui-check-states.mjs` (first-run states, starts its own server), `ui-check-a11y.mjs` (session bar,
review checklist, replay bar, keyboard, long text, themes, empty states; starts its own server),
`ui-check-live.mjs` (live mode: a write on disk to a pulse on screen; starts its own server on a
scratch repo),
`import-doc-check.mjs` (the CLI's imported HTML pages opened from disk: no script, no request, 390 px fit),
`web-demo-a11y.mjs` (the single-file web demo's accessibility: axe in light, dark and on a phone,
tab order and focus rings, heading order, Escape and focus hand-off, roles and labels, live
regions, contrast, the recap, the comparison panel and the session stepper; starts its own Chrome) and
`host-check.mjs` (the real `AppBridge` handshake against `infra/host-check/`, a minimal MCP Apps
host). `pack-check.mjs` is the
offline release rehearsal and `poll-bytes.mjs` measures idle poll cost. The exact commands are in
[STATUS.md](STATUS.md#commands); see also [infra/README.md](infra/README.md) and
[infra/host-check/README.md](infra/host-check/README.md).

## Credits

Built on the [Model Context Protocol](https://modelcontextprotocol.io) and its
[MCP Apps extension](https://github.com/modelcontextprotocol/ext-apps). Squarified treemap
algorithm by Bruls, Huizing, and van Wijk (2000).

## License

MIT
