# Round 43 — adversarial QA of the round-42 changes and a wall-clock audit of the test suite (2026-12-27, branch `r43/atlas-qa-round42`)

Task: re-check `5f7b6c8` (`mdCodeSpan` non-U+0020 whitespace), `2d7ec3c` (docs) and `8158dd4` (the
compare-sessions overlap regex) with a fuzz pass over `mdCode` / `mdCodeInline` / `mdCell` and the
Markdown producers; audit every `backend/tests` test that depends on the wall clock (UTC or local
midnight, year/month boundary, DST, timezone, bun's 5 s default timeout); re-run the round-41
`compare-sessions --folder` and live-text checks quickly.

## 1. `mdCodeSpan` fuzz (round-42 fix)

No product bug found; no change to `backend/src/html-doc.ts`.

- A cache-copy harness (`mdCodeSpan` model: backtick-run fence, next run of the same length closes,
  GFM strips one U+0020 from each end when both ends are U+0020 and the content has a non-U+0020
  character) ran **27 hand-written edge strings** (empty, single space, all spaces, tab, NBSP,
  ideographic space, BOM, zero-width space/joiner/word-joiner, backtick runs, pipes, CR, LF, CRLF,
  mixed edges) and **40,000 random strings** over those characters plus `a`, `\`, `*`, `_`, `~`,
  `[`, `]`, `<`, `>`, `#`, `&`, `!`, `$` through both `mdCodeInline` and `mdCode`
  (table-cell: `\|` escape + GFM cell-pipe unescape), then **10,000 random strings** through
  `mdCell` (inverse unescape round-trip, no CR/LF left, cell splitter sees one cell):
  **0 mismatches** in every class. The rendered visible text equalled the collapsed input (an
  empty string renders as one space, as before), the fence was always longer than any inner
  backtick run, and `mdCode` left no unescaped pipe in a cell.
- Markdown producers with hostile paths/commands (edge spaces, tab/NBSP/ideographic/BOM/zero-width
  ends and insides, `src/pi|pe.ts`, backtick runs up to three, `a``b`, CR/LF, empty) in one session
  row, folder name `proj\r\n X\u00a0`: `timelineMarkdown`, `weeklyMarkdown`, `digestMarkdown`,
  `reportMarkdown`, `searchMarkdown` and `exportMarkdownDoc` (through `buildRecap` +
  `buildSessionExport` with the same file names): no raw CR, every table block's rows matched its
  header's column count, and every inline code span rendered back to a collapsed input (after GFM
  `\|` unescape). **0 failures.**
- Pre-existing and unchanged (documented in the round-42 log): a literal backslash immediately
  before a pipe (`a\|b`) in a table-cell code span, and `mdCode("")` returning a one-space span.

## 2. Wall-clock audit of `backend/tests`

### How it was reproduced (cache copy only, never committed)

`~/.cache/vibe-r13/r43-atlas-qa` got a disposable clock shim: `FAKE_NOW=<ISO>` shifts
`Date.now()` / `new Date()` by a constant offset (timers stay real); it was loaded through a
`bunfig.toml` `[test] preload` entry and an `import` at the top of `src/index.ts` and
`dist/index.js`, so both the test process and every CLI child saw the fake instant. The copy was
re-synced clean from the worktree before the final gates. (`bun test` runs in UTC by default
unless `TZ` is set; `TZ=...` runs were used separately.)

### Round-42 fix (`session-compare-sessions.test.ts`)

- Fixture anchored to `Date.now()` (A −38..−20 min, B −30..−10 min, overlap −30..−20 min): at
  **00:25 UTC** (`FAKE_NOW=2026-12-28T00:25:00Z`, overlap 23:55–00:05) the CLI text test passes
  with the round-42 regex (accepts `HH:MM–HH:MM` and `HH:MM–MM-DD HH:MM`; `timeRange` always
  prints `MM-DD` for a different day, so a year boundary also matches). The 18 tests in the file
  passed at every fake instant tried.

### Full-suite fake-clock runs and triage

