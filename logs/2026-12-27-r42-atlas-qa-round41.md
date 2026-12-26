# Round 42 — adversarial QA of the round-41 changes (2026-12-27, branch `r42/atlas-qa-round41`)

Task: re-check each fix of round 41 on `main` (`2f35548..main`: `8e01f9c` Markdown spans, `export --md`,
`compare-sessions --folder` subfolder fallback, filter live-region announcement; `7f9ab87` `HELP`
agent lists; `ebd3f4d`/`3cc6b57` docs and STATUS; `184fecb` heatmap test timeout) and probe
neighbours: `mdCode`/`mdCodeInline` with spaces, pipes, backticks, newlines, CRLF and Unicode;
`export --md` with edited files, a pipe in a path and a CR in the folder name; `compare-sessions
--folder` with relative / `~` / subfolder / broken symlink / transcript path vs id; the filter
announcement with an active query (singular and plural). Regression pass over `timeline --md`,
`digest --md`, `search --md`, `weekly --md` and `report --md`, which share the hardened helpers.

## Bug found and fixed

### `mdCodeSpan` asked `String#trim()` whether a code span was "all spaces" (`backend/src/html-doc.ts`)

Round 41 added the space-edge padding to `mdCodeSpan` with
`clean.startsWith(" ") && clean.endsWith(" ") && clean.trim() !== ""`. GFM's code-span rule strips
one space from each end when the content begins and ends with a space and "does not consist
entirely of space characters", where a space character is U+0020 only. `String#trim()` also
removes tab, NBSP (U+00A0), ideographic space (U+3000) and BOM (U+FEFF), so a path or command that
starts and ends with U+0020 but holds one of those inside — `" \t "`, `" \u00a0 "`, `" \u3000 "`,
`" \ufeff "` — was treated as all spaces and not padded: `mdCode(" \t ")` returned `` ` \t ` ``,
which GFM renders as `"\t"` (both edge spaces stripped), not `" \t "`.

`spacedEdges` now tests `/[^ ]/.test(clean)` (it has a non-U+0020 character) instead of
`clean.trim() !== ""`. All-U+0020 content (`" "`, `"   "`) is still unpadded, as GFM leaves it
alone.

