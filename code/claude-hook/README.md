# Claude Code hook for live mode (optional)

Live mode already works with any coding agent: `vibe-atlas open` pulses each file as it changes
on disk. This hook adds one detail for Claude Code users: the pulse names the tool call that
wrote the file (`Edit`, `Write`, `MultiEdit` or `NotebookEdit`), shown in the tooltip, the
details panel and the legend chip.

It is off until you add it. It has no dependencies, never prints anything, and always exits 0
within about a second, so it cannot slow down or break a Claude Code session.

## Set up

1. Copy `vibe-atlas-hook.mjs` somewhere stable, for example `~/.claude/hooks/vibe-atlas-hook.mjs`.
2. Add this to `~/.claude/settings.json` (all projects) or `.claude/settings.json` (one project):

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write|MultiEdit|NotebookEdit",
        "hooks": [
          { "type": "command", "command": "node ~/.claude/hooks/vibe-atlas-hook.mjs", "timeout": 2 }
        ]
      }
    ]
  }
}
```

3. Run `npx vibe-atlas open` in the project (or the MCP server with `--live`), open the printed
   link, and start Claude Code. Files Claude edits pulse with the tool's name.

## How it finds the map

A running `vibe-atlas open` (or an MCP server started with `--live`) writes its loopback port and
access token to `live-<hash of the root>.json` in a folder only your user can read
(`$TMPDIR/vibe-atlas-<uid>`, or `$VIBE_ATLAS_STATE_DIR`), and removes it when it stops. The hook
reads the edited file's path from Claude Code's JSON on stdin, looks for that file in each folder
above the edited file, and sends one `POST /api/tool` to `127.0.0.1` with the token. If no map is
running, it does nothing.

The hook sends only the file path and the tool name. File contents never leave Claude Code.

## Remove it

Delete the `PostToolUse` entry from your settings. Live mode keeps working without it.
