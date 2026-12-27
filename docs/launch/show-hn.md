# Show HN draft

**Post when:** the D4 gate in [checklist.md](checklist.md) is done. Tuesday to Thursday,
08:00–10:00 US Pacific (00:00–02:00 HKT the next day). Stay for the first 3 hours to answer.

**Before posting:** every `npx -y vibe-atlas …` line below works only after the 0.1.0 npm
release. Today the name `vibe-atlas` is not registered on npm (404), so anyone could claim it and
readers would run their code. Post these drafts only after the release, or replace each line
marked **[after the 0.1.0 npm release]** with the no-clone line straight from GitHub (`npx -y github:baytechgenai-max/vibe-atlas#main open .`;
`... setup .` prints each agent's config line and `... setup --write <agent> .` adds it), or with the from-clone steps (`npm ci && npm run build:node`,
then `node backend/dist/index.js open ../your-project`; `node backend/dist/index.js setup ../your-project` prints each agent's config line). Remove the bracketed markers before posting.

**URL field:** the GitHub repository (`https://github.com/baytechgenai-max/vibe-atlas`). The live demo goes in
the first line of the comment. HN readers try things: the demo is what earns the upvote.

## Title (pick one, ≤80 characters)

1. `Show HN: Vibe Atlas – watch your coding agent work on a live map of your repo` (77)
2. `Show HN: A live treemap of your codebase that lights up as your AI agent works` (78)
3. `Show HN: Vibe Atlas – see which files Claude Code / Cursor / Codex are touching` (79)

Recommendation: 1. It names the thing, says what you see, and doesn't bet on one agent brand.

## First comment

[OWNER: confirm or reword the first two sentences before posting. They are written in your voice
("I built", "I kept losing track"); keep them only if they describe what actually happened to you.
This note is not part of the comment.]

> Hi HN, I built Vibe Atlas because I kept losing track of what my coding agent was doing during
> long runs. The transcript tells you one file at a time; I wanted the whole repo on screen with
> the agent's activity on top of it.
>
> Demo, no install (a scripted session replayed on a map of anomalyco/opencode, then its recap; runs entirely in your browser):
> https://vibe-atlas.pages.dev/
>
> Try it on your own repo:
>
>     npx -y vibe-atlas open .
>
> **[after the 0.1.0 npm release]**
>
> It opens a local page with a squarified treemap of the repository: each file is a tile sized by
> lines of code, colored by language, git churn (commits in the last 90 days) or age. In live mode,
> every file that changes on disk pulses and fades, so it works with any agent (Claude Code,
> Cursor, Codex, Aider, or a person) without the agent knowing it exists.
>
> If you walked away while it ran, `vibe-atlas recap .` reads the agent's own session transcript
> afterwards (Claude Code, Codex, Cursor, Gemini CLI and 32 other agents: 36 in all) and starts with a checklist before you trust the work: did the
> last test run pass after the last code edit (from the test runner's summary or an exit code that
> is really the test's, else "unknown" and why), did tests change with the code or get weakened (a
> `.skip` added, assertions removed), did it touch CI, dependencies, `.env` or its own CLAUDE.md,
> edit outside the repo, run `git push --force` or `rm -rf`. Then the files, lines and the files
> its shell commands changed. No score: each line names its evidence. `recap --markdown` prints it
> for a pull request; `--open` replays the session on the map. Nothing has to be running during
> the session. **[after the 0.1.0 npm release, like the npx line above]**
>
> If your agent speaks MCP, it can do more: `show_atlas` opens the map, `highlight_files` marks
> files as reading / editing / planned / done / issue with a one-line note, and `get_hotspots`
> ranks large files that change often. The model only ever sees a summary of a few hundred tokens;
> the map goes to the view out of band, so a 5,000-file repo costs no more context than a 50-file
> one. (200 highlights: about 700 tokens instead of about 21k, estimated.) It is also an MCP App,
> so a host that supports MCP Apps can show the same map inline in the chat; so far it has run in
> our own AppBridge test host and, driven by a robot, in MCP Inspector and Open WebUI — not yet
> in Claude, ChatGPT or VS Code.
>
> Some details that took the most work:
>
> - Scanning is git-aware and fast: ~0.3 s warm for 20k files, rescans reuse churn and line
>   counts while HEAD is unchanged. It never takes `index.lock`, so it doesn't fight your own git.
> - The browser page binds to 127.0.0.1, checks a per-process token and the Host header, and
>   sends a strict CSP. Previews are capped and confined to the workspace root.
> - Polls are conditional (ETag / revision), so an idle tab costs a few hundred bytes.
> - The UI is a single HTML file of about 350 KB (about 100 KB gzip), nothing loaded from the
>   network, with a list view and axe at 0 violations for screen readers.
>
> What's not done: on Windows the test suite passes in CI, but the browser checks haven't run there
> and nobody has used it on a real Windows desktop. The inline view has run in our
> own minimal MCP Apps host and, by a robot, in MCP Inspector and Open WebUI <D4 RESULT: only if the owner's real-host run showed it rendering,
> add "and in …" with the hosts it rendered in; otherwise delete this placeholder>. Submodules
> aren't drawn yet.
>
> MIT, no telemetry. I'd love to hear whether you'd keep it open while an agent works, and what
> you'd want it to show.

## Prepared answers (for the thread)

- **"Isn't this just `git status`?"** For one file, yes. The map shows where the change sits in
  the whole repo, how far it spreads, and which of the touched files are the risky ones (big and
  frequently changed). It's for watching, not for reviewing a diff.
- **"Doesn't Claude Code's `/diff` do this?"** `/diff` shows the changed lines. It doesn't say
  whether the tests passed after the last edit, whether a test was skipped to get there, what the
  agent did outside the repo or with its shell (a force push, an `rm -rf`, an `npm install` that
  rewrote the lockfile), or what a Codex session did. `recap` reads that from the transcript.
- **"Why not a VS Code extension?"** It runs beside any agent, including terminal ones, and the
  same server is built to render inside MCP Apps hosts (our own test host, and by a robot in MCP
  Inspector and Open WebUI; not yet in Claude, ChatGPT or VS Code).
  An editor extension would tie it to one editor.
- **"Does it send my code anywhere?"** No. The page is on 127.0.0.1 with a token; there is no
  telemetry; the MCP model only gets a summary (paths of hotspots and highlights, counts).
- **"Large repos?"** It draws the largest 4,000 files by default and says how many it left out
  (`--max-files` raises it). 63k files scan in about 1 s warm.
- **"Which agents are supported?"** Live mode works with anything that writes files. MCP works with
  any MCP client; configs for Claude Code, Cursor, Codex and 32 more agents, plus Claude Desktop,
  are in the README (`setup --write` writes them). The server is tested with a real MCP client
  over stdio and HTTP, and ran inside Claude Code and the Cursor CLI (`agent-check.mjs`); not yet
  inside Codex, the Cursor editor or the other clients.
