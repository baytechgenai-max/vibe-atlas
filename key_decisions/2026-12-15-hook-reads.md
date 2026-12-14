# Reads on the live map, through the Claude Code hook

Status: **Built (2026-12-15, Claude for the owner); pending owner review.**
Context: live mode watches the disk, so it shows only writes. "Watch your agent work" is half
reading: the scripted web demo shows blue "Reading:" marks, a real session showed none. Log:
`logs/2026-12-15-hook-reads.md`.

## 1. Where reads come from: the existing opt-in hook

**Call.** Extend `code/claude-hook/vibe-atlas-hook.mjs` (off until the user adds it) to also run
on `Read`, `NotebookRead`, `Grep`, `Glob` and `LS`, as `PostToolUse`. No new process, no new
address file, no new auth: same loopback `POST /api/tool`, same per-process token and Host check.

- **`PostToolUse`, not `PreToolUse`.** Only after the call does the hook know which files a `Grep`
  or `Glob` returned. A read takes milliseconds, so the mark lands right after it. A `PreToolUse`
  hook can also block a call; this one only watches.
- **What lights.** `Read`: the file. `Grep` / `Glob`: the files listed in `tool_response.filenames`
  (absolute or relative; relative tried against `cwd`, then the searched folder), or the lines of a
  plain-text result; only paths that exist; at most 16. When the result names no files (content
  mode, no matches, an unknown shape): the folder or file it searched (`tool_input.path`, else
  `cwd`). `LS`: its folder. Anything missing or malformed lights nothing.
- **Why not a field-perfect parser.** Claude Code documents the hook input (`tool_name`,
  `tool_input`, `tool_response`, `cwd`, ...) but not each tool's `tool_response`. `filenames` is
  what Glob and Grep return (the CLI's own schema text says "relative paths in filenames"); the
  rest degrades to the searched folder, never to an error.
- Rejected: watching file access times (atime is off or relaxed on most systems, and it would
  show every editor and indexer, not the agent); an MCP-side read log (the agent does not read
  through our server).

## 2. What a read is on the map: a view-only, short-lived `reading` highlight

**Call.** The store keeps hook reads apart from the agent's own highlights: `noteRead()` keeps the
newest 24 (like live pulses), drops each 10 s after it arrived, and lists them as
`{ kind: "reading", note: <tool>, live: true }` with the other highlights (same list, revision and
held poll). The view draws them in the existing reading style (blue, arrival flash and ripples)
and, because of `live`, fades them out over 6 s like a write pulse.

- **Not through `setHighlights`.** Agent highlights stay until cleared, are capped at 200 and are
  summarized for the model. A session reads hundreds of files; stored that way the map would turn
  solid blue within minutes and every tool reply would list reads the model made itself. Reads are
  like write pulses instead: transient, capped, never in tool replies (`summarize` skips `live`).
- **Distinct from writes.** Writes stay cyan `changed` pulses with their tool name; reads are the
  reading blue. A file read and then edited shows blue, then cyan.
- **No map refresh for a read.** A new write pulse schedules a map re-read (sizes changed); a read
  does not, and a read of a file the map leaves out (ignored, past the cap) lights its nearest
  drawn folder without forcing a reload.
- **Wire format.** `POST /api/tool` now takes several `file` parameters (at most 24); a read tool
  name routes them to `noteRead`, anything else keeps the old one-file write path. An older
  companion ignores the read tool names (its tool list is fixed), so a new hook with an old map is
  harmless; an old hook with a new map behaves as before.

## Revisit when

- Claude Code documents `tool_response` per tool: match it exactly and drop the plain-text path.
- Other agents (Codex, Cursor) get a comparable post-tool hook: the same endpoint serves them.
