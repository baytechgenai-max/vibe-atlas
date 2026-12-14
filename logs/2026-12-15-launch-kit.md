# 2026-12-15 — launch kit: README repositioning, web demo, launch drafts

Agent `atlas-launch`, branch `launch/kit` (pushed to `baytech`). Decisions D2, D4 (clip part) and
D5 of `vibe_mcp_apps/decision_logs/2026-12-12-portfolio-launch-strategy.md`. Machine load average
50–160 throughout (shared machine).

## Web demo

Goal: a visitor sees the map light up within two seconds, with no install and no server.

How it is built:
- The page is `backend/dist/ui/atlas.html`, byte for byte (a test checks the bundle's module
  script appears verbatim). Before it, an inline classic script replaces `window.fetch` for
  same-origin `/api/*`: `/api/atlas` returns the embedded snapshot, `/api/highlights` the replay's
  highlights at that moment, `/api/preview` an embedded excerpt. So the view runs its real
  companion transport (`source/http.ts`), its real poller and its real paint.
- The replay (`infra/web-demo/replay.mjs`) is pure: the latest step per file wins, `at` is wall
  time so each loop is "new activity" for the poller, the map clears at the end of the 22 s loop.
  `validateSession` refuses unknown files, unknown kinds, disorder, and moments with more than 8
  pulsing files (the overlay stops animating above 8).
- The data: `make-demo-snapshot.mjs` clones the given checkout into a scratch dir at a commit that
  is on a remote branch, scans it with the built server, sets `root` to the bare name, clears the
  dirty bits, and saves the first 40 lines of the files the session touches. The local checkout
  had a merge in progress (19 dirty files); the clone has none of that.
- `_headers` sends the same CSP as the companion, with `connect-src 'none'`: the shim never
  reaches the network, and the page could not if it tried.

Leak guard: `infra/web-demo/leaks.mjs` finds absolute paths that start a path
(`/Users/`, `/home/`, `/root/`, `/private/var/`, `/var/folders/`, `/tmp/`, `C:\Users\`). The first
version used plain substrings and rejected opencode's own `packages/app/src/pages/home/...`;
the regex needs a non-path character before the slash. Both scripts use it; the build also greps
for `/Users/`. Mutation check: with the guard disabled, the planted-path test fails.

Iterations, from screenshots:
1. At the repository root the five touched files were tiny, and the "4,000 largest files, 2,563
   left out" note bar was the first thing on screen. Fix: draw every file (`--max-files 10000`,
   snapshot 302 → 490 KB) and open focused on `packages/opencode/src` (`session.json` `view`; the
   shim adds the parameters to the address before the view reads them, so a visitor's own
   `?focus=` wins).
2. With language colors the blue "reading" outline vanished on TypeScript-blue tiles. Churn
   colors (purple → orange) keep all five highlight colors readable; it also shows a feature.
3. The session originally touched a test file and a docs page outside `src/`; they were invisible
   under the focus. Rewrote the session to stay in `src/` and show the failing test as an `issue`
   on the edited file.
4. At 390×844 the box covered the legend. On phones it is one row, above the legend.

Numbers: page 805 KB (snapshot 490 KB of it), first paint 161 ms locally and 786 ms from Pages in
headless Chrome under load.

Deployment: `.lead/deploy_pages.sh infra/web-demo/dist vibe-atlas` created the project and
deployed; the script printed the project's real domain `vibe-atlas.pages.dev`. Redeployed once
after the phone fix.

Verification of the live URL:
- `curl -s -D -`: `HTTP/2 200`, `content-security-policy: default-src 'none'; ... connect-src
  'none'; ...`, title `Vibe Atlas — watch your AI agent work on a live map of your codebase`; the
  body is byte-identical to the local build; 0 `/Users/` hits.
- `web-demo-check.mjs --url https://vibe-atlas.pages.dev/`: 14/14 (map drawn, opens on the
  session folder, no note bar, Live chip, replay reaches the legend and moves on, caption, list view
  at `?focus=`, embedded preview in the panel, no console error or CSP violation). Screenshot
  looked at: highlights clearly visible on the churn map. Also 14/14 at 390×844.

Hero GIF `docs/assets/web-demo.gif` (1.26 MB, 960 px, one loop at 6.2 fps): frames from
`web-demo-check.mjs --record` against the local build (byte-identical to the deployed page),
assembled with the same ffmpeg recipe as `record-demo.mjs`. `docs/assets/social-preview.png` is a
1280×640 screenshot of the demo.

## README (D2)

Coordinated with `atlas-live` over messages. It confirmed what `feat/live-mode` ships: `open` is
live by default (`--no-live`, `VIBE_ATLAS_LIVE=0`), MCP modes opt in with `--live`, changed files
pulse cyan as kind "changed" and fade over ~6 s (max 24), ignored/.git/node_modules skipped,
bursts grouped, an optional Claude Code PostToolUse hook in `code/claude-hook/`. It keeps its own
README text in `docs/live-mode.md` to avoid a conflict; the README has a `LIVE-MODE-SECTION`
marker where it goes. It also changed the CLI help tagline on its branch.

Not claimed: any run inside Claude Code, Cursor, Codex or a commercial MCP Apps host. The client
configs are written from each client's documented format (`claude mcp add <name> -- <cmd>`,
`.cursor/mcp.json`, `~/.codex/config.toml` `[mcp_servers.<name>]`) and labelled as not yet run.

## Launch kit

`docs/launch/`. Registry and list requirements were read through the GitHub API (the web is not
reachable from this machine except GitHub):
- official MCP Registry quickstart: `mcpName` in package.json must match `server.json` `name`,
  `io.github.<owner>/` for GitHub auth, description ≤ 100 characters, npm package first;
- punkpeye/awesome-mcp-servers (~99k stars): PRs need a backlink to the Glama listing;
- wong2/awesome-mcp-servers: no PRs, submit at mcpservers.org;
- hesreallyhim/awesome-claude-code (~60k stars): issue form only, 14 days old or 100 stars;
- modelcontextprotocol/servers: issues only, reference servers only (skip);
- appcypher/awesome-mcp-servers: archived (skip).
Glama, PulseMCP, mcp.so, Smithery and cursor.directory are marked "from memory, check on the day".

## Gate

- `bun run typecheck` clean; `bun test` **442 pass / 0 fail** across 31 files (73.8 s at load ~160;
  441 before the packaging test added here);
- `bun run build` green, bundle unchanged (no `frontend/src` change);
- `pack-check.mjs` 20/20 (package.json gained `mcpName`, a new description and keywords);
- browser and host suites not rerun: no view code changed.

## Left for the lead / owner

- Merge `feat/live-mode` with this branch; resolve the README `TODO(lead)` lines and paste
  `docs/live-mode.md`'s README section at the marker.
- After the org is named: rebuild the demo with `--repo-url`, redeploy.
- Owner: everything in `docs/launch/owner-actions.md` (org, npm, D4 run, clip, posting).
