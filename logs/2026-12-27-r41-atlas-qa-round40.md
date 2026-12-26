# Round 41 — adversarial QA of the round-40 changes (2026-12-27, branch `r41/atlas-qa-round40`)

Task: hostile-input QA of what round 40 changed — `html-doc.ts` `mdCode` fence/padding and
`mdCell`, `compare-sessions --folder` validation and the subfolder fallback, the view's Escape
ladder (`escapeStep`), the focus hand-off and heading changes — plus a regression pass over the
round-39 commands. Report and fix real bugs with failing-first tests.

## Bugs found and fixed

### 1. `mdCode` dropped a leading and trailing space (`backend/src/html-doc.ts`)

GFM removes one space from each end of a code span when the content begins and ends with a space
and is not all spaces. Round 40 padded for a multi-backtick fence or a backtick at either end but
not for a space at both ends: `mdCode(" a ")` returned `` ` a ` `` (renders `a`) and a path with a
newline at each end (`"\nfoo\n"` collapses to `" foo "`) lost both spaces too. `mdCode` now pads
when the collapsed text starts and ends with a space and has a non-space character. A fuzz of 400
hostile strings (backtick runs, spaces, tabs, CR/LF/CRLF, markup) against the CommonMark renderer
(markdown-it) had 15 mismatches (13 paragraph code spans, 2 table cells) before and 0 after.

### 2. `export --md` still used its own older `mdCell` / `mdCode` copies (`backend/src/export-doc.ts`)

Round 40 hardened `html-doc.ts`, but `export-doc.ts` kept private copies of both helpers (old
single/double-backtick fence, LF-only collapse). `vibe-atlas export --md` of a session whose edited
file is ``src/``double`` `tick` <img src=x>.ts`` wrote `` `` src/``double`` … `` ``, so the inner
`` run closed the code span early and left `<img …>` as raw Markdown; a folder name with `\r` split
the overview heading (`# Activity overview in repo\rCRname`). `export-doc.ts` now imports
`mdCell`, `mdCode` and `mdCodeInline` from `html-doc.ts`. The second-copy divergence is gone.

### 3. A pipe was escaped inside code spans outside tables (`backend/src/html-doc.ts` and callers)

`mdCode` escapes `|` as `\|` for GFM table cells (GFM removes that escape in a table cell, inside
code or not), but GFM does not unescape `\|` in a code span in a paragraph or bullet: CommonMark
keeps backslash escapes literal inside code. So a file named `src/pi|pe.ts` showed up as
`src/pi\|pe.ts` in `timeline --md` and `digest --md` "Files touched", in `search --md` Query and
Folder, and in `export --md` "Worth a look" bullets. New `mdCodeInline` (same fence and padding,
no pipe escape) is used in those four non-table places; `mdCode` and its table call sites are
unchanged, and the round-40 `mdCode("src/pipe|bar.ts")` pin still holds.

### 4. `compare-sessions --folder <subfolder>` skipped the nearest-folder fallback for a transcript path beside an id (`backend/src/index.ts`)

