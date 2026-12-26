# Round 41 — docs follow-up after the round-40 merge (2026-12-27, branch `r41/atlas-docs-followup`)

Task: refresh `STATUS.md` at a glance from the round-40 merged gate, record the Windows CI status,
and check `README.md`, the docs and `CHANGELOG` for stale claims after the round-40 docs QA (tool
counts, command lists, Windows notes). No behaviour change.

## Gates measured on `main` `2f35548` (worktree of this branch, `nice -n 19`, 2026-12-27)

- `bun run build`: ok. Frontend Vite: `dist/index.html` **343.68 kB, 98.43 kB gzip** (was 343.06 /
  98.22 kB at the round-40 docs QA, before the round-40 view QA merged); backend: `dist/index.js`
  3.83 MB, UI copied to `dist/ui/atlas.html` **335.6 KB** (was 335.0 KB).
- `bun run typecheck`: clean (backend + frontend).
- `cd backend && bun test` (after the build): **2,346 pass / 1 skip / 0 fail** across 123 files
  (2,347 tests, 34,321 `expect()` calls, 101 s). The only skip is `live-folders.test.ts` "Linux
  defaults > auto mode on Linux hears file events through per-folder watches, not polling"
  (Linux only). Without a built server, `recap-action.test.ts`'s report-step test skips instead:
  **2,345 pass / 2 skip** — the 2,345 / 2 figure reported for the merged gate; after `bun run build`
  it runs and passes (2,346 / 1).
- `node infra/scripts/pack-check.mjs`: **21/21 checks passed** ("vibe-atlas@0.1.0 932 KB packed,
  5 files; dsh-vibe-atlas@0.1.0 9.0 KB, 8 files"; server tarball was 931 KB at the round-40 docs QA).

## CI (GitHub Actions, `baytechgenai-max/vibe-atlas`, read with `gh run view` / job logs)

`gh run list` / `gh run view` with `GH_TOKEN=$(gh auth token -u baytechgenai-max)`:

| Run | Commit | Result | Windows job |
|---|---|---|---|
| 52009267349 | `2f35548` | success (all 7 jobs) | **2,316 pass, 33 skip, 0 fail**, 2,349 tests across 123 files; pack-check 21/21; git-install-check passed (7 checks) |
| 52006721442 | `0e6cd10` | failure (windows) | 2,315 pass, 33 skip, **1 fail**: `r39-commands-qa.test.ts` "compare-sessions: scratch folders and ids > an exact id in two folders says to pass --folder, and lists both folders" — expected `C:\Users\runneradmin\AppData\...`, received `~\AppData\...` (the CLI writes home as `~`) |
| 51993572316 | `19ea6e7` | success (all 7 jobs) | **2,290 pass, 31 skip, 0 fail**, 2,321 tests across 122 files; pack-check 21/21; git-install-check passed |
| 51991522195 | `695c4f7` | failure (windows, macos-15-intel 20) | 2,289 pass, 31 skip, **1 fail**: `compare-sessions: CLI > --folder: numbers, prefixes, paths and a relative folder work as in compare; errors stay in the folder` — hit bun's 5 s timeout (6,316 ms on Windows; 5,090 ms on macOS Node 20) |
| 51988343440 | `4030f5c` | failure (windows) | 2,286 pass, 31 skip, **4 fail**: agent-report "an unknown agent and a missing folder are errors (exit 1)" and three compare-sessions CLI tests (home folder shown as `~` / home masking) |

The rest of run 52009267349 (all green): Ubuntu Node 20 and 24 **2,345 pass / 2 skip**; macOS
(`macos-15-intel`) Node 20 and 24 **2,346 pass / 1 skip**; `pack-check.mjs` 21/21 in all five test
jobs; `git-install-check.mjs` passed (Windows: 59.4 s to the first `recap` from an empty cache);
`app-check` 22 passed, 0 warnings, 0 failed, 2 skipped (2 of 17 tools called); `quickstart` passed.

Windows timeline: red on `4030f5c` (4 home-masking tests), `695c4f7` (fixed those, 1 timeout test
left), green on `19ea6e7` (30 s timeout for that CLI test), red on `0e6cd10` (one home-masking
expectation in the round-40 QA test added by `9718994`), green on `2f35548` (expects `shown(aRepo)`).
No Windows machine was used; all Windows results are CI logs.

## Docs checked and fixed

- `STATUS.md` "Status at a glance": Build, Release, Unit / e2e, Browser and Windows rows refreshed
  to the numbers above; accessibility QA 41/41 → 51/51 and web demo accessibility 51/51 (round 40).
- `docs/launch/README.md` shared facts: header now cites the refresh against `main` `2f35548` / CI
  run 52009267349; Tests, Windows and UI-size bullets updated (2,345 / 2 Ubuntu, 2,346 / 1 macOS,
  2,316 / 33 Windows; local 2,346 / 1 / 0 across 123 files; UI 343.68 kB / 98.43 kB gzip, shipped
  335.6 KB).
- `STATUS.md` "Still pending": the GitHub organization name is marked done (named 2026-12-20;
  both packages and `infra/registry/server.json` point at it).
- `STATUS.md` top: the `projects` commit (`2543933`) had overwritten the five round-38 "Updated:"
  lines and part of the preamble with README prose (the block began "edited in both." and two
  README fragments sat in the list). Restored: the preamble sentence "This is the single status
  page for the product, updated in place: what works, …" (from the initial import `936be79`), the
  round-38 `commands`, `compare-agents` and `heatmap` lines (from `b58c9ff`), and a new
  `r38/atlas-projects` line written from `logs/2026-12-26-r38-atlas-projects.md` and the commit
  message; removed the README fragments.
- `backend/src/cli.ts` `HELP` (the round-40 docs QA's open code follow-up): `reasonix` added to
  the `recap` and `sessions` `--agent` pipe lists; Qoder CLI and Qoder CLI CN added to the
  `setup` line. Two tests in `backend/tests/cli-qa.test.ts` (21 → 23): the two `--agent` lists hold
  every id `parseArgs` takes (and every listed id parses); the `setup` line names Qoder CLI and
  Qoder CLI CN. Both fail on the old text.

Checked, no change needed: tool counts (17 tools in `server.ts`: 15 model + 2 view-only; README
MCP table 17 rows; `backend/README.md` 17; dsh plugin README 15; `docs/architecture.md` 15 + 2;
`docs/launch/README.md` 15), the 36-row recap agent table and the `--agent` lists in the README,
the CLI command list in `HELP` against `README.md` sections, the `Commands` section of `STATUS.md`
(includes `web-demo-a11y.mjs`), and the Windows notes in `README.md` (Verification and Known gaps),
`docs/launch/*` and `infra/README.md`. No `CHANGELOG.md` exists in the repository or its history
(checked again with `git log --all --name-only`): STATUS's iteration log and `logs/` are the record.

Left as is: the duplicated round-39 `Updated:` lines (parser and perf) noted in round 40; the
"Verified surfaces" dsh bullet still describes the 2026-12-20 run where "four tools" were offered
(the fifteen now).

## Gates after the round-41 changes (this branch)

- `bun run typecheck`: clean. `bun run build`: ok (same sizes).
- `cd backend && bun test`: **2,348 pass / 1 skip / 0 fail** across 123 files (2,349 tests, 34,467
  `expect()` calls, 90 s); +2 tests in `cli-qa.test.ts`.
- `node infra/scripts/pack-check.mjs`: 21/21.
- CI not rerun: the branch is not pushed.
