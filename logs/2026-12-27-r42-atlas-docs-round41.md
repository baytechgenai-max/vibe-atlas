# Round 42 — docs and STATUS completeness after round 41 (2026-12-27, branch `r42/atlas-docs-round41`)

Task: after the round-41 commits (`8e01f9c` QA, `7f9ab87` CLI HELP, `ebd3f4d` launch docs,
`3cc6b57` STATUS, `184fecb` CI timeout), check `README.md`, `STATUS.md`, `docs/*`,
`docs/launch/README.md`, `backend/README.md`, `infra/README.md` and `code/dsh-plugin/README.md`
for stale numbers or statements, record the round-41 merged-tree gate and CI, and check the top
of `STATUS.md`. Docs only; no code or tests changed.

## What was checked against `main` (`184fecb`)

- **Status at a glance** was still the round-40 gate (2,346 / 1 / 0 across 123 files, CI run
  52009267349). It did not quote the round-41 merged tree (2,360 pass / 2 skip / 0 fail across
  124 files) or the round-41 CI.
- **CI on 52022179120 (`3cc6b57`)**: one job red, `macos-15-intel` Node 24 — `heatmap: CLI > CLI:
  the grid, the JSON object and the --agent filter on synthetic sessions` timed out after bun's
  5 s default at 5,760 ms (six CLI spawns); 2,360 pass / 1 skip / 1 fail, 2,362 tests across 124
  files. The other six jobs were green (including Windows). Fixed in `184fecb` with a 30 s
  timeout.
- **CI on 52023422266 (`184fecb`)**, all 7 jobs green: Ubuntu Node 20 and 24 2,360 pass / 2 skip
  (34,570 `expect()` calls); macOS (`macos-15-intel`) Node 20 and 24 2,361 pass / 1 skip (34,585
  `expect()` calls); Windows Node 24 2,331 pass / 33 skip / 0 fail (34,259 `expect()` calls);
  2,362 tests across 124 files on Ubuntu and macOS (2,364 on Windows); `pack-check.mjs` 21/21
  and `git-install-check.mjs` passed in all five test jobs; `app-check` 22 passed, 0 warnings, 0
  failed, 2 skipped (2 of 17 tools called); `quickstart` passed.
- **Round-41 merged gate** (macOS, reported by the coordinator): build ok, typecheck clean,
  `bun test` 2,360 pass / 2 skip / 0 fail across 124 files, `pack-check.mjs` 21/21, web demo
  27/27. The two skips are the Linux-only inotify watch test and `recap-action.test.ts`'s
  report-step test without the built server; after `bun run build` that test runs and passes
  (2,361 pass / 1 skip, as on macOS CI). The round-41 build (branch `r41/atlas-qa-round40`, whose
  frontend is what merged) reported UI 343.7 kB / 98.4 kB gzip, `ui://` 335.8 KB,
  `dist/index.js` 3.83 MB, web demo 857.7 KB.
- **STATUS top**: coherent. Two `Updated: 2026-12-27 (round 41, ...)` lines (QA, then docs
  follow-up) sit above round 40; the restored round-38 lines (`projects`, `search-save`,
  `commands`, `compare-agents`, `heatmap`) are present in order and the preamble sentence is
  back; the README fragments are gone. One defect: the round-41 docs follow-up iteration entry
  and the round-40 docs entry ran together on one line (`...r41-atlas-docs-followup.md`.**2026-12-27,
  round 40: ...`). Each round-41 entry appears once.
- **Tool and agent claims**: 17 tools (15 model, 2 view-only; 15 in the dsh plugin), the 36-row
  recap table and the agent lists in README, `HELP` (`--agent` lists with `reasonix`, setup line
  with Qoder CLI and Qoder CLI CN), `docs/launch/*`, `backend/README.md` (17 tools, ~930 KB
  tarball), `infra/README.md` and `code/dsh-plugin/README.md` (fifteen tools, ~930 KB) all match
  `main`. No `CHANGELOG.md` exists in the repository or its history; none was added.
- **New module**: `frontend/src/app/live-text.ts` (the live region's wording, pure; added in
  `8e01f9c`) was missing from the frontend module maps.

## Changed

- `STATUS.md` — new round-42 `Updated:` line and iteration-log entry; Status at a glance: Build,
  Release, Unit / e2e, Browser and Windows rows now cite the round-41 merged tree, CI run
  52023422266 (and the `3cc6b57` `macos-15-intel` Node 24 heatmap timeout fixed in `184fecb`),
  keeping the round-40 numbers as history; the frontend map lists `live-text`; the run-together
  iteration-log line is split.
- `docs/launch/README.md` — shared facts refreshed to `main` `184fecb` / CI run 52023422266: UI
  size (343.7 kB / 98.4 kB gzip, `ui://` 335.8 KB), tests (Ubuntu 2,360 / 2, macOS 2,361 / 1,
  Windows 2,331 / 33, local 2,360 / 2 / 0 across 124 files), Windows bullet.
- `docs/architecture.md` — `app/live-text.ts` added to the frontend module list: the live
  region's wording (language filter announcements), pure and tested.
- `logs/2026-12-27-r42-atlas-docs-round41.md` — this log.

## Gates (cache copy `~/.cache/vibe-r13/r42-atlas-docs`, `nice -n 19`)

- `backend/tests/recap-action-readme.test.ts` (in the worktree, needs git): **3 pass / 0 fail**
  (31 `expect()` calls).
- `backend/tests/boundaries.test.ts` + `backend/tests/r40-changes-qa.test.ts`: **18 pass / 0
  fail** (113 `expect()` calls).
- `backend/tests/cli-qa.test.ts` (the HELP `--agent` and setup lists): **23 pass / 0 fail** (1,015
  `expect()` calls).
- Docs only, so the full suite, build and browser suites were not rerun on this branch.
