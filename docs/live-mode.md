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
   `git status` on a timer (at least every 1.5 s, slower on big repositories so it stays near 5% of
   one core: about every 10 s on 100,000 files). If the watcher fails, polling takes over.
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
| Force a watcher | `VIBE_ATLAS_LIVE_MODE=events` or `poll` |
| Print the watcher's counters on exit | `VIBE_ATLAS_LIVE_STATS=1` |
| Where the hook finds the map | `VIBE_ATLAS_STATE_DIR` (default: a private folder in the temp dir) |

## Limits

- On Linux, a folder outside git has no live mode (polling needs git).
- macOS may drop changes made in the first moments after the watcher starts.
- In a burst of more than 4,096 files, a file that was already uncommitted and is edited again
  does not pulse. The map refresh still shows its new size.
- Submodule contents do not pulse (they are not drawn either).
- Inside a chat (MCP Apps hosts), pulses arrive with the view's normal polls, every 4–12 s.

Measurements are in `logs/2026-12-15-live-mode.md`.
