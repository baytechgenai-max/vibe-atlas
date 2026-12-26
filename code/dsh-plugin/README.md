# Vibe Atlas for DeepSeek Harness

A live, git-aware map of your codebase that your agent draws on and highlights while it works.

[![Vibe Atlas: files sized by lines of code, colored by language](icon.svg)](https://github.com/deepseek-ai/deepseek-harness)

## What it does

The plugin registers [Vibe Atlas](../../backend) as an MCP server, so every `dsh` session gets fifteen tools:

| Tool | What the agent does with it |
|---|---|
| `mcp__vibe-atlas__show_atlas` | Draw the map: files as tiles sized by lines of code, colored by language, churn, or age |
| `mcp__vibe-atlas__highlight_files` | Mark what it is reading, editing, planning, finishing, or worried about, as it works |
| `mcp__vibe-atlas__get_hotspots` | Find the large files that change most often, before a refactor |
| `mcp__vibe-atlas__session_recap` | Recap what the last Claude Code, Codex, Open Interpreter, Cursor, Gemini CLI, OpenCode, MiMo Code, Copilot CLI, Cline, Roo Code, Kilo Code, Aider, Zed, Continue, VS Code Copilot Chat, Goose, Qwen Code, Kimi CLI, Crush, OpenHands, Codewhale, oh-my-pi, Forge, pi, Janus, Reasonix, FreeHand, Deep Code CLI, Mistral Vibe, Amazon Q CLI, Codebuff, jcode, Qoder CLI, Qoder CLI CN, Factory Droid CLI or Devin CLI session in the folder touched, with a review checklist |
| `mcp__vibe-atlas__session_timeline` | Day-by-day activity timeline of the folder's sessions across agents: time range, agent, prompt count, files changed, commands, and overlaps with another agent's session |
| `mcp__vibe-atlas__search_sessions` | Find a word across the sessions on this machine, or one folder’s: recorded prompts, edited file paths and commands, ranked by matches, secrets masked |
| `mcp__vibe-atlas__file_history` | Who touched a file, and when: every session across agents that edited it, read it or changed it by a command, oldest first, with the session's time, agent, title and prompt when it names the file |
| `mcp__vibe-atlas__session_stats` | Per-agent activity totals for the folder's sessions: sessions, prompts, files changed, commands, active days, first/last activity, average session length, totals and the busiest agent |
| `mcp__vibe-atlas__session_digest` | What happened across agents in a period (default the last 7 days): each day's sessions and the files touched that day, totals per agent for the period and the top files |
| `mcp__vibe-atlas__agent_overlaps` | Files two or more agents worked on in the same period, ranked by agents then touches, with each agent's sessions and touch times and an overlap flag |
| `mcp__vibe-atlas__compare_folders` | Two folders' agent activity side by side over a period (default the last 30 days): sessions, prompts, files edited, commands, active days and agents for each, the differences and the files edited in both |
| `mcp__vibe-atlas__top_commands` | The shell commands the folder's sessions ran most over a period (default the last 30 days), grouped by program: count, sessions and one masked example each |
| `mcp__vibe-atlas__compare_agents` | Two agents' activity side by side in a folder over a period (default the last 30 days): sessions, prompts, files edited, commands, active days, tool calls, average session length and top files for each, the differences and the files edited by both |
| `mcp__vibe-atlas__activity_heatmap` | When your agents work: sessions by weekday (Mon-Sun) and hour of day (00-23) over a period as a 7x24 grid with a scale legend, totals and the busiest hour and weekday |
| `mcp__vibe-atlas__projects` | Which folders your agents worked in on this machine, ranked over a period (default the last 30 days): sessions, prompts, files edited, commands, last activity and agents seen, ranked by sessions then last activity |

The agent gets a text summary in its context; the full map is delivered out of band, so a
2,000-file repository does not spend 2,000 files' worth of tokens.

Core `dsh` does not render MCP App views, and its MCP client offers the model every tool a server
lists, including tools meant for the view only. So the plugin starts the server with
`--no-app-tools`, which leaves out the view's own two tools (`atlas_data`, `file_preview`). The
model is offered the fifteen above, about 760 bytes less on every request (measured with dsh
0.2.3-alpha.4 and 0.3.0-rc.4). The map opens in a browser through the link in the summary, or
inline with the `dsh-mcp-apps` host plugin ([below](#inline-in-the-dsh-web-chat-with-dsh-mcp-apps)).

## Install

**Not on npm yet.** `dsh-vibe-atlas` and the `vibe-atlas` server it starts are published with
0.1.0; until then the names are not registered on npm, so do not run the npm form below.

> **Warning: do not point the plugin at `npx vibe-atlas` before the 0.1.0 release.** Nobody here
> owns that npm name yet, so npx would download whatever someone publishes under it. The plugin
> guards against this: with the default `command` / `args` it runs the server built in your clone
> (`node backend/dist/index.js --stdio`), stops with "not built yet" if you have not built it, and
> refuses the npx default with a "not published on npm yet" error when it is not loaded from a
> clone. Do not set `command: npx` with `vibe-atlas` in `args` yourself until the release.

From a clone of the repository, build first (`bun install && bun run build`), then add the plugin
folder. It finds the built server beside it; to use a different build, set `command` / `args`
under [Configure](#configure):

```sh
dsh plugin --profile web add ./code/dsh-plugin
```

After the 0.1.0 npm release:

```sh
dsh plugin --profile web add dsh-vibe-atlas
```

Then the first run downloads the `vibe-atlas` server with `npx`: one ~930 KB package with no
dependencies. To map a directory other than the one `dsh` was started in, set `root` (see below).

## Configure

Override the `vibe-atlas` row in your profile's `cordis.patch.yml`. A patch replaces the whole
config, so list every key you want:

```yaml
- id: vibe-atlas
  config:
    root: /path/to/project
    command: node
    args: ['/path/to/vibe-atlas/backend/dist/index.js', '--stdio', '--no-companion']
    startupTimeoutMs: 60000
```

| Key | Default | Meaning |
|---|---|---|
| `root` | the directory `dsh` was started in | Project to map; the server refuses paths outside it |
| `command` | `npx` | Executable that starts the server. Left at the default together with `args`, the plugin runs the clone's built server instead when loaded from a clone, and refuses npx until the server is on npm |
| `args` | `['-y', 'vibe-atlas@^0.1.0', '--stdio']` | Arguments for the command |
| `serverName` | `vibe-atlas` | MCP server name, which prefixes the tools the agent sees |
| `appTools` | `false` | Also offer the view's own tools (`atlas_data`, `file_preview`) to the agent. Off because core `dsh` renders no views |
| `startupTimeoutMs` | `60000` | How long the server may take to start (the first `npx` run downloads it) |

Server flags go at the end of `args`. For a repository with more than 4,000 files, the map draws
the largest 4,000 and its summary says how many it left out; to draw more:

```yaml
- id: vibe-atlas
  config:
    command: node
    args: ['/path/to/vibe-atlas/backend/dist/index.js', '--stdio', '--max-files', '10000']
```

(After the 0.1.0 npm release the same works with `command: npx` and
`args: ['-y', 'vibe-atlas@^0.1.0', '--stdio', '--max-files', '10000']`.)

`--churn-days <n>` widens the git history window (90 days by default), and `--no-companion` stops
the browser view.

## Turn it off

`dsh plugin --profile web remove dsh-vibe-atlas` stops the server and withdraws the tools.

## Interactive map outside the harness

Core DeepSeek Harness connects to MCP servers as a client and shows their tools as tool cards, but
it does not render MCP App views (checked in `0.2.3-alpha.4` and `0.3.0-rc.4` on 2026-12-20: the
tool cards show no view, and its MCP client keeps a result's `content` and `structuredContent` but
not its `_meta`). Without a host plugin, the agent works from the summary; for the full map, the
server also serves a browser view:

```sh
node /path/to/vibe-atlas/backend/dist/index.js open /path/to/project   # npx -y vibe-atlas open … after the 0.1.0 npm release
```

It prints a `127.0.0.1` link; with the default launch, the plugin's tool replies carry that link
too. The same map renders inline in MCP Apps hosts ([MCP Apps](../../README.md#inline-in-chat-mcp-apps)),
and in the `dsh` web chat with the host plugin below.

## Inline in the dsh web chat, with dsh-mcp-apps

The community host plugin [`dsh-mcp-apps`](https://www.npmjs.com/package/dsh-mcp-apps) (0.3.1)
renders MCP App views as sandboxed iframes in the chat of the **web** profile. Vibe Atlas's map
draws there inline, in the `show_atlas` and `highlight_files` tool cards ("Interactive App").
Checked on 2026-12-20 with `dsh-mcp-apps` 0.3.1 on `dsh` 0.2.3-alpha.4 and 0.3.0-rc.4.

1. Install it into the web profile. Do not also add `dsh-vibe-atlas` there: both would register
   the same tools.

   ```sh
   dsh plugin --profile web add dsh-mcp-apps
   ```

   `dsh-mcp-apps` 0.3.1 declares peers for `dsh` `^0.2.1-rc.5`, so `dsh` 0.3.x refuses it
   ("installation rejected: Plugin dsh-mcp-apps@0.3.1 is incompatible with dsh 0.3.0-rc.4").
   On 0.3.x you have to accept that risk yourself first, then add it:
   `dsh plugin --profile web allow-version dsh-mcp-apps@0.3.1 --dsh-version <your dsh version> --accept-risk`.
   With that exemption everything below also passed on 0.3.0-rc.4.

2. Register Vibe Atlas in `~/.dsh/profiles/web/cordis.patch.yml` (a patch of the `mcp-apps` row,
   no `insert:`), and let the view read the map:

   ```yaml
   - id: mcp-apps
     config:
       servers:
         vibe-atlas:
           transport: stdio
           command: node
           args: ['/path/to/vibe-atlas/backend/dist/index.js', '--stdio', '--root', '/path/to/project']
           allowAppToolCalls: allow
   ```

3. Start `dsh web` and ask the agent to show the map.

The host passes the view a tool result's `content` and `structuredContent` but not its `_meta`,
where the map travels, so the view reads the map with its own read-only `atlas_data` call (it reads
only the mapped folder). What `allowAppToolCalls` does to the map:

| `allowAppToolCalls` | Server flags | What you see |
|---|---|---|
| `allow` | none | The map in both tool cards, with the highlight; previews and Refresh work |
| `deny` (the default) | none | No map: the card says `Tool "atlas_data" is not permitted for this session` |
| `deny` | `--snapshot-in-result` | The map as of each tool call, with no app tool call; previews, Refresh and live polling do not work |
| `approve` | none | "MCP App requested execution of tool atlas_data" with **Allow once**, once per view and per read, and only while the agent's turn runs. After the turn, every read fails with `Cannot request approval while agent … is idle`: a view that loads late stays empty, and Refresh never works |

Use `allow`. `--snapshot-in-result` is the fallback if you will not allow app tool calls, and it
costs the model nothing here: `dsh-mcp-apps`, like core `dsh`, sends the model only a result's text
content. The summary (572 bytes on a 13-file project) and the highlight note (146 bytes) were byte
for byte the same with and without the flag.

Not covered: the `headless` profile (there `dsh-mcp-apps` 0.3.1 stays inactive on 0.2.3-alpha.4,
"pending (waiting for service: connection)", so the tools are missing), the `tui` and desktop
profiles, and Windows and Linux.

### How this was checked

With no model and no API key. [`infra/scripts/dsh-check.mjs`](../../infra/scripts/dsh-check.mjs)
sets up a scripted stand-in for the model: a local server speaking the OpenAI Chat Completions
protocol, registered as a custom `dsh` provider with a dummy key, that calls `show_atlas`, then
`highlight_files`, then stops. `dsh web` runs its real agent loop around it, and headless Chrome
types the prompt and reads the chat. In a throwaway `HOME`:

```sh
npm i -g --prefix "$T/dsh" @deepseek-ai/dsh@0.2.3-alpha.4          # also run with 0.3.0-rc.4
HOME="$T/home" "$T/dsh/bin/dsh" plugin --profile web add dsh-mcp-apps@0.3.1
HOME="$T/home-plugin" "$T/dsh/bin/dsh" plugin --profile web add ./code/dsh-plugin
bun run build
node infra/scripts/dsh-check.mjs --dsh "$T/dsh/bin/dsh" --home "$T/home"                    # 17/17
node infra/scripts/dsh-check.mjs --dsh "$T/dsh/bin/dsh" --home "$T/home-plugin" --plugin    # 4/4
```

What a real model adds is not covered: whether it calls the tools when asked, and how long its
turn runs, which decides what `approve` shows.

## Status

The packed plugin is checked offline by `infra/scripts/pack-check.mjs`: its files, that the profile
row loads `dsh-vibe-atlas` under the id `vibe-atlas`, and that the exact command it registers starts
the packed server and lists its fifteen model-facing tools (against a stand-in MCP manager).

In a real `dsh` (2026-12-20, `dsh-check.mjs --plugin`, on 0.2.3-alpha.4 and 0.3.0-rc.4):
`dsh plugin add` of the plugin folder and of its packed tarball, the server started by the harness,
the fifteen tools offered to the model (the view's own two left out by `--no-app-tools`; eight
existed when the run was made), both map tools run and their results read as text, no inline
view. The packed tarball with no `command` / `args` stops with "not published on npm yet" as a
startup warning, and `dsh` keeps running. Earlier, `0.2.2-rc.5` and `0.2.3-alpha.3`: install,
profile row, server start, tools registered.

## Requirements

- DeepSeek Harness 0.2 or 0.3 (checked: 0.2.2-rc.5, 0.2.3-alpha.3, 0.2.3-alpha.4, 0.3.0-rc.4),
  with the MCP manager rows that ship in the web, desktop and SDK profiles (not `headless`).
- `git` on `PATH` for churn and uncommitted-change data. Without it, the map still works and
  ranks files by size.
