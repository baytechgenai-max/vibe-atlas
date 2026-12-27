# Round 44 — QA of the round-43 test changes (`a9a0d38`) and the heatmap timeout fix (`1a68142`) (2026-12-27, branch `r44/atlas-qa-round43`)

Task: re-check the round-43 test changes against the wall clock and timezones: the relative-date
`activity-digest.test.ts` fixture, the `session-compare-sessions.test.ts` overlap regex (and its
in-process test), the CLI test timeouts added in `a9a0d38` / `1a68142`, and the rest of
`backend/tests` for CLI-spawning tests still under bun's 5 s default timeout.

## 1. `activity-digest.test.ts` relative fixture across dates and timezones

Harness (cache copy only, `~/.cache/vibe-r13/r44-clock`, never committed): `fake-clock.ts` pins
`Date.now()` / `new Date()` when `FAKE_NOW_MS` is set; the test process loads it with
`bun test --preload ./fake-clock.ts`, and the child CLI processes (`process.execPath` = bun) load
it through a `bunfig.toml` `preload` in the working directory (plain `bun test` ignores bunfig
preload for the test worker, which showed up as fixture-vs-CLI clock skew — that was the harness,
not a test bug).

- Fake wall clock (each run = the whole file, 20 tests):
  `2026-12-31T23:59:00Z` (year end), `2027-01-01T00:00:00Z` (exact new year),
  `2027-01-15T12:00:00Z`, `2027-03-01T12:00:00Z` (month boundary: fixture days Feb 19–21).
- Timezones: UTC, `America/New_York`, `Asia/Tokyo`, `Pacific/Kiritimati` (+14), `Pacific/Niue`
  (−11).
- Local-midnight edges (fake clock set just before and after local midnight, so the fixture days
  straddle it): `Pacific/Kiritimati` 09:59Z / 10:01Z, `Pacific/Niue` 10:59Z / 11:01Z,
  `Asia/Tokyo` 14:59Z / 15:01Z (all 2026-12-31 / 2027-01-31).
- DST for `America/New_York`: 2027-03-14 04:59Z, 05:01Z, 06:59Z, 07:01Z (spring forward 02:00 EST),
  2027-03-22 and 2027-03-23 12:00Z (fixture days include the transition day Mar 14), 2027-11-07
  05:59Z and 06:01Z (fall back 02:00 EDT), 2027-11-15 12:00Z (fixture days include Nov 7).
- **Result: the relative-date fixture itself (17 of 20 tests, the "activity digest" describe) passes
  in every one of the 39 date × timezone runs.** The window logic is as documented: `digest --days
  N` uses `cutoff = now - N * 86_400_000` (rolling interval, not calendar days; CLI `index.ts` and
  `buildDigest` agree), sessions are kept when `end >= cutoff && start <= now`, and the fixture at
  10/9/8 days back sits inside `--days 30` and outside `--days 2` at every run above. `NOW` is
  local midnight 7 days ago; the 9/10-day-old sessions are still ≥ 12 h inside the 7-day default
  window even across a DST shift.
- One fake-clock failure in every run: `listSessions paths: true adds edited and command-changed
  files` (git fixture). Harness artifact: `fs.writeFileSync`/`git` take file mtimes from the real OS
  clock while the session timestamps come from the faked JS clock, so the untracked files fall
  outside the session window (0.1 s with the real clock, every TZ).
- **Real test bug found (fixed):** the fixed-date renderer tests (`digest as a file: HTML and
  Markdown`) failed whenever the process timezone was east of UTC (Asia/Tokyo, Pacific/Kiritimati;
  17/20 pass ×3 runs before the fix). Two causes in the fixture:
  - `SYNTH_NOW = new Date(2026, 11, 18, 0, 0)` is local midnight; `digestFooter` prints
    `new Date(digest.to).toISOString().slice(0, 10)` (UTC date), which is 2026-12-17 in any zone
    east of UTC, so `on 2026-12-18` failed.
  - `D1`/`D2` were `new Date(2026, 11, 15/16, 12).toISOString().slice(0, 10)`, which is the day
    before in `Pacific/Kiritimati` (+14: local noon = 22:00Z the previous day) while the rows'
    local day is 2026-12-15/16.
  Fix: `SYNTH_NOW = Date.UTC(2026, 11, 18, 12, 0)` (UTC noon; still inside the 7-day window in
  every zone) and `D1 = "2026-12-15"`, `D2 = "2026-12-16"` (the rows are local wall-clock times,
  so their local day is fixed in every zone). After the fix: **20/20 pass** in UTC,
  America/New_York, Asia/Tokyo, Pacific/Kiritimati and Pacific/Niue on the real clock.
  (Product note, not changed: `digestFooter` stamps the UTC date of `to`, so a user in Tokyo who
  runs `digest --html` at 01:00 local sees yesterday's date in the footer. Cosmetic; no test or doc
  pins it as local.)

