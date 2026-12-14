# 2026-12-15 — second claims check fixes

Source: the lead's second-pass claims check (`.lead/recheck-2026-12-15.md`, Vibe Atlas section),
against `main` at `29d7ec5`. Branch `docs/recheck-fix`.

## 1. dsh plugin default (security, medium)

`code/dsh-plugin/index.js` defaulted to `npx -y vibe-atlas@^0.1.0 --stdio`. Neither `vibe-atlas`
nor `dsh-vibe-atlas` is on npm (registry 404, checked 2026-12-15 05:05 HKT), so a from-clone
`dsh plugin add` without the documented patch would fetch a name nobody here owns.

- New `code/dsh-plugin/launch.js` (no dependencies; packed): with the default command and args it
  runs the clone's built server (`node backend/dist/index.js --stdio`) when the plugin sits in a
  clone, stops with "not built yet" when that is missing, and otherwise refuses npx with a "not
  published on npm yet" error until `vibeAtlas.serverOnNpm` is true in the plugin's package.json.
  A command or args the user set are used as given.
- `infra/github/workflows/release.yml`: `npm pkg set vibeAtlas.serverOnNpm=true --json` in
  `code/dsh-plugin` after the server is published, before the plugin is.
- `infra/scripts/pack-check.mjs`: checks the packed plugin refuses npx as packed, then sets the
  flag in the unpacked copy and runs the registered npx command offline as before. 21/21.
- `code/dsh-plugin/README.md`: a bold warning in Install; the `--max-files` example now uses the
  from-clone `node` form.
- Tests: `backend/tests/dsh-plugin-launch.test.ts`, 7 cases (refusal, released, clone built, clone
  not built, user config, `inspect` on temp layouts, this repository's flag and wiring). They fail
  on the old code (no `launch.js`).
- Decision: `key_decisions/2026-12-15-dsh-plugin-default.md`.

## 2. Launch shared facts

`docs/launch/README.md` now cites `main` at `29d7ec5`, CI run 49380909734: Ubuntu Node 20 and 24
591 pass / 1 skip (40 files), Windows 580 pass / 12 skip, build 315.87 kB / 89.81 kB gzip (read
from the CI logs). React: 7,284 files is the earlier clone behind the ~0.5 s scan figure; the
2026-12-15 demo-clip clone (`7e9ed6e`) has 7,324 files, as `logs/2026-12-15-visible-pulse.md`
records.

## 3. Server README

`backend/README.md` (ships in the tarball) said the files your agent reads and edits light up.
Live mode sees edits on disk only; reads show with the Claude Code hook or the MCP highlight tool.
Reworded to say so.

## 4. Low items

- STATUS cites `main`'s CI run 49380909734 instead of the PR run; "npm name availability" removed
  from Not verified (both names 404 on 2026-12-15; recorded under Verified surfaces).
- `docs/live-mode.md`: the "README section" heading claimed to be the README's text; it is now a
  "Short version" and says the README words things its own way.
- `docs/launch/show-hn.md` and `docs/launch/reddit.md`: an `[OWNER: confirm or reword]` note above
  the first-person lines, outside the paste text.

## Verified

From a `/tmp` copy of the worktree: typecheck clean; `bun run build` green; unit and e2e
598 pass, 1 skip, 0 fail across 41 files (591 + 7 new); `pack-check.mjs` 21/21.
