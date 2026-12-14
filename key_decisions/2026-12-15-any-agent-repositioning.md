# Repositioning: "for any coding agent", browser view first

- **Date:** 2026-12-15
- **Status:** Proposed. Applies D2 of the portfolio launch strategy (2026-12-12), which the owner's
  2026-12-14 go-ahead covers; the exact wording awaits the owner's review.
- **Related:** `vibe_mcp_apps/decision_logs/2026-12-12-portfolio-launch-strategy.md` (D2, D3, D4,
  D5); [2026-12-11 host-layer bet](2026-12-11-host-layer-bet.md); `docs/launch/`.

## Context

The README led with MCP Apps hosts and DeepSeek Harness. Neither shows the map for most people
today: core `dsh` does not render MCP App views (re-checked up to 0.2.3-alpha.4), terminal agents
such as Claude Code have no in-chat views, and every inline check so far ran in our own harness.
For most users the browser view is the product. Live mode (D3, `feat/live-mode`) makes the browser
view work without the agent's help, which is what makes "any agent" true.

## Decisions

1. **Hook:** "Watch your AI agent work on a live map of your codebase." Used in the README title
   block, both package descriptions, the npm README, the web demo title and every launch draft.
   The old line "See your codebase the way your agent does" is retired (`atlas-live` changed the
   CLI help on its branch).
2. **README order:** hook → any-agent paragraph → live demo link and hero GIF → pre-release note →
   one-command quick start (`npx -y vibe-atlas open .`) → MCP setup for Claude Code, Cursor, Codex
   and stdio clients → integrations (MCP Apps inline, DeepSeek Harness, Docker) → features, tools,
   security, verification. Nothing was removed; `dsh` and MCP Apps moved down, not out.
3. **Honesty rules for the copy:** client configs we have not run are labelled as following each
   client's documentation; the Verification table gains rows for the web demo and for "Claude Code,
   Cursor, Codex: not yet". Unconfirmed or merge-dependent lines carry `TODO(lead)` or
   `TODO(owner, D4)` comments.
4. **A static web demo is the "try it" path:** https://vibe-atlas.pages.dev/ runs the unmodified
   built view on a snapshot of `sst/opencode` with a scripted, clearly labelled replay. Why
   `sst/opencode`: well-known, MIT, a coding-agent codebase the audience recognises, TypeScript
   with a readable folder structure, and a clean public commit was on disk. Why a replay rather
   than a recording: it runs forever with no server, costs nothing, and shows the "whoa" in the
   first two seconds; the D4 clip from a real session is still required for launch.
5. **The demo opens focused** on `packages/opencode/src`, colored by churn, with every file drawn
   (`--max-files 10000`). At the repository root the touched tiles were too small to see and the
   "files left out" note was the first thing on screen; with language colors, the blue "reading"
   highlight disappeared on TypeScript-blue tiles.
6. **MCP Registry entry prepared now:** `mcpName` in `backend/package.json` and
   `infra/registry/server.json`, both on the `GITHUB-ORG-TBD` placeholder so the existing release
   guard covers them (release.sh and the workflow now also check `server.json`).

## Alternatives considered

- **Keep leading with `dsh` and MCP Apps:** shrinks the audience to people who already know `dsh`
  or use an MCP Apps host, and shows a feature most of them cannot see yet.
- **A demo that runs a real backend** (scan a repo on a server): needs hosting, a scanner on the
  server, and abuse controls; the static page proves the view with zero running cost.
- **A demo on our own repository:** less recognisable, and our repo is private until launch.
- **Recording the hero GIF from a real Claude Code session tonight:** needs the owner's accounts
  (D4); the web-demo GIF holds the slot with a visible TODO.

## Revisit if

- `dsh` core starts rendering MCP Apps, or a commercial host is verified inline (then the inline
  view can move up).
- The D4 run shows the browser companion cannot be set up in one step beside Claude Code or Cursor
  (D1's revisit condition).
