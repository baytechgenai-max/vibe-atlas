# Round 45 — docs and claims audit against `main` `b01f2e0`; web demo re-checked (2026-12-27, branch `r46/atlas-docs-round45`)

Task: verify `STATUS.md`, `CHANGELOG.md`, `README.md` and `docs/*` against the tree at `main`
(`b01f2e0`): tool count (17, 15 in the dsh plugin), agent count and names, test counts (~2,363
tests, 2 skipped), pack contents, build/typecheck commands, the web demo, CLI help text vs README
flags, install instructions, and internal consistency (round numbers, commit SHAs, log links,
bundle sizes). Docs only; no product source, test or config file changed.

## Documents and existence

- `CHANGELOG.md` does not exist, now or anywhere in git history (`git log --all --name-only` has no
  file matching `changelog`). Rounds 40, 41 and 44 recorded the same; none was added.
- Read and checked: `README.md`, `STATUS.md`, `docs/README.md`, `docs/architecture.md`,
  `docs/live-mode.md`, `docs/HOST_RUNS.md`, `docs/launch-plan.md`, `docs/launch/*.md`,
  `backend/README.md`, `infra/README.md`, `code/dsh-plugin/README.md`, `SECURITY.md`,
  `CONTRIBUTING.md`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`.

## Checked against the built tree (cache copy `~/.cache/vibe-r13/r46-atlas-docs`, `nice -n 19`)

- **Tools: 17 (15 model-facing, 2 view-only).** `backend/src/server.ts` registers 17
  (`registerAppTool` / `registerTool`); the MCP tools table in `README.md`, the tools table in
  `backend/README.md` and `docs/architecture.md` list all 17. `pack-check.mjs`'s `tools/list` lists
  17 and names `atlas_data`, `file_preview` as view-only.
- **dsh plugin: 15.** `code/dsh-plugin/launch.js` adds `--no-app-tools` unless `appTools` is set;
  `pack-check.mjs`'s registered plugin command (`npx -y vibe-atlas@^0.1.0 --stdio --no-app-tools
  --root …`) lists the 15 model tools. `code/dsh-plugin/README.md` (15-row table, "fifteen") and
  `docs/launch/README.md` ("fifteen model tools") match.
- **Agents: 36.** `node backend/dist/index.js agents --json` in a scratch `HOME` returns 36 rows,
  the same 36 labels as `AGENT_LABELS` in `backend/src/sessions.ts`; the README's 36-row "Which
  agents `recap` reads" table, the four 36-name lists in `README.md`, the plugin README's list,
  `docs/launch/show-hn.md` ("32 other agents: 36 in all") and `x-thread.md` ("+ 33 more") match.
  The `setup --write` list in README and in `HELP` names the same 37 ids: 35 of the 36 agents `recap`
  reads (all except Aider), plus Claude Desktop, and Aider (which writes nothing).
- **Tests: 124 files.** `ls backend/tests/*.test.ts | wc -l` = 124; the 2,363-test count and the 2
  skips are the round-44 QA run on `b01f2e0` (`logs/2026-12-27-r44-atlas-qa-round43.md`: 2,361
  pass / 2 skip / 0 fail, 2,363 tests, 34,591 `expect()` calls). The full suite was not re-run on
  this branch: another agent (r46/atlas-qa-round45) was waiting to run it on the same machine.
- **Build / typecheck commands** (`bun run build`, `bun run typecheck`, `bun run test`) exist in
  `package.json` and are the ones README "Development" and STATUS "Commands" name.
- **README flags and environment variables.** Every `--flag` in a README code block is a
  vibe-atlas flag or another tool's flag (git, npm, claude, dsh, …); every vibe-atlas one is in
  `HELP`. Every `VIBE_ATLAS_*` variable README names exists in `backend/src`. `STATUS.md`'s
  `Commands` section names only scripts that exist in `infra/scripts/`. README's Development list
  names 12 `infra/scripts/*.mjs` files, all present.
- **Links, SHAs, logs.** Every relative Markdown link and `#anchor` in README, STATUS and `docs/`
  resolves (0 broken). Every commit SHA in README/STATUS/docs that is not from another project
  (`34e1148…` actions/checkout, `6ab58df…` Forge, the MiMo Code / OpenCode / pi / etc. commits)
  exists in this repository, including the Action pin `6624ca7e…` (the newest commit on `main` with
  `action.yml`). All 109 `logs/*.md` paths STATUS names exist; every `docs/...` path README names
  is a local file or cited source file of another project.
- **Install instructions.** `npm run build:node` (Node + esbuild, no bun) was run in the cache copy
  (after linking `esbuild` into the cache's `backend/node_modules`, since the shared checkout's
  bun-installed `node_modules` predates that devDependency): Vite `dist/index.html` 343.84 kB /
  98.46 kB gzip, `dist/index.js` 4,426,700 B (esbuild; 4,426,882 B when run through
  `npm run build:node`), `dist/ui/atlas.html` 343,837 B; the built bin answers `--version` 0.1.0 and
  `scan data/fixtures/mini-repo`. The same bin runs on Node 20.19.0, 22.23.2 and 24.22.0 (0.1.0).
  The `npx -y github:…#main` path itself needs the network and was not run (CI's
  `git-install-check.mjs` covers it).
- **Sizes monotonic** (STATUS Build row): 340.57/97.39 (2026-12-20) → 341.54/97.79 (round 39) →
  343.68/98.43 (round 40) → 343.7/98.4 (round 41) → 343.84/98.46 (round 42/43, and re-measured
  here); each earlier figure appears in its round's log. `dist/index.js` 3.83 → 3.86 MB; `ui://`
  335.6 → 335.8 KB; web demo 857.7 KB (rebuilt here, same).
- **Round numbers**: the `Round N` titles of the recent logs match their STATUS entries; the
  `Updated:` lines at the top are in commit order.

## Found and fixed (docs)

1. **README "npx bundle" size was stale and understated.** README said "keeps only the bundle
   (3.98 MB, no dependencies)" (round 40, computed from the bun build's `dist`). npm's git install
   runs `npm run build:node`, which bundles with esbuild: measured here, `dist/index.js`
   4,426,700 B + `dist/ui/atlas.html` 343,837 B = 4.55 MiB (the bun build's dist is 3,859,526 +
   343,837 = 4.01 MiB, already more than 3.98). README now reads "about 4.6 MB".
2. **STATUS Release row: server tarball 932 KB → 934 KB** (`pack-check.mjs` on `b01f2e0`, round 45;
   934 KB in rounds 42–44 too; 932 KB was the round-41 gate). Plugin 9.0 KB, 8 files unchanged.
3. **STATUS Web demo row was stale**: it still said `web-demo.test.ts` **12/12** and nothing about
   the current checks. Now: `web-demo.test.ts` 23/23 on `b01f2e0`, `web-demo-check.mjs` 27/27 on
   the round-45 build (with 12/12 noted as when the row was written, and the live-URL 14/14 dated
   2026-12-15). Whether the deployed pages.dev page matches the current build could not be checked
   offline; the row's `fix/audit-gaps` sentences were left as history.
4. **STATUS "Verified surfaces", DeepSeek Harness bullet: "four tools offered"** was true at the
   2026-12-20 run (6 tools then: 4 model + 2 view-only) but contradicts the "dsh" row (fifteen).
   Now: "its model tools offered (four then; fifteen now)".
5. **STATUS open issue 14 was stale**: the second `heatmap: CLI` test's 5 s default was fixed in
   `1a68142` (round 44), but the list still read "recorded here, not changed on this docs-only
   branch". Both heatmap CLI tests now carry 30 s (`activity-heatmap.test.ts` lines 427 and 459).
   The item is kept, marked resolved in `1a68142`.
6. **STATUS iteration log placement**: the round-43 QA (`a9a0d38`) and round-44 QA (`b01f2e0`)
   entries sat between the preamble and `## What it is`, outside the "Iteration log — Newest first"
   section. Both were moved under `## Iteration log`, newest first (before the round-43 docs
   entry); the round-44 entry gained its missing `Log: logs/2026-12-27-r44-atlas-qa-round43.md`
   link. The round-45 docs entry is the first entry.
7. **`docs/launch/show-hn.md`**: "configs for Claude Code, Cursor, Codex and 34 more agents" (37)
   → "and 32 more agents, plus Claude Desktop" (`setup --write` writes 36 entries: 35 of the 36
   agents `recap` reads — all except Aider, which has no MCP client — plus Claude Desktop).
8. **`docs/launch/x-thread.md`**: "Each post is under 280 characters" → "280 characters or fewer
   (post 4 is exactly 280)". Post 4 measures 280 characters; the rest are 137–277.

## Found, not fixed (out of scope: `backend/src`)

- **CLI `HELP` prints the Devin Windows path without backslashes.** `vibe-atlas --help` line for
  `devin` shows `%APPDATA%devinmcp_config.json`; the README and `setup-write.ts` have
  `%APPDATA%\devin\mcp_config.json`. `backend/src/cli.ts:457` holds the `HELP` template literal
  with single backslashes (`\d`, `\m`), which JavaScript drops in a template literal; the Zed and
  Goose `%APPDATA%` paths in the same template (`lines 375, 382`) use `\\` and print correctly
  (`\Zed\`, `\Block\goose\config\`). A two-backslash fix (`\\devin\\`) in the template; not made
  here because this branch does not edit `backend/src` (the concurrent QA agent owns that area).

## Gates (cache copy `~/.cache/vibe-r13/r46-atlas-docs`, `nice -n 19`)

- `bun run build`: ok — Vite `dist/index.html` 343.84 kB, gzip 98.46 kB; backend `dist/index.js`
  3.86 MB (3,859,526 B, 350 modules); `ui://` `dist/ui/atlas.html` 335.8 KB (343,837 B).
- `bun run typecheck`: clean (backend and frontend `tsc --noEmit`, exit 0).
- `node infra/scripts/pack-check.mjs`: **21/21 checks passed** ("vibe-atlas@0.1.0 934 KB packed, 5
  files; dsh-vibe-atlas@0.1.0 9.0 KB, 8 files"; tools/list 17; the plugin's registered command
  lists 15 model tools).
- Web demo: `bun infra/scripts/build-web-demo.mjs --repo-url
  https://github.com/baytechgenai-max/vibe-atlas` → `infra/web-demo/dist/index.html` 857.7 KB
  (`anomalyco/opencode@859106e`, 6563 files, 16 steps over 22 s). Then `web-demo-check.mjs --serve
  infra/web-demo/dist --cdp 9371`, under `lockf -t 0 /tmp/headless-browser.lock`, with `CHROME`
  set to a scratch wrapper (`~/.cache/vibe-r13/r46-atlas-chrome.sh`, not committed) that runs the
  cached Playwright Chromium with `--use-mock-keychain --password-store=basic`: **27/27 passed**
  (recap opens 18.4 s after navigation, planned 18.3 s; phone 44 px; light-theme recap contrast
  lowest 4.95:1; no console errors or CSP violations).
- Docs-guard tests from `backend/` (temp `HOME`/`XDG_*`): `tests/recap-action-readme.test.ts`,
  `tests/cli-qa.test.ts`, `tests/boundaries.test.ts`, `tests/r40-changes-qa.test.ts`,
  `tests/r39-commands-qa.test.ts` — **63 pass / 1 skip / 0 fail**, 1,307 `expect()` calls, 64 tests
  across 5 files (28.88 s). The skip is `recap-action-readme.test.ts`'s LF `.gitattributes` test
  (cache copy has no `.git`).
- `tests/web-demo.test.ts` (bun): **23 pass / 0 fail**, 245 `expect()` calls (1.28 s).
- After the docs edits, the same six test files together (built server and rebuilt web demo in the
  cache copy): **86 pass / 1 skip / 0 fail**, 1,552 `expect()` calls, 87 tests across 6 files
  (26.84 s); `pack-check.mjs` re-run: **21/21**.
- Not rerun here: the full backend suite, the browser suites, `recap-check.mjs`, the Docker image,
  CI workflows, and any network check (`npm view`, the live demo URL, CI run numbers).

## Changed

- `README.md` — npx bundle size: 3.98 MB → about 4.6 MB.
- `STATUS.md` — round-45 `Updated:` line and iteration entry; Release, Web demo rows; "Verified
  surfaces" dsh bullet; open issue 14 marked resolved; round-43/44 QA iteration entries moved into
  the Iteration log (round 44 now links its log).
- `docs/launch/show-hn.md` — "34 more agents" → "32 more agents, plus Claude Desktop".
- `docs/launch/x-thread.md` — "under 280 characters" → "280 characters or fewer (post 4 is exactly
  280)".
- `logs/2026-12-27-r46-atlas-docs-round45.md` — this log.