### Fixed-date fixtures vs real-clock `--days` (aging grep)

Grepped `backend/tests` for fixed Dec-2026 dates combined with `--days` / real-clock windows:
- `activity-digest.test.ts` — fixed and checked above; no fixed date left in the CLI paths.
- `activity-agent-report`, `activity-commands`, `activity-compare-agents`,
  `activity-compare-folders`, `activity-heatmap`, `activity-overlaps`, `activity-projects`,
  `activity-weekly` — CLI fixtures use `nowRef`/`utcDay(back)` (10/6/5/40/45 days back); fixed
  dates appear only in in-process `SYNTH_NOW` tests. OK.
- `activity-report.test.ts` — fixture days are `today − 5` / `today − 4`; default 30-day window
  covers both, `--days 3` covers neither. OK.
- `activity-files.test.ts` — `--days 7` CLI test uses the dynamic `MIXED` folder (now − 1 h and
  now − 500 d); the fixed Dec-15..17 `REPO` is only read without `--days`. OK.
- `activity-stats.test.ts` — fixed Dec-15..17 `REPO`; CLI uses `--days 2` only where it expects 0
  (stays true: the fixture is in the past) and `--days 1` against the dynamic `RECENT` folder.
  OK.
- `activity-timeline.test.ts` — fixed `REPO` is only read without `--days`; the `--days` uses are
  in-process with explicit `now`. OK.
- `session-search.test.ts` — fixed `modified` value only in an in-process render test with explicit
  `NOW`. OK.

No other aging fixed-date + real-clock `--days` fixture found.

## 2. `session-compare-sessions.test.ts`

- File run under `TZ=UTC`, `TZ=Pacific/Kiritimati`, `TZ=Pacific/Niue`, `TZ=Asia/Tokyo`:
  **18 pass / 0 fail** in each. The in-process test at `compare-sessions: text output` (the
  `Overlaps … time: 5 min overlapping (both running \d{4}-\d{2}-\d{2} \d{2}:\d{2}–\d{2}:\d{2})`
  assertion) formats the 10:05Z–10:10Z overlap in local time: 2026-01-02 00:05–00:10 in
  Kiritimati, 2025-12-31 23:05–23:10 in Niue, 2026-01-01 19:05–19:10 in Tokyo — all matched by the
  any-date regex. No real zone puts the 5-minute overlap across local midnight (that would need
  UTC+13:55..+14:00 exactly at 10:05Z), so the cross-midnight form is not reachable here; the CLI
  test already allows it (`(?:\d{2}:\d{2}|\d{2}-\d{2} \d{2}:\d{2})`). The CLI subprocesses pin
  `TZ=UTC` in the test's `ENV`.

## 3. CLI timeouts: remaining multi-spawn tests under bun's 5 s default

Counting CLI spawns (`execFileSync/spawnSync(process.execPath …` plus their one-line helpers) per
`test(...)` across `backend/tests`:

- Already timed: `activity-digest` (7-spawn tests 30 s), `activity-report`, `activity-weekly`,
  `activity-compare-agents`, `activity-heatmap` (both 7-spawn tests, incl. `1a68142`),
  `session-csv`, `session-search`, `activity-timeline` (4-spawn), `session-compare-sessions`
  (4-spawn), `activity-projects` (120 s), `r39-commands-qa` (9-spawn 60 s), `r40-changes-qa`,
  `setup-write`'s other built-CLI tests (15/11/8/8/6 spawns, 20–30 s).
