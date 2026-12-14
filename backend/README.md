# vibe-atlas

Watch your AI agent work on a live map of your codebase. Files are tiles sized by lines of code,
colored by language, churn, or age; the files your agent reads and edits light up as it works. It
works with any coding agent (Claude Code, Cursor, Codex, `dsh`): run `npx -y vibe-atlas open .`
beside it, or add it as an MCP server so the agent can draw on the map itself.
Live demo: https://vibe-atlas.pages.dev/

```sh
npx -y vibe-atlas --stdio --root /path/to/project   # MCP server over stdio
npx -y vibe-atlas --http --port 3001                # Streamable HTTP on 127.0.0.1:3001/mcp
npx -y vibe-atlas open /path/to/project             # interactive map in a browser tab
npx -y vibe-atlas scan /path/to/project             # text summary, add --json for the snapshot
```

The map renders inline in MCP Apps hosts (Claude, ChatGPT, VS Code) through the `ui://` resource;
the `dsh` plugin (`dsh-vibe-atlas`) registers the same server inside DeepSeek Harness.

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

Requires Node 20+ and `git` (without git, the map still works and ranks files by size). The package
is one self-contained bundle with no runtime dependencies, so `npx` fetches a single ~600 KB tarball.

License: MIT.
