# Reddit drafts

One subreddit per day, not all at once (D5). Read each subreddit's sidebar rules on the day: they
change, and self-promotion rules are enforced. Reply to every comment in the first hours. Post from
the owner's account; never ask anyone to upvote.

**Before posting:** every `npx -y vibe-atlas …` line below works only after the 0.1.0 npm
release. Today the name `vibe-atlas` is not registered on npm (404), so anyone could claim it and
readers would run their code. Post these drafts only after the release, or replace each line
marked **[after the 0.1.0 npm release]** with the no-clone line straight from GitHub (`npx -y github:baytechgenai-max/vibe-atlas#main open .`;
`... setup .` prints each agent's config line and `... setup --write <agent> .` adds it), or with the from-clone steps (`npm ci && npm run build:node`,
then `node backend/dist/index.js open ../your-project`; `node backend/dist/index.js setup ../your-project` prints each agent's config line). Remove the bracketed markers before posting.

Rules as remembered, to re-check on the day (not verified tonight):
- r/ClaudeAI: project posts need the showcase flair and usually a line on how Claude was used to
  build it, and whether it is free.
- r/cursor: has a showcase flair; posts should be about using Cursor.
- r/LocalLLaMA: strict about promotion; a tool post must be useful to people running local models,
  and links-only posts get removed.

---

## r/ClaudeAI

**Title:** I made a live map of your repo that lights up as Claude Code works (free, open source)

**Flair:** the showcase / "Built with Claude" flair, whichever exists.

[OWNER: confirm or reword the first-person lines before posting: the opening ("I let Claude Code
run for long stretches...") and "How Claude helped... with me reviewing". Keep them only if they
describe what actually happened. This note is not part of the post.]

> I let Claude Code run for long stretches and kept losing the plot: which files has it read, what
> did it change, how far did the change spread? So I built Vibe Atlas.
>
> Run `npx -y vibe-atlas open .` **[after the 0.1.0 npm release]** in your project and open the
> link. Every file is a tile sized by lines of code. While Claude Code works, each file it changes pulses on the map. There's an
> optional PostToolUse hook that labels each pulse with the tool call (Edit, Write...).
>
> If you add it as an MCP server (`claude mcp add --scope user vibe-atlas -- npx -y vibe-atlas --stdio`
> **[after the 0.1.0 npm release]**), Claude
> can also mark the files it is reading or planning to touch, and ask for hotspots (large files
> that change often). The model only sees a summary of a few hundred tokens, so it doesn't eat
> your context.
>
> When I come back to a finished session, `npx -y vibe-atlas recap` **[after the 0.1.0 npm
> release]** reads Claude Code's transcript and starts with a checklist: did the last test run pass
> after the last edit, did Claude skip a test or delete assertions, touch package.json, CI, .env or
> its own CLAUDE.md, edit outside the repo, force-push or `rm -rf`? `recap --markdown` pastes it
> into the PR.
>
> Browser demo, no install: https://vibe-atlas.pages.dev/
>
> How Claude helped: most of the code, tests and the scan optimizations were written with Claude
> Code, with me reviewing. Free and MIT licensed, no telemetry, runs on your machine only.
>
> Repo: https://github.com/baytechgenai-max/vibe-atlas. Feedback welcome, especially: would you keep it open
> while Claude works?

<!-- TODO(owner): confirm the "how Claude helped" paragraph is how you want to describe it. -->

---

## r/cursor

**Title:** See which files Cursor's agent is touching on a live map of your codebase

**Flair:** Showcase (or the closest).

> Built a small open-source tool for watching agent runs: Vibe Atlas draws your repo as a treemap
> (tiles sized by lines of code, colored by language, git churn or age), and every file that
> changes on disk pulses as the agent edits it.
>
> Run `npx -y vibe-atlas open .` **[after the 0.1.0 npm release]** in the project and put the
> tab next to Cursor. Nothing to configure
> in Cursor for that. If you want the agent to mark files itself, add it as an MCP server in
> `.cursor/mcp.json` (snippet in the README); then it can highlight what it is reading or planning,
> and you can ask it for the hotspots before a refactor.
>
> Demo in the browser: https://vibe-atlas.pages.dev/
>
> MIT, local only, no telemetry: https://github.com/baytechgenai-max/vibe-atlas

---

## r/LocalLLaMA

**Title:** Local, model-agnostic codebase map that shows what your coding agent is touching

> For those running coding agents on local models (Aider, opencode, dsh with DeepSeek, Codex with a
> local provider...): Vibe Atlas is a small MIT tool that draws your repo as a live treemap and
> pulses each file as it changes on disk. It doesn't care which model or agent you use, and it
> needs no API key.
>
> Everything stays on your machine: the page is served on 127.0.0.1 with a per-process token, the
> UI loads nothing from the network, and there's no telemetry.
>
> If your agent supports MCP, it can also call `highlight_files` and `get_hotspots`. Those replies
> are kept to a few hundred tokens (200 highlights ≈ 700 tokens, estimated), which matters more when your
> context window is 32k than when it's 200k.
>
> `npx -y vibe-atlas open .` **[after the 0.1.0 npm release]**, or the browser demo:
> https://vibe-atlas.pages.dev/
>
> Repo: https://github.com/baytechgenai-max/vibe-atlas. Happy to hear what would make it useful for
> local-model setups.
