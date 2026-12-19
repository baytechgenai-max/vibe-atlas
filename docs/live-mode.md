# Live mode

Live mode makes the map light up while any coding agent works. It watches the files on disk, so
the agent does not have to call a tool: Claude Code, Codex, Cursor, Aider or a person in an editor
all light it up the same way.

## Short version

A short summary of this page. The top-level README has its own "Live mode" section, which may
word things differently.

> ## Live mode
>
> ```sh
> node <clone>/backend/dist/index.js open .   # npx -y vibe-atlas open . after the 0.1.0 npm release
> ```
>
> Open the printed link, then start your agent in the same folder. Each file it changes pulses on
> the map and fades out a few seconds later. New files get their own tiles. It works with any
> agent, because it watches the disk, not the agent.
>
> - Git decides what counts: uncommitted files pulse; `.gitignore`d files, `.git` and
>   `node_modules` never do, and a `git checkout` that rewrites clean files lights up nothing.
> - Bursts are folded: at most 24 files pulse at once, and an `npm install` costs a few `git`
>   calls, not one per file.
> - The model never sees the pulses. Tool replies stay the same size.
> - `--no-live` turns it off. The MCP server (`vibe-atlas --stdio` or `--http`) watches only with
>   `--live`.
> - Optional, Claude Code only: a hook names the tool call behind each change and lights up what
>   Claude reads and searches (`Read`, `Grep`, `Glob`) in blue, so you see it look before it writes.
>   Setup: [Claude Code hook](#claude-code-hook-optional) (in the README: `docs/live-mode.md#claude-code-hook-optional`).

## How it works

1. **Hear changes.** On macOS and Windows, one recursive file watcher on the folder. On Linux,
   one inotify watch per folder, leaving out `.git`, `node_modules` and the folders git ignores
   (outside git, `dist`, `build` and the like). New folders are watched as they appear, removed
   and renamed ones are followed. If watching fails, `git status` polling takes over: at least
   every 1.5 s, slower on big repositories so it stays near 5% of one core (about every 10 s on
   100,000 files).
2. **Fold bursts.** Events are collected until the folder is quiet for 150 ms (at most 1 s). A
   batch of more than 256 files is a burst: it waits for 750 ms of quiet (at most 8 s) and asks git
   once about the whole tree.
3. **Ask git.** A file pulses when git lists it as uncommitted, or when it stops being uncommitted
   (an edit undone). Outside git, every changed file pulses except in `node_modules`, `dist`,
   `build` and similar folders.
4. **Show it.** Pulses travel with the agent's highlights. The browser tab holds one request open
   and the server answers it as soon as something changes (write to pulse on screen: about 0.2 s
   in our tests). The map itself is re-read 1.5 s after a change, at most every 10 s.

## Claude Code hook (optional)

Live mode sees writes, because it watches the disk. It cannot see what the agent reads. For
Claude Code, a small hook closes that gap:

- **Reads and searches light up in blue** (the "Reading" color agents use for `highlight_files`):
  the file a `Read` opened; the files a `Grep` or `Glob` returned (at most 16 per call); the folder
  it searched when the result names no files (for example `Grep` in content mode); the folder an
  `LS` listed. Each read arrives with a flash, fades out over 6 seconds and is gone from the
  legend after 10. At most 24 reads show at once, the newest kept.
- **Writes keep their cyan pulse** and gain the tool's name (`Edit`, `Write`, `MultiEdit`,
  `NotebookEdit`) in the tooltip, the details panel and the legend.

Like the write pulses, reads are for the view only: the model's tool replies do not change.

### Set up

1. Copy [`code/claude-hook/vibe-atlas-hook.mjs`](../code/claude-hook/vibe-atlas-hook.mjs) to
   `.claude/hooks/vibe-atlas-hook.mjs` in your project. It is one file with no dependencies.
2. Add this to the project's `.claude/settings.json` (or merge the `PostToolUse` entry into the
   `hooks` you already have):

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