The fallback ran only when *neither* ref was a transcript path. With a path for A (which needs no
folder) and an id for B, or the other way round, `--folder <repo>/sub` never walked up to `<repo>`
and B failed with the long "No Claude Code, Codex, … session found for …/sub. Recaps read …"
message instead of comparing. The fallback now runs unless both refs are transcript paths (two
paths still need no folder's session list and print no note).

### 5. The language chip's live-region announcement ignored an active search query (`frontend/src/app/chrome.ts`, new `frontend/src/app/live-text.ts`)

Round 40 made a language chip announce what it left on screen, but with a search query still
filtering the map, toggling the chip off said "Showing all files." (false) and toggling it on said
"Showing only TypeScript: 2 files match." without naming the query. The wording moved to a pure
`languageFilterAnnouncement(language, query, matches)` in `live-text.ts`: with no query it is the
round-40 text word for word; with a query it says `Showing only TypeScript matching "compaction":
2 files match.` / `Showing files matching "compaction": 3 files match.` (and `no files match` at
zero).

## Checked that already held (and pinned)

- **Markdown fences and cells**: backtick runs at either end, 1–5 backticks, empty text, spaces
  only, pipes, CR/LF/CRLF, markup in `mdCode`/`mdCodeInline`/`mdCell`; a 400-string heading and
  table-cell fuzz of `mdCell` against CommonMark: 0 mismatches. `timeline --md` and `weekly --md`
  keep a `" a "` path and a three/five-backtick path or command in one code span; CR, LF and CRLF
  folder names keep one heading line with no `\r`.
- **`compare-sessions --folder`**: missing path (`Folder not found:`), a file (`Not a folder:`),
  a file with a trailing slash (same), a path under a file (`Folder not found:`), a symlinked
  folder (works), a symlinked file (refused), a broken symlink (`Folder not found:`), an existing
  subfolder of a folder with sessions (walks up, for ids, numbers, `latest` and a path beside an
  id), two transcript paths in a subfolder (no fallback, no note), a folder named with `\r` (works
  and runs under `--json`), `.`, `~`, relative and trailing-slash paths. Duplicate exact ids and
  ambiguous prefixes list each match's folder with home as `~`; unknown ids list the newest
  without folders; the round-39 commands' suites are green.
- **Escape ladder** (`escapeStep`): full 16-combination matrix in `ui-qa.test.ts` (popover >
  panel > filters > up > null), including the popover + panel + filter stack and the root cases.
- **Focus hand-off and headings, in the browser** (after rebuilding UI and demo):
  `infra/scripts/web-demo-a11y.mjs` **51/51** (demo headings h1 → h2 → h3s only, recap Escape
  after an open view dialog, focus back to the opener, intro/replay box → map, tab order, axe 0 in
  light/dark/phone, live regions, contrast) and `infra/scripts/ui-check-a11y.mjs` **51/51**
  (Escape with a filter active closes the details dialog first and returns focus to its row, the
  next Escape clears the filter and announces it, replay Exit hands focus to Play, language chip
  announcement, session list/review focus, axe and phone checks).

## Tests

- New `backend/tests/r40-changes-qa.test.ts` (12 tests, failing-first): `mdCode` padding and the
  GFM strip rule, pipe escape inside and outside tables, `timeline --md` / `weekly --md` hostile
  paths and CR/LF/CRLF folder names, `export --md` fenced path and CR heading (direct builders),
  `compare-sessions --folder` subfolder with a path beside an id (CLI in an isolated HOME), and
  `languageFilterAnnouncement`.
- `backend/tests/ui-qa.test.ts` (30, +1): the 16-combination `escapeStep` matrix.
- Related suites (r40-changes-qa, r39-commands-qa, export-doc, timeline, digest, report, weekly,
  search, compare, compare-sessions, ui-qa, boundaries): **211 pass / 0 fail** (12 files, 2,359
  expect() calls).

## Gates (worktree `.claude/worktrees/r41-atlas-qa-round40`, `nice -n 19`)

- Typecheck: clean (`bun run typecheck`, exit 0).
- Build: ok (`bun run build`: UI 343.7 kB / 98.4 kB gzip, `dist/index.js` 3.83 MB, UI 335.8 KB;
  web demo 857.7 KB via `bun infra/scripts/build-web-demo.mjs`).
- New tests: `r40-changes-qa.test.ts` + `ui-qa.test.ts` **42 pass / 0 fail** (12 + 30 tests,
  177 expect() calls).
- Full backend suite (`cd backend && bun test`): **2,359 pass / 1 skip / 0 fail** across 124 files
  (2,360 tests, 34,446 expect() calls, 99.24 s). Baseline before this branch: 2,346 pass / 1 skip
  / 0 fail across 123 files.
- Browser: `web-demo-a11y.mjs` 51/51; `ui-check-a11y.mjs` 51/51.

## Files

- `backend/src/html-doc.ts` — `mdCode` space padding; `mdCodeInline` split out.
- `backend/src/activity-timeline.ts`, `backend/src/activity-digest.ts`, `backend/src/session-search.ts`,
  `backend/src/export-doc.ts` — non-table code spans use `mdCodeInline`; export uses the shared
  helpers.
- `backend/src/index.ts` — `compare-sessions --folder` subfolder fallback condition.
- `frontend/src/app/live-text.ts` (new), `frontend/src/app/chrome.ts` — language filter
  announcement with a search query.
- `backend/tests/r40-changes-qa.test.ts` (new), `backend/tests/ui-qa.test.ts`.
- `STATUS.md` — Updated line and iteration log entry.
