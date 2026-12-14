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

The map is built for MCP Apps hosts through the `ui://` resource; so far it is tested only in our
own MCP Apps test host (`infra/host-check`), not yet in a real host such as Claude, ChatGPT or
VS Code. The `dsh` plugin (`dsh-vibe-atlas`, to be published with 0.1.0) registers the same server
inside DeepSeek Harness.

## Tools

| Tool | Audience | Purpose |
|---|---|---|
| `show_atlas` | model | Text summary plus the interactive map |
| `highlight_files` | model | Mark reading, editing, planned, done, issue |
| `get_hotspots` | model | Large files that change often |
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
~600 KB tarball.

License: MIT.