3. Run `node <clone>/backend/dist/index.js open .` in the project (or `npx -y vibe-atlas open .` once
   0.1.0 is on npm; or the MCP server with `--live`), open the printed link, then start Claude Code in the same folder.

For all projects, put the script in `~/.claude/hooks/` and the same entry in
`~/.claude/settings.json`, with `"command": "node ~/.claude/hooks/vibe-atlas-hook.mjs"`.
To remove it, delete the entry. Live mode keeps working without it.

### What it does, and does not do

- It runs after each matching tool call (`PostToolUse`, because only then does it know which
  files a search returned). It reads Claude Code's JSON on stdin (`tool_name`, `tool_input`,
  `tool_response`, `cwd`) and ignores anything missing or malformed.
- It finds the running map through the address file the companion leaves while live mode is on
  (`live-<hash>.json` in `$TMPDIR/vibe-atlas-<uid>`, mode 0600, or `$VIBE_ATLAS_STATE_DIR`): the
  map whose root holds the paths. It sends one `POST /api/tool` to `127.0.0.1` with the
  companion's token, the tool name and the paths. Paths outside a mapped root are dropped by the
  hook and again by the companion. Nothing leaves the machine, and file contents are never sent.
- It never blocks Claude Code: no output, exit code 0 in every case, an 800 ms limit on its own
  request (a whole run takes about 40 ms on an M-series Mac, 25 ms of it Node starting). With no map open it does nothing.
- `PreToolUse` is not needed and not used: a pre-hook could block a tool call, this one only
  watches.

## Options

| What | How |
|---|---|
| Turn it off for `open` | `--no-live`, or `VIBE_ATLAS_LIVE=0` |
| Turn it on for the MCP server | `--live`, or `VIBE_ATLAS_LIVE=1` |
| Force a watcher | `VIBE_ATLAS_LIVE_MODE=events` or `poll` (`poll` for file systems that miss changes) |
| Print the watcher's counters on exit | `VIBE_ATLAS_LIVE_STATS=1` |
| Where the hook finds the map | `VIBE_ATLAS_STATE_DIR` (default: a private folder in the temp dir) |

## Limits

- On Linux, each watched folder takes one inotify watch, a per-user kernel resource that
  editors share. Live mode takes at most half of `fs.inotify.max_user_watches`. A tree that
  needs more (or a kernel that refuses a watch) falls back to polling `git status`, and the
  startup line says how to raise the limit:
  `sudo sysctl fs.inotify.max_user_watches=524288` (add `fs.inotify.max_user_watches=524288` to
  `/etc/sysctl.conf` to keep it). Outside git, that fallback is off: polling needs git.
- On Linux, a folder on a network mount (NFS, SMB, sshfs) or on a Windows drive under WSL2
  (`/mnt/c`) polls `git status` by default: inotify does not hear changes made on the other side.
  Keep the repository inside the Linux file system for instant updates.
- On Linux, a burst bigger than the kernel's event queue (`fs.inotify.max_queued_events`, 16,384
  by default) can lose events; the map refresh still shows the changes.
- Files inside a nested repository (a submodule, a vendored clone) do not pulse.
- macOS may drop changes made in the first moments after the watcher starts.
- In a burst of more than 4,096 files, a file that was already uncommitted and is edited again
  does not pulse. The map refresh still shows its new size.
- Submodule contents do not pulse (they are not drawn either).
- Inside a chat (MCP Apps hosts), pulses arrive with the view's polls, every 4–12 s. Each poll is a
  tool call the view makes, and some hosts ask you to approve every such call (Open WebUI shows a
  "Tool call … Cancel / Confirm" dialog with the arguments). So in a chat the view polls on its own
  only while the server watches files (`--live`); without it the chip reads "Live off — Turn on"
  and the map changes with the agent's own calls. A poll that a person had to approve (it took
  over 2.5 s) or that was refused stops the polling after that one call ("Live updates paused —
  Resume"); after Resume in a host that asks, the view checks every 15 s. The view's calls name
  the folder relative to the server's root (`.`, `src`), never by its absolute path.

Measurements are in `logs/2026-12-15-live-mode.md`.
