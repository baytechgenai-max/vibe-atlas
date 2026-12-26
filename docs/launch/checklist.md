# Launch-day checklist

For the Vibe Atlas launch (D5: Show HN, X, Reddit, MCP registries and awesome-lists). Work top to
bottom; don't post anything until section A is all ticked. Owner-only items are marked **(owner)**;
the full list is in [owner-actions.md](owner-actions.md).

## A. The D4 gate (no public launch before all four)

- [ ] **A1. Real hosts (owner).** Run Vibe Atlas once in Claude Desktop, ChatGPT and VS Code
      (MCP Apps inline view), and once beside Claude Code, Cursor and Codex (browser view + MCP
      config from the README). Write down for each: did the map render, did highlights arrive,
      what broke. Put it in `logs/<date>-real-hosts.md` and update the README's Verification table
      and the "Do not claim" list in [README.md](README.md). Fix anything that breaks before
      launch.
- [x] **A2. Demo clip.** ≤15 s, from a real session: `docs/assets/demo-real.mp4` and `.gif` are
      the README hero (recorded by an agent on a clone of facebook/react, whole map; how:
      [demo-clip.md](demo-clip.md)). Owner: watch it once before launch.
- [ ] **A3. Clean-machine quick start.** On a machine (or fresh user account) that never had the
      repo: `npx -y vibe-atlas open .` (after the 0.1.0 npm release; before it, the from-clone
      steps in the README) in some project, open the link, edit a file, see it pulse.
      Then the Claude Code MCP line from the README. Time it; it should take under a minute.
- [ ] **A4. Release blockers (owner).** Reserve the npm names `vibe-atlas` and `dsh-vibe-atlas`
      (or one scope) before the repository goes public: the README and these drafts name them, and
      an unregistered name can be claimed by anyone. Done 2026-12-20: the GitHub org is named
      (`baytechgenai-max`) and both `package.json` files, `mcpName` and `infra/registry/server.json`
      point there. Left, the npm side: names
      `vibe-atlas` and `dsh-vibe-atlas` still free (`npm view vibe-atlas` → 404), trusted publisher
      and 2FA set up as listed in the header of `.github/workflows/release.yml`.

## B. Release (day before launch)

- [x] Merge `feat/live-mode` and `launch/kit` (lead); the README live-mode section is in (done
      2026-12-15; the `LIVE-MODE-SECTION` marker is gone).
- [ ] Gate green: `bun run typecheck`, `bun run build`, `bun test`, the browser suites, the host
      checks and `node infra/scripts/pack-check.mjs` (commands in STATUS.md). `infra/scripts/release.sh`
      runs them and refuses while the placeholder org remains.
- [ ] Rebuild and redeploy the web demo (`node infra/scripts/build-web-demo.mjs --repo-url
      https://github.com/baytechgenai-max/vibe-atlas`, then the deploy script) so it links to the repository.
      Check it: `node infra/scripts/web-demo-check.mjs --url https://vibe-atlas.pages.dev/`.
- [ ] Tag `v0.1.0`; the release workflow publishes both packages with `--provenance` **(owner
      approves the workflow / holds the npm account)**.
- [ ] Delete the README "Pre-release" and "Not on npm yet" notes and the "(after the 0.1.0 npm
      release)" labels, and the **[after the 0.1.0 npm release]** markers in the drafts. Run the
      README quick start once more against the published package.
- [ ] Make the repository public **(owner)**. Add topics: `mcp`, `mcp-server`, `mcp-apps`,
      `coding-agent`, `claude-code`, `cursor`, `codex`, `treemap`, `developer-tools`,
      `dsh-plugin` (the DeepSeek Harness README asks for that one). Set the description to the
      hook and the website to https://vibe-atlas.pages.dev/.
- [ ] Upload the social preview (Settings → Social preview, 1280×640) **(owner)**:
      `docs/assets/social-preview.png`. It and `docs/assets/web-demo.gif` were re-made from the
      current demo on 2026-12-15 (they say "not on npm yet", no `npx` Copy line); if the demo is
      rebuilt with `--npm-published` after the release, re-make both again.
- [ ] Enable Discussions; add 3–5 `good first issue` issues (e.g. Windows check, submodule drawing,
      44 px touch targets on folder headers).

## C. Launch day

