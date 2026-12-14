# Vibe Atlas for DeepSeek Harness

A live, git-aware map of your codebase that your agent draws on and highlights while it works.

[![Vibe Atlas: files sized by lines of code, colored by language](icon.svg)](https://github.com/deepseek-ai/deepseek-harness)

## What it does

The plugin registers [Vibe Atlas](../../backend) as an MCP server, so every `dsh` session gets three tools:

| Tool | What the agent does with it |
|---|---|
| `mcp__vibe-atlas__show_atlas` | Draw the map: files as tiles sized by lines of code, colored by language, churn, or age |
| `mcp__vibe-atlas__highlight_files` | Mark what it is reading, editing, planning, finishing, or worried about, as it works |
| `mcp__vibe-atlas__get_hotspots` | Find the large files that change most often, before a refactor |

The agent gets a text summary in its context; the full map is delivered out of band, so a
2,000-file repository does not spend 2,000 files' worth of tokens.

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

Then the first run downloads the `vibe-atlas` server with `npx`: one ~600 KB package with no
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
it does not render MCP App views. Community host plugins (`sugarforever/dsh-mcp-apps`,
`creativedswork/dsh-uni-editor`) add that rendering. Without one, the agent works from the summary;
for the full map, the server also serves a browser view:

```sh
node /path/to/vibe-atlas/backend/dist/index.js open /path/to/project   # npx -y vibe-atlas open … after the 0.1.0 npm release
```

It prints a `127.0.0.1` link. The same map is built to render inline in MCP Apps hosts such as
Claude and VS Code ([MCP Apps](../../README.md#inline-in-chat-mcp-apps)); so far that is tested only
in our own test host.

### With the `dsh-mcp-apps` host plugin (not yet verified end to end)

From reading `dsh-mcp-apps@0.3.1` (2026-12-11): it forwards a tool result's `content` and
`structuredContent` but not its `_meta`, so the view fetches the map with its own read-only
`atlas_data` call. App-initiated tool calls are off by default (`allowAppToolCalls: 'deny'`),
which leaves the inline map empty. To use it:

- Register Vibe Atlas in `dsh-mcp-apps` instead of through this plugin. Using both lists every
  tool twice.
- Set `allowAppToolCalls: 'allow'` (YAML) or `'approve'` for that server. The view only calls
  `atlas_data` and `file_preview`, which read the mapped directory and stay inside its root.

What it costs: without `_meta`, each agent update makes the view read the map once. When the files
did not change, that read returns only the moved highlights (a few hundred bytes), and it also
brings the highlight revision, so the next highlight poll is "not modified" too. How often
`'approve'` asks depends on the host plugin and has not been tested.

If you would rather keep `allowAppToolCalls: 'deny'`, add `--snapshot-in-result` to the server's
arguments. `show_atlas` and `highlight_files` then also carry the map in `structuredContent`, which
`dsh-mcp-apps` forwards, so the map renders without any app tool call. Previews and live highlight
polling still need app tool calls. Use this only after checking what your host sends to the model:
if it includes `structuredContent`, the whole file list goes into the context (more than 10k
tokens for 1,200 files). Whether `dsh-mcp-apps` does so has not been measured.

## Status

The packed plugin is checked offline by `infra/scripts/pack-check.mjs`: its files, that the profile
row loads `dsh-vibe-atlas` under the id `vibe-atlas`, and that the exact command it registers starts
the packed server and lists its tools (against a stand-in MCP manager, not a real `dsh`).

Verified against DeepSeek Harness `0.2.2-rc.5` and `0.2.3-alpha.3` (`0.2.3-alpha.4`, 2026-12-05,
was checked statically only: same dependency set, still no MCP Apps rendering): the bundle installs into a
profile with `dsh plugin add`, the profile composes the plugin row, the harness starts the server,
and the MCP client registers its tools. Core `dsh` does not render MCP App views yet, so without a
community host plugin the agent works from the text summary and the map opens in a browser
through the link in the summary.

## Requirements

- DeepSeek Harness `>=0.2.0 <0.3.0` with the MCP manager rows that ship in the web, desktop,
  and SDK profiles.
- `git` on `PATH` for churn and uncommitted-change data. Without it, the map still works and
  ranks files by size.