- **Fixed here (5+ spawns, no explicit timeout — added 30 s)**:
  - `activity-stats.test.ts` `CLI: synthetic sessions on two agents…` — 7 spawns.
  - `activity-overlaps.test.ts` `CLI: synthetic folder on two agents and two days…` — 7 spawns.
  - `activity-commands.test.ts` `CLI: --days, --agent and --limit filter the list` — 7 spawns.
  - `activity-commands.test.ts` `CLI: empty windows and folders print the empty message…` — 5.
  - `activity-compare-folders.test.ts` `CLI: relative folders, --folder, empty folder…` — 6.
  - `activity-agent-report.test.ts` `CLI: --days 7 leaves out the old session…` — 5.
  - `activity-files.test.ts` `--limit, --agent and --days filter` — 5.
  - `activity-file-history.test.ts` `--agent and directory prefix filter…` — 5.
  - `setup-write.test.ts` `the built CLI: claude-desktop and vscode…` — 9 built-CLI spawns (a
    loop over two hosts, 4 `cli()` calls each, plus VS Code `--global`); the only built-CLI test in
    that file without a timeout.
  On the loaded `macos-15-intel` CI runner the measured rate was 0.85 s/spawn (7 spawns = 5.94 s,
  `1a68142`), so 5+ spawns is 4.25 s+ — over bun's 5 s default.
- Left under the default (4 or fewer spawns, measured 0.2–0.7 s here, ~3.4 s worst case at
  0.85 s/spawn): `activity-agent-report` (two 4-spawn tests), `session-compare-sessions` (4-spawn
  `unknown id…`), `session-compare` (3), `activity-compare-folders` (3), `activity-overlaps` only
  the 7-spawn one was untimed, `cli-qa`/`r39`/`r40` big tests are timed or in-process, `e2e` CLI
  tests spawn the bundled `dist` (3 calls, fast), `doctor`/`agent-list`/`export-doc` ≤ 3. Not
  changed.

## 4. Timezone note (pre-existing, left as is)

With an explicit non-UTC `TZ`, `activity-timeline` (2), `activity-weekly` (2), `activity-report`
(4), `activity-overlaps` (1) and `activity-stats` (1) still fail: their text/HTML fixtures expect
UTC-local times (`10:05`, `1970-01-01 00:00`) and `Local noon → UTC date` strings. `bun test`
defaults to UTC (`getTimezoneOffset() === 0`) and CI is UTC, so plain `bun test` is unaffected;
the round-43 log noted the same class and left it as a broad fixture rewrite. Only
`activity-digest.test.ts` was in scope for a TZ fix here.

## Gates (cache copy `~/.cache/vibe-r13/r44-atlas-qa`, re-synced from the worktree, `nice -n 19`, temp HOME/XDG)

- `bun run build`: ok — Vite `dist/index.html` **343.84 kB / 98.46 kB gzip**; backend
  `dist/index.js` **3.86 MB**; UI `dist/ui/atlas.html` **335.8 KB**.
- `bun run typecheck`: clean (backend + frontend `tsc --noEmit`, exit 0).
- `bun run --cwd backend test` (temp HOME): **2,361 pass / 2 skip / 0 fail** across **124 files**
  (**2,363** tests, **34,591** `expect()` calls, 92.33 s). The 2 skips are the Linux-only inotify
  watch and the LF test that needs a `.git` checkout.
- `node infra/scripts/pack-check.mjs`: **21/21 checks passed**.
- Extra: `activity-digest.test.ts` 20/20 in 5 zones (real clock) and 19/20 in 39 fake-clock runs
  (the one failure each is the mtime harness artifact); `session-compare-sessions.test.ts` 18/18
  in 4 zones; the 8 patched test files 324/324.

## Files

- `backend/tests/activity-digest.test.ts` — renderer fixture made timezone-independent
  (`SYNTH_NOW = Date.UTC(2026, 11, 18, 12, 0)`, `D1`/`D2` local-day literals).
- `backend/tests/activity-stats.test.ts`, `activity-overlaps.test.ts`, `activity-commands.test.ts`
  (2 tests), `activity-compare-folders.test.ts`, `activity-agent-report.test.ts`,
  `activity-files.test.ts`, `activity-file-history.test.ts`, `setup-write.test.ts` — 30 s timeout
  on the nine tests with 5+ CLI spawns.
- `logs/2026-12-27-r44-atlas-qa-round43.md` (this file), `STATUS.md` — Updated line and iteration
  entry. No product source changed; no `CHANGELOG.md` in this repo.
