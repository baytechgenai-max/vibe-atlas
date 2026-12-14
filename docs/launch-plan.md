# Launch plan

**Superseded by [launch/](launch/README.md)** (drafts and the launch-day checklist). This page is
the original plan of 2026-12-03, kept for the record: some steps below are out of date (CI runs on
Ubuntu and Windows, not macOS, while the repository is private; the README hero is
`docs/assets/demo-real.*`, not `demo.gif`).

Stars are a distribution outcome, not a code outcome. The repository is built to be worth a star
(working demo, honest README, tests, MIT license, one-command install); this file is about getting it
in front of people. Nobody can promise 100k stars in a month; the realistic path is 100k sparkle
reach through launch placements, with a credible shot at 1k-10k stars if the demo lands.

## Before announcing (day 0)

- [ ] Publish `vibe-atlas` to npm (the name is free as of 2026-12-03). Check the packed tarball:
      `cd backend && bun pm pack && tar tzf *.tgz` — it must contain `dist/index.js` and `dist/ui/atlas.html`.
- [ ] Publish `dsh-vibe-atlas` to npm (free). Then `dsh plugin --profile web add dsh-vibe-atlas`
      works from a clean machine.
- [ ] Create the GitHub repository under an org or a personal account, push, tag `v0.1.0`.
- [ ] Add the `dsh-plugin` topic to the repository, as the DeepSeek Harness README asks.
- [ ] Copy `infra/github/workflows/ci.yml` to `.github/workflows/ci.yml`; confirm green on
      ubuntu and macos.
- [ ] Record a 20-30 second GIF. `infra/scripts/record-demo.mjs` already produces the current one
      (`docs/assets/demo.gif`) from the browser view while an MCP client adds highlights. Re-record
      it on a more famous repository if you prefer. This is the single most important asset.
- [ ] Replace the screenshots in `docs/assets/` with the latest build.

## Launch week

1. **DeepSeek Harness community first.** Post the plugin in the harness's GitHub Discussions and
   Discord. The audience already uses `dsh` daily and has no codebase map; this is the warmest room.
2. **MCP community second.** The MCP Apps launch partner directories and the `ext-apps`
   Discussions are where host builders look for examples. Lead with "the first MCP App for a
   coding agent's own repository".
3. **Hacker News** (Show HN), Tuesday-Thursday, 8-10am Pacific. Title: *Show HN: Vibe Atlas - an
   interactive map of your codebase that your agent draws on*. First comment: what it does, why the
   model context stays small, and the two ways to run it.
4. **Reddit** r/mcp, r/LocalLLaMA, r/ClaudeAI, r/programming (one per subreddit, spaced by days,
   adapted to each community's rules).
5. **X/Bluesky** demo GIF with the `npx vibe-atlas open .` one-liner.

## The month

- Weekly release notes with one visible improvement; keep the GIF current.
- Answer every issue within 48h; label `good first issue` liberally.
- Reach out to two or three coding-agent projects about bundling or linking the map.
- Track: npm downloads, GitHub stars, `show_atlas` calls reported by users, issues opened.

## What not to do

- No star-gating, no "star to unlock", no fake accounts. They trade short-term numbers for a
  ban and a reputation you cannot recover.
- No claiming host support that is not verified. The README states exactly which surfaces are
  tested and which are not.
