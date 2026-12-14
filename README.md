# Vibe Atlas

See your codebase the way your agent does.

Vibe Atlas draws a codebase as a live, interactive map: every file is a tile sized by lines of
code and colored by language, git churn, or age. Your agent draws it, highlights the files it is
working on, and points you at the hotspots worth reading before a refactor. It runs in two places:

- **Inline in chat** through [MCP Apps](https://github.com/modelcontextprotocol/ext-apps), in
  Claude, ChatGPT, and VS Code, whenever a host supports the extension.
- **Inside [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)** as a plugin that
  registers the same map as an MCP server. Core `dsh` is an MCP client and shows tools as tool cards,
  not MCP App views; community host plugins such as `sugarforever/dsh-mcp-apps` and
  `creativedswork/dsh-uni-editor` add view rendering. Without one, the map opens in a browser view
  linked from the tool result.

![Vibe Atlas: the agent highlights the files it reads and edits, the map switches to churn, and a directory opens](docs/assets/demo.gif)

_Recorded on the `ext-apps` repository: the agent marks files as it reads and edits them, the map
switches to churn heat, and the breadcrumb walks into a directory._

| Color by churn | File details in dark theme |
|---|---|
| ![Files colored by recent commit count](docs/assets/atlas-churn.png) | ![A file's size, churn, last commit and source preview](docs/assets/atlas-panel.png) |

The same view inside a minimal MCP Apps host (the harness in `infra/host-check`): the map arrives
from `show_atlas` and renders in a sandboxed iframe, exactly as Claude and ChatGPT mount it.

![Vibe Atlas rendered inside an MCP Apps host](docs/assets/atlas-inline-host.png)

## Why it exists

Agent chats tell you about code one file at a time. You end up without a picture of the whole
project: what is big, what changes every week, what the agent has been touching for the last twenty
minutes. Vibe Atlas makes that picture, puts the agent's own activity on it, and keeps the model's
context small while doing it. The model sees a summary of a few hundred tokens; the full map goes
to the view out of band, so a 5,000-file repository costs no more context than a 50-file one.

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
- **Agent highlights.** Reading, editing, planned, done, and issue highlights pulse on the map as
  the agent works, with one-line notes, and a legend chip that jumps to each.
- **Drill-down without losing context.** Click a directory to zoom, the breadcrumb walks back,
  `/` filters by path, Esc steps back. The detail panel shows size, churn, last commit, and the
  first lines of the file, with one-click prompts to explain it, review it, or suggest tests.
- **Share it.** One button saves the current map as a PNG, through the host's download API inside
  chat, or straight to your downloads folder in the browser view.
- **Hotspots that mean something.** Large files that change often, with lockfiles excluded and
  small manifests such as `package.json` weighted below real code. Without git history, it falls
  back to largest files and says so.
- **Live, and cheap to keep live.** A status chip shows Live, Reconnecting or Paused (with Retry).
  Polls slow down while nothing happens (2 → 8 s in a browser, 4 → 12 s in a host) and snap back on
  activity, and every poll is conditional: an idle one costs a few hundred bytes whether the map
  holds no highlights or 200.
- **Says what it left out.** A huge repository draws its 4,000 largest files and tells you how many
  it skipped and how to draw more (`--max-files`); unreadable folders, an empty folder, a missing
  path or a repository without history each get a message that says what to do next.

## Quick start

Requires Node 20+ and `git` (without git, the map still works and ranks by size).

### In DeepSeek Harness

```sh
dsh plugin --profile web add dsh-vibe-atlas
```

This registers the server, so the agent gets `show_atlas`, `highlight_files` and `get_hotspots`.
Core `dsh` shows tool cards, not MCP App views, so the map itself opens from the browser link in
the tool result. To render it inline, use the community `dsh-mcp-apps` host plugin instead of this
one and allow the view's own read-only calls (`allowAppToolCalls: 'allow'` or `'approve'`); that
setup is documented but not yet verified end to end. See the
[plugin README](code/dsh-plugin/README.md#with-the-dsh-mcp-apps-host-plugin-not-yet-verified-end-to-end)
for both, and for configuration.

### As an MCP server

The server speaks stdio and Streamable HTTP, and ships the UI as one self-contained `ui://`
resource. The npm package is a single bundle with no runtime dependencies (about 600 KB), so the
first `npx` run is quick.

```sh
npx -y vibe-atlas --stdio --root /path/to/project
npx -y vibe-atlas --http --port 3001     # Streamable HTTP on 127.0.0.1:3001/mcp
```

Claude Desktop and other stdio clients (flags such as `--max-files 10000` or `--churn-days 365` go
after `--stdio`):

```json
{
  "mcpServers": {
    "vibe-atlas": {
      "command": "npx",
      "args": ["-y", "vibe-atlas", "--stdio", "--root", "/path/to/project"]
    }
  }
}
```

### In a browser

```sh
npx -y vibe-atlas open /path/to/project
```

Prints a `127.0.0.1` link. The page binds to loopback, requires the per-process token from the
link, and rejects foreign `Host` headers, so another site in your browser cannot read your files
through it. Add `&color=churn`, `&focus=src/api`, `&ui=list`, `&theme=dark` or `&density=compact`
to the link to open a specific view. The MCP server also starts this page by default and puts its
link in every `show_atlas` summary (`--no-companion` turns it off).

### Summary without a host

```sh
npx -y vibe-atlas scan /path/to/project        # text summary
npx -y vibe-atlas scan /path/to/project --json # full snapshot
```

## Tools

| Tool | Who calls it | What it returns |
|---|---|---|
| `show_atlas` | the model | Text summary, compact structured summary (no file list), full map in `_meta` for the view |
| `highlight_files` | the model | Adds or replaces highlights; the view picks them up within a few seconds |
| `get_hotspots` | the model | Ranked hotspots as text and structured data |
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
  request, checks the `Host` header, answers `GET` only, and sends a strict CSP.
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
code/       dsh plugin bundle (Cordis plugin + patch, published as dsh-vibe-atlas)
data/       A sample snapshot and summary (ext-apps) and a six-file fixture
infra/      Browser, host and packaging checks, the MCP Apps test host, Dockerfile, CI workflow
docs/       Architecture, launch plan, screenshots
```

The UI ships as a single `ui://` resource of about 310 KB, gzip about 89 KB, with nothing loaded
from the network. The snapshot is a compact tuple format: path, lines, bytes, language index,
churn, last commit, flags. Module boundaries (views never reach the source; only `source/mcp.ts`
touches the MCP SDK; source modules stay under 250 lines) are enforced by
`backend/tests/boundaries.test.ts`. See [docs/architecture.md](docs/architecture.md).

## Verification

Everything below runs on macOS against the built artifacts. Current pass counts and dates are in
[STATUS.md](STATUS.md); this table says what each check covers.

| Surface | How it was verified |
|---|---|
| MCP over stdio | Real MCP client: lists 5 tools, reads the `ui://` resource, calls every tool, checks path-escape errors; runs on Node 20, 22, and 25 |
| MCP over Streamable HTTP | Real MCP client against `--http --port 0`, plus CORS preflight for browser hosts |
| Inline in chat | Minimal MCP Apps host (`infra/host-check`) mounts the view in a sandboxed iframe and delivers the result through the official `AppBridge`; verified with `_meta` stripped too, where the view falls back to `atlas_data`, with two parallel calls, and with the poll cadence timed at the bridge; automated by `infra/scripts/host-check.mjs` |
| Browser view | Headless Chrome drives hover, click, preview, Escape, color modes, filter, legend filter, zoom, breadcrumb, `/` shortcut, and the PNG export; fails on any console error |
| Views and settings | A second headless suite switches treemap ↔ list, opens a list row into the panel, toggles density/labels and theme, checks `?ui=list&theme=dark&density=compact`, verifies reduced motion and ARIA/focus invariants, and runs axe-core (WCAG A/AA) over both views |
| Interaction and phone | Hover dwell, micro tiles, canvas arrow keys, the "small files" keyboard target, live health and conditional polls, and a 390×844 touch phone |
| First-run states | Empty folder, unreadable folder and files, a file cap, a missing path, no git, no commits: the message, note bar, stats and legend in both views, axe on the note bar, a phone |
| Packaging | `npm pack` of both packages, an offline install of the server tarball, MCP over stdio from the installed bin, and the dsh plugin's registered command (`infra/scripts/pack-check.mjs`) |
| DeepSeek Harness | `dsh plugin add` into a throwaway profile on `0.2.2-rc.5`; the profile composes the plugin row, the harness starts the server and registers its tools. `0.2.3-alpha.3` accepts and composes the bundle too |
| Large repository | React (`facebook/react`, 7,284 files): scanned in ~0.5 s, 4,000 drawn, the other 3,284 reported as not drawn; synthetic 20k and 100k-file trees |
| Container | `docker build` of `infra/docker/Dockerfile`, then `scan` on a read-only mount and a real MCP client talking to the server inside the container |

Known gaps: core DeepSeek Harness does not render MCP App views (community host plugins add that),
so inside plain `dsh` the map opens in a browser; Windows is untested; the inline-host and
`_meta`-stripping checks run against our own harness, not against every commercial host.

## Development

```sh
bun install
bun run build       # frontend bundle, then server bundle with the UI copied in
bun run typecheck
bun run test        # unit + end-to-end: real MCP client over stdio, companion over HTTP
bun run start       # build, then the stdio MCP server
```

End-to-end tests drive the built server; run `bun run build` before `bun run test`.

The browser and host checks live in `infra/scripts/` and drive headless Chrome over the DevTools
protocol, failing on any console error: `ui-check.mjs` (the map), `ui-check-views.mjs` (views,
settings, accessibility), `ui-check-interaction.mjs` (interaction and phone),
`ui-check-states.mjs` (first-run states, starts its own server) and `host-check.mjs` (the real
`AppBridge` handshake against `infra/host-check/`, a minimal MCP Apps host). `pack-check.mjs` is the
offline release rehearsal and `poll-bytes.mjs` measures idle poll cost. The exact commands are in
[STATUS.md](STATUS.md#commands); see also [infra/README.md](infra/README.md) and
[infra/host-check/README.md](infra/host-check/README.md).

## Credits

Built on the [Model Context Protocol](https://modelcontextprotocol.io) and its
[MCP Apps extension](https://github.com/modelcontextprotocol/ext-apps). Squarified treemap
algorithm by Bruls, Huizing, and van Wijk (2000).

## License

MIT