| When (HKT) | What | Who |
|---|---|---|
| Wed–Fri 00:00–02:00 HKT (Tue–Thu 08:00–10:00 US Pacific the day before) | Show HN: [show-hn.md](show-hn.md). Stay 3 hours to answer | owner |
| +1 h | X thread: [x-thread.md](x-thread.md) | owner |
| Day 1 | DeepSeek Harness Discussions / Discord: the plugin angle (warmest room, launch-plan.md) | owner |
| Day 2 | r/ClaudeAI ([reddit.md](reddit.md)) | owner |
| Day 3 | r/cursor | owner |
| Day 4 | r/LocalLLaMA | owner |
| Day 1–3 | Registries and lists, section D (most need the public repo and the npm package) | owner or lead |

Answer every issue within 48 h during the first month (launch-plan.md).

## D. MCP registries and awesome-lists

Requirements were read from each project's GitHub on 2026-12-15 where marked "checked"; the
others are from memory and must be checked on the day.

| Where | How to submit | Requires | Status |
|---|---|---|---|
| **Official MCP Registry** (`registry.modelcontextprotocol.io`, feeds many clients and directories) | `mcp-publisher login github` then `mcp-publisher publish` with `infra/registry/server.json` | Package on npm first; `mcpName` in `backend/package.json` equal to the `name` in `server.json` (`io.github.<org>/vibe-atlas`, GitHub auth proves the namespace); `description` ≤ 100 characters; npm only from registry.npmjs.org. The registry is in preview | checked. `mcpName` and `server.json` are prepared with the placeholder org |
| **punkpeye/awesome-mcp-servers** (~99k stars) | Pull request adding one line, alphabetical, under the right category (e.g. "Developer Tools" / "Coding Agents") | A public GitHub repo you install yourself; **a backlink to the server's Glama listing** (badge or link in the README), noted in the PR description; backlinks are checked before merge | checked |
| **Glama** (`glama.ai/mcp/servers`) | Indexes public GitHub MCP servers; claim it by adding `glama.json` (`{"$schema": "https://glama.ai/mcp/schemas/server.json", "maintainers": ["<github user>"]}`) to the repo root | Public repo; a working install so its checks pass. Needed for the punkpeye list | from memory |
| **mcpservers.org** (the wong2/awesome-mcp-servers list) | Web form: https://mcpservers.org/submit | The list itself takes no PRs | checked (README note) |
| **hesreallyhim/awesome-claude-code** (~60k stars) | Only the web UI issue form ("recommend a resource"); one resource at a time | Repo at least 14 days old with commits after day one, **or** 100+ stars. Prefers things specific to Claude Code (the hook qualifies) | checked. Not on launch day: wait for 100 stars or day 14 |
| **modelcontextprotocol/servers** | Not a place for third-party servers: the repo accepts issues, not PRs, and lists reference servers only | — | checked. Skip; use the registry |
| **modelcontextprotocol/ext-apps** Discussions (~3k stars) | A "show and tell" style discussion post: the first MCP App for a coding agent's own repository | Public repo; be concrete about which hosts were verified (A1) | checked (Discussions are on) |
| **appcypher/awesome-mcp-servers** | — | The repository is archived | checked. Skip |
| **PulseMCP** (`pulsemcp.com`) | Submit form on the site; it also picks up servers from the official registry | Public repo | from memory |
| **mcp.so** | "Submit" on the site (GitHub login) | Public repo | from memory |
| **Smithery** (`smithery.ai`) | Publish from the GitHub repo | Its current rules for local (stdio) servers changed in 2025; read them on the day | from memory |
| **cursor.directory** (MCP section) | Submit form on the site | Public repo; a Cursor `mcp.json` snippet (in the README) | from memory |
| **DeepSeek Harness** plugin list | The `dsh-plugin` topic on the repo, as the harness README asks | Published `dsh-vibe-atlas` on npm | from launch-plan.md |

## E. After launch

- Day 1–3: reply to every HN, Reddit and X comment; collect "would you keep it open?" answers (the
  V3 test in the 2026-12-13 decision log).
- Day 14 (D9): above 1k stars or a front-page HN post → a second sprint on Vibe Atlas; below 200 →
  read the comments, adjust the hook and the clip, relaunch on another channel.
- Keep the web demo current: rebuild it after any view change (`build-web-demo.mjs`).
