# Live mode

Live mode makes the map light up while any coding agent works. It watches the files on disk, so
the agent does not have to call a tool: Claude Code, Codex, Cursor, Aider or a person in an editor
all light it up the same way.

## README section

This is the text for the "Live mode" section of the top-level README.

> ## Live mode
>
> ```sh
> npx vibe-atlas open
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
> - Optional: a Claude Code hook names the tool call behind each change. See
>   [`code/claude-hook/`](../code/claude-hook/README.md).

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
- Inside a chat (MCP Apps hosts), pulses arrive with the view's normal polls, every 4–12 s.

Measurements are in `logs/2026-12-15-live-mode.md`.
