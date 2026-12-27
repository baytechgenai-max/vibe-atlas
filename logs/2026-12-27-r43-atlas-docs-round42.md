# Round 43 — docs and STATUS follow-up after the round-42 merge (2026-12-27, branch `r43/atlas-docs-round42`)

Task: after the round-42 merge on `main` (`5f7b6c8` QA, `2d7ec3c` docs, `8158dd4` test), bring
"Status at a glance" in `STATUS.md` and the shared facts in `docs/launch/README.md` to the merged
tree numbers, record the CI history (runs 52022179120, 52023422266, 52031629370 and the `184fecb`
timeout fix) once, and keep both round-42 entries (QA and docs) at the top of `STATUS.md`
coherent. Docs only; no code or tests changed.

## What was checked against `main` (`8158dd4`)

- **QA log numbers** (`logs/2026-12-27-r42-atlas-qa-round41.md`): after `5f7b6c8`, the full backend
  suite was **2,361 pass / 2 skip / 0 fail** across 124 files (2,363 tests, 34,591 `expect()`
  calls), baseline 2,360 / 2 / 0 (2,362 tests, 34,577 `expect()` calls) on `184fecb`. The two
  skips in the cache copy: the Linux-only inotify watch test and `recap-action-readme.test.ts`'s
  LF `.gitattributes` test, which only runs in a git checkout. `8158dd4` only widens a regex in
  `backend/tests/session-compare-sessions.test.ts` (the overlap range may cross midnight), so
  the suite counts are unchanged.
- **Build on the merged tree** (re-run here in the cache copy, `bun run build`): Vite
  `dist/index.html` **343.84 kB, 98.46 kB gzip**; `ui://` `dist/ui/atlas.html` **335.8 KB**;
  backend `dist/index.js` **3.86 MB** (3,859,526 bytes). Web demo 857.7 KB (round-42 QA build).
- **CI run 52031629370 on `main` (`8158dd4`, 2026-12-27)** — conclusion **failure**, 6 of 7 jobs
  green:
  - `test (ubuntu-latest, 20)` and `test (ubuntu-latest, 24)`: 2,361 pass / 2 skip / 0 fail,
    34,584 `expect()` calls, 2,363 tests / 124 files; pack-check 21/21, git-install-check passed.
  - `test (macos-15-intel, 24)`: 2,362 pass / 1 skip / 0 fail, 34,599 `expect()` calls, 2,363
    tests / 124 files; pack-check 21/21, git-install-check passed.
  - `test (macos-15-intel, 20)`: **2,361 pass / 1 skip / 1 fail**, 34,599 `expect()` calls,
    2,363 tests / 124 files — `heatmap: CLI > CLI: --days window, empty message with exit 0, and
    an empty folder` (`backend/tests/activity-heatmap.test.ts`) timed out after bun's 5 s default
    at **5,944 ms**. It is the test beside the one that got a 30 s timeout in `184fecb`; it still
    has the default timeout. Not a product failure. Recorded as open issue 14 in `STATUS.md`; not
    changed on this docs-only branch.
  - `windows` (Node 24): 2,332 pass / 33 skip / 0 fail, 34,273 `expect()` calls, 2,365 tests /
    124 files; pack-check 21/21, git-install-check passed.
  - `app-check`: 22 passed, 0 warnings, 0 failed, 2 skipped (2 of 17 tools called).
  - `quickstart`: passed (4 README commands and 4 checks).
- **CI history** (checked with `gh run list` / `gh run view`):
  - run 52022179120 on `3cc6b57`: red on `macos-15-intel` Node 24 only — `heatmap: CLI > CLI:
    the grid, the JSON object and the --agent filter on synthetic sessions` timed out at
    5,760 ms over bun's 5 s default (2,360 pass / 1 skip / 1 fail, 2,362 tests); fixed in
    `184fecb` (30 s timeout).
  - run 52023422266 on `184fecb`: green on all 7 jobs — Ubuntu Node 20 and 24 2,360 pass / 2
    skip (34,570 `expect()` calls), macOS Node 20 and 24 2,361 pass / 1 skip (34,585), Windows
    Node 24 2,331 pass / 33 skip (34,259); 2,362 tests on Ubuntu and macOS, 2,364 on Windows.
  - run 52031629370 on `8158dd4`: see above.
- **Top of `STATUS.md`**: coherent. The round-42 QA `Updated:` line and iteration entry sit above
  the round-42 docs ones (newest commit first); the preamble ("This is the single status page
  for the product...") is intact right after the last `Updated:` line (round 10c). A new round-43
  `Updated:` line and iteration entry were added at the top; the two round-42 entries are kept.
- **`mdCodeSpan` change** (`5f7b6c8`: U+0020-only "all spaces" test): searched README, `docs/`,
  `backend/README.md`, `infra/README.md`, `code/dsh-plugin/README.md`, `CONTRIBUTING.md` for
  `mdCode`, "code span", "GFM" — no mention, so nothing to update.
- **Other docs**: README, the launch drafts, `backend/README.md`, `infra/README.md`,
  `code/dsh-plugin/README.md` carry no test-count or CI-run claims; no `CHANGELOG.md` exists in
  the repository or its history.

## Changed

- `STATUS.md` — new round-43 `Updated:` line and iteration-log entry; Status at a glance: Build
  (343.84 kB / 98.46 kB gzip, `ui://` 335.8 KB, `dist/index.js` 3.86 MB, web demo 857.7 KB),
  Release (pack-check 21/21 on `8158dd4` / run 52031629370), Unit / e2e (2,361 pass / 2 skip /
  0 fail, 2,363 tests, 34,591 `expect()` calls; run 52031629370 with its one red job; the
  52022179120 → `184fecb` → 52023422266 chain), Browser (web demo check 27/27, round-42 QA) and
  Windows (2,332 pass / 33 skip; run 52031629370) rows updated; new open issue 14 for the
  remaining 5 s default on the `--days` heatmap CLI test.
- `docs/launch/README.md` — shared facts refreshed to `8158dd4` / CI run 52031629370: UI size
  (343.84 kB / 98.46 kB gzip, `ui://` 335.8 KB), tests per platform with the one timeout noted,
  local merged-tree run, Windows 2,332 / 33.
- `logs/2026-12-27-r43-atlas-docs-round42.md` — this log. No `CHANGELOG.md` exists.

## Gates (cache copy `~/.cache/vibe-r13/r43-atlas-docs`, `nice -n 19`)

- `bun run build`: ok — Vite `dist/index.html` 343.84 kB, gzip 98.46 kB; backend
  `dist/index.js` 3.86 MB; `ui://` `dist/ui/atlas.html` 335.8 KB (343,837 bytes).
- Docs-guard tests from `backend/` (`bun test tests/recap-action-readme.test.ts
  tests/cli-qa.test.ts tests/boundaries.test.ts tests/r40-changes-qa.test.ts`, temp
  `HOME`/`XDG_*`): **44 pass / 1 skip / 0 fail**, 1,158 `expect()` calls, 45 tests across 4
  files (5.80 s). The skip is `recap-action-readme.test.ts`'s LF `.gitattributes` test, which
  only runs in a git checkout (the cache copy excludes `.git`).
- Docs only, so the full suite and the browser suites were not rerun on this branch.
