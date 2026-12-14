# 2026-12-15 — The dsh plugin's default command before the npm release

**Context.** The second claims check flagged `code/dsh-plugin/index.js`: its default command was
`npx -y vibe-atlas@^0.1.0 --stdio`. `vibe-atlas` is not on npm yet (registry 404 on 2026-12-15),
so a `dsh plugin add ./code/dsh-plugin` from a clone, without the documented `command` / `args`
patch, would have npx download whatever someone publishes under that name.

**Decision** (made by the agent for the owner; review welcome):

1. **Defaults unchanged, behaviour guarded.** `command` / `args` still default to the npx form, so
   the published plugin needs no change of config. `code/dsh-plugin/launch.js` decides what runs.
2. **From a clone, run the clone's server.** When `../../backend/package.json` beside the plugin
   is named `vibe-atlas`, the default becomes `node <clone>/backend/dist/index.js --stdio`; if that
   file is not built, the plugin stops with "not built yet" and the build command.
3. **Elsewhere, npx only once the server is published.** The plugin's package.json carries
   `vibeAtlas.serverOnNpm: false`. While false, the default throws a "not published on npm yet"
   error instead of registering npx. The release workflow sets it to true with `npm pkg set` after
   it publishes the server and before it publishes the plugin.
4. **What the user sets is used as given.** A custom `command` or `args` is not second-guessed.
   The README's examples now use the from-clone `node` form and show the npx form as "after the
   0.1.0 npm release".

Rejected: a hard-coded constant flipped by hand at release (easy to forget; the package.json flag is
set by the workflow), and changing the default to `node` with a computed path (the published
plugin has no clone beside it).

Tests: `backend/tests/dsh-plugin-launch.test.ts` (7 cases); `infra/scripts/pack-check.mjs` checks
that the packed plugin refuses npx as packed and starts the server once the flag is set (21/21).
Log: `logs/2026-12-15-recheck-fix.md`.
