# vibe-atlas

Watch your AI agent work on a live map of your codebase. Files are tiles sized by lines of code,
colored by language, churn, or age; the files your agent edits light up as it works (and, with
the Claude Code hook or the MCP highlight tool, what it reads). It
works with any coding agent (Claude Code, Cursor, Codex, `dsh`): run `vibe-atlas open .` beside
it, or add it as an MCP server so the agent can draw on the map itself.
Live demo: https://vibe-atlas.pages.dev/

**Not on npm yet.** Until the 0.1.0 npm release, build from a clone of the repository
(`bun install && bun run build`) and run `node <clone>/backend/dist/index.js`. After the release,
`npx -y vibe-atlas` replaces it:

```sh
node <clone>/backend/dist/index.js --stdio --root /path/to/project   # MCP server over stdio
node <clone>/backend/dist/index.js --http --port 3001                # Streamable HTTP on 127.0.0.1:3001/mcp
node <clone>/backend/dist/index.js open /path/to/project             # interactive map in a browser tab
node <clone>/backend/dist/index.js scan /path/to/project             # text summary, add --json for the snapshot
```

`--http` refuses every browser origin unless you name it with `--allow-origin <origin>`; allowing
one turns on a bearer token (printed at start-up, or set with `--token`).

The map is built for MCP Apps hosts through the `ui://` resource. It has been run by a robot in two
open-source hosts (MCP Inspector and Open WebUI; see [`docs/HOST_RUNS.md`](../docs/HOST_RUNS.md))
and in our own MCP Apps test host (`infra/host-check`), not yet in a real host such as Claude,
ChatGPT or VS Code. The `dsh` plugin (`dsh-vibe-atlas`, to be published with 0.1.0) registers the
same server inside DeepSeek Harness, without the view's own two tools (`--no-app-tools`).

## Tools

| Tool | Audience | Purpose |
|---|---|---|
| `show_atlas` | model | Text summary plus the interactive map |
| `highlight_files` | model | Mark reading, editing, planned, done, issue |
| `get_hotspots` | model | Large files that change often |
| `session_recap` | model | What a supported agent session in this folder touched, with the review checklist |
| `session_timeline` | model | Day-by-day activity timeline of the folder's sessions across agents |
| `search_sessions` | model | Find a word across sessions' prompts, edited file paths and commands |
| `file_history` | model | Who touched a file, and when |
| `session_stats` | model | Per-agent activity totals for the folder's sessions |
| `session_digest` | model | What happened across agents in a period: each day's sessions, totals and top files |
| `agent_overlaps` | model | Files two or more agents worked on in the same period |
| `compare_folders` | model | Two folders' agent activity side by side |
| `top_commands` | model | The shell commands the folder's sessions ran most, grouped by program |
| `compare_agents` | model | Two agents' activity side by side in a folder |
| `activity_heatmap` | model | When your agents work: sessions by weekday and hour |
| `projects` | model | Which folders your agents worked in on this machine, ranked |
| `atlas_data` | view only | Full snapshot or current highlights |
| `file_preview` | view only | First lines of a file |

## Safety

- Maps one directory (the workspace root). Every caller path is resolved with symlinks followed and
  must stay inside it; `--allow-any-path` opts out.
- Previews read at most 64 KB.
- The browser view binds to `127.0.0.1`, needs the per-process token from the printed link, and
  rejects foreign `Host` headers.
- `--http` binds to `127.0.0.1`, rejects foreign `Host` headers and browser origins not given with
  `--allow-origin`, and needs a bearer token once any origin is allowed.

Requires Node 20+ and `git` (without git, the map still works and ranks files by size). The package
is one self-contained bundle with no runtime dependencies, so once published `npx` fetches a single
~920 KB tarball.

License: MIT.
