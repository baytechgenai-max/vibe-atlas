# X thread draft (also fits Bluesky)

**Before posting:** every `npx -y vibe-atlas …` line below works only after the 0.1.0 npm
release. Today the name `vibe-atlas` is not registered on npm (404), so anyone could claim it and
readers would run their code. Post these drafts only after the release, or replace each line
marked **[after the 0.1.0 npm release]** with the no-clone line straight from GitHub (`npx -y github:baytechgenai-max/vibe-atlas#main open .`;
`... setup .` prints each agent's config line and `... setup --write <agent> .` adds it), or with the from-clone steps (`npm ci && npm run build:node`,
then `node backend/dist/index.js open ../your-project`; `node backend/dist/index.js setup ../your-project` prints each agent's config line). Remove the bracketed markers before posting.

Attach the D4 clip (≤15 s, real session) to post 1: `docs/assets/demo-real.mp4` (X takes MP4,
not GIF). If you use `docs/assets/web-demo.gif` instead, say it is the demo replay. Post from the owner's account; reply-chain the rest.
Each post is 280 characters or fewer (post 4 is exactly 280).

---

**1/7** (with the clip)

> Watch your AI agent work on a live map of your codebase.
>
> Every file is a tile. When your agent (Claude Code, Cursor, Codex…) changes one, it lights up.
>
> npx -y vibe-atlas open .   **[after the 0.1.0 npm release]**
>
> Try it in your browser, no install: https://vibe-atlas.pages.dev

**2/7**

> It works with any agent because it watches the working tree, not the agent. Files pulse as they
> change on disk and fade after a few seconds. Ignored files, node_modules and build output stay
> quiet, and a branch checkout doesn't turn the map into a disco.

**3/7** (with `docs/assets/atlas-churn.png`)

> Color the map by git churn and the hotspots jump out: big files that change every week. That's
> where an agent's edit is most likely to hurt, and where you should read first.

**4/7**

> Walked away while it ran? `vibe-atlas recap` reads the transcript (Claude Code, Codex, Cursor + 33 more) and asks
> what /diff can't: did tests pass after the last edit, was a test skipped to get there, did it
> touch CI, deps or .env, force-push, rm -rf? Evidence per line, no score.

**5/7**

> Agents that speak MCP can draw on it themselves: open the map, mark files as reading / editing /
> done / failing with a note, ask for hotspots.
>
> The model only sees a few hundred tokens. 200 highlights cost ~700 tokens, not ~21k (estimated).

**6/7** (with `docs/assets/atlas-inline-host.png`)

> It's an MCP App too: a host that supports MCP Apps can show the map inline in the chat; tested
> in our own host, MCP Inspector and Open WebUI (not yet Claude, ChatGPT or VS Code). One
> ~350 KB HTML file, no network; the local page is loopback-only with a token.

**7/7**

> MIT, no telemetry. Repo: https://github.com/baytechgenai-max/vibe-atlas
>
> I'd love to know: would you keep this open while your agent runs?

---

Notes:
- Tag accounts only if they have engaged before; don't mass-tag.
- Good replies to quote-post later: a user's screenshot of their own repo, a large-repo map.
- Don't claim a host or agent was tested unless the D4 run says so (see README.md in this folder).