| Target | Result | Genuine failures |
|---|---|---|
| 2026-12-31 23:57:30 UTC (year end, run crosses midnight) | 2,334 pass / 2 skip / 27 fail | none (all artifacts, + the digest time bomb below) |
| 2026-12-27 15:57:30 UTC | 2,342 pass / 2 skip / 19 fail | none (artifacts) |
| 2027-02-28 23:57:30 UTC (month end, crosses into Mar 1) | 2,332 pass / 2 skip / 29 fail | the digest time bomb (2 CLI tests) |
| 2027-01-15 12:00 UTC (digest/stats/files subset) | 39 pass / 3 fail | digest time bomb (2) + 1 mtime artifact |
| 2026-12-28 00:25 UTC (15 now-anchored files) | 223 pass / 4 fail | none (artifacts) |

Every fake-clock failure was a **clock-shim artifact**: the test writes files whose OS mtime is
the real `now`, while the shifted session window sits `offset` away, so fresh files look "before
the session" (or "after it ended"). That is what the `files changed by commands` suite,
`sessions --csv` / `digest` `listSessions ... paths`, `session_recap over MCP` (Codex git test),
`churn-cache` / `count-cache` (`setSystemTime` stacked on the shim), `qoder*` / `droid` (fixtures
using a real file mtime vs `Date.now() - 2 days`), and `live-watch` (the 300-file burst's "old"
files became future-dated) hit. On a real run file mtime and `Date.now()` move together, so
those are not wall-clock bugs.

Checked and holding at every instant / boundary: the `utcDay(10/6/5)` fixtures in
`activity-agent-report`, `activity-commands`, `activity-compare-agents`, `activity-compare-folders`,
`activity-heatmap`, `activity-projects`, `activity-weekly`, `cli-qa` (all outside the 2/7/30-day
window edges at any hour, month rollover handled by `Date.UTC`); the `today − 5 / − 4` fixtures of
`activity-report` / `activity-overlaps`; the `Date.now() − 45/60 min` "recent" fixtures (only
window-membership checked, days length stays 1); `activity-timeline` / `activity-stats` /
`activity-files` / `activity-file-history` (no default window, or all time); `e2e` fixed Dec-17
session with `days: 36500`; `session-compare` / `session-list` / `session-csv` / `session-commits`
now-anchored fixtures. No rendered "today"/"yesterday" wording or locale date formatting exists in `backend/src`
(`toLocale*` / `Intl.DateTimeFormat`: none; "today" appears only in two comments). DST is not exercised:
the only non-UTC `TZ` spawn is `r39-commands-qa.test.ts`'s explicit heatmap probe (passes).

### Real bugs found and fixed

1. **`backend/tests/activity-digest.test.ts` — fixed calendar fixture tested against the real
   clock.** The REPO fixture was dated 2026-12-15..17 and the CLI tests run
   `digest REPO --days 30` against `Date.now()`, so they fail once "now − 30 days" passes
   2026-12-15 02:05 UTC — about **2027-01-14**. Reproduced: `FAKE_NOW=2027-01-15T12:00:00Z` made
   `CLI: synthetic sessions over 3 days…` and `digest as a file… CLI: --html …` fail on `main`
   (`total: 0`); at 2027-02-28 and at year end the same. Fix: the fixture's three days are now
   10, 9 and 8 days before today (`fixtureDay` / `local` / `at` / `fixtureDate` helpers), `NOW` is
   day 3, and the unit-test expectations use the same helpers; the fixed-date synthetic rows for
   the HTML/Markdown renderers (which pass `SYNTH_NOW`) are untouched. After the fix: the digest
   file passes at 2027-01-15, 2027-02-28, 2027-12-31 23:59 and at the real clock (the only fake
   failure left is the `listSessions paths` mtime artifact above).
2. **`backend/tests/session-compare-sessions.test.ts` — the overlap regex hardcoded the date
   2026-01-01.** The in-process text test builds a 10:00Z fixture and formats it in the test
   process's timezone, so with `TZ=Pacific/Kiritimati` (`2026-01-02`) or `TZ=Pacific/Niue`
   (`2025-12-31`) the regex fails (reproduced: 1 failure in the file under both zones on `main`).
   It now matches `\d{4}-\d{2}-\d{2}`; passes under Kiritimati, Niue and Asia/Tokyo (18/18).
