# 2026-12-19 — sessions list, picking, and a shareable export: privacy defaults

Status: decided by Claude (round 4, builder T5) for the owner; review pending. Extends
`2026-12-19-recap-commands-and-codex.md` and `2026-12-17-session-replay.md`.

## Context

Research the same day (`portfolio/docs/plan/research/2026-12-19-demand-and-competitors.md`,
sections 1c, 1d, 1f) found searches for a Claude Code "session viewer", "session history",
"sessions manager", "export", "share" and "session recap", with the existing viewers at 47 stars
or fewer, and Claude Code 2.1.352 added `/diff` tabs, so a plain "what changed" is covered by the
host. What is left to own is browsing many sessions, replaying one, and sharing it. Sessions hold
the person's prompts, the agent's messages, file contents and command lines: a list or an export
that leaks them would be worse than none.

## Decision

1. **`vibe-atlas sessions` titles a session without its prompt.** The title is the agent's own:
   Claude Code's `custom-title` (a `/rename`) over its `ai-title` over an old `summary` line, the
   newest of the best kind; Codex's `thread_name` from `$CODEX_HOME/session_index.jsonl` (checked
   on the local data: none of the 6 sessions with both a name and a prompt had a name equal to or
   a prefix of the prompt). Without one, a title made from the edits ("5 files edited in src,
   docs"). Agent titles are masked and cut to 60 characters. These titles are written by a model
   from the conversation and can still echo it; they are shown in the person's own terminal and
   list only, never exported (point 4).
2. **Prompts only on request.** `--prompts` adds the first prompt typed (command echoes,
   `<...>` system notes, `Caveat:` lines, `isMeta` entries, Codex's injected `AGENTS.md` and
   `<environment_context>` skipped), whitespace collapsed, secrets masked, cut to 80 characters.
   Off by default, never in the browser view, never over MCP, never in the export.
3. **Numbers pick sessions.** `recap 3`, `recap <dir> 3` and `--session 3` take the row number of
   `sessions` (1-3 digits; ids need 4+ characters, so the two never collide; a folder named only
   with digits is written `./3`). A single argument that looks like an id prefix and is not a
   folder here is taken as the session.
4. **The export holds paths, counts, flags and times only.** No prompt, no title (not even the
   agent's), no file content, no search pattern, no command line: a risky command appears as what
   it does ("1 command: force push"), and a file changed by a command as "named in a command" or
   "likely from a package manager". Paths inside the folder are relative to it; outside it, a home
   folder (this user's, or any `/Users/<name>`, `/home/<name>`, `C:\Users\<name>`) is written `~`
   and anything else is relative to the folder (`../other/x`), so no absolute path leaves the
   machine. Every string is masked by the recap's secret rules, path segment by path segment (the
   long-opaque-string rule would otherwise take a long ordinary path for a key). The page loads
   nothing: CSS and script inline, a CSP with `default-src 'none'` that allows that one script and
   style by SHA-256 hash, no `unsafe-inline`, no `src`/`href`, `referrer` off. Without JavaScript
   it is still the whole recap; the script only plays the timeline.
5. **The browser view lists sessions only when asked.** `recap --open` and `sessions --open` send
   the row of the session on the map with the first map read; the list (`/api/sessions`, at most
   100 rows, cached a minute, no prompts) is read only when the person opens it, so the existing
   "no request beyond the map, polls and previews" rule holds for every tab that does not open it.
   Picking a session (`/api/session?id=`, id checked against `[A-Za-z0-9-]`, token-guarded like
   every companion call) replaces the map's marks and the replay timeline.
6. **No new MCP tool.** `session_recap` takes `session: "list"` (10 rows, titles, no prompts) and a
   row number, instead of a seventh tool: the tool count and listing stay as the token-budget and
   pack-check tests pin them (six tools), and the description grew by one clause.
7. **Speed without a cache file.** Rows are built for the newest 20 sessions by default (`--limit`,
   `--all`), each transcript streamed as bytes; only lines that can matter are decoded (one scan
   for `"tool_`; titles looked for in lines under 4 KB), and the list's light parse answers the
   results of reads and commands from their id and time without `JSON.parse`. Edits, failures,
   commands and times are the same as the full parse (tested, and on 23 real sessions). Files
   changed by commands come from one git pass for all rows (`countFor`, the same rules as
   `commandChanges`, tested equal). No on-disk cache: it would be one more place holding derived
   data about the person's sessions; revisit if the big-folder time matters.

## Consequences

- Big folders cost a full read the first time each is listed: 2.4 GB of transcripts took about
  10 s here (4.7 s of CPU at load 60-100). A cache keyed by file size and time would make it
  instant, at the cost in point 7.
- An agent title can echo the prompt it summarizes; the list shows it. The export never does.
- `(top level)` appears in made-up titles for files at the folder's top; plain but honest.
