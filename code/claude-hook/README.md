# Claude Code hook for live mode (optional)

Live mode already works with any coding agent: `vibe-atlas open` pulses each file as it changes
on disk. It cannot see what the agent reads. This hook adds two things for Claude Code users:

- **Reads light up.** What Claude reads and searches shows in blue, the "Reading" color: the file
  a `Read` opened, the files a `Grep` or `Glob` returned (at most 16 per call), or the folder it
  searched when the result names no files, and the folder an `LS` listed. Reads fade out after a
  few seconds and never reach the model.
- **Writes are named.** A write pulse names the tool call that made it (`Edit`, `Write`,
  `MultiEdit` or `NotebookEdit`), in the tooltip, the details panel and the legend chip.

It is off until you add it. It has no dependencies, never prints anything, and always exits 0
within about a second (usually about 40 ms), so it cannot slow down or break a Claude Code
session.

## Set up

1. Copy `vibe-atlas-hook.mjs` to `.claude/hooks/vibe-atlas-hook.mjs` in your project.
2. Add this to the project's `.claude/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write|MultiEdit|NotebookEdit|Read|NotebookRead|Grep|Glob|LS",
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR\"/.claude/hooks/vibe-atlas-hook.mjs",
            "timeout": 2
          }
        ]
      }
    ]
  }
}
```

   For all projects, copy the script to `~/.claude/hooks/` and put the same entry in
   `~/.claude/settings.json` with `"command": "node ~/.claude/hooks/vibe-atlas-hook.mjs"`.
   Only want tool names on writes? Use the matcher `Edit|Write|MultiEdit|NotebookEdit`.

3. Run `node <clone>/backend/dist/index.js open .` in the project (or `npx -y vibe-atlas open .` once
   0.1.0 is on npm; or the MCP server with `--live`), open the printed link, and start Claude Code.

## How it finds the map

A running `vibe-atlas open` (or an MCP server started with `--live`) writes its loopback port and
access token to `live-<hash of the root>.json` in a folder only your user can read
(`$TMPDIR/vibe-atlas-<uid>`, or `$VIBE_ATLAS_STATE_DIR`), and removes it when it stops. The hook
reads the paths from Claude Code's JSON on stdin (`tool_name`, `tool_input`, `tool_response`,
`cwd`), looks for the map whose root holds each path, and sends one `POST /api/tool` to
`127.0.0.1` with the token. Paths outside a mapped root are dropped. If no map is running, it
does nothing.

The hook sends only paths and the tool name. File contents never leave Claude Code.

More: [`docs/live-mode.md`](../../docs/live-mode.md#claude-code-hook-optional).

## Remove it

Delete the `PostToolUse` entry from your settings. Live mode keeps working without it.