3. **Three CLI-spawning tests sat under bun's 5 s default timeout.** A junit-reporter run under
   machine load timed `activity-compare-agents.test.ts` `CLI: agent names work…` at **4.90 s**,
   `CLI: folder defaults…` at **4.50 s** and `session-csv.test.ts` `--csv prints the sessions
   table…` at **3.79 s**, none with an explicit timeout (compare the CI hot spot fixed in
   `184fecb`: heatmap's six spawns at 5.76 s). Added `30_000` to the four CLI tests in
   `activity-compare-agents.test.ts` (4.90 / 4.50 / 2.89 / 1.49 s) and the four multi-spawn ones
   in `session-csv.test.ts` (3.79 / 2.83 / 2.29 / 1.07 s), with a one-line note on the first.

### Left as is

- Running `TZ=<zone> bun test` with an explicit non-UTC zone fails 11–18 tests in
  `activity-report`, `activity-overlaps`, `activity-timeline`, `activity-digest`, `activity-stats`
  and the `sessions`/`session_recap` CLI tests: their fixtures are built with local-time
  constructors while the child CLI runs with `TZ=UTC`. The files say so themselves ("`bun test`
  runs this file in UTC"); normal `bun test` and CI are UTC and unaffected. Not changed (would be
  a broad fixture rewrite).
- `activity-compare-folders` CLI tests and a few other CLI tests still use the default timeout;
  they measured 0.2–0.7 s here (compare-folders' six-spawn test 0.56 s).

## 3. Round-41 re-check (quick)

- `backend/tests/r40-changes-qa.test.ts` + `r39-commands-qa.test.ts` + `cli-qa.test.ts`:
  **55 pass / 0 fail** (1,280 expect() calls).
- `compare-sessions --folder` CLI probe (isolated HOME, real symlinks), **15/15** passed:
  relative `sub` and `./sub/` from the repo; absolute `~/repo/sub`; literal `~/repo/sub` and
  `~/link/sub`; symlinked repo subfolder (`~/link/sub`); broken symlink and broken-symlink
  subpath ("Folder not found"); `--folder` a file ("Not a folder"); `--folder repo` directly
  (no stderr note); symlinked transcript ref + id (walks up, note on stderr); broken-symlink
  transcript ref ("Session file not found"); transcript path + id in both orders; cwd `sub` with
  `--folder .`; cwd `sub/deep` with `--folder ..`.
- `languageFilterAnnouncement` wording (q with/without chip, no matches, singular/plural, spaced
  query) is pinned by `r40-changes-qa.test.ts` and passes; no frontend change, so the headless
  demo check was not rerun.

## Gates (clean cache copy `~/.cache/vibe-r13/r43-atlas-qa`, re-synced and rebuilt first, `nice -n 19`, temp HOME/XDG)

- `bun run build`: ok — Vite `dist/index.html` **343.84 kB / 98.46 kB gzip**; backend
  `dist/index.js` **3.86 MB**; UI `dist/ui/atlas.html` **335.8 KB**.
- `bun run typecheck`: clean (backend + frontend, exit 0).
- `bun run --cwd backend test`: **2,361 pass / 2 skip / 0 fail** across **124 files** (2,363
  tests, **34,591** `expect()` calls, 94.88 s). The two skips: Linux-only inotify watch and the
  LF `.gitattributes` test that needs a `.git` checkout.
- `node infra/scripts/pack-check.mjs`: **21/21 checks passed**.
- Frontend untouched: no `build-web-demo` / `web-demo-check` rerun.

## Files

- `backend/tests/activity-digest.test.ts` — REPO fixture days relative to today; unit expectations
  use the same `fixtureDate` / `local` helpers.
- `backend/tests/session-compare-sessions.test.ts` — overlap regex accepts any local date
  (`\d{4}-\d{2}-\d{2}`) instead of 2026-01-01.
- `backend/tests/activity-compare-agents.test.ts` — 30 s timeout on the four CLI tests.
- `backend/tests/session-csv.test.ts` — 30 s timeout on the four multi-spawn CLI tests.
- `logs/2026-12-27-r43-atlas-qa-round42.md` (this file), `STATUS.md` — Updated line and iteration
  entry.
