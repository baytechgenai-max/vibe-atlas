# Show HN draft

**Post when:** the D4 gate in [checklist.md](checklist.md) is done. Tuesday to Thursday,
08:00–10:00 US Pacific (00:00–02:00 HKT the next day). Stay for the first 3 hours to answer.

**URL field:** the GitHub repository (`https://github.com/<org>/vibe-atlas`). The live demo goes in
the first line of the comment. HN readers try things: the demo is what earns the upvote.

## Title (pick one, ≤80 characters)

1. `Show HN: Vibe Atlas – watch your coding agent work on a live map of your repo` (77)
2. `Show HN: A live treemap of your codebase that lights up as your AI agent works` (78)
3. `Show HN: Vibe Atlas – see which files Claude Code / Cursor / Codex are touching` (79)

Recommendation: 1. It names the thing, says what you see, and doesn't bet on one agent brand.

## First comment

> Hi HN, I built Vibe Atlas because I kept losing track of what my coding agent was doing during
> long runs. The transcript tells you one file at a time; I wanted the whole repo on screen with
> the agent's activity on top of it.
>
> Demo, no install (a scripted replay on a map of sst/opencode, runs entirely in your browser):
> https://vibe-atlas.pages.dev/
>
> Try it on your own repo:
>
>     npx -y vibe-atlas open .
>
> It opens a local page with a squarified treemap of the repository: each file is a tile sized by
> lines of code, colored by language, git churn (commits in the last 90 days) or age. In live mode,
> every file that changes on disk pulses and fades, so it works with any agent (Claude Code,
> Cursor, Codex, Aider, or a person) without the agent knowing it exists.
>
> If your agent speaks MCP, it can do more: `show_atlas` opens the map, `highlight_files` marks
> files as reading / editing / planned / done / issue with a one-line note, and `get_hotspots`
> ranks large files that change often. The model only ever sees a summary of a few hundred tokens;
> the map goes to the view out of band, so a 5,000-file repo costs no more context than a 50-file
> one. (200 highlights: ~700 tokens instead of ~21k.) In MCP Apps hosts the same map renders
> inline in the chat.
>
> Some details that took the most work:
>
> - Scanning is git-aware and fast: ~0.3 s warm for 20k files, rescans reuse churn and line
>   counts while HEAD is unchanged. It never takes `index.lock`, so it doesn't fight your own git.
> - The browser page binds to 127.0.0.1, checks a per-process token and the Host header, and
>   sends a strict CSP. Previews are capped and confined to the workspace root.
> - Polls are conditional (ETag / revision), so an idle tab costs a few hundred bytes.
> - The UI is a single 309 KB HTML file, nothing loaded from the network, with a list view and
>   axe at 0 violations for screen readers.
>
> What's not done: it hasn't been tested on Windows, and the inline view has been verified only in
> our own minimal MCP Apps host plus <D4 RESULT: fill in which of Claude Desktop / ChatGPT / VS
> Code rendered it>. Submodules aren't drawn yet.
>
> MIT, no telemetry. I'd love to hear whether you'd keep it open while an agent works, and what
> you'd want it to show.

## Prepared answers (for the thread)

- **"Isn't this just `git status`?"** For one file, yes. The map shows where the change sits in
  the whole repo, how far it spreads, and which of the touched files are the risky ones (big and
  frequently changed). It's for watching, not for reviewing a diff.
- **"Why not a VS Code extension?"** It runs beside any agent, including terminal ones, and the
  same server renders inside MCP Apps hosts. An editor extension would tie it to one editor.
- **"Does it send my code anywhere?"** No. The page is on 127.0.0.1 with a token; there is no
  telemetry; the MCP model only gets a summary (paths of hotspots and highlights, counts).
- **"Large repos?"** It draws the largest 4,000 files by default and says how many it left out
  (`--max-files` raises it). 63k files scan in about 1 s warm.
- **"Which agents are supported?"** Live mode works with anything that writes files. MCP works with
  any MCP client; configs for Claude Code, Cursor and Codex are in the README.