- Failing-first test in `backend/tests/r40-changes-qa.test.ts` ("a tab, NBSP or ideographic space
  between the edge spaces is content…", 12 → 13 tests): fails on `8e01f9c` (`Expected " \t ",
  Received "\t"`), passes after the fix.
- Fuzz against the CommonMark/GFM code-span rules (78 hand-written hostile samples + 5,000 random
  strings over spaces, tabs, NBSP, U+3000, BOM, backtick runs, pipes, CR/LF/CRLF, Unicode):
  1 mismatch class before, **0 after**. Table-cell fuzz (8,000 rows, cell split + GFM `\|`
  unescape + code-span strip): **0 content mismatches after**. `mdCell` heading/paragraph fuzz
  (8,000 strings): 0 mismatches.

## Checked that already held (no product bug)

- **Round-41 `mdCode` / `mdCodeInline` / `mdCell`**: backtick runs at either end and in the middle
  (`a``b`, five-backtick commands), pipes escaped in table cells and left alone in paragraphs and
  bullets, spaces at both ends, one end or all spaces, collapsed LF / CRLF / lone CR, Unicode paths
  (accented, CJK, emoji, zero-width). Every remaining `mdCode` call site is inside a table row and
  every `mdCodeInline` call site is outside one (digest/timeline "Files touched", `search --md`
  Query and Folder, `export --md` "Worth a look" bullets).
- **`export --md` via the CLI** on a fixture with an edited `my|dir/.env`, an edited
  ``src/a b `tick`.ts`` and a folder named ``proj|pipe``: the session recap (fenced backtick path in
  the edited-files table, unescaped pipe in the "Worth a look" bullet, escaped pipe in the table and
  "Before you trust it" row) and the overview (pipe escaped in the Areas / Files edited cells,
  `\r` collapsed in the folder-only heading — 0 CR bytes in the file, one `# ` line).
- **Other Markdown producers** on one fixture whose folder name carries a pipe and a CR and whose
  files include `src/pi|pe.ts`, `" a "` (edge spaces) and a shell command with backticks and a
  pipe: `digest --md`, `timeline --md`, `weekly --md`, `report --md` (headings one line each, no
  CR, no stray `\r`; "Files touched" unescaped pipe outside tables; tables escape `\|`; edge-space
  paths padded; `weekly` top command example fenced and `\|`-escaped) and `search --md` (title
  escapes the backticks, Query padded as a two-backtick span, Folder pipe unescaped in the bullet,
  hit session table row fine).
- **`compare-sessions --folder`** (isolated HOME, CLI): relative `sub` and `./sub/`, `~/repo/sub`,
  `~/link/sub` through a symlinked repo (walks up; folder shown as `~/repo`), broken symlink and
  broken-symlink subpath (`Folder not found`), `--folder` is a file (`Not a folder`), `--folder
  repo` directly (no fallback, no stderr note), a symlinked transcript ref (works), a broken
  symlink transcript ref (`Session file not found`), transcript path + id in both orders, a
  number or `latest` + path, cwd in `sub` with `--folder .` and a relative transcript path, cwd in
  `sub/deep` with `--folder .` / `..` (walks up to `repo`), and a folder with no sessions up to
  home (the usual "No … session found for …" error). Two transcript paths in a subfolder still do
  not walk up and print no note.
- **Filter live-region announcement** (`languageFilterAnnouncement`, unit + the real demo in
  headless Chrome with `?theme=light&color=language&recap=off&replay=off`, 408-file demo
  snapshot):
  initial (empty), chip ON with query `compaction` → `Showing only TypeScript matching
  "compaction": 1 file matches.` (stats `1 match`), chip OFF with a no-match query → `Showing
  files matching "zzzz-nothing-matches": no files match.`, chip ON with a no-match query → `…
  no files match.`, chip OFF with no query → `Showing all files.`, spaced query `  compaction  `
  trimmed in the wording. No console errors.
- **`HELP` agent lists** (round-41 `7f9ab87`): both `--agent` pipe lists and the `setup` line are
  pinned by `cli-qa.test.ts` against `AGENT_LABELS` and `parseArgs`; suite green.
- **Heatmap CLI timeout** (`184fecb`): 30 s test timeout is in place; suite green.

## Left as is (pre-existing, not introduced by round 41)

- A literal backslash immediately before a pipe in a filename (`a\|b`) inside a table-cell code
  span: `mdCode` escapes the pipe to `\\|`, and a table splitter that counts backslash parity
  treats the pipe as a delimiter (42 of 8,000 literal-backslash table-fuzz rows). The name is
  exotic on POSIX and impossible on Windows (no `|` in names); cmark-gfm's own escape scan may
  treat `\|` as escaped regardless. Not changed.
- `mdCode("")` returns `` ` ` `` (a one-space code span) while its comment calls it "an empty code
  span"; unchanged from before round 41 and only reachable with an empty path.

## Gates (cache copy `~/.cache/vibe-r13/r42-atlas-qa`, `nice -n 19`, after the fix and rebuild)

- Build: `bun run build` ok — Vite `dist/index.html` **343.84 kB, 98.46 kB gzip**; backend
  `dist/index.js` **3.86 MB**; `ui://` `dist/ui/atlas.html` **335.8 KB**; web demo
  `infra/web-demo/dist/index.html` **857.7 KB** (`anomalyco/opencode@859106e`, 6,563 files, 16
  steps over 22 s).
- Typecheck: `bun run typecheck` clean (backend + frontend, exit 0).
- Backend suite (`cd backend && bun test`, temp `HOME`/`XDG_*`): **2,361 pass / 2 skip / 0 fail**
  across **124 files** (2,363 tests, **34,591** `expect()` calls, 84.59 s). Baseline on `main`
  `184fecb` before this branch: 2,360 pass / 2 skip / 0 fail across 124 files (2,362 tests, 34,577
  `expect()` calls, 101.94 s). The two skips in the cache copy: the Linux-only inotify watch
  test (`live-folders.test.ts`) and `recap-action-readme.test.ts`'s LF `.gitattributes` test,
  which only runs in a git checkout (the cache copy has no `.git`; in the worktree it runs).
- `node infra/scripts/pack-check.mjs`: **21/21 checks passed**.
- Browser (`CHROME` wrapper around the cached Playwright Chromium, under
  `lockf -t 0 /tmp/headless-browser.lock`): `node infra/scripts/web-demo-check.mjs --serve
  infra/web-demo/dist --cdp 9371` → **27/27 passed** (exit 0).

## Files

- `backend/src/html-doc.ts` — `mdCodeSpan` space-edge test uses `/[^ ]/.test(clean)` instead of
  `String#trim()`; comment notes U+0020 and the padding reason.
- `backend/tests/r40-changes-qa.test.ts` — new failing-first test (13 tests total).
- `logs/2026-12-27-r42-atlas-qa-round41.md` (this file), `STATUS.md` — Updated line and iteration
  log entry.
